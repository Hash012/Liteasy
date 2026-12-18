import { expect, test } from "vitest";
import { comparisonRequest, renderComparison } from "../app/features/artifacts/comparisonMatrix";
import { comparisonResult } from "../app/features/artifacts/comparisonResult";

const papers = [{ id: "a", title: "A | B" }, { id: "b", title: "C" }];
const evidence = papers.map(({ id, title }, index) => ({
  analysisRunId: "run", chunkId: id, id, page: index + 1, paperId: id, paperTitle: title,
  quote: `quote-${id}`, relevance: 1, retrievalReason: "query", summary: title, terms: []
}));
const rows = Array.from({ length: 6 }, () => [
  { text: "检索 | 记忆", sources: [1] }, { text: "注意力", sources: [2] }
]);

test("binds each comparison column to the selected paper and renders source pages locally", () => {
  const request = comparisonRequest("比较", papers, evidence);
  expect(request.outputFormat.strict).toBe(true);
  expect(request.prompt).toContain('"source":2,"page":2,"quote":"quote-b"');
  const result = renderComparison(JSON.stringify({ rows }), papers, evidence);
  expect(result).toContain("| 比较维度 | A \\| B | C |");
  expect(result).toContain("| 方法 | 检索 \\| 记忆（第 1 页） | 注意力（第 2 页） |");
  expect(result).toContain("不可直接比较之处");
});

test("rejects incomplete or misattributed comparison evidence", () => {
  for (const invalid of [rows.slice(1), rows.map(row => row.slice(1)), rows.map(row => [...row].reverse()),
    rows.map(row => [row[0], { text: "未知", sources: [] }])]) {
    expect(() => renderComparison(JSON.stringify({ rows: invalid }), papers, evidence)).toThrow(/未能验证/);
  }
});

test("allows an academic format label and a blank corner but rejects empty data and extra columns", () => {
  const answer = "| | A | B |\n|---|---|---|\n| 输出格式 | JSON | XML |";
  expect(comparisonResult(answer)).toBe(answer);
  expect(comparisonResult(answer.replace("JSON", "&nbsp;"))).toBeNull();
  expect(comparisonResult(answer.replaceAll("|\n", "| X |\n"))).toBeNull();
});
