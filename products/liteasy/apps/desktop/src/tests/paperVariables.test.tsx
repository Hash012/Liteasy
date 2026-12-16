import { describe, expect, it, vi } from "vitest";
import { PaperVariablesPanel, type VariableAnalysisPort } from "../app/features/paper-variables/PaperVariablesPanel";
import { createSettingsStore } from "../app/features/settings/settings.store";
import { analyzeVariables, prepareVariables, parseVariables, mergeVariables } from "../app/features/paper-variables/variableAnalysis";
import { render, screen, fireEvent } from "@testing-library/react";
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
describe("paper variables", () => {
  it("retains page evidence, removes duplicates and excludes references but retains appendices", () => {
    const source = prepareVariables([chunk, chunk, { ...chunk, page: 4, snippet: "References\nJournal 2024\nAppendix A\nA = 2" }]);
    expect(source.evidence).toHaveLength(2);
    expect(source.evidence[1].text).toBe("Appendix A\nA = 2");
    expect(source.tokens).toBeGreaterThan(0);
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
