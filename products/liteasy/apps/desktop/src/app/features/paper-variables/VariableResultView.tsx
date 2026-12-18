import { Button } from "@fluentui/react-components";
import type { VariableResult } from "./variableAnalysis";
import { VariableExplanation, VariableSymbol } from "./VariableSymbol";
import "./variableResultView.css";

export function VariableResultView({ result, paperId, onOpenEvidence }: {
  result: VariableResult;
  paperId?: string;
  onOpenEvidence?: (request: { evidenceId: string; page: number; paperId: string; quote: string }) => void;
}) {
  if (!result.items.length) return <p>未找到有证据支持的变量。</p>;
  const evidence = new Map(result.evidence.map(row => [row.id, row]));
  return <div className="variable-results">
    {result.items.map(item => {
      const pages = new Map<number, VariableResult["evidence"][number]>();
      for (const id of item.evidenceIds) {
        const row = evidence.get(id);
        if (row && !pages.has(row.page)) pages.set(row.page, row);
      }
      return <article key={item.id}>
        <h3><span className="variable-symbol"><VariableSymbol value={item.symbol} /></span>{item.name}</h3>
        <small>{[item.category, item.role, item.scope, item.unit, item.interpretationSource].filter(Boolean).join(" · ")}</small>
        <p><VariableExplanation value={item.definition || "原文未明确说明"} /></p>
        {item.calculation && <p>计算方式：<VariableExplanation value={item.calculation} /></p>}
        <div>{pages.size ? "原文：" : "来源页码未记录"}{Array.from(pages.values(), row => paperId && onOpenEvidence ? (
          <Button key={row.page} appearance="subtle" size="small" aria-label={`打开原文 ${item.symbol} 第 ${row.page} 页`}
            onClick={() => onOpenEvidence({ evidenceId: row.id, page: row.page, paperId, quote: row.text })}>第 {row.page} 页</Button>
        ) : <span key={row.page}>第 {row.page} 页 </span>)}</div>
      </article>;
    })}
  </div>;
}
