import { useEffect, useId, useState, type ReactNode } from "react";
import {
  Button, Dialog, DialogBody, DialogContent, DialogSurface, DialogTitle, DialogActions, Field, Input,
  Select, Spinner, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow
} from "@fluentui/react-components";
import type { AdminApiClient } from "./api";
import type { UsageAccount, UsageDay, UsageCapabilityStatistics } from "./types";

const number = new Intl.NumberFormat("zh-CN");
const compact = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });
const timestamp = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short"
});
const dateOnly = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "medium" });
const exact = (value?: number | null) => value == null ? "—" : number.format(value);
const dayLabel = (row: UsageDay) => row.partial ? `${row.day}（部分时段）` : row.day;

function useStatistics<T>(load: (signal: AbortSignal) => Promise<T>, requestKey: string, api: AdminApiClient, refresh: number) {
  const [state, setState] = useState<{ value?: T; failed?: boolean; key: string; api: AdminApiClient; refresh: number }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const update = (result: { value?: T; failed?: boolean }) => {
      if (!controller.signal.aborted) setState({ ...result, key: requestKey, api, refresh });
    };
    void Promise.resolve().then(() => load(controller.signal)).then(
      (value) => update({ value }), () => update({ failed: true })
    );
    return () => controller.abort();
    // The request key includes every parameter captured by load.
  }, [api, requestKey, refresh, retry]);
  return {
    ...(state?.key === requestKey && state.api === api && state.refresh === refresh ? state : {}),
    retry: () => { setState(undefined); setRetry((value) => value + 1); }
  };
}

function Result<T>({ state, children }: {
  state: { value?: T; failed?: boolean; retry: () => void };
  children: (data: T) => ReactNode;
}) {
  if (state.failed) return <div role="alert">暂时无法读取用量。 <Button onClick={state.retry}>重试</Button></div>;
  return state.value ? children(state.value) : <Spinner size="tiny" label="正在读取用量" />;
}

function Pager({ page, total, hasNext, label, onPage }: {
  page: number; total?: number; hasNext?: boolean; label: string; onPage: (page: number) => void;
}) {
  return <nav className="usage-controls" aria-label={label}>
    <Button size="small" disabled={page === 1} onClick={() => onPage(page - 1)}>上一页</Button>
    <span>第 {page} 页{total === undefined ? "" : ` / 共 ${Math.max(1, Math.ceil(total / 10))} 页`}</span>
    <Button size="small" disabled={!hasNext} onClick={() => onPage(page + 1)}>下一页</Button>
  </nav>;
}

function TrendPlot({ rows, selectedDay, onDay }: { rows: UsageDay[]; selectedDay?: string; onDay?: (day: string) => void }) {
  const fill = useId();
  const [inspected, setInspected] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const data = rows.filter((row) => row.available);
  const active = rows.find((row) => row.day === (inspected ?? selectedDay)) ?? data.at(-1);
  const maximum = Math.max(1, ...data.map((row) => row.totalTokens ?? 0));
  const magnitude = 10 ** Math.floor(Math.log10(maximum));
  const ceiling = Math.ceil(maximum / magnitude) * magnitude;
  const step = 100 / Math.max(1, rows.length - 1);
  const coordinates = data.map((row) => ({
    x: rows.indexOf(row) * step,
    y: 92 - (row.totalTokens ?? 0) / ceiling * 83
  }));
  const line = coordinates.map(({ x, y }, index) => `${index ? "L" : "M"} ${x} ${y}`).join(" ");
  const first = coordinates.at(0);
  const last = coordinates.at(-1);
  return <>
    <div className="usage-chart">
      <div className="usage-chart-scale" aria-hidden="true">{[ceiling, ceiling / 2, 0].map((tick) => <span key={tick}>{compact.format(tick)}</span>)}</div>
      <div className="usage-chart-body">
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs><linearGradient id={fill} x2="0" y2="1"><stop stopColor="var(--colorBrandBackground)" stopOpacity=".26" />
            <stop offset="100%" stopColor="var(--colorBrandBackground)" stopOpacity=".03" /></linearGradient></defs>
          {[9, 50.5, 92].map((y) => <path key={y} d={`M0 ${y} H100`} className="usage-grid" />)}
          {first && last && <path d={`${line} L ${last.x} 92 H ${first.x} Z`} fill={`url(#${fill})`} />}
          {line && <path d={line} className="usage-line" />}
        </svg>
        {rows.map((row, index) => {
          const coordinate = row.available ? coordinates[data.indexOf(row)] : undefined;
          const label = `${dayLabel(row)} · ${row.available ? `${exact(row.totalTokens)} Token` : "无数据"}`;
          return <button key={row.day} type="button" className="usage-point" title={label} aria-label={label}
            aria-pressed={onDay ? selectedDay === row.day : undefined}
            style={{ left: `${index * step}%`, width: `${Math.min(step, 15)}%`, "--point-y": `${coordinate?.y ?? 92}%` } as React.CSSProperties}
            onPointerEnter={() => setInspected(row.day)} onPointerLeave={() => setInspected(undefined)}
            onFocus={() => setInspected(row.day)} onBlur={() => setInspected(undefined)}
            onKeyDown={(event) => {
              const target = event.key === "ArrowLeft" ? event.currentTarget.previousElementSibling
                : event.key === "ArrowRight" ? event.currentTarget.nextElementSibling : null;
              if (target instanceof HTMLElement) { event.preventDefault(); target.focus(); }
            }}
            onClick={() => { setInspected(row.day); onDay?.(row.day); }}>
            {row.available && <span aria-hidden="true" className={active?.day === row.day ? "usage-dot active" : "usage-dot"} />}
          </button>;
        })}
      </div>
      <div className="usage-chart-dates" aria-hidden="true">
        <span>{rows.at(0)?.day}</span><span>{rows.at(-1)?.day}</span>
      </div>
    </div>
    <p aria-live="polite" className="usage-inspected">
      {active ? <>{dayLabel(active)} · <strong>{active.available ? `${exact(active.totalTokens)} Token` : "无数据"}</strong></> : "该时段无数据。"}
    </p>
    <Button size="small" appearance="subtle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? "收起趋势数据" : "查看趋势数据"}
    </Button>
    {expanded && <UsageTable label="趋势数据" headings={["北京时间", "总用量（Token）"]}>
      {rows.map((row) => <TableRow key={row.day}><TableCell>{dayLabel(row)}</TableCell>
        <TableCell>{row.available ? exact(row.totalTokens) : "无数据"}</TableCell></TableRow>)}
    </UsageTable>}
  </>;
}

function Trend({ api, refresh, subject, selectedDay, onDay }: {
  api: AdminApiClient; refresh: number; subject?: string; selectedDay?: string; onDay?: (day: string) => void;
}) {
  const [days, setDays] = useState(7);
  const state = useStatistics((signal) => api.usageTrend(days, subject, signal), `${days}:${subject ?? ""}`, api, refresh);
  return <>
    <div className="usage-controls" role="group" aria-label="趋势时间范围">
      {[7, 14, 30].map((range) => <Button key={range} size="small" appearance={days === range ? "primary" : "secondary"}
        aria-pressed={days === range} onClick={() => setDays(range)}>最近 {range} 天</Button>)}
    </div>
    <Result state={state}>{(data) => <>
      <TrendPlot rows={data.rows} selectedDay={selectedDay} onDay={onDay} />
      <p className="usage-meta">北京时间 · 统计起点 {timestamp.format(new Date(data.startedAt))} · 更新于 {timestamp.format(new Date(data.updatedAt))}
        {!data.meteringEnabled && " · 当前计量未开启"}</p>
    </>}</Result>
  </>;
}

function UsageTable({ label, headings, children }: { label: string; headings: string[]; children: ReactNode }) {
  return <div className="admin-table-wrap"><Table size="small" aria-label={label}>
    <TableHeader><TableRow>{headings.map((heading) => <TableHeaderCell key={heading}>{heading}</TableHeaderCell>)}</TableRow></TableHeader>
    <TableBody>{children}</TableBody>
  </Table></div>;
}

function Ranking({ api, refresh, today, day, onDay }: {
  api: AdminApiClient; refresh: number; today: string; day: string; onDay: (day: string) => void;
}) {
  const [paging, setPaging] = useState({ day, page: 1 });
  const page = paging.day === day ? paging.page : 1;
  const params = new URLSearchParams({ day, page: String(page) });
  const state = useStatistics((signal) => api.usageRanking(params, signal), String(params), api, refresh);
  return <section className="usage-panel"><h3>每日用户用量排行</h3>
    <Field label="排行日期（北京时间）"><Input type="date" max={today} value={day} onChange={(_, value) => {
      if (value.value && value.value <= today) { onDay(value.value); setPaging({ day: value.value, page: 1 }); }
    }} /></Field>
    <Result state={state}>{(data) => {
      const maximum = data.rows.at(0)?.totalTokens ?? 1;
      return <>
        {data.rows.length ? <ol className="usage-bars" start={(page - 1) * 10 + 1}>
          {data.rows.map((row) => <li key={row.subjectId} title={`${row.displayName} · ${exact(row.totalTokens)} Token`}>
            <span className="usage-bar-name">{row.displayName}</span>
            <span className="usage-bar-track" aria-hidden="true"><span style={{ width: `${row.totalTokens / maximum * 100}%` }} /></span>
            <span className="usage-bar-value">{exact(row.totalTokens)}</span>
          </li>)}
        </ol> : <p>{data.available ? "这一天没有已确认的用量。" : "这一天没有统计数据。"}</p>}
        <Pager page={page} hasNext={data.hasNext} label="用户排行分页" onPage={(next) => setPaging({ day, page: next })} />
      </>;
    }}</Result>
  </section>;
}

function DailyDetails({ api, refresh, today }: { api: AdminApiClient; refresh: number; today: string }) {
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState("newest");
  const [filter, setFilter] = useState({ from: "", to: "", minimumTokens: "", maximumTokens: "" });
  const [draft, setDraft] = useState(filter);
  const params = new URLSearchParams({ page: String(page), sort });
  for (const [key, value] of Object.entries(filter)) if (value) params.set(key, value);
  const state = useStatistics((signal) => api.usageDays(params, signal), String(params), api, refresh);
  const invalidRange = Boolean(draft.from && draft.to && draft.from > draft.to);
  const invalidTokens = [draft.minimumTokens, draft.maximumTokens].some((value) =>
    value !== "" && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) ||
    Boolean(draft.minimumTokens && draft.maximumTokens && Number(draft.minimumTokens) > Number(draft.maximumTokens));
  return <section className="usage-panel"><h3>每日明细</h3>
    <form className="usage-controls" onSubmit={(event) => {
      event.preventDefault();
      if (!invalidRange && !invalidTokens) { setFilter(draft); setPage(1); }
    }}>
      <Field label="开始日期"><Input type="date" max={today} value={draft.from} onChange={(_, value) => setDraft({ ...draft, from: value.value })} /></Field>
      <Field label="结束日期" validationState={invalidRange ? "error" : "none"} validationMessage={invalidRange ? "结束日期须晚于或等于开始日期。" : undefined}>
        <Input type="date" max={today} value={draft.to} onChange={(_, value) => setDraft({ ...draft, to: value.value })} />
      </Field>
      <Field label="最少总用量"><Input inputMode="numeric" value={draft.minimumTokens}
        onChange={(_, value) => setDraft({ ...draft, minimumTokens: value.value })} /></Field>
      <Field label="最多总用量" validationState={invalidTokens ? "error" : "none"}
        validationMessage={invalidTokens ? "请输入非负整数，最多用量须大于或等于最少用量。" : undefined}>
        <Input inputMode="numeric" value={draft.maximumTokens} onChange={(_, value) => setDraft({ ...draft, maximumTokens: value.value })} />
      </Field>
      <Button type="submit" disabled={invalidRange || invalidTokens}>应用筛选</Button>
      <Field label="每日明细排序"><Select value={sort} onChange={(_, value) => { setSort(value.value); setPage(1); }}>
        <option value="newest">日期从近到远</option><option value="oldest">日期从远到近</option>
        <option value="highest">总用量从高到低</option><option value="lowest">总用量从低到高</option>
      </Select></Field>
    </form>
    <Result state={state}>{(data) => <>
      <UsageTable label="每日明细" headings={["北京时间", "总用量（Token）", "输入", "输出", "输入中缓存命中"]}>
        {data.rows.map((row) => <TableRow key={row.day}><TableCell>{dayLabel(row)}</TableCell>
          <TableCell>{exact(row.totalTokens)}</TableCell><TableCell>{exact(row.inputTokens)}</TableCell>
          <TableCell>{exact(row.outputTokens)}</TableCell><TableCell>{exact(row.cachedTokens)}</TableCell></TableRow>)}
      </UsageTable>
      {!data.rows.length && <p>筛选范围内没有明细。</p>}
      <Pager page={page} total={data.total} hasNext={data.hasNext} label="每日明细分页" onPage={setPage} />
    </>}</Result>
  </section>;
}

function UserDetails({ api, refresh, today }: { api: AdminApiClient; refresh: number; today: string }) {
  const [page, setPage] = useState(1);
  const [day, setDay] = useState("");
  const [sort, setSort] = useState("highest");
  const [account, setAccount] = useState<UsageAccount>();
  const params = new URLSearchParams({ page: String(page), day: day || today, sort });
  const state = useStatistics((signal) => api.usageUsers(params, signal), String(params), api, refresh);
  return <section className="usage-panel"><h3>用户明细</h3>
    <div className="usage-controls">
      <Field label="明细用量日期（北京时间）"><Input type="date" max={today} value={day || today}
        onChange={(_, value) => { if (value.value && value.value <= today) { setDay(value.value); setPage(1); } }} /></Field>
      <Field label="用户明细排序"><Select value={sort} onChange={(_, value) => { setSort(value.value); setPage(1); }}>
        <option value="highest">累计用量从高到低</option><option value="lowest">累计用量从低到高</option>
        <option value="dailyHighest">当日用量从高到低</option><option value="dailyLowest">当日用量从低到高</option>
      </Select></Field>
    </div>
    <Result state={state}>{(data) => <>
      {data.directoryUpdatedAt ? <p className="usage-meta">账号同步于 {timestamp.format(new Date(data.directoryUpdatedAt))}</p>
        : <p role="status">账号快照尚未同步，可从概览刷新用户数量。</p>}
      <UsageTable label="用户明细" headings={["用户", "累计用量（Token）", "当日用量（Token）"]}>
        {data.rows.map((row) => <TableRow key={row.subjectId}>
          <TableCell><Button appearance="subtle" onClick={() => setAccount(row)}>{row.displayName}</Button></TableCell>
          <TableCell>{exact(row.totalTokens)}</TableCell><TableCell>{exact(row.dailyTokens)}</TableCell>
        </TableRow>)}
      </UsageTable>
      <Pager page={page} hasNext={data.hasNext} label="用户明细分页" onPage={setPage} />
    </>}</Result>
    <Dialog open={Boolean(account)} onOpenChange={(_, data) => { if (!data.open) setAccount(undefined); }}>
      <DialogSurface className="usage-trend-dialog"><DialogBody><DialogTitle>{account?.displayName} 的用量趋势</DialogTitle>
        <DialogContent>{account && <Trend api={api} subject={account.subjectId} refresh={refresh} />}</DialogContent>
        <DialogActions><Button onClick={() => setAccount(undefined)}>关闭</Button></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  </section>;
}

function Pending({ api, refresh }: { api: AdminApiClient; refresh: number }) {
  const [page, setPage] = useState(1);
  const state = useStatistics((signal) => api.usagePending(page, signal), String(page), api, refresh);
  return <Result state={state}>{(data) => <>
    {data.rows.length ? <UsageTable label="待确认请求" headings={["请求编号", "日期", "来源", "用户", "预留（Token）", "统计时段"]}>
      {data.rows.map((row) => <TableRow key={row.requestId}><TableCell>{row.requestId}</TableCell><TableCell>{row.day}</TableCell>
        <TableCell>{row.source === "chat" ? "对话" : "可视化"}</TableCell><TableCell>{row.subjectId ?? "—"}</TableCell>
        <TableCell>{exact(row.reservedTokens)}</TableCell><TableCell>{row.beforeStart ? "统计起点之前" : "当前统计期"}</TableCell></TableRow>)}
    </UsageTable> : <p>没有待确认的请求。</p>}
    <Pager page={page} hasNext={data.hasNext} label="待确认请求分页" onPage={setPage} />
  </>}</Result>;
}

const capabilityLabels: Record<string, string> = {
  paper_variables: "变量总览", tree: "提纲", ppt: "PPT", thin_reading: "薄读", mindmap: "思维导图",
  layered_graph: "分层关系图", comparison_table: "对比表", visualization: "图解", assistant: "AI 对话", quick_ask: "PDF 快捷问答",
  other: "其他", unknown_legacy: "历史/未知"
};

export function CapabilityUsage({ api, refresh, today }: { api: AdminApiClient; refresh: number; today: string }) {
  const [range, setRange] = useState("7");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [applied, setApplied] = useState<{ from: string; to: string }>(() => ({
    from: shiftDay(today, -6), to: today
  }));
  const key = `${applied.from}:${applied.to}`;
  const state = useStatistics((signal) => api.usageByCapability(applied.from, applied.to, signal), key, api, refresh);
  return <section className="usage-panel">
    <h3>功能用量</h3>
    <div className="usage-controls" role="group" aria-label="功能用量时间范围">
      <Select aria-label="预设日期范围" value={range} onChange={(_, data) => {
        setRange(data.value);
        if (data.value !== "custom") {
          const days = data.value === "2" ? 1 : Number(data.value);
          const to = data.value === "2" ? shiftDay(today, -1) : today;
          setApplied({ from: shiftDay(to, -(days - 1)), to });
        }
      }}>
        <option value="1">今天</option><option value="2">昨天</option><option value="7">近 7 天</option><option value="30">近 30 天</option><option value="custom">自定义</option>
      </Select>
      {range === "custom" && <form onSubmit={(event) => { event.preventDefault(); setApplied({ from: customFrom, to: customTo }); }}>
        <Field label="开始日期"><Input type="date" required value={customFrom} onChange={(_, data) => setCustomFrom(data.value)} /></Field>
        <Field label="结束日期"><Input type="date" required value={customTo} onChange={(_, data) => setCustomTo(data.value)} /></Field>
        <Button type="submit">查询</Button>
      </form>}
    </div>
    <Result state={state}>{(data: UsageCapabilityStatistics) => <>
      <p className="usage-meta">北京时间 {data.from} 至 {data.to}；统计起点 {data.availableFrom ? dateOnly.format(new Date(data.availableFrom)) : "—"}</p>
      <UsageTable label="功能用量" headings={["功能", "已提交请求", "已确认", "待确认", "Token", "平均 Token / 已确认请求"]}>
        {data.rows.map((row) => <TableRow key={row.capability}><TableCell>{capabilityLabels[row.capability] ?? row.capability}</TableCell>
          <TableCell>{exact(row.requests)}</TableCell><TableCell>{exact(row.confirmedRequests)}</TableCell><TableCell>{exact(row.pendingRequests)}</TableCell>
          <TableCell>{exact(row.totalTokens)}</TableCell><TableCell>{row.confirmedRequests ? exact(Math.round(row.totalTokens / row.confirmedRequests)) : "—"}</TableCell></TableRow>)}
      </UsageTable>
    </>}</Result>
  </section>;
}

function shiftDay(day: string, amount: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function CloudUsageStatistics({ api, refresh, today }: { api: AdminApiClient; refresh: number; today?: string }) {
  const [rankingDay, setRankingDay] = useState("");
  const [showPending, setShowPending] = useState(false);
  if (!today) return null;
  return <div className="usage-statistics">
    <section className="usage-panel"><h3>平台 Token 用量趋势</h3>
      <Trend api={api} refresh={refresh} selectedDay={rankingDay || today} onDay={setRankingDay} />
    </section>
    <Ranking api={api} refresh={refresh} today={today} day={rankingDay || today} onDay={setRankingDay} />
    <CapabilityUsage api={api} refresh={refresh} today={today} />
    <section className="usage-panel">
      <Button appearance="subtle" aria-expanded={showPending} onClick={() => setShowPending(!showPending)}>
        {showPending ? "收起待确认请求" : "查看待确认请求"}
      </Button>
      {showPending && <Pending api={api} refresh={refresh} />}
    </section>
    <DailyDetails api={api} refresh={refresh} today={today} />
    <UserDetails api={api} refresh={refresh} today={today} />
  </div>;
}
