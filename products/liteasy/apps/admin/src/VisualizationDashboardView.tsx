import { AdminPageActions } from "./AdminPage";
import { useEffect, useMemo, useState } from "react";
import { Button, Field, Input, Spinner, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { AccountPicker } from "./AccountPicker";
import { AdminDisclosure } from "./AdminDisclosure";
import type { AdminApiClient } from "./api";
import { VisualizationGovernanceView } from "./VisualizationGovernanceView";
import type { DirectoryAccount, VisualizationDashboardAccountQuota, VisualizationDashboardArtifact, VisualizationDashboardData, VisualizationDashboardDay, VisualizationDashboardDetail, VisualizationDashboardRange, VisualizationDashboardSamples } from "./types";
import { VisualizationSamplePreview } from "./VisualizationSamplePreview";

type Pane = "overview" | "artifacts" | "usage" | "settings";
type Filters = { kind: "requests" | "calls" | "artifacts"; state?: string; day?: string; routeId?: string; operation?: string };

const counts = new Intl.NumberFormat("zh-CN");
const timestamp = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "medium" });
const countsKeys = ["succeeded", "failed", "cancelled", "omitted", "unfinished"] as const;
const labels: Record<string, string> = {
  succeeded: "成功", failed: "失败", cancelled: "已取消", omitted: "已省略", unfinished: "尚未完成",
  queued: "排队", running: "运行中", cancel_requested: "取消处理中", started: "调用中", timed_out: "超时",
  ready: "可用", degraded: "降级", pending_revalidation: "待重验", hidden: "已隐藏", missing: "未找到请求",
  closed: "正常", open: "熔断", half_open: "半开",
  structured_generation: "结构生成", image_generation: "图像生成", validation: "验证",
  function_plot: "函数图", semantic_graph: "语义图", pass: "通过", fail: "失败",
  hard: "硬性检查", soft: "提示性检查"
};
const reasonLabels: Record<string, string> = {
  provider_failed: "供应商调用失败", validation_failed: "产物验证失败", quota_exceeded: "额度不足",
  system_failure: "系统异常", internal_failure: "系统异常", source_access_revoked: "来源访问权限已撤回",
  visualization_provider_timeout: "供应商响应超时", provider_result_recovery_required: "供应商结果需恢复"
};
function reasonText(code: string | null) {
  if (!code) return "—";
  return reasonLabels[code] ? `${reasonLabels[code]}（${code}）` : code;
}
function display(value: string | null | undefined) { return value ? labels[value] ?? value : "—"; }
function formatDate(value: string) { return timestamp.format(new Date(value)); }
function calendarRange(days: number): VisualizationDashboardRange {
  const shanghaiNow = Date.now() + 8 * 3_600_000;
  return { from: new Date(shanghaiNow - (days - 1) * 86_400_000).toISOString().slice(0, 10),
    to: new Date(shanghaiNow).toISOString().slice(0, 10) };
}
function validRange(range: VisualizationDashboardRange) {
  if (!range.from || !range.to || range.to > calendarRange(1).to) return false;
  const difference = Date.parse(range.to) - Date.parse(range.from);
  return difference >= 0 && difference < 90 * 86_400_000;
}

function Trend({ days, onSelect }: { days: VisualizationDashboardDay[]; onSelect: (day: string, state?: string) => void }) {
  const maximum = Math.max(1, ...days.map((day) => day.total));
  return <section className="admin-section">
    <h2>每日生成结果</h2>
    {days.every((day) => day.total === 0) ? <p>此时间段没有生成请求。</p> : <div className="viz-trend">
      <div className="viz-legend">{countsKeys.map((key) => <span key={key}><i data-result={key} />{labels[key]}</span>)}</div>
      <div className="viz-columns" aria-label="按创建日期统计的生成结果">
        {days.map((day) => <div className="viz-day" key={day.day}>
          <div className="viz-stack">
            {countsKeys.map((state) => day[state] > 0 && <button type="button" key={state} data-result={state}
              title={`${day.day} ${labels[state]} ${day[state]} 条`}
              aria-label={`${day.day} ${labels[state]} ${day[state]} 条`}
              style={{ height: `${day[state] / maximum * 100}%` }}
              onClick={() => onSelect(day.day, state === "unfinished" ? undefined : state)} />)}
          </div>
          <button type="button" className="viz-date" title={`${day.day} · ${day.total} 条`}
            aria-label={`查看 ${day.day} 的 ${day.total} 条请求`} onClick={() => onSelect(day.day)}>{day.day.slice(5)}</button>
        </div>)}
      </div>
      <AdminDisclosure title="查看每日统计表"><div className="admin-table-wrap"><Table size="small">
        <TableHeader><TableRow>{["日期", ...countsKeys.map((state) => labels[state])].map((label) =>
          <TableHeaderCell key={label}>{label}</TableHeaderCell>)}</TableRow></TableHeader>
        <TableBody>{days.map((day) => <TableRow key={day.day}><TableCell>{day.day}</TableCell>
          {countsKeys.map((state) => <TableCell key={state}>{counts.format(day[state])}</TableCell>)}
        </TableRow>)}</TableBody>
      </Table></div></AdminDisclosure>
    </div>}
  </section>;
}

function Overview({ data, open }: { data: VisualizationDashboardData; open: (filters: Filters) => void }) {
  const total = data.days.reduce((sum, day) => sum + day.total, 0);
  const failed = data.days.reduce((sum, day) => sum + day.failed, 0);
  const succeeded = data.days.reduce((sum, day) => sum + day.succeeded, 0);
  const ended = succeeded + failed;
  return <>
    <section className="admin-section">
      <h2>生成概况</h2>
      <div className="admin-metrics">
        <div className="admin-metric"><span>生成请求</span><strong>{counts.format(total)}</strong>
          <Button appearance="subtle" className="admin-metric-action" onClick={() => open({ kind: "requests" })}>查看请求</Button></div>
        <div className="admin-metric"><span>成功率</span><strong>{ended ? new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 }).format(succeeded / ended) : "—"}</strong>
          <small>成功 {counts.format(succeeded)} / 成功及失败 {counts.format(ended)}</small></div>
        <div className="admin-metric"><span>失败请求</span><strong>{counts.format(failed)}</strong>
          <Button appearance="subtle" className="admin-metric-action" onClick={() => open({ kind: "requests", state: "failed" })}>查看失败明细</Button></div>
      </div>
      <p>当前队列 · 排队 {data.queue.queued} · 运行中 {data.queue.running} · 取消处理中 {data.queue.cancelRequested}</p>
    </section>
    <Trend days={data.days} onSelect={(day, state) => open({ kind: "requests", day, state })} />
    <section className="admin-section">
      <h2>供应商与路由健康</h2>
      {data.routes.length === 0 ? <p>暂无路由或供应商调用记录。</p> : <div className="admin-table-wrap"><Table size="small">
        <TableHeader><TableRow>{["路由", "模型", "操作", "调用", "失败", "超时", "P50 / P95", "当前状态"].map((label) =>
          <TableHeaderCell key={label}>{label}</TableHeaderCell>)}</TableRow></TableHeader>
        <TableBody>{data.routes.map((row) => <TableRow key={`${row.routeId}:${row.operation ?? ""}`}>
          <TableCell><Button appearance="subtle" onClick={() => open({ kind: "calls", routeId: row.routeId, operation: row.operation ?? undefined })}>{row.routeId}</Button></TableCell>
          <TableCell>{row.model ?? row.providerId ?? "—"}</TableCell><TableCell>{display(row.operation)}</TableCell>
          <TableCell>{row.total}</TableCell><TableCell>{row.failed}</TableCell><TableCell>{row.timedOut}</TableCell>
          <TableCell>{row.p95Ms === null ? "—" : `${row.p50Ms} / ${row.p95Ms} ms · ${row.samples} 次`}</TableCell>
          <TableCell>{row.enabled === false ? "已停用" : row.enabled === null ? "路由配置缺失" : display(row.circuit)}
            {row.enabled && row.circuitUntil && <small> · {formatDate(row.circuitUntil)}</small>}</TableCell>
        </TableRow>)}</TableBody>
      </Table></div>}
    </section>
  </>;
}

function Evidence({ artifact }: { artifact: VisualizationDashboardArtifact }) {
  return <div className="viz-evidence">
    <p>模态 {display(artifact.modality)} · {display(artifact.state)} · 产物验证 {display(artifact.outcome)} · 发布检查 {display(artifact.publicationOutcome)}</p>
    <p>产物 {artifact.artifactId} · 请求 {artifact.requestId ?? "—"} · Trace {artifact.traceId ?? "—"}</p>
    <p>来源 {artifact.sourceCount ?? "—"} · 修复 {artifact.repairCount ?? "—"} · 原因 {reasonText(artifact.reason)}</p>
    {artifact.checks.length > 0 && <ul>{artifact.checks.map((check, index) =>
      <li key={index}>{check.id ?? "—"} {check.version ?? ""} · {display(check.gate)} · {display(check.outcome)}
        {check.reason && <> · {reasonText(check.reason)}</>}</li>)}</ul>}
  </div>;
}

function Samples({ api }: { api: AdminApiClient }) {
  const [data, setData] = useState<VisualizationDashboardSamples>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void api.visualizationDashboardSamples(controller.signal).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [api, reload]);
  return <section className="admin-section">
    <h2>验收样例</h2>
    {failed ? <><p role="alert">验收样例暂不可用。</p><Button onClick={() => { setFailed(false); setReload((v) => v + 1); }}>重试样例</Button></>
      : !data ? <Spinner size="tiny" label="正在读取验收样例" />
        : !data.configured ? <p>当前环境尚未配置验收样例。</p>
          : <div className="admin-two-columns">{data.requests.map((request) => <article key={request.requestId}>
            <h3>验收请求 {request.requestId}</h3>
            <p>{display(request.state)}{request.updatedAt && <> · {formatDate(request.updatedAt)}</>}</p>
            {request.reason && <p>{reasonText(request.reason)}</p>}
            {!request.artifacts.length && <p>该请求暂无可预览产物。</p>}
            {request.artifacts.map((artifact) => <div key={artifact.artifactId}>
              <VisualizationSamplePreview artifact={artifact} />
              <Evidence artifact={artifact} />
            </div>)}
          </article>)}</div>}
  </section>;
}

function DetailList({ api, range, filters, onBack }: {
  api: AdminApiClient; range: VisualizationDashboardRange; filters: Filters; onBack: () => void;
}) {
  const [account, setAccount] = useState<DirectoryAccount>();
  const [cursor, setCursor] = useState<string>();
  const [traceInput, setTraceInput] = useState("");
  const [traceId, setTraceId] = useState("");
  const [reload, setReload] = useState(0);
  const [page, setPage] = useState<{ items: (VisualizationDashboardDetail | VisualizationDashboardArtifact)[]; next: string | null }>();
  const [failed, setFailed] = useState(false);
  const effective = filters.day ? { from: filters.day, to: filters.day } : range;

  useEffect(() => {
    const controller = new AbortController();
    setPage(undefined);
    setFailed(false);
    void api.visualizationDashboardDetails({
      from: effective.from, to: effective.to, kind: filters.kind,
      ...(filters.state ? { state: filters.state } : {}),
      ...(filters.routeId ? { routeId: filters.routeId } : {}),
      ...(filters.operation ? { operation: filters.operation } : {}),
      ...(traceId ? { traceId } : {}),
      ...(account ? { subjectId: account.subjectId } : {}), ...(cursor ? { cursor } : {})
    }, controller.signal).then((result) => {
      if (!controller.signal.aborted) setPage(result);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [api, effective.from, effective.to, filters, account, cursor, reload, traceId]);

  return <section className="admin-section">
    <h2>{filters.kind === "artifacts" ? "产物验证记录" : filters.kind === "calls" ? "供应商调用明细" : filters.state === "failed" ? "失败请求明细" : "生成请求明细"}</h2>
    <AdminPageActions><Button onClick={onBack}>返回汇总</Button></AdminPageActions>
    <p>{effective.from} 至 {effective.to}{filters.routeId && <> · {filters.routeId}</>}{filters.operation && <> · {display(filters.operation)}</>} {filters.state && <> · {display(filters.state)}</>}</p>
    <AccountPicker api={api} selected={account} disabled={false} onSelect={(value) => { setCursor(undefined); setAccount(value); }}
      onClear={() => { setCursor(undefined); setAccount(undefined); }} />
    {filters.kind === "requests" && <form className="admin-filter" onSubmit={(event) => {
      event.preventDefault();
      setCursor(undefined);
      setTraceId(traceInput.trim());
    }}>
      <Field label="Trace ID"><Input value={traceInput} maxLength={160} onChange={(_, { value }) => setTraceInput(value)} /></Field>
      <Button type="submit" disabled={Boolean(traceInput.trim() && !/^[A-Za-z0-9._:-]+$/.test(traceInput.trim()))}>按 Trace ID 查询</Button>
    </form>}
    {failed ? <><p role="alert">明细暂不可用。</p><Button onClick={() => setReload((v) => v + 1)}>重试明细</Button></>
      : !page ? <Spinner size="tiny" label="正在加载明细" />
        : page.items.length === 0 ? <p>此筛选条件下暂无记录。</p> : <>
          {page.items.map((item) => "artifactId" in item
            ? <AdminDisclosure key={`${item.artifactId}:${item.requestId}:${item.createdAt}`}
              title={`${formatDate(item.createdAt)} · ${display(item.modality)} · ${display(item.state)} · ${item.artifactId}`}>
              <Evidence artifact={item} />
            </AdminDisclosure>
            : <AdminDisclosure key={`${item.subjectId}:${item.id}`}
              title={`${formatDate(item.createdAt)} · ${display(item.state)} · ${reasonText(item.reason)} · ${item.id}`}>
              <p>Subject ID {item.subjectId}{item.traceId && <> · Trace {item.traceId}</>}
                {item.attempts !== undefined && <> · 尝试 {item.attempts} 次</>}</p>
              {item.operation && <p>{display(item.operation)} · {item.routeId} · 修订 {item.routeRevision}</p>}
              {item.completedAt && <p>结束于 {formatDate(item.completedAt)}</p>}
              {!!item.artifactIds?.length && <p>关联产物 {item.artifactIds.join("、")}</p>}
            </AdminDisclosure>)}
          <div className="admin-inbox-actions">
            {cursor && <Button onClick={() => setCursor(undefined)}>返回第一页</Button>}
            {page.next && <Button onClick={() => setCursor(page.next ?? undefined)}>下一页</Button>}
          </div>
        </>}
  </section>;
}

function AccountQuota({ api }: { api: AdminApiClient }) {
  const [account, setAccount] = useState<DirectoryAccount>();
  const [quota, setQuota] = useState<VisualizationDashboardAccountQuota | null>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!account) return;
    const controller = new AbortController();
    void api.visualizationDashboardAccountQuota(account.subjectId, controller.signal).then((result) => {
      if (!controller.signal.aborted) setQuota(result.quota);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [api, account, reload]);

  function selectAccount(next?: DirectoryAccount) {
    setQuota(undefined);
    setFailed(false);
    setAccount(next);
  }

  return <section className="admin-section">
    <h2>账号可视化额度</h2>
    <AccountPicker api={api} selected={account} disabled={false} onSelect={selectAccount} onClear={() => selectAccount()} />
    {account && (failed ? <><p role="alert">账号额度暂不可用。</p>
      <Button onClick={() => { setFailed(false); setReload((value) => value + 1); }}>重试账号额度</Button></>
      : quota === undefined ? <Spinner size="tiny" label="正在查询账号额度" />
        : quota === null ? <p>此账号尚未配置可视化额度策略。</p>
          : <><p>按账号策略时区 {quota.timezone} 计算，已占用量包括有效预留。</p>
            <dl className="admin-details">
              <div><dt>今日已占用 / 上限</dt><dd>{counts.format(quota.dailyUsed)} / {counts.format(quota.dailyLimit)}</dd></div>
              <div><dt>本月已占用 / 上限</dt><dd>{counts.format(quota.monthlyUsed)} / {counts.format(quota.monthlyLimit)}</dd></div>
              <div><dt>当前并发 / 上限</dt><dd>{quota.activeGroups} / {quota.maxConcurrency}</dd></div>
            </dl></>)}
  </section>;
}

export function VisualizationDashboardView({ api, principal, onOpenAiErrors, onOpenProviders }:
  Parameters<typeof VisualizationGovernanceView>[0] & { onOpenAiErrors?: () => void; onOpenProviders?: () => void }) {
  const [pane, setPane] = useState<Pane>("overview");
  const [range, setRange] = useState(() => calendarRange(7));
  const [dateInput, setDateInput] = useState(range);
  const [filters, setFilters] = useState<Filters>();
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<VisualizationDashboardData>();
  const [failed, setFailed] = useState(false);
  const authorized = Boolean(principal?.roles.includes("platform_admin"));
  const needDashboard = authorized && pane !== "settings";
  useEffect(() => {
    if (!needDashboard) return;
    const controller = new AbortController();
    setData(undefined);
    setFailed(false);
    void api.visualizationDashboard(range, controller.signal).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [api, needDashboard, range, reload]);
  const rangeError = useMemo(() => !validRange(dateInput), [dateInput]);
  function changeRange(value: VisualizationDashboardRange) {
    setDateInput(value);
    setRange({ ...value });
    setData(undefined);
    setFailed(false);
    setFilters(undefined);
  }

  if (!authorized) return <p role="status">可视化管理需要平台管理员权限。</p>;
  return <div className="admin-view">
    {(onOpenAiErrors || onOpenProviders) && <AdminPageActions>
      {onOpenAiErrors && <Button onClick={onOpenAiErrors}>查看可视化错误</Button>}
      {onOpenProviders && <Button onClick={onOpenProviders}>配置可视化模型</Button>}
    </AdminPageActions>}
    <TabList selectedValue={pane} onTabSelect={(_, option) => {
      setPane(option.value as Pane);
      setFilters(undefined);
    }}>
      <Tab value="overview">运行总览</Tab><Tab value="artifacts">产物与验证</Tab>
      <Tab value="usage">用量与成本</Tab><Tab value="settings">授权、额度与审计</Tab>
    </TabList>
    {pane === "settings" ? <VisualizationGovernanceView api={api} principal={principal} /> : <>
      <form className="admin-filter" onSubmit={(event) => { event.preventDefault(); if (!rangeError) changeRange(dateInput); }}>
        {[["今天", 1], ["最近 7 天", 7], ["最近 30 天", 30]].map(([label, days]) =>
          <Button key={days} type="button" onClick={() => changeRange(calendarRange(Number(days)))}>{label}</Button>)}
        <Field label="开始日期"><Input type="date" value={dateInput.from} max={calendarRange(1).to}
          onChange={(_, { value }) => setDateInput({ ...dateInput, from: value })} /></Field>
        <Field label="结束日期"><Input type="date" value={dateInput.to} max={calendarRange(1).to}
          onChange={(_, { value }) => setDateInput({ ...dateInput, to: value })} /></Field>
        <Button type="submit" disabled={rangeError}>应用日期</Button>
      </form>
      {rangeError && <p role="alert">请选择截至今天、最多 90 个自然日的有效范围。</p>}
      <div className="admin-inbox-actions"><span>北京时间 · {range.from} 至 {range.to}
        {data && <> · 截至 {formatDate(data.asOf)}</>}</span>
        <Button appearance="subtle" onClick={() => setReload((v) => v + 1)}>刷新统计</Button></div>
      {filters ? <DetailList api={api} range={range} filters={filters} onBack={() => setFilters(undefined)} /> : <>
        {failed ? <p role="alert">统计暂不可用，请刷新重试。</p> : !data ? <Spinner label="正在加载统计" /> : <>
          {pane === "overview" && <Overview data={data} open={setFilters} />}
          {pane === "artifacts" && <section className="admin-section">
            <h2>线上产物状态</h2>
            {data.artifacts.length ? <ul>{data.artifacts.map((row) => <li key={`${row.modality}:${row.state}`}>
              {display(row.modality)} · {display(row.state)} · {counts.format(row.total)}
            </li>)}</ul> : <p>此时间段没有产物记录。</p>}
            <div className="admin-inbox-actions">{["ready", "degraded", "pending_revalidation", "hidden"].map((state) =>
              <Button key={state} onClick={() => setFilters({ kind: "artifacts", state })}>{display(state)}记录</Button>)}
              <Button onClick={() => setFilters({ kind: "artifacts" })}>全部产物记录</Button></div>
          </section>}
          {pane === "usage" && <div className="admin-two-columns">
            <section className="admin-section"><h2>可视化额度</h2>
              <dl className="admin-details">
                <div><dt>期间已结算</dt><dd>{counts.format(BigInt(data.usage.settled))}</dd></div>
                <div><dt>当前有效预留</dt><dd>{counts.format(BigInt(data.usage.reserved))}</dd></div>
                <div><dt>期间回滚和过期释放</dt><dd>{counts.format(BigInt(data.usage.released))}</dd></div>
                <div><dt>期间缓存复用</dt><dd>{counts.format(data.usage.cacheReuse)} 次</dd></div>
              </dl></section>
            <section className="admin-section"><h2>供应商已记录成本</h2>
              <p>{counts.format(data.coverage.recorded)} / {counts.format(data.coverage.total)} 次调用有成本记录</p>
              {data.costs.length ? <ul>{data.costs.map(({ currency, amount }) => <li key={currency}>{currency} {amount}</li>)}</ul>
                : <p>此时间段没有成本记录。</p>}
            </section>
          </div>}
        </>}
        {pane === "artifacts" && <Samples api={api} />}
        {pane === "usage" && <AccountQuota api={api} />}
      </>}
    </>}
  </div>;
}
