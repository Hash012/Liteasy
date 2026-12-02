import { useCallback, useState } from "react";
import { Button, Field, Input, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { AccountLabel, useAccountLabels } from "./AccountLabel";
import { AccountPicker } from "./AccountPicker";
import { AdminPageStatus } from "./AdminPage";
import type { AdminApiClient } from "./api";
import type { AuditQuery, DirectoryAccount, ForumAudit } from "./types";
import { useAdminPage } from "./useAdminPage";

export function AuditView({ api, forumTrace, onOpenAccount, visible }: {
  api: AdminApiClient; forumTrace: string; visible: boolean; onOpenAccount: (subject: string) => void;
}) {
  const [source, setSource] = useState(forumTrace ? "forum" : "liteasy");
  const [filters, setFilters] = useState<AuditQuery>({ traceId: forumTrace || undefined });
  const [account, setAccount] = useState<DirectoryAccount>();
  const load = useCallback(async (cursor: string | undefined, signal: AbortSignal) => {
    if (source === "forum") {
      return api.forumPage("audit", {
        cursor, subjectId: filters.actorId, traceId: filters.traceId, resourceId: filters.resourceId,
        from: filters.from, to: filters.to, status: filters.action
      }, signal);
    }
    const result = await api.audit({ ...filters, cursor, limit: 50 }, signal);
    return { items: result.events.map((event) => ({ ...event, id: event.auditId })), nextCursor: result.nextCursor };
  }, [api, filters, source]);
  const page = useAdminPage<Omit<ForumAudit, "annotationId" | "reason" | "resourceId"> & { reason: string | null; resourceId: string | null }>(load, visible);
  const labels = useAccountLabels(api, page.items.map((event) => event.actorId));
  return <section className="admin-view" hidden={!visible}>
    <TabList selectedValue={source} onTabSelect={(_, data) => {
      setSource(String(data.value)); setFilters((current) => ({ ...current, action: undefined }));
    }}><Tab value="liteasy">Liteasy</Tab><Tab value="forum">论坛</Tab></TabList>
    <div className="admin-section">
      <form className="admin-filter" key={source} onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const field = (name: string) => String(data.get(name) ?? "").trim() || undefined;
        const date = (name: string) => { const value = field(name); return value ? new Date(`${value}T00:00:00`).toISOString() : undefined; };
        setFilters({ actorId: account?.subjectId, action: field("action"), traceId: field("traceId"), resourceId: field("resourceId"), from: date("from"), to: date("to") });
      }}>
        <AccountPicker api={api} history selected={account} disabled={false} onSelect={setAccount} onClear={() => setAccount(undefined)} />
        <Field label="动作" hint={source === "forum" ? "withdraw、restore、accepted 或 rejected" : undefined}><Input name="action" /></Field>
        <Field label="资源 ID"><Input name="resourceId" /></Field>
        <Field label="Trace ID"><Input name="traceId" defaultValue={filters.traceId} /></Field>
        <Field label="开始日期"><Input name="from" type="date" /></Field>
        <Field label="结束日期（不含）"><Input name="to" type="date" /></Field>
        <Button type="submit" appearance="primary">筛选</Button>
      </form>
      <AdminPageStatus loading={page.loading} error={page.error} retry={page.refresh} updatedAt={page.updatedAt} empty={!page.items.length} />
      <div className="admin-table-wrap"><Table size="small" aria-label="审计事件">
        <TableHeader><TableRow>{["时间", "操作者", "动作", "资源", "原因", "Trace ID"].map((title) => <TableHeaderCell key={title}>{title}</TableHeaderCell>)}</TableRow></TableHeader>
        <TableBody>{page.items.map((event) => <TableRow key={event.id}>
          <TableCell>{new Date(event.occurredAt).toLocaleString("zh-CN")}</TableCell>
          <TableCell><AccountLabel subject={event.actorId} account={labels.accounts[event.actorId]} onOpen={onOpenAccount} /></TableCell>
          <TableCell>{event.action}</TableCell><TableCell>{event.resourceId ?? "—"}</TableCell>
          <TableCell>{event.reason ?? "—"}</TableCell><TableCell>{event.traceId}</TableCell>
        </TableRow>)}</TableBody>
      </Table></div>
      {page.next && <Button disabled={page.loading} onClick={page.nextPage}>下一页</Button>}
    </div>
  </section>;
}
