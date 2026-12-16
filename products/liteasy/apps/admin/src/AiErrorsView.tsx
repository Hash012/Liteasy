import { AccountLabel, useAccountLabels } from "./AccountLabel";
import { useEffect, useState } from "react";
import {
  Button, Dropdown, Field, Input, Option, Spinner, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow
} from "@fluentui/react-components";
import { tracePattern, versionPattern } from "../../../packages/shared/aiDiagnostics.mjs";
import { AccountPicker } from "./AccountPicker";
import { AdminDisclosure } from "./AdminDisclosure";
import { AdminApiError, type AdminApiClient } from "./api";
import type { AiErrorDetails, AiErrorFilters, AiErrorQuery, AiErrorSummary, DirectoryAccount } from "./types";

const features = { assistant: "对话", thin_reading: "薄读", quick_ask: "速问", workspace_agent: "工作区 Agent", visualization: "可视化", research: "研究工作台", other: "其他或未标记" };
const capabilities = { paper_variables: "变量总览", thin_reading: "薄读", tree: "提纲", ppt: "PPT", mindmap: "思维导图", layered_graph: "关系图", comparison_table: "对比表" };
const modes = { cloud: "Liteasy 云端模型", direct: "自备 API", visualization: "可视化服务", chatgpt_plan: "ChatGPT 订阅", codex: "Codex 研究任务" };
const phases: Record<string, string> = { admission: "请求准入", connection: "连接", provider: "供应商调用", response: "响应解析", accounting: "用量结算", poll: "等待任务", download: "下载", render: "渲染", execution: "执行" };

function name(labels: Record<string, string>, value: string) {
  return labels[value] ?? value;
}

function time(value: string) {
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

function Picker({ label, value, entries, onChange }: {
  label: string; value: string; entries: Record<string, string>; onChange: (value: string) => void;
}) {
  return <Field label={label}><Dropdown value={value === "" ? "全部" : entries[value] ?? "全部"} selectedOptions={[value]}
    onOptionSelect={(_, data) => { if (data.optionValue !== undefined) onChange(data.optionValue); }}>
    <Option value="">全部</Option>
    {Object.entries(entries).map(([key, title]) => <Option key={key} value={key}>{title}</Option>)}
  </Dropdown></Field>;
}

function cell(value: string | number | null) {
  return value ?? "—";
}

function duration(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value < 0) return "—";
  if (value < 1_000) return `${Math.round(value)} 毫秒`;
  return `${(value / 1_000).toFixed(1)} 秒`;
}

function Trend({ rows, from, to }: { rows: AiErrorSummary["trend"]; from: string; to: string }) {
  const hour = 3_600_000;
  const first = Math.floor(Date.parse(from) / hour) * hour;
  const end = Date.parse(to);
  const counts = new Map(rows.map((row) => [Date.parse(row.hour), row.attempts]));
  const bin = ((end - first) > 48 * hour ? 24 : 1) * hour;
  const bins = [];
  for (let start = first; start < end; start += bin) {
    let count = 0;
    for (let current = start; current < Math.min(end, start + bin); current += hour) count += counts.get(current) ?? 0;
    bins.push({ start, count });
  }
  const max = Math.max(1, ...bins.map((item) => item.count));
  return <AdminDisclosure title={bin === hour ? "错误趋势（每小时）" : "错误趋势（每 24 小时）"} defaultOpen>
    <div className="ai-error-trend" role="list" aria-label="按时段统计的错误尝试数">
      {bins.map(({ start, count }) => {
        const label = `${time(new Date(start).toISOString())}，${count} 次`;
        return <div role="listitem" key={start} aria-label={label} title={label}>
          <span style={{ height: `${Math.max(2, count / max * 100)}%` }} />
        </div>;
      })}
    </div>
  </AdminDisclosure>;
}

export function AiErrorsView({ api, initial, onOpenAccount }: { api: AdminApiClient; initial: AiErrorFilters; onOpenAccount?: (subject: string) => void }) {
  const [preset, setPreset] = useState("1");
  const [draft, setDraft] = useState(initial);
  const [account, setAccount] = useState<DirectoryAccount>();
  const [range, setRange] = useState(() => makeQuery(initial, "1"));
  const [summary, setSummary] = useState<AiErrorSummary>();
  const [details, setDetails] = useState<AiErrorDetails>();
  const [detailFilter, setDetailFilter] = useState<Partial<AiErrorQuery>>();
  const [cursor, setCursor] = useState<string>();
  const [summaryError, setSummaryError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [detailRetry, setDetailRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [timeline, setTimeline] = useState(false);
  const labels = useAccountLabels(api, details?.items.map((row) => row.subjectId) ?? []);
  const detailRows = timeline ? details?.items.slice().reverse() : details?.items;
  const invalidTrace = Boolean(draft.traceId && !tracePattern.test(draft.traceId));
  const invalidVersion = Boolean(draft.version && !versionPattern.test(draft.version));

  useEffect(() => {
    const controller = new AbortController();
    setSummary(undefined);
    setSummaryError("");
    void api.aiErrorSummary(range, controller.signal).then((result) => {
      if (!controller.signal.aborted) setSummary(result);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setSummaryError(requestError(error));
    });
    return () => controller.abort();
  }, [api, range]);

  useEffect(() => {
    if (!detailFilter) return;
    const controller = new AbortController();
    setBusy(true);
    setDetailError("");
    void api.aiErrorDetails({ ...range, ...detailFilter, ...(cursor ? { cursor } : {}) }, controller.signal).then((result) => {
      if (!controller.signal.aborted) setDetails((previous) => ({
        items: cursor && previous ? [...previous.items, ...result.items] : result.items, next: result.next,
        providerSteps: result.providerSteps ?? (cursor ? previous?.providerSteps : undefined)
      }));
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setDetailError(requestError(error));
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [api, range, detailFilter, cursor, detailRetry]);

  function open(filter?: Partial<AiErrorQuery>, operationTimeline = false) {
    setDetails(undefined);
    setDetailError("");
    setCursor(undefined);
    setTimeline(operationTimeline);
    setBusy(Boolean(filter));
    setDetailFilter(filter);
  }

  return <div className="admin-view">
    <section className="admin-section">
      <h2>AI 错误</h2>
      <form className="admin-form" onSubmit={(event) => {
        event.preventDefault();
        if (invalidTrace || invalidVersion) return;
        setRange(makeQuery(draft, preset));
        open(draft.subjectId || draft.traceId ? {} : undefined);
      }}>
        <Picker label="时间范围" value={preset} entries={{ "1": "最近 24 小时", "7": "最近 7 天", "30": "最近 30 天" }} onChange={setPreset} />
        <Picker label="功能" value={draft.feature ?? ""} entries={features} onChange={(feature) => setDraft({ ...draft, feature, code: undefined, phase: undefined })} />
        <Picker label="任务能力" value={draft.capability ?? ""} entries={capabilities} onChange={(capability) => setDraft({ ...draft, capability })} />
        <Picker label="模型接入方式" value={draft.mode ?? ""} entries={modes} onChange={(mode) => setDraft({ ...draft, mode, code: undefined, phase: undefined })} />
        <Field label="客户端版本" hint="填写完整版本，如 0.1.64。" validationState={invalidVersion ? "error" : undefined}
          validationMessage={invalidVersion ? "请输入完整的客户端版本。" : undefined}>
          <Input maxLength={40} value={draft.version ?? ""} onChange={(_, data) => setDraft({ ...draft, version: data.value.trim() })} />
        </Field>
        <Field label="Trace ID" hint="粘贴完整的 trace_ 请求编号。" validationState={invalidTrace ? "error" : undefined}
          validationMessage={invalidTrace ? "请输入完整的 Trace ID。" : undefined}>
          <Input maxLength={42} value={draft.traceId ?? ""} onChange={(_, data) => setDraft({ ...draft, traceId: data.value.trim() })} />
        </Field>
        <AccountPicker api={api} selected={account} disabled={false} onSelect={(value) => {
          setAccount(value);
          setDraft({ ...draft, subjectId: value.subjectId });
        }} onClear={() => { setAccount(undefined); setDraft({ ...draft, subjectId: undefined }); }} />
        <div className="admin-inbox-actions">
          <Button appearance="primary" type="submit" disabled={invalidTrace || invalidVersion}>查询</Button>
          {(draft.code || draft.phase || draft.feature || draft.capability || draft.mode || draft.version || draft.traceId || draft.subjectId) && <Button type="button" onClick={() => {
            setDraft({}); setAccount(undefined); setPreset("1"); setRange(makeQuery({}, "1")); open();
          }}>清除筛选</Button>}
        </div>
      </form>
    </section>
    <section className="admin-section" aria-label="错误概览">
      <h2>错误概览</h2>
      {summaryError && <p role="alert">{summaryError}</p>}
      {!summary && !summaryError && <Spinner size="small" label="正在汇总 AI 错误" />}
      {summary && <>
        <dl className="admin-details">
          <div><dt>错误尝试</dt><dd>{summary.attempts}</dd></div>
          <div><dt>受影响账号</dt><dd>{summary.accounts}</dd></div>
          {summary.groups[0] && <div><dt>最常见原因</dt><dd>{summary.groups[0].reason}</dd></div>}
        </dl>
        {summary.taskStats && <AdminDisclosure title="任务运行统计" defaultOpen>
          {!summary.taskStats.length ? <p>统计覆盖不足：当前范围没有可确认的 v2 任务记录。</p> : <div className="admin-table-wrap">
            <Table aria-label="AI 任务运行统计">
              <TableHeader><TableRow>{["功能", "成功／失败", "取消／运行中", "成功率", "P50／P95 耗时", "已恢复／曾失败", "保存失败", "创作调用成功／总数"].map((label) => <TableHeaderCell key={label}>{label}</TableHeaderCell>)}</TableRow></TableHeader>
              <TableBody>{summary.taskStats.map((row) => {
                const terminal = row.succeeded + row.failed;
                return <TableRow key={row.capability}>
                  <TableCell>{name(capabilities, row.capability)}</TableCell>
                  <TableCell>{row.succeeded}／{row.failed}</TableCell>
                  <TableCell>{row.cancelled}／{row.running}</TableCell>
                  <TableCell>{terminal ? `${(row.succeeded / terminal * 100).toFixed(1)}%` : "—"}</TableCell>
                  <TableCell>{duration(row.p50Ms)}／{duration(row.p95Ms)}</TableCell>
                  <TableCell>{row.recovered ?? "—"}／{row.everFailed ?? "—"}</TableCell>
                  <TableCell>{row.saveFailures ?? "—"}</TableCell>
                  <TableCell>{row.calls ? `${row.successfulCalls}／${row.calls}` : "—"}</TableCell>
                </TableRow>;
              })}</TableBody>
            </Table>
          </div>}
        </AdminDisclosure>}
        {summary.attempts > 0 && <Trend rows={summary.trend} from={range.from} to={range.to} />}
      </>}
    </section>
    {summary && <section className="admin-section">
      <h2>错误组</h2>
      {!summary.groups.length ? <p>当前范围内无匹配的 AI 错误。</p> : <>
        <Button size="small" onClick={() => open({})}>查看全部明细</Button>
        <div className="admin-table-wrap"><Table aria-label="AI 错误组">
          <TableHeader><TableRow>{["归因", "功能／接入／阶段", "次数／账号", "首次与最近发生", "常见版本／路由"].map((label) => <TableHeaderCell key={label}>{label}</TableHeaderCell>)}</TableRow></TableHeader>
          <TableBody>{summary.groups.map(({ feature, mode, phase, code, reason, attempts, accounts, firstAt, lastAt, topRoute, topVersion }) =>
            <TableRow key={JSON.stringify([feature, mode, phase, code])}>
              <TableCell><Button appearance="subtle" size="small" onClick={() => open({ feature, mode, phase, code })}>{reason}</Button><br /><code>{code}</code></TableCell>
              <TableCell>{name(features, feature)}<br />{name(modes, mode)} · {name(phases, phase)}</TableCell>
              <TableCell>{attempts} 次<br />{accounts} 个账号</TableCell>
              <TableCell>{time(firstAt)}<br />{time(lastAt)}</TableCell>
              <TableCell>{cell(topVersion)}<br />{cell(topRoute)}</TableCell>
            </TableRow>)}</TableBody>
        </Table></div>
      </>}
    </section>}
    {detailFilter && <section className="admin-section">
      <h2>{timeline ? "操作时间线" : "单次明细"}</h2>
      {detailError && <p role="alert">{detailError} <Button onClick={() => setDetailRetry((count) => count + 1)}>重试</Button></p>}
      {busy && <Spinner size="small" label="正在读取错误明细" />}
      {details && !details.items.length && <p>当前筛选没有匹配的明细。</p>}
      {details && details.items.length > 0 && <>
        <div className="admin-table-wrap"><Table aria-label={timeline ? "AI 操作时间线" : "AI 错误明细"}>
          <TableHeader><TableRow>{["时间", "账号", "来源与阶段", "错误码／HTTP", "Trace ID", "版本／路由", "状态"].map((label) => <TableHeaderCell key={label}>{label}</TableHeaderCell>)}</TableRow></TableHeader>
          <TableBody>{detailRows?.map((row) => <TableRow key={row.id}>
            <TableCell>{time(row.occurredAt)}</TableCell>
            <TableCell><AccountLabel subject={row.subjectId} account={labels.accounts[row.subjectId] ?? (account?.subjectId === row.subjectId ? account : undefined)} onOpen={onOpenAccount} /></TableCell>
            <TableCell>{row.origin === "server" ? "服务端" : "桌面端"} · {name(features, row.feature)}<br />{name(modes, row.mode)} · {name(phases, row.phase)}</TableCell>
            <TableCell><code>{row.code}</code><br />{cell(row.httpStatus)}</TableCell>
            <TableCell><code>{cell(row.traceId)}</code></TableCell>
            <TableCell>{cell(row.version)}<br />{cell(row.route)}{row.model && <><br />{row.model}</>}</TableCell>
            <TableCell>{row.outcome ? name({ created: "已创建", started: "执行中", succeeded: "成功", failed: "失败", cancelled: "已取消", recovered: "已恢复" }, row.outcome) : row.recoveredAt ? `已恢复 · ${time(row.recoveredAt)}` : row.code === "partial_generation_failed" ? "部分失败" : "失败"}
              {row.taskStage && <><br />阶段：{name({ sources: "准备资料", generate: "生成", validate: "校验", save: "保存", complete: "完成", authoring: "结构化创作", repair: "格式修复" }, row.taskStage)}</>}
              {row.durationMs !== undefined && <><br />耗时 {duration(row.durationMs)}</>}
              {row.capability && <><br />功能：{name(capabilities, row.capability)}</>}
              {row.model && <><br />模型：{row.model}</>}
              {row.reason && <><br />原因：{row.reason}</>}
              <br /><Button size="small" appearance="subtle" onClick={() => void navigator.clipboard?.writeText(row.traceId ?? row.attemptId)}>{row.traceId ? "复制请求编号" : "复制尝试编号"}</Button>
              <br />
              {!timeline && <Button size="small" appearance="subtle" onClick={() => open({
                subjectId: row.subjectId, mode: row.mode, operationId: row.operationId, origin: row.origin,
                feature: undefined, phase: undefined, code: undefined, traceId: undefined, version: undefined
              }, true)}>查看操作</Button>}
            </TableCell>
          </TableRow>)}</TableBody>
        </Table></div>
        {details.next && <Button disabled={busy} onClick={() => setCursor(details.next ?? undefined)}>加载更多明细</Button>}
      </>}
      {Boolean(details?.providerSteps?.length) && <>
        <h3>可视化供应商调用</h3>
        <div className="admin-table-wrap"><Table aria-label="与任务关联的供应商调用">
          <TableHeader><TableRow>{["开始与结束", "调用", "路由 / 模型", "结果 / 耗时"].map((label) => <TableHeaderCell key={label}>{label}</TableHeaderCell>)}</TableRow></TableHeader>
          <TableBody>{details?.providerSteps?.map((step) => <TableRow key={step.id}>
            <TableCell>{time(step.startedAt)}<br />{step.finishedAt ? time(step.finishedAt) : "—"}</TableCell>
            <TableCell>{name({ structured_generation: "结构化生成", image_generation: "图像生成", validation: "验证" }, step.operation)}</TableCell>
            <TableCell>{step.route}<br />{step.model ?? "—"}</TableCell>
            <TableCell>{name({ started: "执行中", succeeded: "成功", failed: "失败", timed_out: "超时", cancelled: "已取消" }, step.state)}
              {step.code && <><br /><code>{step.code}</code></>}{step.durationMs != null && <><br />耗时 {duration(step.durationMs)}</>}
            </TableCell>
          </TableRow>)}</TableBody>
        </Table></div>
      </>}
    </section>}
  </div>;
}

function makeQuery(filter: AiErrorFilters, days: string): AiErrorQuery {
  if (!days) return { ...Object.fromEntries(Object.entries(filter).filter(([, value]) => Boolean(value))), from: "", to: "" };
  const to = Date.now();
  return { ...Object.fromEntries(Object.entries(filter).filter(([, value]) => Boolean(value))),
    from: new Date(to - Number(days) * 86_400_000).toISOString(), to: new Date(to).toISOString() };
}

function requestError(error: unknown) {
  const trace = error instanceof AdminApiError && error.traceId ? `（${error.traceId}）` : "";
  return `暂时无法读取 AI 错误，请重试。${trace}`;
}
