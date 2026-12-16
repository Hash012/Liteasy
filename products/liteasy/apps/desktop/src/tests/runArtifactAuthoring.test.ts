import { describe, expect, test, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { runArtifactAuthoring } from "../app/features/artifact-workflow/runArtifactAuthoring";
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

  test("rejects a merged outline that exceeds the global node limit", async () => {
    const options = { ...input, artifactType: "tree" as const, source: "甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁甲乙丙丁", availableSourceTokens: () => 530 };
    const generate = vi.fn(async (request) => {
      const index = Number(request.prompt.match(/第 (\d+)\//)?.[1] ?? 1);
      return generated({ version: "liteasy.authored-artifact/v1", kind: "outline", title: "分段大纲", nodes: [
        { id: `root-${index}`, parentId: null, label: "章节", evidenceIds: [] },
        ...Array.from({ length: 600 }, (_, child) => ({ id: `node-${index}-${child}`, parentId: `root-${index}`, label: "节点", evidenceIds: [] }))
      ] });
    });
    await expect(runArtifactAuthoring({ ...options, generate })).rejects.toThrow("超过 1200 个大纲节点");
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
