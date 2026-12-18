import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input } from "@fluentui/react-components";
import type { ArtifactTab, ArtifactTask } from "../artifacts/artifact.types";
import { presentArtifactFailure } from "../artifacts/artifactFailurePresentation";
import type { Paper } from "../workspace/workspace.types";
import type { RetrievalChunk } from "../retrieval/retrieval.types";
import { VariableExplanation, VariableSymbol } from "./VariableSymbol";
import { prepareVariables } from "./variableAnalysis";

const variableKinds = ["全部", "数学符号", "实证变量", "索引及其他"] as const;

function resumeFailureView(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("结果属于原资料库")) {
    return { definitive: true, message: "该结果属于原资料库，请返回原资料库重试保存。" };
  }
  if (message.startsWith("此旧任务没有恢复快照")) {
    return { definitive: true, message: "此任务缺少可恢复的进度，请重新开始解析。" };
  }
  if (message.startsWith("没有可用正文")) {
    return { definitive: true, message: "没有可用正文，请准备论文全文后重新解析。" };
  }
  if (message.startsWith("论文或分段预算已变化") || message.startsWith("正文或分段设置已变化")) {
    return { definitive: true, message: "正文或分段设置已变化，旧进度无法继续。请重新解析。" };
  }
  if (message.startsWith("论文已变化")) {
    return { definitive: true, message: "论文内容已变化，旧进度无法继续。请重新解析。" };
  }
  if (message.startsWith("其他窗口正在解析")) {
    return { definitive: false, message: "其他窗口正在解析这篇论文的变量，请在原窗口查看进度。" };
  }
  return { definitive: false, message: "未能继续此任务，已有进度仍保留。请检查论文、模型设置和网络后重试。" };
}

export type VariableAnalysisPort = {
  paper: Paper; chunks: RetrievalChunk[]; window?: string;
  tasks: ArtifactTask[]; catalog: ArtifactTab[];
  prepare?(): Promise<void>;
  start(previous?: string): { taskIds: string[]; message: string };
  resume(id: string): Promise<unknown>;
  graph(context: string): { taskIds: string[]; message: string };
};

export function PaperVariablesPanel(props: { port?: VariableAnalysisPort; pageCount: number; currentPage: number;
  onLocate(page: number, symbol: string): void; onExplain?: (prompt: string, page: number, excerpt: string) => void }) {
  const { port } = props;
  const paperChunks = useMemo(() => (port?.chunks ?? []).filter(chunk => chunk.paperId === port?.paper.id), [port?.chunks, port?.paper.id]);
  const prepared = useMemo(() => prepareVariables(paperChunks, port?.window), [paperChunks, port?.window]);
  const previous = port?.catalog.filter(entry => entry.type === "paper_variables" && entry.papers?.[0]?.id === port.paper.id && entry.variables)
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))[0];
  const result = previous?.variables?.revision === prepared.revision && previous.variables.contentHash === port?.paper.contentHash ? previous.variables : undefined;
  const task = port?.tasks.find(item => item.type === "paper_variables" && item.sourcePaperIds?.includes(port.paper.id));
  const running = task?.status === "running" || task?.status === "queued";
  const terminalTask = task?.status === "failed" || task?.status === "cancelled";
  const pendingSave = Boolean(task?.pendingResult);
  const recovery = task?.recovery;
  const recoveryChunks = useMemo(() => {
    if (!recovery || paperChunks.length || !port?.paper.id) return [];
    return recovery.chunks[port.paper.id] ?? [];
  }, [paperChunks.length, port?.paper.id, recovery]);
  const resumePrepared = useMemo(
    () => recoveryChunks.length ? prepareVariables(recoveryChunks, port?.window) : prepared,
    [prepared, port?.window, recoveryChunks]
  );
  const checkpointRevision = recovery?.options?.variableCheckpoint?.revision;
  const checkpointStale = Boolean(checkpointRevision && checkpointRevision !== `${resumePrepared.revision}/${resumePrepared.segmentKey}`);
  const recoveryPaper = recovery?.papers.find(paper => paper.id === port?.paper.id);
  const rawFailure = task?.failure?.message ?? (task?.status === "failed" ? task.message : "");
  const waitingForOtherWindow = rawFailure.startsWith("其他窗口正在解析这篇论文的变量");
  const paperChanged = Boolean(!pendingSave && ((recoveryPaper?.contentHash && port?.paper.contentHash && recoveryPaper.contentHash !== port.paper.contentHash) || rawFailure.startsWith("论文已变化")));
  const staleProgress = !pendingSave && (checkpointStale || rawFailure.startsWith("论文或分段预算已变化") || rawFailure.startsWith("正文或分段设置已变化"));
  const invalidRecovery = !pendingSave && (rawFailure.startsWith("分段进度无效") || rawFailure.startsWith("此旧任务没有恢复快照") || rawFailure.startsWith("没有可用正文"));
  const hasRecovery = Boolean(recovery || task?.thinReadingBranchRecovery);
  const failureView = task?.status === "failed"
    ? presentArtifactFailure(task.failure ?? { failedStage: task.stage, message: task.message, occurredAt: "", recovery: [] })
    : undefined;
  const [confirm, setConfirm] = useState(!result && !running && task?.status !== "failed" && task?.status !== "cancelled");
  const [preparing, setPreparing] = useState(false);
  const [prepareMessage, setPrepareMessage] = useState("");
  const [query, setQuery] = useState("");
  const [currentOnly, setCurrentOnly] = useState(false);
  const [kind, setKind] = useState("全部");
  const [message, setMessage] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState("");
  const [retryUnavailable, setRetryUnavailable] = useState(false);
  const retryInFlight = useRef(false);
  const retryTaskId = useRef<string>();
  useEffect(() => {
    retryInFlight.current = false;
    retryTaskId.current = undefined;
    setRetrying(false);
    setRetryError("");
    setRetryUnavailable(false);
  }, [task?.id]);
  const canResume = terminalTask && !waitingForOtherWindow && !retryUnavailable &&
    (pendingSave || (hasRecovery && !staleProgress && !paperChanged && !invalidRecovery));
  let failureMessage = "";
  if (terminalTask && task) {
    if (retryError) failureMessage = retryError;
    else if (pendingSave) failureMessage = "结果已生成，保存未完成。重试保存已有结果，无需重新生成。";
    else if (task.status === "cancelled") {
      failureMessage = hasRecovery
        ? "解析已停止，已完成的分段已保留。继续解析只会补跑未保存的分段，可能消耗额度。"
        : "解析已停止，且没有可恢复的分段进度。请重新开始解析。";
    } else {
      failureMessage = failureView?.message ?? "变量解析未完成，请重新解析。";
      if (staleProgress) failureMessage = "正文或分段设置已变化，旧进度无法继续。请重新解析。";
      else if (paperChanged) failureMessage = "论文内容已变化，旧进度无法继续。请重新解析。";
      else if (invalidRecovery) failureMessage = "分段进度无效，无法继续。请重新解析。";
      else if (!hasRecovery && !waitingForOtherWindow) failureMessage += " 此任务无法继续，请重新开始解析。";
      else if (canResume && !pendingSave && !failureMessage.includes("可能消耗额度")) {
        failureMessage += " 继续解析将补跑未保存的分段，可能消耗额度。";
      }
    }
  }
  const retryLabel = pendingSave ? "重试保存" : "继续解析（可能消耗额度）";
  const retryingLabel = pendingSave ? "正在重试保存…" : "正在继续解析…";
  function resumeTask() {
    if (!port || !task || !canResume || retryInFlight.current) return;
    retryInFlight.current = true;
    retryTaskId.current = task.id;
    setRetrying(true);
    setRetryError("");
    setRetryUnavailable(false);
    setMessage("");
    const fail = (error: unknown) => {
      if (retryTaskId.current !== task.id) return;
      const view = resumeFailureView(error);
      setRetryError(view.message);
      if (view.definitive) setRetryUnavailable(true);
    };
    const settle = () => {
      if (retryTaskId.current !== task.id) return;
      retryInFlight.current = false;
      setRetrying(false);
    };
    let request: Promise<unknown>;
    try {
      request = Promise.resolve(port.resume(task.id));
    } catch (error) {
      fail(error);
      settle();
      return;
    }
    void request.catch(fail).finally(settle);
  }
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
          <p>将可用的全文文本发送给当前选择的模型服务，整理数学符号、实证变量、定义、单位和原文证据。可能消耗 AI 额度。</p>
          {prepared.groups.length ? <>
            <p>分 {prepared.groups.length} 段，预计输入约 {prepared.tokens.toLocaleString()} tokens，预计输出预算 {(prepared.output * prepared.groups.length).toLocaleString()} tokens（不含重试）。实际消耗以结算为准。</p>
            <p>可用文本覆盖 {new Set(prepared.evidence.map(row => row.page)).size} 页，扫描页、图中公式及缺失文字可能遗漏。</p>
          </> : <>
            <p role="alert">{prepareMessage || "没有可用正文，请先准备论文全文。"}</p>
            {port?.prepare && <Button disabled={preparing} onClick={async () => {
              setPreparing(true);
              setPrepareMessage("");
              try {
                await port.prepare?.();
                setPrepareMessage("未提取到可用正文，请检查 PDF 或先完成文字识别。");
              } catch {
                setPrepareMessage("全文准备失败，请检查论文文件后重试。");
              } finally {
                setPreparing(false);
              }
            }}>{preparing ? "正在准备全文…" : "准备论文全文"}</Button>}
          </>}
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
    {running && <p className="variable-panel-status" role="status">{task?.message} · {task?.progress ?? 0}%</p>}
    {terminalTask && task && <div className="variable-failure" role="alert" aria-busy={retrying || undefined}>
      <p>{failureMessage}</p>
      {failureView?.traceId ? <small>追踪编号：{failureView.traceId}</small> : null}
      {canResume ? <Button disabled={retrying} onClick={resumeTask}>{retrying ? retryingLabel : retryLabel}</Button> : null}
    </div>}
    {message && <p className="variable-panel-message" role="status">{message}</p>}
    {result && <>
      {!!result.diagnostics?.length && <details><summary>解析证据提示（{result.diagnostics.length}）</summary>{result.diagnostics.map((diagnostic, index) => <p key={index}>{diagnostic}</p>)}</details>}
      <Input className="variable-search" aria-label="搜索变量和符号" placeholder="搜索变量、符号或定义" value={query} onChange={(_, data) => setQuery(data.value)} />
      <div className="variable-filters" role="group" aria-label="变量分类">{variableKinds.map(value =>
        <Button key={value} size="small" appearance={value === kind ? "primary" : "subtle"} aria-pressed={value === kind} onClick={() => setKind(value)}>{value}</Button>)}</div>
      <Button className="variable-page-filter" size="small" aria-pressed={currentOnly} onClick={() => setCurrentOnly(!currentOnly)}>{currentOnly ? "显示全部页" : "筛选当前页"}</Button>
      {!items?.length && <p className="variable-empty-state">{result.items.length ? "没有匹配的变量。" : "未找到有证据支持的变量。"}</p>}
      {!!items?.length && <table role="table" className="variable-table" aria-label="变量与符号">
        <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">符号</th><th role="columnheader" scope="col">含义</th></tr></thead>
        <tbody role="rowgroup">{items.map(item => {
          const sources = item.evidenceIds.map(id => evidence.get(id));
          const source = sources.find(row => row?.page === props.currentPage) ?? sources[0];
          return <tr role="row" key={item.id}>
            <th role="rowheader" scope="row"><div className="variable-symbol"><VariableSymbol value={item.symbol} /></div></th>
            <td role="cell">
              <div className="variable-heading"><strong>{item.name || item.role}</strong>{item.unit && <span>（{item.unit}）</span>}</div>
              {item.definition && item.definition !== item.name && <div className="variable-definition"><VariableExplanation value={item.definition} /></div>}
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
      {!!result.items.length && <Button className="variable-graph-action" onClick={() => {
        const receipt = port?.graph("根据以下已验证变量与原文证据生成关系图，只使用有依据的关系。\n" + JSON.stringify({ items: result.items, evidence: result.evidence.map(row => ({ id: row.id, page: row.page, excerpt: row.text.slice(0, 320) })) }));
        setMessage(receipt?.message ?? "");
      }}>生成关系图（可能消耗额度）</Button>}
    </>}
  </section>;
}
