import { useCallback, useEffect, useRef, useState } from "react";
import {
  Badge, Button, Field, Input, MessageBar, MessageBarBody, Tab, TabList,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow
} from "@fluentui/react-components";
import { AccountPicker } from "./AccountPicker";
import { AccountLabel, useAccountLabels } from "./AccountLabel";
import { AdminActionDialog } from "./AdminActionDialog";
import { AdminPageStatus } from "./AdminPage";
import { AdminApiError, type AdminApiClient } from "./api";
import { useAdminPage } from "./useAdminPage";
import type { DirectoryAccount, ForumAnnotation, ForumQuery, ForumTagAppeal } from "./types";

type Kind = "appeals" | "annotations";
type Row = ForumAnnotation | ForumTagAppeal;
type Action = "withdraw" | "restore" | "delete" | "accepted" | "rejected";
const statusLabels: Record<string, string> = {
  active: "有效", withdrawn: "已撤回", pending: "待处理", accepted: "已移除标签", rejected: "已维持标签"
};
const actionLabels: Record<Action, string> = {
  withdraw: "撤回批注", restore: "恢复批注", delete: "永久删除批注", accepted: "移除标签", rejected: "维持标签"
};
const actions = Object.keys(actionLabels);
const rowId = (row: Row) => "appealId" in row ? row.appealId : row.id;
const draftKey = "liteasy.admin.forum-action";

export function clearForumDraft() {
  sessionStorage.removeItem(draftKey);
}

function resumeDraft(actor: string) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(draftKey) ?? "null");
    if (draft?.actor === actor && draft.expires > Date.now() &&
        ["annotations", "appeals"].includes(draft.kind) && actions.includes(draft.action) &&
        typeof draft.id === "string" && typeof draft.reason === "string") {
      return draft as { kind: Kind; id: string; action: Action; reason: string; version: string | null };
    }
  } catch { /* An expired or invalid draft cannot be submitted. */ }
  return null;
}

function version(row: Row) {
  return "appealId" in row ? row.reviewVersion ?? null : row.updatedAt;
}

function canAct(row: Row, action: Action) {
  if ("appealId" in row) return Boolean(row.reviewVersion) && row.detailsAvailable !== false && row.status === "pending" && ["accepted", "rejected"].includes(action);
  return row.withdrawnAt ? action === "restore" || action === "delete" : action === "withdraw";
}

export function ForumView({ api, actor, visible, refreshKey, filterSubject, onOpenAccount, onOpenAudit, onReauthenticate }: {
  api: AdminApiClient; actor: string; visible: boolean; refreshKey: number; filterSubject?: string;
  onOpenAccount: (subject: string) => void; onOpenAudit: (trace: string) => void; onReauthenticate: () => Promise<void>;
}) {
  const [kind, setKind] = useState<Kind>(() => resumeDraft(actor)?.kind ?? "appeals");
  const request = useRef<AbortController>();
  const [detail, setDetail] = useState<Row>();
  const [detailError, setDetailError] = useState<unknown>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [pending, setPending] = useState<{ action: Action; row: Row }>();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ traceId?: string; action: Action }>();
  const [reload, setReload] = useState(0);
  const origin = useRef<HTMLElement>();
  const mfa = error instanceof AdminApiError && [401, 403].includes(error.status) &&
    (error.status === 401 || ["mfa_required", "fresh_authentication_required"].includes(error.code));

  const inspect = useCallback(async (type: Kind, id: string) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setDetailLoading(true);
    setDetailError(undefined);
    setDetail(undefined);
    try {
      const { items: [row] } = await api.forumPage(type, { id }, controller.signal);
      if (controller.signal.aborted) return;
      if (!row) throw new AdminApiError(404, { message: "此记录已无法查看。" });
      setDetail(row);
      return row;
    } catch (failure) {
      if (!controller.signal.aborted) setDetailError(failure);
    } finally {
      if (!controller.signal.aborted) setDetailLoading(false);
    }
  }, [api]);

  useEffect(() => {
    const draft = resumeDraft(actor);
    if (draft) {
      clearForumDraft();
      void inspect(draft.kind, draft.id).then((row) => {
        if (!row || !canAct(row, draft.action)) return;
        setReason(draft.reason);
        if (version(row) === draft.version) setPending({ action: draft.action, row });
        else setDetailError(new AdminApiError(409, { message: "治理记录已变化。" }));
      });
    }
    return () => request.current?.abort();
  }, [actor, inspect]);

  function closeDetail() {
    request.current?.abort();
    setDetail(undefined);
    setDetailError(undefined);
    setDetailLoading(false);
    origin.current?.focus();
  }

  async function confirm(value: string) {
    if (!pending || busy) return;
    const { action, row } = pending;
    setBusy(true);
    setError(undefined);
    try {
      const response = "appealId" in row
        ? await api.resolveForumTagAppeal({ appealId: row.appealId, decision: action as "accepted" | "rejected", expectedVersion: row.reviewVersion!, reason: value })
        : action === "delete" ? await api.deleteForumAnnotation({ annotationId: row.id, expectedUpdatedAt: row.updatedAt, reason: value })
          : await api.moderateForumAnnotation({ annotationId: row.id, action: action as "withdraw" | "restore", expectedUpdatedAt: row.updatedAt, reason: value });
      setResult({ ...response, action });
      setPending(undefined);
      setReload((value) => value + 1);
      if (action === "delete") closeDetail();
      else await inspect(kind, rowId(row));
    } catch (failure) {
      setError(failure);
    } finally { setBusy(false); }
  }

  const labels = useAccountLabels(api, detail ? ["appealId" in detail ? detail.authorId ?? "" : detail.authorId,
    "appealId" in detail ? detail.submittedBy : ""] : []);
  return <section className="admin-view" hidden={!visible}>
    <TabList selectedValue={kind} onTabSelect={(_, data) => {
      closeDetail(); setResult(undefined); setKind(data.value as Kind);
    }}>
      <Tab value="appeals">平台标签申诉</Tab>
      <Tab value="annotations">公开批注</Tab>
    </TabList>
    {result && <MessageBar intent="success"><MessageBarBody>{result.action === "delete" ? "批注已永久删除。" : "治理记录已更新。"}{" "}
      {result.traceId && <Button size="small" onClick={() => onOpenAudit(result.traceId!)}>查看审计</Button>}
    </MessageBarBody></MessageBar>}
    <div className={detail || detailLoading || detailError ? "admin-forum-split" : ""}>
      {(["appeals", "annotations"] as const).map((tab) => (
        <ForumList key={tab} kind={tab} api={api} filterSubject={filterSubject} enabled={visible && kind === tab} refreshKey={refreshKey + reload}
          onInspect={(id, button) => { origin.current = button; void inspect(tab, id); }} onOpenAccount={onOpenAccount} />
      ))}
      {(detail || detailLoading || Boolean(detailError)) && <aside className="admin-forum-detail admin-section" aria-label="治理详情">
        <div className="admin-action-row"><h2>治理详情</h2><Button onClick={closeDetail}>关闭详情</Button></div>
        <AdminPageStatus loading={detailLoading} error={detailError} />
        {detail && ("appealId" in detail ? <>
          <Badge>{statusLabels[detail.status]}</Badge>
          <h3>#{detail.tag}</h3>
          {detail.detailsAvailable === false ? <p>提交时受众未知，等待作者重新提交材料</p> : <>
            <p>批注作者 <AccountLabel subject={detail.authorId ?? ""} account={labels.accounts[detail.authorId ?? ""]} fallback={detail.authorName} onOpen={onOpenAccount} /></p>
            <p>提交人 <AccountLabel subject={detail.submittedBy} account={labels.accounts[detail.submittedBy]} onOpen={onOpenAccount} /></p>
            <h3>批注</h3><p className="admin-long-text">{detail.annotationBody}</p>
            <h3>申诉原因</h3><p className="admin-long-text">{detail.reason}</p>
            {detail.resolutionReason && <><h3>处理意见</h3><p className="admin-long-text">{detail.resolutionReason}</p></>}
          </>}
        </> : <>
          <p><AccountLabel subject={detail.authorId} account={labels.accounts[detail.authorId]} fallback={detail.authorName} onOpen={onOpenAccount} /></p>
          <Badge>{detail.withdrawnAt ? "已撤回" : "有效"}</Badge>
          <p className="admin-long-text">{detail.body}</p>
        </>)}
        {detail && <div className="admin-action-row">{(actions as Action[])
          .filter((action) => canAct(detail, action) || ("appealId" in detail && detail.detailsAvailable === false && ["accepted", "rejected"].includes(action)))
          .map((action) => <Button key={action} disabled={!canAct(detail, action)} onClick={() => {
            setPending({ action, row: detail }); setReason(""); setError(undefined);
          }}>{actionLabels[action]}</Button>)}</div>}
      </aside>}
    </div>
    {pending && <AdminActionDialog title={`确认${actionLabels[pending.action]}`} detail={"appealId" in pending.row ? `#${pending.row.tag}` : pending.row.body.slice(0, 120)}
      consequence={pending.action === "delete" ? "批注正文、历史版本和关联回复将永久删除，审计会保留操作记录。" : undefined}
      busy={busy} range={{ min: 8, max: kind === "appeals" ? 2000 : 1000 }} reason={reason} onReason={setReason}
      error={error} onConfirm={(text) => void confirm(text)} onClose={() => {
        if (error instanceof AdminApiError && error.status === 409) void inspect(kind, rowId(pending.row));
        setPending(undefined);
      }}
      reauthenticate={mfa ? () => {
        sessionStorage.setItem(draftKey, JSON.stringify({
          actor, expires: Date.now() + 15 * 60_000, kind, action: pending.action,
          id: rowId(pending.row), version: version(pending.row), reason
        }));
        void onReauthenticate().catch(setError);
      } : undefined} />}
  </section>;
}

function ForumList({ kind, api, enabled, refreshKey, filterSubject, onInspect, onOpenAccount }: {
  kind: Kind; api: AdminApiClient; enabled: boolean; refreshKey: number; filterSubject?: string;
  onInspect: (id: string, trigger: HTMLElement) => void; onOpenAccount: (id: string) => void;
}) {
  const appeals = kind === "appeals";
  const [query, setQuery] = useState<ForumQuery>({ status: appeals ? "pending" : undefined, subjectId: filterSubject });
  const [account, setAccount] = useState<DirectoryAccount>();
  const request = useCallback((cursor: string | undefined, signal: AbortSignal) => {
    return api.forumPage(kind, { ...query, cursor }, signal);
  }, [api, kind, query]);
  const page = useAdminPage(request, enabled);
  const { refresh } = page;
  const lastRefresh = useRef(refreshKey);
  useEffect(() => {
    if (lastRefresh.current !== refreshKey) {
      lastRefresh.current = refreshKey; refresh();
    }
  }, [refreshKey, refresh]);
  const { accounts, partial } = useAccountLabels(api, page.items.map((row) => "appealId" in row ? row.submittedBy : row.authorId));
  return <section className="admin-section" hidden={!enabled}>
    <div className="admin-filter">
      {query.subjectId && !account && <Button onClick={() => setQuery((current) => ({ ...current, subjectId: undefined }))}>
        清除账号筛选（{query.subjectId}）
      </Button>}
      <AccountPicker api={api} history selected={account} disabled={false} onSelect={(value) => {
        setAccount(value); setQuery((current) => ({ ...current, subjectId: value.subjectId }));
      }} onClear={() => { setAccount(undefined); setQuery((current) => ({ ...current, subjectId: undefined })); }} />
      <TabList aria-label="记录状态" selectedValue={query.status ?? "all"} onTabSelect={(_, data) => {
        setQuery((current) => ({ ...current, status: data.value === "all" ? undefined : String(data.value) }));
      }}>
        {(appeals ? ["pending", "accepted", "rejected"] : ["all", "active", "withdrawn"]).map((status) =>
          <Tab key={status} value={status}>{statusLabels[status] ?? "全部"}</Tab>)}
      </TabList>
      <Field label="开始日期"><Input type="date" onChange={(_, data) => setQuery((current) => ({
        ...current, from: data.value ? new Date(`${data.value}T00:00:00`).toISOString() : undefined
      }))} /></Field>
      <Field label="结束日期（不含）"><Input type="date" onChange={(_, data) => setQuery((current) => ({
        ...current, to: data.value ? new Date(`${data.value}T00:00:00`).toISOString() : undefined
      }))} /></Field>
    </div>
    <AdminPageStatus loading={page.loading} error={page.error} retry={page.refresh} updatedAt={page.updatedAt} empty={!page.items.length} />
    {partial && <small>部分账号资料暂不可用，已显示可用的 Subject ID。</small>}
    <div className="admin-table-wrap"><Table size="small" aria-label={appeals ? "平台标签申诉" : "公开批注"}>
      <TableHeader><TableRow>{[appeals ? "申诉" : "批注", appeals ? "提交人" : "作者", "状态", "时间"].map((heading) =>
        <TableHeaderCell key={heading}>{heading}</TableHeaderCell>)}</TableRow></TableHeader>
      <TableBody>{page.items.map((row) => {
        const appeal = "appealId" in row;
        const subject = appeal ? row.submittedBy : row.authorId;
        return <TableRow key={rowId(row)}>
          <TableCell><Button appearance="subtle" onClick={(event) => onInspect(rowId(row), event.currentTarget)}>
            {appeal ? `#${row.tag}` : row.body.slice(0, 80) || row.id}
          </Button></TableCell>
          <TableCell><AccountLabel subject={subject} account={accounts[subject]} fallback={appeal ? undefined : row.authorName} onOpen={onOpenAccount} /></TableCell>
          <TableCell><Badge appearance="tint">{statusLabels[appeal ? row.status : row.withdrawnAt ? "withdrawn" : "active"]}</Badge></TableCell>
          <TableCell>{new Date(appeal ? row.createdAt : row.updatedAt).toLocaleString("zh-CN")}</TableCell>
        </TableRow>;
      })}</TableBody>
    </Table></div>
    {page.next && <Button disabled={page.loading} onClick={page.nextPage}>下一页</Button>}
  </section>;
}
