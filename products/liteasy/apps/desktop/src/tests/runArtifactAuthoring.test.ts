import { describe, expect, test, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { runArtifactAuthoring } from "../app/features/artifact-workflow/runArtifactAuthoring";
import { loadDurableEntries } from "../app/features/persistence/durableJsonStore";
import type { ModelGenerationResult } from "../app/features/models/modelGateway";

const slides = { version: "liteasy.authored-artifact/v1", kind: "slides", title: "汇报", slides: [
  { id: "slide-one", title: "观点", markdown: "正文", notes: "备注", evidenceIds: ["evidence-one"] }
] };
const trace: ModelGenerationResult["trace"] = { backend: "http_service", endpoint: "https://example.org/test-model", mode: "live", provider: "openai", source: "cloud_proxy" };
const generated = (value: unknown): ModelGenerationResult => ({ answer: typeof value === "string" ? value : JSON.stringify(value), trace });
const input = { artifactType: "ppt" as const, instruction: "生成汇报", source: "论文原文", evidenceIds: ["evidence-one"] };

describe("runArtifactAuthoring", () => {
  test("requests actual structured slide content through a live, strict schema generation", async () => {
    const generate = vi.fn(async () => generated(slides));
    const result = await runArtifactAuthoring({ ...input, generate });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({
      requireLive: true,
      outputFormat: expect.objectContaining({ name: "liteasy_authored_artifact", strict: true, schema: expect.objectContaining({ type: "object", additionalProperties: false }) }),
      prompt: expect.stringContaining("<source-data>\n论文原文\n</source-data>")
    }), "authoring");
    expect(result).toEqual({ authoredArtifact: slides, message: "# 汇报\n\n---\n\n## 观点\n\n正文\n\n### 演讲备注\n\n备注", trace });
    expect(result.message).not.toContain("已保存");
  });

  test("allows exactly one formatting repair and passes the failure reason without the previous giant output", async () => {
    const generate = vi.fn().mockResolvedValueOnce(generated("not valid JSON ".repeat(1000))).mockResolvedValueOnce(generated(slides));
    expect((await runArtifactAuthoring({ ...input, generate })).authoredArtifact).toEqual(slides);
    expect(generate).toHaveBeenCalledTimes(2);
    const second = generate.mock.calls[1][0];
    expect(second.prompt).toContain("上一次输出未通过校验：不是有效 JSON");
    expect(second.prompt).not.toContain("not valid JSON");
  });

  test("does not report success after repeated invalid content, unsupported kind or invented sources", async () => {
    const invalid = [
      { ...slides, slides: [{ ...slides.slides[0], evidenceIds: ["invented"] }] },
      { version: "liteasy.authored-artifact/v1", kind: "outline", title: "错误产物", nodes: [{ id: "root", parentId: null, label: "观点", evidenceIds: [] }] },
      "只有制作建议，没有实际幻灯片"
    ];
    for (const value of invalid) {
      const generate = vi.fn(async () => generated(value));
      await expect(runArtifactAuthoring({ ...input, generate })).rejects.toThrow("尚未保存");
      expect(generate).toHaveBeenCalledTimes(2);
    }
  });

  test("segments oversized sources and rejects oversized responses without repair", async () => {
    const generate = vi.fn(async () => generated("x".repeat(600_001)));
    const segmentedGenerate = vi.fn(async (request) => {
      const segment = request.prompt.match(/第 (\d+)\/(\d+) 段/);
      const index = Number(segment?.[1] ?? 1);
      return generated({ ...slides, slides: [{ ...slides.slides[0], id: `slide-${index}`, title: `观点 ${index}` }] });
    });
    const longSource = `章节甲\n\n${"甲文段。".repeat(25_000)}\n\n章节乙\n\n${"乙文段。".repeat(25_000)}`;
    const segmented = await runArtifactAuthoring({ ...input, source: longSource, availableSourceTokens: () => 200_000, generate: segmentedGenerate });
    expect(segmentedGenerate.mock.calls.length).toBeGreaterThan(1);
    expect(segmented.authoredArtifact.kind).toBe("slides");
    if (segmented.authoredArtifact.kind === "slides") expect(segmented.authoredArtifact.slides.length).toBeGreaterThan(1);
    await expect(runArtifactAuthoring({ ...input, generate })).rejects.toThrow("生成内容过大");
    expect(generate).toHaveBeenCalledTimes(1);
  });

  test("repairs only the invalid middle segment and merges all three validated results", async () => {
    const source = ["甲文段包含第一部分的重要研究发现内容。", "乙文段包含第二部分的重要研究发现内容。", "丙文段包含第三部分的重要研究发现内容。"].join("\n\n");
    const calls: { prompt: string; purpose: string | undefined }[] = [];
    const events: string[] = [];
    const generate = vi.fn(async (request, purpose) => {
      const segment = Number(request.prompt.match(/第 (\d+)\//)?.[1] ?? 1);
      calls.push({ prompt: request.prompt, purpose });
      events.push(`generate:${segment}:${purpose}`);
      if (calls.length === 2) return generated("not valid JSON");
      return generated({ ...slides, slides: [{ ...slides.slides[0], id: `segment-${segment}`, title: `第 ${segment} 段` }] });
    });

    const result = await runArtifactAuthoring({
      ...input,
      source,
      availableSourceTokens: () => 550,
      onSegment: (index, total, purpose) => events.push(`segment:${index}/${total}:${purpose}`),
      generate
    });

    expect(calls.map(({ purpose }) => purpose)).toEqual(["authoring", "authoring", "repair", "authoring"]);
    expect(calls.map(({ prompt }) => prompt.match(/长文献第 (\d+)\/(\d+) 段/)?.slice(1))).toEqual([
      ["1", "3"], ["2", "3"], ["2", "3"], ["3", "3"]
    ]);
    expect(events).toEqual([
      "segment:1/3:authoring", "generate:1:authoring",
      "segment:2/3:authoring", "generate:2:authoring",
      "segment:2/3:repair", "generate:2:repair",
      "segment:3/3:authoring", "generate:3:authoring"
    ]);
    expect(calls[2].prompt).toContain("上一次输出未通过校验：不是有效 JSON");
    expect(result.authoredArtifact.kind).toBe("slides");
    if (result.authoredArtifact.kind === "slides") {
      expect(result.authoredArtifact.slides.map(({ title, evidenceIds }) => [title, evidenceIds])).toEqual([
        ["第 1 段", ["evidence-one"]], ["第 2 段", ["evidence-one"]], ["第 3 段", ["evidence-one"]]
      ]);
    }
  });

  test("segments a long outline by heading and merges every segment through the last", async () => {
    const source = Array.from({ length: 6 }, (_, index) =>
      `第${index + 1}章 主题${index + 1}\n\n${"研究证据与结论。".repeat(4)}`).join("\n\n");
    const calls: { index: number; total: number; prompt: string }[] = [];
    const generate = vi.fn(async (request: { prompt: string }) => {
      const match = request.prompt.match(/长文献第 (\d+)\/(\d+) 段/);
      const index = Number(match?.[1] ?? 1);
      calls.push({ index, total: Number(match?.[2] ?? 1), prompt: request.prompt });
      return generated({ version: "liteasy.authored-artifact/v1", kind: "outline", title: "长文献提纲", nodes: [
        { id: "root", parentId: null, label: "论文", evidenceIds: ["evidence-one"] },
        { id: "point", parentId: "root", label: `第 ${index} 段要点`, evidenceIds: ["evidence-one"] }
      ] });
    });

    const result = await runArtifactAuthoring({ ...input, artifactType: "tree", source, availableSourceTokens: () => 550, generate });

    expect(calls.length).toBeGreaterThan(1);
    expect(calls.map(({ index }) => index)).toEqual(Array.from({ length: calls.length }, (_, index) => index + 1));
    expect(calls.every(({ total }) => total === calls.length)).toBe(true);
    expect(calls[0].prompt).toContain("章节主题为“第1章 主题1”");
    expect(calls[0].prompt).toContain(`本段最多 ${Math.floor(1200 / calls.length)} 个节点`);
    expect(calls.at(-1)?.prompt).toContain(`长文献第 ${calls.length}/${calls.length} 段`);
    expect(result.authoredArtifact.kind).toBe("outline");
    if (result.authoredArtifact.kind === "outline") {
      expect(result.authoredArtifact.nodes.filter(({ parentId }) => parentId === null)).toEqual([
        { id: "part-1-node-1", parentId: null, label: "论文", evidenceIds: ["evidence-one"] }
      ]);
      expect(result.authoredArtifact.nodes.filter(({ parentId }) => parentId !== null).map(({ label }) => label))
        .toEqual(Array.from({ length: calls.length }, (_, index) => `第 ${index + 1} 段要点`));
    }
  });

  test("segments a long document at detected section headings and keeps exact source coverage", async () => {
    const { execFileSync } = await import("node:child_process");
    const { segmentArtifactSource } = await import("../app/features/artifact-workflow/artifactSourceBudget");
    const financePath = process.env.LITEASY_FINANCE_PDF;
    const extracted = financePath
      ? execFileSync("pdftotext", ["-layout", financePath, "-"], { encoding: "utf8" })
      : `${Array.from({ length: 80 }, (_, index) => `第${index + 1}章 金融专题\n\n${"金融证据与章节结论。".repeat(80)}`).join("\n\n")}\n`;
    expect(extracted.length).toBeGreaterThan(10_000);
    const segments = segmentArtifactSource(extracted, 12_000);
    expect(segments.length).toBeGreaterThan(1);
    expect(segments.map((segment) => segment.text).join("")).toBe(extracted);
    expect(segments.every((segment) => segment.text.length <= 12_000)).toBe(true);
    expect(segments.some((segment) => segment.heading)).toBe(true);
    const generation = vi.fn(async (request) => {
      const page = Number(request.prompt.match(/章节序号 (\d+)/)?.[1] ?? 1);
      return generated({ ...slides, title: `Finance 第 ${page} 章`, slides: [{ ...slides.slides[0], id: `finance-${page}`, title: `第 ${page} 章` }] });
    });
    const output = await runArtifactAuthoring({ ...input, source: extracted, evidenceIds: ["evidence-one"], availableSourceTokens: () => 13_000, generate: generation });
    expect(generation.mock.calls.length).toBeGreaterThan(1);
    expect(output.authoredArtifact.kind === "slides" && output.authoredArtifact.slides.length).toBeLessThanOrEqual(40);
  });

  test("keeps the whole deck within 40 slides and preserves completed checkpoints", async () => {
    const options = { ...input, source: "甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁", availableSourceTokens: () => 530,
      checkpoint: { scope: "test", taskId: `complete-checkpoint-${crypto.randomUUID()}`, settings: "default" } };
    const oneSlidePerPart = vi.fn(async (request) => {
      const index = Number(request.prompt.match(/第 (\d+)\//)?.[1] ?? 1);
      return generated({ ...slides, slides: [{ ...slides.slides[0], id: `slide-${index}` }] });
    });
    const result = await runArtifactAuthoring({ ...options, generate: oneSlidePerPart });
    expect(result.authoredArtifact.kind === "slides" && result.authoredArtifact.slides).toHaveLength(1);
    const retry = vi.fn(async () => generated(slides));
    const resumed = await runArtifactAuthoring({ ...options, generate: retry });
    expect(retry).not.toHaveBeenCalled();
    expect(resumed.authoredArtifact).toEqual(result.authoredArtifact);
  });

  test("rejects a merged outline that still exceeds the global node limit after deduplication", async () => {
    const options = { ...input, artifactType: "tree" as const, source: "甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁", availableSourceTokens: () => 530 };
    const generate = vi.fn(async (request) => {
      const index = Number(request.prompt.match(/第 (\d+)\//)?.[1] ?? 1);
      return generated({ version: "liteasy.authored-artifact/v1", kind: "outline", title: "分段大纲", nodes: [
        { id: `root-${index}`, parentId: null, label: "章节", evidenceIds: [] },
        ...Array.from({ length: 600 }, (_, child) => ({ id: `node-${index}-${child}`, parentId: `root-${index}`, label: `节点 ${index}-${child}`, evidenceIds: [] }))
      ] });
    });
    await expect(runArtifactAuthoring({ ...options, generate })).rejects.toThrow("超过 1200 个大纲节点");
  });

  test("merges duplicate outline nodes before enforcing the global node limit", async () => {
    const source = ["甲文段包含第一部分的重要研究发现内容。", "乙文段包含第二部分的重要研究发现内容。"].join("\n\n");
    const outline = {
      version: "liteasy.authored-artifact/v1", kind: "outline", title: "去重大纲", nodes: [
        { id: "root", parentId: null, label: "章节", evidenceIds: [] },
        ...Array.from({ length: 610 }, (_, child) => ({ id: `node-${child}`, parentId: "root", label: "重复节点", evidenceIds: [] }))
      ]
    };
    const generate = vi.fn(async () => generated(outline));

    const result = await runArtifactAuthoring({ ...input, artifactType: "tree", source, availableSourceTokens: () => 550, generate });

    expect(generate).toHaveBeenCalledTimes(2);
    expect(result.authoredArtifact.kind).toBe("outline");
    if (result.authoredArtifact.kind === "outline") expect(result.authoredArtifact.nodes).toHaveLength(2);
  });

  test("resumes a validated segment without another model call for it", async () => {
    const checkpointStorage = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => checkpointStorage.get(key) ?? null,
      setItem: (key: string, value: string) => checkpointStorage.set(key, value) });
    const options = { ...input, source: "甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁", availableSourceTokens: () => 530,
      checkpoint: { scope: "test", taskId: `resume-${crypto.randomUUID()}`, settings: "default" } };
    const generate = vi.fn().mockResolvedValueOnce(generated(slides)).mockRejectedValueOnce(new Error("offline"));
    await expect(runArtifactAuthoring({ ...options, generate })).rejects.toThrow("offline");
    const retry = vi.fn(async () => generated(slides));
    const result = await runArtifactAuthoring({ ...options, generate: retry });
    expect(retry).toHaveBeenCalledTimes(3);
    expect(result.authoredArtifact.kind === "slides" && result.authoredArtifact.slides.length).toBe(1);
  });

  test("stops after a repair timeout, keeps completed segments and resumes at the failed one through the last", async () => {
    const source = ["甲文段包含第一部分的重要研究发现内容。", "乙文段包含第二部分的重要研究发现内容。", "丙文段包含第三部分的重要研究发现内容。"].join("\n\n");
    const checkpoint = { scope: "test", taskId: `repair-timeout-${crypto.randomUUID()}`, settings: "default" };
    const options = { ...input, source, availableSourceTokens: () => 550, checkpoint };
    const timeout = new Error("模型服务请求失败（cloud_proxy 504）：The model provider timed out. Retry later.");
    const firstRun: string[] = [];
    const firstEvents: [number, number, string][] = [];
    const generate = vi.fn(async (request: { prompt: string }, purpose?: string) => {
      const index = request.prompt.match(/长文献第 (\d+)\/(\d+) 段/)?.[1] ?? "1";
      firstRun.push(`${index}:${purpose}`);
      if (firstRun.length === 1) return generated({ ...slides, slides: [{ ...slides.slides[0], id: "first", title: "第 1 段" }] });
      if (firstRun.length === 2) return generated("not valid JSON");
      throw timeout;
    });

    await expect(runArtifactAuthoring({
      ...options,
      onSegment: (index, total, purpose) => firstEvents.push([index, total, purpose]),
      generate
    })).rejects.toBe(timeout);
    expect(firstRun).toEqual(["1:authoring", "2:authoring", "2:repair"]);
    expect(firstEvents).toEqual([[1, 3, "authoring"], [2, 3, "authoring"], [2, 3, "repair"]]);
    const entries = await loadDurableEntries("artifact-tasks");
    const saved = entries["authoring:" + JSON.stringify([checkpoint.scope, checkpoint.taskId])] as { parts: unknown[] };
    expect(saved.parts).toHaveLength(1);

    const resumed: string[] = [];
    const resumeEvents: [number, number, string][] = [];
    const retry = vi.fn(async (request: { prompt: string }, purpose?: string) => {
      const index = request.prompt.match(/长文献第 (\d+)\/(\d+) 段/)?.[1] ?? "1";
      resumed.push(`${index}:${purpose}`);
      return generated({ ...slides, slides: [{ ...slides.slides[0], id: `segment-${index}`, title: `第 ${index} 段` }] });
    });
    const result = await runArtifactAuthoring({
      ...options,
      onSegment: (index, total, purpose) => resumeEvents.push([index, total, purpose]),
      generate: retry
    });
    expect(resumed).toEqual(["2:authoring", "3:authoring"]);
    expect(resumeEvents).toEqual([[2, 3, "authoring"], [3, 3, "authoring"]]);
    expect(result.authoredArtifact.kind).toBe("slides");
    if (result.authoredArtifact.kind === "slides") {
      expect(result.authoredArtifact.slides.map(({ title }) => title)).toEqual(["第 1 段", "第 2 段", "第 3 段"]);
    }
  });

  test("regenerates a corrupted saved checkpoint part instead of failing the run", async () => {
    const source = ["甲文段包含第一部分的重要研究发现内容。", "乙文段包含第二部分的重要研究发现内容。", "丙文段包含第三部分的重要研究发现内容。"].join("\n\n");
    const checkpoint = { scope: "test", taskId: `corrupt-checkpoint-${crypto.randomUUID()}`, settings: "default" };
    const options = { ...input, source, availableSourceTokens: () => 550, checkpoint };
    const generateFor = () => vi.fn(async (request: { prompt: string }) => {
      const index = Number(request.prompt.match(/长文献第 (\d+)\//)?.[1] ?? 1);
      return generated({ ...slides, slides: [{ ...slides.slides[0], id: `segment-${index}`, title: `第 ${index} 段` }] });
    });
    await runArtifactAuthoring({ ...options, generate: generateFor() });
    const entries = await loadDurableEntries("artifact-tasks");
    const saved = entries["authoring:" + JSON.stringify([checkpoint.scope, checkpoint.taskId])] as {
      digest: string;
      parts: { slides: { evidenceIds: string[] }[] }[];
    };
    saved.parts[1].slides[0].evidenceIds = ["invented"];

    const retry = generateFor();
    const result = await runArtifactAuthoring({ ...options, generate: retry });

    expect(retry).toHaveBeenCalledTimes(2);
    expect(retry.mock.calls.map(([request]) => request.prompt.match(/长文献第 (\d+)\/(\d+) 段/)?.slice(1)))
      .toEqual([["2", "3"], ["3", "3"]]);
    expect(result.authoredArtifact.kind).toBe("slides");
    if (result.authoredArtifact.kind === "slides") {
      expect(result.authoredArtifact.slides.map(({ title }) => title)).toEqual(["第 1 段", "第 2 段", "第 3 段"]);
    }
  });

  test("restricts each segmented request and validation to evidence from its source entry", async () => {
    const source = [
      `[context-1] 资料一：甲文段重要研究发现。论文引用映射：{"evidenceIds":["anchor-one"],"title":"论文一","page":1}`,
      `[context-2] 资料二：乙文段重要研究发现。论文引用映射：{"evidenceIds":["anchor-two"],"title":"论文二","page":2}`
    ].join("\n\n");
    const calls: { index: number; prompt: string; purpose: string | undefined }[] = [];
    const generate = vi.fn(async (request: { prompt: string }, purpose?: string) => {
      const index = Number(request.prompt.match(/长文献第 (\d+)\/(\d+) 段/)?.[1] ?? 1);
      calls.push({ index, prompt: request.prompt, purpose });
      if (calls.length === 1) return generated({ ...slides, slides: [
        { ...slides.slides[0], id: "cross-segment", title: "跨段引用", evidenceIds: ["anchor-two"] }
      ] });
      return generated({ ...slides, slides: [
        { ...slides.slides[0], id: `segment-${index}`, title: `第 ${index} 段`, evidenceIds: [index === 1 ? "anchor-one" : "anchor-two"] }
      ] });
    });

    const result = await runArtifactAuthoring({
      ...input,
      evidenceIds: ["context-1", "anchor-one", "context-2", "anchor-two"],
      source,
      availableSourceTokens: () => 632,
      generate
    });

    expect(calls.map(({ index, purpose }) => [index, purpose])).toEqual([
      [1, "authoring"], [1, "repair"], [2, "authoring"]
    ]);
    expect(calls[0].prompt).toContain('允许引用的来源 ID：["context-1","anchor-one"]');
    expect(calls[0].prompt).not.toContain('"anchor-two"');
    expect(calls[1].prompt).toContain("生成内容引用了未提供的来源");
    expect(calls[2].prompt).toContain('允许引用的来源 ID：["context-2","anchor-two"]');
    expect(calls[2].prompt).not.toContain('"anchor-one"');
    expect(result.authoredArtifact.kind).toBe("slides");
    if (result.authoredArtifact.kind === "slides") {
      expect(result.authoredArtifact.slides.map(({ evidenceIds }) => evidenceIds)).toEqual([
        ["anchor-one"], ["anchor-two"]
      ]);
    }
  });

  test("regenerates a saved segment that cites evidence from another source entry", async () => {
    const source = [
      `[context-1] 资料一：甲文段重要研究发现。论文引用映射：{"evidenceIds":["anchor-one"],"title":"论文一","page":1}`,
      `[context-2] 资料二：乙文段重要研究发现。论文引用映射：{"evidenceIds":["anchor-two"],"title":"论文二","page":2}`
    ].join("\n\n");
    const checkpoint = { scope: "test", taskId: `scoped-checkpoint-${crypto.randomUUID()}`, settings: "default" };
    const options = {
      ...input,
      evidenceIds: ["context-1", "anchor-one", "context-2", "anchor-two"],
      source,
      availableSourceTokens: () => 632,
      checkpoint
    };
    const generateFor = () => vi.fn(async (request: { prompt: string }) => {
      const index = Number(request.prompt.match(/长文献第 (\d+)\//)?.[1] ?? 1);
      return generated({ ...slides, slides: [
        { ...slides.slides[0], id: `segment-${index}`, title: `第 ${index} 段`, evidenceIds: [index === 1 ? "anchor-one" : "anchor-two"] }
      ] });
    });
    await runArtifactAuthoring({ ...options, generate: generateFor() });
    const entries = await loadDurableEntries("artifact-tasks");
    const saved = entries["authoring:" + JSON.stringify([checkpoint.scope, checkpoint.taskId])] as {
      parts: { slides: { evidenceIds: string[] }[] }[];
    };
    saved.parts[1].slides[0].evidenceIds = ["anchor-one"];

    const retry = generateFor();
    const result = await runArtifactAuthoring({ ...options, generate: retry });

    expect(retry).toHaveBeenCalledTimes(1);
    expect(retry.mock.calls[0][0].prompt).toContain("长文献第 2/2 段");
    expect(result.authoredArtifact.kind).toBe("slides");
    if (result.authoredArtifact.kind === "slides") {
      expect(result.authoredArtifact.slides.map(({ evidenceIds }) => evidenceIds)).toEqual([
        ["anchor-one"], ["anchor-two"]
      ]);
    }
  });

  test("merges heading-only fragments into the following source body before calling the model", async () => {
    const source = [1, 2].map((index) =>
      `第${index}章 主题${index}\n\n${"研究证据与结论。".repeat(4)}`).join("\n\n");
    const sources: string[] = [];
    const generate = vi.fn(async (request: { prompt: string }) => {
      const match = request.prompt.match(/<source-data>\n([\s\S]*?)\n<\/source-data>/);
      sources.push(match?.[1] ?? "");
      const index = Number(request.prompt.match(/长文献第 (\d+)\//)?.[1] ?? 1);
      return generated({ ...slides, slides: [
        { ...slides.slides[0], id: `segment-${index}`, title: `第 ${index} 段` }
      ] });
    });

    await runArtifactAuthoring({ ...input, source, availableSourceTokens: () => 550, generate });

    expect(generate).toHaveBeenCalledTimes(2);
    expect(sources.join("")).toBe(source);
    expect(sources.every((text) => text.includes("研究证据与结论"))).toBe(true);
    expect(sources[0]).toContain("第1章 主题1");
    expect(sources[1]).toContain("第2章 主题2");
  });

  test("merges punctuation-only fragments back into their paragraph before calling the model", async () => {
    const source = ["甲文段包含第一部分的重要研究发现内容。", "乙文段包含第二部分的重要研究发现内容。", "丙文段包含第三部分的重要研究发现内容。"].join("\n\n");
    const sources: string[] = [];
    const generate = vi.fn(async (request: { prompt: string }) => {
      const match = request.prompt.match(/<source-data>\n([\s\S]*?)\n<\/source-data>/);
      sources.push(match?.[1] ?? "");
      const index = Number(request.prompt.match(/长文献第 (\d+)\//)?.[1] ?? 1);
      return generated({ ...slides, slides: [
        { ...slides.slides[0], id: `segment-${index}`, title: `第 ${index} 段` }
      ] });
    });

    await runArtifactAuthoring({ ...input, source, availableSourceTokens: () => 530, generate });

    expect(generate).toHaveBeenCalledTimes(3);
    expect(sources.join("")).toBe(source);
    expect(sources.every((text) => text.includes("重要研究发现内容。"))).toBe(true);
  });

  test("deduplicates completed slides before enforcing the global slide limit", async () => {
    const source = ["甲文段包含第一部分的重要研究发现内容。", "乙文段包含第二部分的重要研究发现内容。"].join("\n\n");
    const twentyFive = Array.from({ length: 25 }, (_, index) => ({
      ...slides.slides[0], id: `slide-${index}`, title: `页 ${index + 1}`
    }));
    const generate = vi.fn(async () => generated({ ...slides, slides: twentyFive }));

    const result = await runArtifactAuthoring({ ...input, source, availableSourceTokens: () => 550, generate });

    expect(generate).toHaveBeenCalledTimes(2);
    expect(result.authoredArtifact.kind).toBe("slides");
    if (result.authoredArtifact.kind === "slides") expect(result.authoredArtifact.slides).toHaveLength(25);
  });

  test("rejects slides that still exceed the global limit after deduplication", async () => {
    const source = ["甲文段包含第一部分的重要研究发现内容。", "乙文段包含第二部分的重要研究发现内容。"].join("\n\n");
    const generate = vi.fn(async (request: { prompt: string }) => {
      const segment = Number(request.prompt.match(/长文献第 (\d+)\//)?.[1] ?? 1);
      return generated({ ...slides, slides: Array.from({ length: 25 }, (_, index) => ({
        ...slides.slides[0], id: `slide-${segment}-${index}`, title: `第 ${segment} 段页 ${index + 1}`
      })) });
    });

    await expect(runArtifactAuthoring({
      ...input, source, availableSourceTokens: () => 550, generate
    })).rejects.toThrow("超过 40 页");
    expect(generate).toHaveBeenCalledTimes(2);
  });

  test("resumes a checkpoint holding 40 slides when the next segment deduplicates to the same deck", async () => {
    const source = ["甲文段包含第一部分的重要研究发现内容。", "乙文段包含第二部分的重要研究发现内容。"].join("\n\n");
    const checkpoint = { scope: "test", taskId: `dense-checkpoint-${crypto.randomUUID()}`, settings: "default" };
    const denseDeck = Array.from({ length: 40 }, (_, index) => ({
      ...slides.slides[0], id: `dense-${index}`, title: `页 ${index + 1}`
    }));
    const timeout = new Error("模型服务请求失败（cloud_proxy 504）：The model provider timed out. Retry later.");
    const firstEvents: [number, number, string][] = [];
    const firstRun = vi.fn(async () => {
      if (firstRun.mock.calls.length === 1) return generated({ ...slides, slides: denseDeck });
      throw timeout;
    });

    await expect(runArtifactAuthoring({
      ...input, source, availableSourceTokens: () => 550, checkpoint,
      onSegment: (index, total, purpose) => firstEvents.push([index, total, purpose]),
      generate: firstRun
    })).rejects.toBe(timeout);
    expect(firstEvents).toEqual([[1, 2, "authoring"], [2, 2, "authoring"]]);
    const entries = await loadDurableEntries("artifact-tasks");
    const saved = entries["authoring:" + JSON.stringify([checkpoint.scope, checkpoint.taskId])] as { parts: unknown[] };
    expect(saved.parts).toHaveLength(1);

    const resumeEvents: [number, number, string][] = [];
    const retry = vi.fn(async () => generated({ ...slides, slides: denseDeck }));
    const result = await runArtifactAuthoring({
      ...input, source, availableSourceTokens: () => 550, checkpoint,
      onSegment: (index, total, purpose) => resumeEvents.push([index, total, purpose]),
      generate: retry
    });

    expect(retry).toHaveBeenCalledTimes(1);
    expect(resumeEvents).toEqual([[2, 2, "authoring"]]);
    expect(result.authoredArtifact.kind).toBe("slides");
    if (result.authoredArtifact.kind === "slides") expect(result.authoredArtifact.slides).toHaveLength(40);
  });

  test("does not merge fragments past the actual prompt budget", async () => {
    const source = `甲${"。".repeat(500)}乙`;
    let baseBytes = 0;
    const promptDeltas: number[] = [];
    const generate = vi.fn(async (request: { prompt: string }) => {
      const promptBytes = new TextEncoder().encode(request.prompt).length;
      promptDeltas.push(Math.ceil(promptBytes / 3) - Math.ceil(baseBytes / 3));
      return generated(slides);
    });

    await runArtifactAuthoring({
      ...input,
      source,
      availableSourceTokens: (prompt) => {
        baseBytes = new TextEncoder().encode(prompt).length;
        return 513;
      },
      generate
    });

    expect(generate.mock.calls.length).toBeGreaterThan(1);
    expect(generate.mock.calls.length).toBeLessThanOrEqual(4);
    expect(promptDeltas.every((delta) => delta <= 513)).toBe(true);
  });

  test("discards saved checkpoint parts when the task input changes", async () => {
    const source = ["甲文段包含第一部分的重要研究发现内容。", "乙文段包含第二部分的重要研究发现内容。", "丙文段包含第三部分的重要研究发现内容。"].join("\n\n");
    const checkpoint = { scope: "test", taskId: `changed-input-${crypto.randomUUID()}`, settings: "default" };
    const options = { ...input, source, availableSourceTokens: () => 550, checkpoint };
    const generateFor = () => vi.fn(async (request: { prompt: string }) => {
      const index = Number(request.prompt.match(/长文献第 (\d+)\//)?.[1] ?? 1);
      return generated({ ...slides, slides: [{ ...slides.slides[0], id: `segment-${index}`, title: `第 ${index} 段` }] });
    });
    await runArtifactAuthoring({ ...options, generate: generateFor() });

    const retry = generateFor();
    const result = await runArtifactAuthoring({ ...options, instruction: "改为重点整理实验部分", generate: retry });

    expect(retry).toHaveBeenCalledTimes(3);
    expect(result.authoredArtifact.kind).toBe("slides");
  });

  test("merges duplicate slides without dropping notes or evidence from later segments", async () => {
    const source = ["甲文段包含第一部分的重要研究发现内容。", "乙文段包含第二部分的重要研究发现内容。", "丙文段包含第三部分的重要研究发现内容。"].join("\n\n");
    const generate = vi.fn(async (request: { prompt: string }) => {
      const index = Number(request.prompt.match(/长文献第 (\d+)\//)?.[1] ?? 1);
      return generated(index === 3
        ? { ...slides, slides: [{ ...slides.slides[0], id: "closing", title: "结论", markdown: "独立的结论正文", notes: "结论备注", evidenceIds: ["evidence-one"] }] }
        : { ...slides, slides: [{ ...slides.slides[0], id: `duplicate-${index}`, notes: `第 ${index} 段备注`, evidenceIds: [index === 1 ? "evidence-one" : "evidence-two"] }] });
    });

    const result = await runArtifactAuthoring({ ...input, evidenceIds: ["evidence-one", "evidence-two"], source, availableSourceTokens: () => 550, generate });

    expect(result.authoredArtifact.kind).toBe("slides");
    if (result.authoredArtifact.kind === "slides") {
      expect(result.authoredArtifact.slides).toHaveLength(2);
      expect(result.authoredArtifact.slides[0].notes).toContain("第 1 段备注");
      expect(result.authoredArtifact.slides[0].notes).toContain("第 2 段备注");
      expect(result.authoredArtifact.slides[0].evidenceIds).toEqual(["evidence-one", "evidence-two"]);
      expect(result.authoredArtifact.slides[1].title).toBe("结论");
    }
  });

  test("keeps separate slides when merging would truncate notes or change Markdown structure", async () => {
    const parts = [
      { title: "实验", markdown: "同一实验", notes: "甲".repeat(3000) },
      { title: "实验", markdown: "同一实验", notes: "乙".repeat(3000) },
      { title: "A:B", markdown: "C", notes: "" },
      { title: "A", markdown: "B:C", notes: "" },
      { title: "列表", markdown: "- A\n- B", notes: "" },
      { title: "列表", markdown: "- A - B", notes: "" }
    ];
    const generate = vi.fn(async () => generated({ ...slides, slides: [{ ...slides.slides[0], ...parts.shift() }] }));
    const result = await runArtifactAuthoring({ ...input, source: "甲".repeat(108), availableSourceTokens: () => 530, generate });
    expect(result.authoredArtifact.kind === "slides" && result.authoredArtifact.slides).toHaveLength(6);
    expect(result.message).toContain("乙".repeat(3000));
  });

  test("keeps punctuation-only slides distinct while deduplicating", async () => {
    const source = ["甲文段包含第一部分的重要研究发现内容。", "乙文段包含第二部分的重要研究发现内容。", "丙文段包含第三部分的重要研究发现内容。"].join("\n\n");
    const generate = vi.fn(async (request: { prompt: string }) => {
      const index = Number(request.prompt.match(/长文献第 (\d+)\//)?.[1] ?? 1);
      if (index === 3) return generated({ ...slides, slides: [{ ...slides.slides[0], id: "middle", title: "结论", markdown: "独立结论正文", evidenceIds: ["evidence-one"] }] });
      return generated({ ...slides, slides: [{ ...slides.slides[0], id: `mark-${index}`, title: "→", markdown: index === 1 ? "……" : "——", evidenceIds: ["evidence-one"] }] });
    });

    const result = await runArtifactAuthoring({ ...input, source, availableSourceTokens: () => 550, generate });

    expect(result.authoredArtifact.kind).toBe("slides");
    if (result.authoredArtifact.kind === "slides") {
      expect(result.authoredArtifact.slides).toHaveLength(3);
      expect(result.authoredArtifact.slides.map(({ markdown }) => markdown)).toEqual(["……", "——", "独立结论正文"]);
    }
  });

  test("keeps slides with different formula signs or letter case separate", async () => {
    const source = ["甲文段包含第一部分的重要研究发现内容。", "乙文段包含第二部分的重要研究发现内容。", "丙文段包含第三部分的重要研究发现内容。"].join("\n\n");
    const generate = vi.fn(async (request: { prompt: string }) => {
      const index = Number(request.prompt.match(/长文献第 (\d+)\//)?.[1] ?? 1);
      return generated({ ...slides, slides: [
        { ...slides.slides[0], id: `sign-${index}`, title: "公式", markdown: index === 2 ? "误差 = -x" : "误差 = +x", evidenceIds: ["evidence-one"] },
        { ...slides.slides[0], id: `case-${index}`, title: "模型", markdown: index === 2 ? "attention" : "Attention", evidenceIds: ["evidence-one"] }
      ] });
    });

    const result = await runArtifactAuthoring({ ...input, source, availableSourceTokens: () => 550, generate });

    expect(result.authoredArtifact.kind).toBe("slides");
    if (result.authoredArtifact.kind === "slides") {
      expect(result.authoredArtifact.slides.map(({ title, markdown }) => [title, markdown])).toEqual([
        ["公式", "误差 = +x"],
        ["模型", "Attention"],
        ["公式", "误差 = -x"],
        ["模型", "attention"]
      ]);
    }
  });

  test("keeps outline nodes with different formula signs or letter case separate while merging exact duplicates", async () => {
    const source = ["甲文段包含第一部分的重要研究发现内容。", "乙文段包含第二部分的重要研究发现内容。", "丙文段包含第三部分的重要研究发现内容。"].join("\n\n");
    const generate = vi.fn(async (request: { prompt: string }) => {
      const index = Number(request.prompt.match(/长文献第 (\d+)\//)?.[1] ?? 1);
      return generated({ version: "liteasy.authored-artifact/v1", kind: "outline", title: "论文提纲", nodes: [
        { id: "root", parentId: null, label: "论文", evidenceIds: ["evidence-one"] },
        { id: "sign", parentId: "root", label: index === 2 ? "Δ = -x" : "Δ = +x", evidenceIds: [index === 1 ? "evidence-two" : "evidence-one"] },
        { id: "case", parentId: "root", label: index === 2 ? "attention" : "Attention", evidenceIds: ["evidence-one"] }
      ] });
    });

    const result = await runArtifactAuthoring({ ...input, artifactType: "tree", evidenceIds: ["evidence-one", "evidence-two"], source, availableSourceTokens: () => 550, generate });

    expect(result.authoredArtifact.kind).toBe("outline");
    if (result.authoredArtifact.kind === "outline") {
      expect(result.authoredArtifact.nodes.map(({ label, evidenceIds }) => [label, evidenceIds])).toEqual([
        ["论文", ["evidence-one"]],
        ["Δ = +x", ["evidence-two", "evidence-one"]],
        ["Attention", ["evidence-one"]],
        ["Δ = -x", ["evidence-one"]],
        ["attention", ["evidence-one"]]
      ]);
    }
  });

  test("honors cancellation before generation and while waiting without publishing or retrying", async () => {
    const before = new AbortController();
    before.abort();
    const generate = vi.fn(async () => generated(slides));
    await expect(runArtifactAuthoring({ ...input, generate, signal: before.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(generate).not.toHaveBeenCalled();
    const during = new AbortController();
    const running = vi.fn(async () => { during.abort(); return generated(slides); });
    await expect(runArtifactAuthoring({ ...input, generate: running, signal: during.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(running).toHaveBeenCalledTimes(1);
  });

  test("propagates transport errors without treating network failure as a formatting retry", async () => {
    const failure = new Error("测试连接中断");
    const generate = vi.fn().mockRejectedValue(failure);
    await expect(runArtifactAuthoring({ ...input, generate })).rejects.toBe(failure);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  test.each(["mindmap", "layered_graph"] as const)("repairs %s nodes without valid evidence", async artifactType => {
    const outline = { version: "liteasy.authored-artifact/v1", kind: "outline", title: "论文", nodes: [
      { id: "root", parentId: null, label: "模型采用注意力", evidenceIds: ["evidence-one"] }
    ] };
    const generate = vi.fn().mockResolvedValueOnce(generated({ ...outline, nodes: [{ ...outline.nodes[0], evidenceIds: [] }] })).mockResolvedValueOnce(generated(outline));
    expect((await runArtifactAuthoring({ ...input, artifactType, generate })).authoredArtifact).toEqual(outline);
    expect(generate.mock.calls[1][0].prompt).toContain("节点缺少原文证据");
  });

  test.each([
    "你是 Liteasy 学术工作台的论文思维导图编写者。根据当前选中的 1 篇论文生成 mindmap 产物。",
    "Provided proper attribution is provided, Google hereby grants permission to reproduce the tables and figures in this paper solely for use in journalistic or scholarly works.",
    "The dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder. The best performing models also connect the encoder and decoder through an attention mechanism.",
    "这是一段过长的节点".repeat(35)
  ])("repairs task instructions, copyright notices and long source text in graph labels", async label => {
    const outline = { version: "liteasy.authored-artifact/v1", kind: "outline", title: "论文", nodes: [
      { id: "root", parentId: null, label: "Transformer 采用注意力机制", evidenceIds: ["evidence-one"] }
    ] };
    const generate = vi.fn().mockResolvedValueOnce(generated({ ...outline, nodes: [{ ...outline.nodes[0], label }] })).mockResolvedValueOnce(generated(outline));
    const result = await runArtifactAuthoring({ ...input, source: label, artifactType: "mindmap", generate });
    expect(result.authoredArtifact).toEqual(outline);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls[1][0].prompt).toContain("上一次输出未通过校验");
  });

  test("returns a real outline when that artifact type was requested", async () => {
    const outline = { version: "liteasy.authored-artifact/v1", kind: "outline", title: "大纲", nodes: [
      { id: "root", parentId: null, label: "主要结论", evidenceIds: ["evidence-one"] }
    ] };
    const generate = vi.fn(async () => generated(outline));
    const result = await runArtifactAuthoring({ ...input, artifactType: "tree", generate });
    expect(result.authoredArtifact).toEqual(outline);
    expect(result.message).toBe("# 大纲\n\n- 主要结论");
  });
});
