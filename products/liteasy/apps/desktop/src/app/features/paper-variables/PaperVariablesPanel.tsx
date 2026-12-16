import { useMemo, useState } from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input } from "@fluentui/react-components";
import type { ArtifactTab, ArtifactTask } from "../artifacts/artifact.types";
import type { Paper } from "../workspace/workspace.types";
import type { RetrievalChunk } from "../retrieval/retrieval.types";
import katex from "katex";
import "katex/dist/katex.min.css";
import { prepareVariables } from "./variableAnalysis";

function VariableSymbol({ value }: { value: string }) {
  const formula = value.replace(/^(?:\$\$(.*?)\$\$|\$(.*?)\$|\\\((.*?)\\\)|\\\[(.*?)\\\])$/s, "$1$2$3$4").trim();
  if (/^[a-zA-Z]{2,}(?:[ -][a-zA-Z]+)*$/.test(formula)) return <span>{formula}</span>;
  return <span className="variable-formula" ref={node => {
    if (!node) return;
    try {
      katex.render(formula, node, { trust: false, maxSize: 5, maxExpand: 200, strict: "ignore" });
    } catch {
      node.textContent = formula;
    }
  }} />;
}

export type VariableAnalysisPort = {
  paper: Paper; chunks: RetrievalChunk[]; window?: string;
  tasks: ArtifactTask[]; catalog: ArtifactTab[];
  start(previous?: string): { taskIds: string[]; message: string };
  resume(id: string): Promise<unknown>;
  graph(context: string): { taskIds: string[]; message: string };
};

export function PaperVariablesPanel(props: { port?: VariableAnalysisPort; pageCount: number; currentPage: number;
  onLocate(page: number, symbol: string): void; onExplain?: (prompt: string, page: number, excerpt: string) => void }) {
  const { port } = props;
  const prepared = useMemo(() => prepareVariables((port?.chunks ?? []).filter(chunk => chunk.paperId === port?.paper.id), port?.window), [port?.chunks, port?.paper.id, port?.window]);
  const previous = port?.catalog.filter(entry => entry.type === "paper_variables" && entry.papers?.[0]?.id === port.paper.id && entry.variables)
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))[0];
  const result = previous?.variables?.revision === prepared.revision && previous.variables.contentHash === port?.paper.contentHash ? previous.variables : undefined;
  const task = port?.tasks.find(item => item.type === "paper_variables" && item.sourcePaperIds?.includes(port.paper.id));
  const running = task?.status === "running" || task?.status === "queued";
  const [confirm, setConfirm] = useState(!result && !running && task?.status !== "failed");
  const [query, setQuery] = useState("");
  const [currentOnly, setCurrentOnly] = useState(false);
  const [kind, setKind] = useState("全部");
  const [message, setMessage] = useState("");
  const evidence = new Map(result?.evidence.map(row => [row.id, row]));
  const items = result?.items.filter(item => (kind === "全部" || item.category === kind) &&
    (!currentOnly || item.evidenceIds.some(id => evidence.get(id)?.page === props.currentPage)) &&
    [item.name, item.symbol, item.definition, item.role].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <section aria-label="论文变量" className="paper-variables-panel">
    <header><strong>变量与符号</strong><Button size="small" disabled={running} onClick={() => setConfirm(true)}>{previous ? "重新解析" : "开始解析"}</Button></header>
    {previous && !result && <p>论文内容或解析版本已变化，请重新解析。</p>}
    <Dialog open={confirm} onOpenChange={(_, data) => setConfirm(data.open)}>
      <DialogSurface><DialogBody><DialogTitle>论文变量与符号解析</DialogTitle>
        <DialogContent>
          <p>{port?.paper.title} · 共 {props.pageCount} 页</p>
          <p>将可用的全文文本发送至云端，整理数学符号、实证变量、定义、单位和原文证据。可能消耗 AI 额度。</p>
          {prepared.groups.length ? <>
            <p>预计输入约 {prepared.tokens.toLocaleString()} tokens，输出预算最多 {(prepared.output * prepared.groups.length).toLocaleString()} tokens（不含重试）。实际消耗以结算为准。</p>
            <p>可用文本覆盖 {new Set(prepared.evidence.map(row => row.page)).size} 页，扫描页、图中公式及缺失文字可能遗漏。</p>
          </> : <p role="alert">没有可用正文，请先导入文献库并完成论文解析。</p>}
        </DialogContent>
        <DialogActions><Button onClick={() => setConfirm(false)}>取消</Button>
          <Button appearance="primary" disabled={!port || !prepared.groups.length || running} onClick={() => {
            if (!port) return;
            const receipt = port.start(previous?.artifactId);
            setMessage(receipt.taskIds.length ? "" : receipt.message);
            setConfirm(false);
          }}>确认解析</Button></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
    {running && <p role="status">{task.message} · {task.progress}%</p>}
    {(task?.status === "failed" || task?.status === "cancelled") && <p role="alert">{task.message}
      <Button onClick={() => void port?.resume(task.id).catch(error => setMessage(String(error)))}>{task.pendingResult ? "重试保存" : "继续解析（可能消耗额度）"}</Button></p>}
    {message && <p role="status">{message}</p>}
    {result && <>
      {!!result.diagnostics?.length && <details><summary>解析证据提示（{result.diagnostics.length}）</summary>{result.diagnostics.map((diagnostic, index) => <p key={index}>{diagnostic}</p>)}</details>}
      <Input aria-label="搜索变量和符号" placeholder="搜索变量、符号或定义" value={query} onChange={(_, data) => setQuery(data.value)} />
      <div>{["全部", "数学符号", "实证变量", "索引及其他"].map(value =>
        <Button key={value} size="small" appearance={value === kind ? "primary" : "subtle"} onClick={() => setKind(value)}>{value}</Button>)}</div>
      <Button size="small" aria-pressed={currentOnly} onClick={() => setCurrentOnly(!currentOnly)}>{currentOnly ? "显示全部页" : "筛选当前页"}</Button>
      {!items?.length && <p>{result.items.length ? "没有匹配的变量。" : "未找到有证据支持的变量。"}</p>}
      {!!items?.length && <table className="variable-table" aria-label="变量与符号">
        <thead><tr><th scope="col">符号</th><th scope="col">含义</th></tr></thead>
        <tbody>{items.map(item => {
          const sources = item.evidenceIds.map(id => evidence.get(id));
          const source = sources.find(row => row?.page === props.currentPage) ?? sources[0];
          return <tr key={item.id}>
            <th scope="row"><div className="variable-symbol"><VariableSymbol value={item.symbol} /></div></th>
            <td>
              <strong>{item.name || item.role}</strong>
              {item.unit && <span>（{item.unit}）</span>}
              {item.definition && item.definition !== item.name && <div>{item.definition}</div>}
              {source && <div className="variable-actions">
                <Button size="small" appearance="transparent" title="定位原文"
                  onClick={() => props.onLocate(source.page, item.symbol)}>第 {source.page} 页</Button>
                {props.onExplain && <Button size="small" appearance="transparent" title="进一步解释（可能消耗额度）"
                  onClick={() => props.onExplain?.("结合原文解释 " + item.symbol, source.page, source.text)}>解释</Button>}
              </div>}
            </td>
          </tr>;
        })}</tbody>
      </table>}
      {!!result.items.length && <Button onClick={() => {
        const receipt = port?.graph("根据以下已验证变量与原文证据生成关系图，只使用有依据的关系。\n" + JSON.stringify({ items: result.items, evidence: result.evidence.map(row => ({ id: row.id, page: row.page, excerpt: row.text.slice(0, 320) })) }));
        setMessage(receipt?.message ?? "");
      }}>生成关系图（可能消耗额度）</Button>}
    </>}
  </section>;
}
