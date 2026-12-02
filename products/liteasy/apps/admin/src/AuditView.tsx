import { useEffect, useState } from "react";
import { Button, Field, Input, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { AccountLabel, useAccountLabels } from "./AccountLabel";
import { AccountPicker } from "./AccountPicker";
import { auditActions } from "./auditActions";
import { AdminPageStatus } from "./AdminPage";
import type { AdminApiClient } from "./api";
import type { AuditQuery, DirectoryAccount, ForumAudit } from "./types";

type AuditRow = Omit<ForumAudit, "annotationId" | "reason" | "resourceId"> & {
  reason: string | null; resourceId: string | null;
};

export function AuditView({ api, forumTrace, onOpenAccount, visible }: {
  api: AdminApiClient; forumTrace: string; visible: boolean; onOpenAccount: (subject: string) => void;
}) {
  const [source, setSource] = useState<keyof typeof auditActions>(forumTrace ? "forum" : "liteasy");
  const [filters, setFilters] = useState<AuditQuery>({ traceId: forumTrace || undefined });
  const [account, setAccount] = useState<DirectoryAccount>();
  const [requestedPage, setRequestedPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<{ items: AuditRow[]; page: number; totalPages: number; updatedAt: number }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError(undefined);
    const request = source === "forum" ? api.forumPage("audit", {
      page: requestedPage, subjectId: filters.actorId, traceId: filters.traceId, resourceId: filters.resourceId,
      from: filters.from, to: filters.to, status: filters.action
    }, signal) : api.audit({ ...filters, page: requestedPage, limit: 50 }, signal).then((result) => ({
      ...result, items: result.events.map((event) => ({ ...event, id: event.auditId }))
    }));
    void request.then(({ items, page, totalPages }) => {
      if (!signal.aborted) setData({ items, page: page ?? 1, totalPages: totalPages ?? 1, updatedAt: Date.now() });
    }).catch((failure: unknown) => {
      if (!signal.aborted) setError(failure);
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [api, filters, reload, requestedPage, source, visible]);
  const items = data?.items ?? [];
  const labels = useAccountLabels(api, items.map((event) => event.actorId));
  const actions = auditActions[source];
  function goToPage(page: number) {
    if (page === requestedPage) setReload((value) => value + 1);
    else setRequestedPage(page);
  }
  return <section className="admin-view" hidden={!visible}>
    <TabList selectedValue={source} onTabSelect={(_, data) => {
      if (data.value !== "liteasy" && data.value !== "forum") return;
      setData(undefined);
      setRequestedPage(1);
      setSource(data.value);
      setFilters((current) => ({ ...current, action: undefined }));
    }}><Tab value="liteasy">Liteasy</Tab><Tab value="forum">论坛</Tab></TabList>
    <div className="admin-section">
      <details className="admin-audit-legend">
        <summary>审计动作代码说明（{Object.keys(actions).length} 项）</summary>
        <ul>{Object.entries(actions).map(([code, label]) =>
          <li key={code}><code>{code}</code> · {label}</li>
        )}</ul>
      </details>
      <form className="admin-filter" key={source} onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const field = (name: string) => String(data.get(name) ?? "").trim() || undefined;
        const date = (name: string) => { const value = field(name); return value ? new Date(`${value}T00:00:00`).toISOString() : undefined; };
        setRequestedPage(1);
        setData(undefined);
        setFilters({ actorId: account?.subjectId, action: field("action"), traceId: field("traceId"), resourceId: field("resourceId"), from: date("from"), to: date("to") });
      }}>
        <AccountPicker api={api} history selected={account} disabled={false} onSelect={setAccount} onClear={() => setAccount(undefined)} />
        <Field label="动作代码"><Input name="action" list="admin-audit-action-codes" /></Field>
        <datalist id="admin-audit-action-codes">{Object.entries(actions).map(([code, label]) =>
          <option key={code} value={code} label={label} />
        )}</datalist>
        <Field label="资源 ID"><Input name="resourceId" /></Field>
        <Field label="Trace ID"><Input name="traceId" defaultValue={filters.traceId} /></Field>
        <Field label="开始日期"><Input name="from" type="date" /></Field>
        <Field label="结束日期（不含）"><Input name="to" type="date" /></Field>
        <Button type="submit" appearance="primary">筛选</Button>
      </form>
      <AdminPageStatus loading={loading} error={error} retry={() => setReload((value) => value + 1)} updatedAt={data?.updatedAt} empty={Boolean(data && !items.length)} />
      <div className="admin-table-wrap"><Table size="small" aria-label="审计事件">
        <TableHeader><TableRow>{["时间", "操作者", "动作", "资源", "原因", "Trace ID"].map((title) => <TableHeaderCell key={title}>{title}</TableHeaderCell>)}</TableRow></TableHeader>
        <TableBody>{items.map((event) => <TableRow key={event.id}>
          <TableCell>{new Date(event.occurredAt).toLocaleString("zh-CN")}</TableCell>
          <TableCell><AccountLabel subject={event.actorId} account={labels.accounts[event.actorId]} onOpen={onOpenAccount} /></TableCell>
          <TableCell>{Object.hasOwn(actions, event.action) && <div>{actions[event.action]}</div>}<code>{event.action}</code></TableCell><TableCell>{event.resourceId ?? "—"}</TableCell>
          <TableCell>{event.reason ?? "—"}</TableCell><TableCell>{event.traceId}</TableCell>
        </TableRow>)}</TableBody>
      </Table></div>
      {data && <div className="admin-audit-pagination" aria-label="审计分页">
        <span role="status">第 {data.page} 页 / 共 {data.totalPages} 页</span>
        <Button disabled={loading || data.page <= 1} onClick={() => goToPage(data.page - 1)}>上一页</Button>
        <Button disabled={loading || data.page >= data.totalPages} onClick={() => goToPage(data.page + 1)}>下一页</Button>
        {data.totalPages > 1 && <form className="admin-action-row" key={data.page} onSubmit={(event) => {
          event.preventDefault();
          const page = Number(new FormData(event.currentTarget).get("page"));
          if (Number.isSafeInteger(page) && page >= 1 && page <= data.totalPages) goToPage(page);
        }}>
          <Input aria-label="跳转页码" name="page" type="number" min={1} max={data.totalPages} step={1}
            required defaultValue={String(data.page)} disabled={loading} />
          <Button type="submit" disabled={loading}>跳转</Button>
        </form>}
      </div>}
    </div>
  </section>;
}
