import { VariableResultView } from "../app/features/paper-variables/VariableResultView";
import { createArtifactSourceMarkdown } from "../app/features/artifacts/artifactDocumentExport";
import type { ArtifactTab, ArtifactTask } from "../app/features/artifacts/artifact.types";
import { describe, expect, it, vi } from "vitest";
import { PaperVariablesPanel, type VariableAnalysisPort } from "../app/features/paper-variables/PaperVariablesPanel";
import { createSettingsStore } from "../app/features/settings/settings.store";
import { analyzeVariables, prepareVariables, parseVariables, mergeVariables, type VariablePart } from "../app/features/paper-variables/variableAnalysis";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";

const chunk = { paperId: "p", page: 3, snippet: "Let x be mass.", paperTitle: "Study", summary: "", tags: [] };
const item = { symbol: "x", role: "参数", name: "质量", category: "数学符号", definition: "物体质量", scope: "模型一", calculation: "", unit: "", evidenceIds: ["e1"], interpretationSource: "原文明示" };
const prepared = prepareVariables([chunk]);
const parsed = parseVariables({ variables: [item] }, prepared.evidence);

function show(saved = false, empty = false, variables = parsed) {
  const start = vi.fn(() => ({ taskIds: ["task"], message: "" }));
  const locate = vi.fn();
  const port = { paper: { id: "p", title: "Study" }, chunks: empty ? [] : [chunk], start, tasks: [],
    catalog: saved ? [{ type: "paper_variables", papers: [{ id: "p" }], variables: mergeVariables([variables], prepared) }] : []
  } as unknown as VariableAnalysisPort;
  render(<FluentProvider theme={webLightTheme}><PaperVariablesPanel port={port} pageCount={4} currentPage={3} onLocate={locate} /></FluentProvider>);
  return { start, locate };
}

const currentRevision = `${prepared.revision}/${prepared.segmentKey}`;
const variableCatalog = (variables = parsed): ArtifactTab[] => [{ artifactId: "variables", type: "paper_variables", title: "变量总览",
  papers: [{ id: "p", title: "Study" }], variables: mergeVariables([variables], prepared) }];
const recoverySnapshot = (revision = currentRevision) => ({
  papers: [{ id: "p", title: "Study" }], chunks: { p: [chunk] },
  options: { variableCheckpoint: { revision, parts: [] } }
}) as unknown as NonNullable<ArtifactTask["recovery"]>;

function variableTask(overrides: Partial<ArtifactTask> = {}): ArtifactTask {
  return {
    id: "task-1", type: "paper_variables", status: "failed", stage: "generating_answer",
    message: "Agent 分析失败：上游返回 secret-token", progress: 50, sourcePaperIds: ["p"],
    recovery: recoverySnapshot(),
    failure: { failedStage: "generating_answer", message: "上游返回 secret-token", occurredAt: "2026-12-17T00:00:00.000Z", recovery: [] },
    ...overrides
  } as ArtifactTask;
}

function renderPanel(overrides: Partial<VariableAnalysisPort> = {}) {
  const start = vi.fn(() => ({ taskIds: ["task"], message: "" }));
  const resume = vi.fn(async () => {});
  const graph = vi.fn(() => ({ taskIds: ["graph"], message: "" }));
  const locate = vi.fn();
  const port = { paper: { id: "p", title: "Study" }, chunks: [chunk], tasks: [], catalog: [], start, resume, graph,
    ...overrides } as unknown as VariableAnalysisPort;
  render(<FluentProvider theme={webLightTheme}><PaperVariablesPanel port={port} pageCount={4} currentPage={3} onLocate={locate} /></FluentProvider>);
  return { start, resume, graph, locate };
}

describe("paper variables", () => {
  it("renders saved bare equations and inline math while preserving prose and invalid TeX", () => {
    const result = mergeVariables([parsed], prepared);
    const calculation = String.raw`\sum_{k=1}^{K}w_k=1；w=z(M^{(\mathrm{ref})})^{\dagger}`;
    const item = { ...result.items[0], definition: "距离为 $x_i$。", calculation };
    const { container, rerender } = render(<VariableResultView result={{ ...result, items: [item] }} />);
    expect(Array.from(container.querySelectorAll("p annotation"), node => node.textContent))
      .toEqual(["x_i", ...calculation.split("；")]);
    expect(screen.getByText(/距离为/)).toBeVisible();
    rerender(<VariableResultView result={{ ...result, items: [{ ...item, calculation: "\\frac{" }] }} />);
    expect(screen.getByText("\\frac{")).toBeVisible();
  });

  it("links each saved variable to its own source page and keeps ambiguous papers read-only", () => {
    const onOpenEvidence = vi.fn();
    const result = mergeVariables([parsed], prepared);
    const { rerender } = render(<VariableResultView result={result} paperId="p" onOpenEvidence={onOpenEvidence} />);
    fireEvent.click(screen.getByRole("button", { name: "打开原文 x 第 3 页" }));
    expect(onOpenEvidence).toHaveBeenCalledWith({ evidenceId: "e1", page: 3, paperId: "p", quote: prepared.evidence[0].text });
    rerender(<VariableResultView result={result} onOpenEvidence={onOpenEvidence} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("第 3 页")).toBeVisible();
  });

  it("retains page evidence, removes duplicates and excludes references but retains appendices", () => {
    const source = prepareVariables([chunk, chunk, { ...chunk, page: 4, snippet: "References\nJournal 2024\nAppendix A\nA = 2" }]);
    expect(source.evidence).toHaveLength(2);
    expect(source.evidence[1].text).toBe("Appendix A\nA = 2");
    expect(source.tokens).toBeGreaterThan(0);
  });
  it.each(["A. Baselines", "A.\n\nBaselines"])("resumes variable extraction after appendix heading %s", heading => {
    const source = prepareVariables([
      { ...chunk, page: 10, snippet: "References\nA. Smith, 2024." },
      { ...chunk, page: 11, snippet: "A. Smith and B. Doe, 2023." },
      { ...chunk, page: 13, snippet: `LLMs with Episodic Memory Control\n${heading}\nK = 512` },
      { ...chunk, page: 16, snippet: "Width σ changes with z." }
    ]);
    expect(source.evidence.map(row => row.page)).toEqual([13, 16]);
    expect(source.evidence[0].text).toBe(`${heading}\nK = 512`);
  });
  it("bounds variable batches even with a large context and preserves every source page", () => {
    const chunks = Array.from({ length: 18 }, (_, i) => ({
      ...chunk, page: i + 1, snippet: `Section ${i + 1}: ${"式中变量及其意义。".repeat(180)}`
    }));
    const plan = prepareVariables(chunks, "128000");
    expect(plan.groups.length).toBeGreaterThan(1);
    expect(plan.groups.flat()).toEqual(plan.evidence);
    expect([...new Set(plan.evidence.map(row => row.page))]).toEqual(chunks.map(item => item.page));
  });
  it("rejects fabricated evidence and keeps homonyms in separate models", () => {
    expect(() => parseVariables({ variables: [item] }, [])).toThrow();
    expect(mergeVariables([parsed, parsed, [{ ...parsed[0], scope: "模型二" }]], prepared).items).toHaveLength(2);
  });
  it("preserves valid items and reports invalid evidence for individual items", () => {
    const diagnostics: string[] = [];
    const result = parseVariables({ variables: [item, { ...item, symbol: "y", evidenceIds: ["unknown"] }, { ...item, symbol: "z", evidenceIds: ["e1", "unknown"] }, { symbol: "bad" }] }, prepared.evidence, diagnostics);
    expect(result.map(entry => entry.symbol)).toEqual(["x", "z"]);
    expect(result[1].evidenceIds).toEqual(["e1"]);
    expect(diagnostics).toHaveLength(4);
  });
  it("exports stored definitions, scope and page evidence even when the old answer is incomplete", () => {
    const markdown = createArtifactSourceMarkdown({ artifactId: "variables", type: "paper_variables", title: "变量总览",
      variables: mergeVariables([parsed], prepared), answer: "过时的摘要" });
    for (const text of ["质量", "模型一", "原文明示", "第 3 页"]) expect(markdown).toContain(text);
    expect(markdown).not.toContain("过时的摘要");
    expect(markdown).not.toContain("e1");
  });
  it("never generates before explicit confirmation", () => {
    const { start } = show();
    fireEvent.click(screen.getByText("取消"));
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("开始解析"));
    fireEvent.click(screen.getByText("确认解析"));
    expect(start).toHaveBeenCalledTimes(1);
  });
  it("blocks generation for unavailable text", () => {
    const { start } = show(false, true);
    fireEvent.click(screen.getByText("确认解析"));
    expect(start).not.toHaveBeenCalled();
  });
  it("renders delimited conditional probabilities with a Greek subscript", () => {
    show(true, false, parseVariables({ variables: [{ ...item, symbol: String.raw`$p_{\eta}(z\mid x)$` }] }, prepared.evidence));
    const symbol = screen.getByRole("rowheader");
    expect(symbol.querySelector(".katex-html")?.textContent).toContain("η");
    expect(symbol.querySelector("msub")).toBeTruthy();
  });
  it("locates verified evidence and filters without a request", () => {
    const { start, locate } = show(true);
    const table = screen.getByRole("table", { name: "变量与符号" });
    expect(screen.getAllByRole("columnheader")).toHaveLength(2);
    expect(table.querySelector(".katex")).toBeTruthy();
    expect(table.textContent).toContain("质量");
    expect(table.textContent).not.toContain(chunk.snippet);
    fireEvent.click(screen.getByText("第 3 页"));
    expect(locate).toHaveBeenCalledWith(3, "x");
    fireEvent.click(screen.getByText("实证变量"));
    expect(screen.getByText("没有匹配的变量。")).toBeTruthy();
    expect(start).not.toHaveBeenCalled();
  });
  it("keeps narrow cards readable, exposes filter state, and preserves long formulas", () => {
    const longDefinition = "用于刻画跨段落外部记忆写入与知识更新的归一化注意力权重，并保留完整定义供用户核对原文。";
    const longFormula = String.raw`$\sum_{i=1}^{n}\alpha_i\frac{\exp(W_qx_i+b_q)}{\sum_{j=1}^{n}\exp(W_qx_j+b_q)}$`;
    renderPanel({ catalog: variableCatalog(parseVariables({ variables: [{ ...item, symbol: longFormula, definition: longDefinition }] }, prepared.evidence)) });
    const table = screen.getByRole("table", { name: "变量与符号" });
    const symbol = screen.getByRole("rowheader");
    expect(screen.getAllByRole("columnheader")).toHaveLength(2);
    expect(symbol.querySelector(".variable-symbol .katex-html")).toBeTruthy();
    expect(symbol.querySelector("annotation")?.textContent).toContain("W_qx_i");
    expect(table.querySelector(".variable-definition")?.textContent).toBe(longDefinition);
    expect(table.querySelector(".variable-actions")?.textContent).toContain("第 3 页");
    expect(screen.getByRole("group", { name: "变量分类" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "全部" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "数学符号" }));
    expect(screen.getByRole("button", { name: "数学符号" }).getAttribute("aria-pressed")).toBe("true");
  });
  it("shows a sanitized actionable failure and blocks duplicate retries while resuming", async () => {
    let rejectResume!: (error: Error) => void;
    const resume = vi.fn(() => new Promise<unknown>((_, reject) => { rejectResume = reject; }));
    const secret = "Bearer secret-token api_key=private-key https://internal.example/v1";
    renderPanel({ resume, tasks: [variableTask({ message: `Agent 分析失败：${secret}`,
      failure: { failedStage: "generating_answer", message: `云端已受理该分段，无法重复获取结果。${secret}`,
        occurredAt: "2026-12-17T00:00:00.000Z", recovery: ["检查后继续"], traceId: "trace_safe" } })] });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("云端已受理该分段");
    expect(alert.textContent).toContain("可能消耗额度");
    expect(alert.textContent).toContain("trace_safe");
    expect(alert.textContent).not.toMatch(/secret-token|private-key|internal\.example/);
    const retry = screen.getByRole("button", { name: "继续解析（可能消耗额度）" });
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalledWith("task-1");
    expect(screen.getByRole("button", { name: "正在继续解析…" }).hasAttribute("disabled")).toBe(true);
    await act(async () => { rejectResume(new Error("request failed at https://internal.example?token=secret-token")); });
    const message = screen.getByRole("alert").textContent;
    expect(message).toContain("未能继续此任务");
    expect(message).not.toMatch(/secret-token|internal\.example/);
    expect(screen.getByRole("button", { name: "继续解析（可能消耗额度）" }).hasAttribute("disabled")).toBe(false);
  });
  it("does not offer retry when a failed task has no recovery snapshot", () => {
    renderPanel({ tasks: [variableTask({ recovery: undefined,
      failure: { failedStage: "generating_answer", message: "上游返回 secret-upstream", occurredAt: "2026-12-17T00:00:00.000Z", recovery: [] } })] });
    expect(screen.queryByRole("button", { name: /继续解析|重试保存/ })).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("重新开始解析");
    expect(screen.getByRole("alert").textContent).not.toContain("secret-upstream");
    expect(screen.getByRole("button", { name: "开始解析" })).toBeTruthy();
  });
  it("does not offer retry when saved segment progress no longer matches current text", () => {
    renderPanel({ tasks: [variableTask({ recovery: recoverySnapshot("paper_variables/v1/stale/[1]"),
      failure: { failedStage: "generating_answer", message: "模型服务暂不可用", occurredAt: "2026-12-17T00:00:00.000Z", recovery: [] } })] });
    expect(screen.queryByRole("button", { name: /继续解析|重试保存/ })).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("正文或分段设置已变化");
    expect(screen.getByRole("alert").textContent).toContain("重新解析");
  });
  it("offers save-only retry for an already generated result", () => {
    renderPanel({ tasks: [variableTask({ stage: "saving_result",
      pendingResult: { scopeId: "scope-1" } as unknown as ArtifactTask["pendingResult"],
      failure: { failedStage: "saving_result", message: "磁盘空间不足 secret-write", occurredAt: "2026-12-17T00:00:00.000Z", recovery: ["重试保存已有结果"] } })] });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("无需重新生成");
    expect(alert.textContent).not.toContain("secret-write");
    expect(screen.queryByRole("button", { name: /继续解析/ })).toBeNull();
    expect(screen.getByRole("button", { name: "重试保存" })).toBeTruthy();
  });
  it("leaves cancelled recovery available without auto-opening confirmation", () => {
    renderPanel({ tasks: [variableTask({ status: "cancelled", stage: "cancelled", message: "用户已终止生成", failure: undefined })] });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("已完成的分段已保留");
    expect(screen.getByRole("button", { name: "继续解析（可能消耗额度）" })).toBeTruthy();
  });
});

it("reuses validated checkpoints and repairs a malformed segment only once", async () => {
  const chunks = Array.from({ length: 6 }, (_, index) => ({ ...chunk, page: index + 1, snippet: "质量".repeat(700) }));
  const settings = { ...createSettingsStore().getState(), "assistant.context_window": "4096" };
  const plan = prepareVariables(chunks, "4096");
  expect(plan.groups.length).toBeGreaterThan(1);
  const prompts: string[] = [];
  const keys: string[] = [];
  const checkpoint = vi.fn(async () => {});
  const run = () => analyzeVariables({ chunks, settings, parts: [[]], requestKey: "test", check: () => {}, checkpoint,
    transport: async request => {
      prompts.push(JSON.parse(request.body).prompt);
      keys.push(request.headers["X-Idempotency-Key"]);
      return { ok: true, status: 200, json: async () => ({ answer: prompts.length === 1 ? "invalid" : '{"variables":[]}' }) };
    }
  });
  await run();
  expect(prompts).toHaveLength(plan.groups.length);
  expect(prompts.every(prompt => !prompt.includes('"id":"e1"'))).toBe(true);
  expect(new Set(keys).size).toBe(keys.length);
  expect(checkpoint).toHaveBeenCalledTimes(plan.groups.length - 1);
  const firstKey = keys[0];
  await run();
  expect(keys[plan.groups.length]).toBe(firstKey);
});

const variableChunks = () => Array.from({ length: 6 }, (_, index) => ({ ...chunk, page: index + 1, snippet: "质量".repeat(700) }));
const variableSettings = () => ({ ...createSettingsStore().getState(), "assistant.context_window": "4096" });

it("rejects a saved checkpoint when the same-length body text changes without another request", async () => {
  const chunks = [{ ...chunk, snippet: "Let x be mass." }];
  const changed = [{ ...chunk, snippet: "Let y be mass." }];
  const before = prepareVariables(chunks, "4096");
  const after = prepareVariables(changed, "4096");
  expect(after.segmentKey).toBe(before.segmentKey);
  expect(after.revision).not.toBe(before.revision);
  const transport = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ answer: '{"variables":[]}' }) }));
  const checkpoint = vi.fn(async () => {});
  await expect(analyzeVariables({ chunks: changed, settings: variableSettings(), parts: [[]],
    revision: `${before.revision}/${before.segmentKey}`, requestKey: "same-length", check: () => {}, checkpoint, transport }))
    .rejects.toThrow("论文或分段预算已变化，请重新解析。");
  expect(transport).not.toHaveBeenCalled();
  expect(checkpoint).not.toHaveBeenCalled();
});

it("uses a different request key after the same-length body text changes", async () => {
  const keys: string[] = [];
  for (const snippet of ["Let x be mass.", "Let y be mass."]) {
    await analyzeVariables({ chunks: [{ ...chunk, snippet }], settings: variableSettings(), parts: [], requestKey: "same-key",
      check: () => {}, checkpoint: async () => {}, transport: async request => {
        keys.push(request.headers["X-Idempotency-Key"]);
        return { ok: true, status: 200, json: async () => ({ answer: '{"variables":[]}' }) };
      } });
  }
  expect(keys).toHaveLength(2);
  expect(keys[0]).not.toBe(keys[1]);
});

it("checkpoints each segment with its revision and skips every completed segment on resume", async () => {
  const chunks = variableChunks();
  const plan = prepareVariables(chunks, "4096");
  const segmentRevision = `${plan.revision}/${plan.segmentKey}`;
  const saved: { parts: VariablePart[]; revision: string; total: number; diagnostics: string[] }[] = [];
  const checkpoint = vi.fn(async (parts: VariablePart[], revision: string, total: number, diagnostics: string[]) => {
    saved.push({ parts, revision, total, diagnostics });
  });
  const transport = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ answer: '{"variables":[]}' }) }));

  await analyzeVariables({ chunks, settings: variableSettings(), parts: [], requestKey: "checkpoint", check: () => {}, checkpoint, transport });

  expect(transport).toHaveBeenCalledTimes(plan.groups.length);
  expect(saved).toHaveLength(plan.groups.length);
  expect(saved.map(entry => entry.parts.length)).toEqual(plan.groups.map((_, index) => index + 1));
  expect(saved.every(entry => entry.revision === segmentRevision && entry.total === plan.groups.length)).toBe(true);
  const last = saved.at(-1)!;
  transport.mockClear();
  checkpoint.mockClear();
  await analyzeVariables({ chunks, settings: variableSettings(), parts: last.parts, revision: last.revision, diagnostics: last.diagnostics,
    requestKey: "resume-complete", check: () => {}, checkpoint, transport });
  expect(transport).not.toHaveBeenCalled();
  expect(checkpoint).not.toHaveBeenCalled();
});

it("resumes a partial checkpoint without re-requesting completed segments", async () => {
  const chunks = variableChunks();
  const plan = prepareVariables(chunks, "4096");
  let requests = 0;
  const transport = vi.fn(async () => {
    requests += 1;
    if (requests === 3) throw new Error("网络中断");
    return { ok: true, status: 200, json: async () => ({ answer: '{"variables":[]}' }) };
  });
  const saved: VariablePart[][] = [];
  const checkpoint = vi.fn(async (parts: VariablePart[]) => { saved.push(parts); });

  await expect(analyzeVariables({ chunks, settings: variableSettings(), parts: [], requestKey: "first-attempt",
    check: () => {}, checkpoint, transport })).rejects.toThrow("网络中断");
  expect(saved).toHaveLength(2);
  expect(transport).toHaveBeenCalledTimes(3);
  transport.mockClear();
  checkpoint.mockClear();
  await analyzeVariables({ chunks, settings: variableSettings(), parts: saved.at(-1)!, revision: `${plan.revision}/${plan.segmentKey}`,
    requestKey: "new-attempt", check: () => {}, checkpoint, transport });
  expect(transport).toHaveBeenCalledTimes(plan.groups.length - 2);
  expect(checkpoint).toHaveBeenCalledTimes(plan.groups.length - 2);
});

it("drops a late segment reply after cancellation without checkpointing", async () => {
  const chunks = variableChunks();
  const controller = new AbortController();
  const checkpoint = vi.fn(async () => {});
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const transport = vi.fn(async () => {
    await pending;
    return { ok: true, status: 200, json: async () => ({ answer: '{"variables":[]}' }) };
  });
  const run = analyzeVariables({ chunks, settings: variableSettings(), parts: [[]], signal: controller.signal,
    requestKey: "late-cancel", check: () => {}, checkpoint, transport });
  await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
  controller.abort();
  release();
  await expect(run).rejects.toMatchObject({ name: "AbortError" });
  expect(transport).toHaveBeenCalledTimes(1);
  expect(checkpoint).not.toHaveBeenCalled();
});

it("stops when cancellation arrives while the final checkpoint is saving", async () => {
  const controller = new AbortController();
  const checkpoint = vi.fn(async () => { controller.abort(); });
  const transport = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ answer: '{"variables":[]}' }) }));
  await expect(analyzeVariables({ chunks: [chunk], settings: variableSettings(), parts: [], signal: controller.signal,
    requestKey: "cancel-checkpoint", check: () => {}, checkpoint, transport })).rejects.toMatchObject({ name: "AbortError" });
  expect(transport).toHaveBeenCalledTimes(1);
  expect(checkpoint).toHaveBeenCalledTimes(1);
});

it("stops after one failed repair instead of requesting the malformed segment again", async () => {
  const transport = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ answer: "invalid" }) }));
  const checkpoint = vi.fn(async () => {});
  await expect(analyzeVariables({ chunks: [chunk], settings: variableSettings(), parts: [], requestKey: "repair-once",
    check: () => {}, checkpoint, transport })).rejects.toThrow("变量解析返回的结构或原文证据无效，请重试。");
  expect(transport).toHaveBeenCalledTimes(2);
  expect(checkpoint).not.toHaveBeenCalled();
});

it("persists segment diagnostics in the checkpoint and reuses them without requests", async () => {
  const chunks = variableChunks();
  const plan = prepareVariables(chunks, "4096");
  const firstId = plan.groups[0][0].id;
  let requests = 0;
  const responses = [
    JSON.stringify({ variables: [{ ...item, evidenceIds: [firstId, "missing"] }] }),
    JSON.stringify({ variables: [{ ...item, evidenceIds: [firstId] }] })
  ];
  const transport = vi.fn(async () => ({
    ok: true, status: 200, json: async () => ({ answer: responses[requests++] ?? '{"variables":[]}' })
  }));
  const saved: { parts: VariablePart[]; revision: string; total: number; diagnostics: string[] }[] = [];
  const checkpoint = vi.fn(async (parts: VariablePart[], revision: string, total: number, diagnostics: string[]) => {
    saved.push({ parts, revision, total, diagnostics });
  });

  await analyzeVariables({ chunks, settings: variableSettings(), parts: [], requestKey: "diagnostics", check: () => {}, checkpoint, transport });

  expect(requests).toBe(plan.groups.length + 1);
  expect(saved[0].diagnostics).toEqual(["第 1 段：第 1 项包含未知证据引用，已移除。"]);
  expect(saved.at(-1)!.diagnostics).toContain("第 1 段：第 1 项包含未知证据引用，已移除。");
  const last = saved.at(-1)!;
  transport.mockClear();
  checkpoint.mockClear();
  const resumed = await analyzeVariables({ chunks, settings: variableSettings(), parts: last.parts, revision: last.revision,
    diagnostics: last.diagnostics, requestKey: "diagnostics-resume", check: () => {}, checkpoint, transport });
  expect(transport).not.toHaveBeenCalled();
  expect(resumed.diagnostics).toContain("第 1 段：第 1 项包含未知证据引用，已移除。");
});

it("reports a replayed segment request without repairing or checkpointing it", async () => {
  const transport = vi.fn(async () => ({ ok: false, status: 409,
    json: async () => ({ code: "model_request_replayed", traceId: "trace_replay" }) }));
  const checkpoint = vi.fn(async () => {});
  await expect(analyzeVariables({ chunks: [chunk], settings: variableSettings(), parts: [], requestKey: "replayed",
    check: () => {}, checkpoint, transport })).rejects.toMatchObject({
    code: "model_request_replayed", status: 409, traceId: "trace_replay",
    message: expect.stringContaining("云端已受理该分段")
  });
  expect(transport).toHaveBeenCalledTimes(1);
  expect(checkpoint).not.toHaveBeenCalled();
});


it("stops at a pending segment and resumes only unsaved segments after an explicit retry", async () => {
  const chunks = variableChunks();
  const plan = prepareVariables(chunks, "4096");
  const ok = { ok: true, status: 200, json: async () => ({ answer: '{"variables":[]}' }) };
  const transport = vi.fn().mockResolvedValueOnce(ok).mockResolvedValueOnce({ ok: false, status: 502,
    json: async () => ({ code: "model_usage_pending", traceId: "trace_pending" }) }).mockResolvedValue(ok);
  const checkpoint = vi.fn(async (_parts: VariablePart[], _revision: string) => {});
  const input = { chunks, settings: variableSettings(), parts: [], requestKey: "initial", check: () => {}, checkpoint, transport };
  await expect(analyzeVariables(input)).rejects.toMatchObject({ code: "model_usage_pending", traceId: "trace_pending",
    message: `变量第 2/${plan.groups.length} 段解析结果未知。` });
  expect(transport).toHaveBeenCalledTimes(2);
  expect(checkpoint).toHaveBeenCalledTimes(1);
  const [parts, revision] = checkpoint.mock.calls[0];
  transport.mockClear();
  await analyzeVariables({ ...input, parts, revision, requestKey: "explicit" });
  expect(transport).toHaveBeenCalledTimes(plan.groups.length - 1);
});

it("preserves valid rows but stops before the next segment if repair times out", async () => {
  const chunks = variableChunks();
  const plan = prepareVariables(chunks, "4096");
  const answer = JSON.stringify({ variables: [{ ...item, evidenceIds: [plan.groups[0][0].id, "missing"] }] });
  const transport = vi.fn().mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ answer }) })
    .mockResolvedValueOnce({ ok: false, status: 504, json: async () => ({ code: "model_provider_timeout", traceId: "trace_repair" }) });
  const checkpoint = vi.fn(async (_parts: VariablePart[]) => {});
  await expect(analyzeVariables({ chunks, settings: variableSettings(), parts: [], requestKey: "repair-timeout",
    check: () => {}, checkpoint, transport })).rejects.toMatchObject({ code: "model_provider_timeout", traceId: "trace_repair",
    message: `变量第 1/${plan.groups.length} 段修复结果未知。` });
  expect(transport).toHaveBeenCalledTimes(2);
  expect(checkpoint).toHaveBeenCalledTimes(1);
  expect(checkpoint.mock.calls[0][0][0][0].symbol).toBe("x");
});

it("stops billing further segments if persisting a checkpoint fails", async () => {
  const transport = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ answer: '{"variables":[]}' }) }));
  const checkpoint = vi.fn(async () => { throw new Error("disk full"); });
  await expect(analyzeVariables({ chunks: variableChunks(), settings: variableSettings(), parts: [], requestKey: "disk-full",
    check: () => {}, checkpoint, transport })).rejects.toThrow("disk full");
  expect(transport).toHaveBeenCalledTimes(1);
});
