import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Radio, RadioGroup, Spinner, Tab, TabList, Textarea } from "@fluentui/react-components";
import { ArrowSyncRegular, SaveRegular, SendRegular } from "@fluentui/react-icons";
import { AdminApiError, type AdminApiClient } from "./api";
import type { AdminInboxFeedback, AdminInboxNotice, InboxNoticeDraft, InboxPage } from "./types";

function errorMessage(error: unknown) {
  if (error instanceof AdminApiError && ["fresh_authentication_required", "mfa_required"].includes(error.code)) return "请先重新认证，再重试此操作。";
  if (error instanceof AdminApiError && error.code === "inbox_version_conflict") return "记录已变更，请刷新后重新选择。";
  return error instanceof AdminApiError ? `${error.message}${error.traceId ? ` (${error.traceId})` : ""}` : "站内信操作未完成，请重试。";
}

function InboxErrorMessage({ text, onReauthenticate }: { text: string; onReauthenticate: () => Promise<void> }) {
  return text ? <div role="alert" className="admin-inbox-message">{text}{text.startsWith("请先重新认证") &&
    <Button onClick={() => void onReauthenticate()}>重新认证</Button>}</div> : null;
}

function useInboxList<Item extends { id: string }>(fetchPage: (after: string | null, signal: AbortSignal) => Promise<InboxPage<Item>>) {
  const [list, setList] = useState<InboxPage<Item>>({ items: [], next: null });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController>();
  const load = useCallback((after: string | null = null) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    void fetchPage(after, controller.signal).then((page) => {
      if (!controller.signal.aborted) setList((current) => after === null ? page : {
        ...page, items: [...current.items, ...page.items.filter((item) => !current.items.some((old) => old.id === item.id))]
      });
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
  }, [fetchPage]);
  useEffect(() => {
    setList({ items: [], next: null });
    load();
    return () => request.current?.abort();
  }, [load]);
  return { ...list, loading, error, load };
}

function localDateTime(iso: string | null) {
  if (!iso) return "";
  const value = new Date(iso);
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function displayTime(iso: string) {
  return new Date(iso).toLocaleString();
}

function audienceDescription(audience: InboxNoticeDraft["audience"], recipients: string[]) {
  return audience === "all" ? "全体用户（包含通知有效期内新注册的用户）" : `指定用户（${recipients.length} 人）`;
}

function createDraft(notice?: AdminInboxNotice) {
  return {
    id: notice?.id ?? crypto.randomUUID(), expectedRevision: notice?.revision ?? 0, title: notice?.title ?? "",
    tag: notice?.tag ?? "", body: notice?.body ?? "", expiresAt: localDateTime(notice?.expiresAt ?? null),
    audience: notice?.audience ?? "all", recipients: notice?.recipients.join("\n") ?? ""
  };
}

type NoticePreview = {
  record: InboxNoticeDraft;
  action?: "publish" | "revoke";
};

const noticeStatuses = { draft: "草稿", published: "已发布", revoked: "已撤回" };

export function InboxNoticesView({ api, onReauthenticate }: { api: AdminApiClient; onReauthenticate: () => Promise<void> }) {
  const fetchPage = useCallback((after: string | null, signal: AbortSignal) => api.inboxNotices(after, signal), [api]);
  const list = useInboxList(fetchPage);
  const [draft, setDraft] = useState(() => createDraft());
  const [preview, setPreview] = useState<NoticePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const tags = [...new Set(list.items.map((item) => item.tag))];

  function payload(): InboxNoticeDraft {
    return {
      ...draft, expiresAt: draft.expiresAt ? new Date(draft.expiresAt).toISOString() : null,
      recipients: draft.audience === "all" ? [] : [...new Set(draft.recipients.trim().split(/[\s,，]+/u).filter(Boolean))]
    };
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setStatus("");
    try {
      const { notice } = await api.saveInboxDraft(payload());
      setDraft(createDraft(notice));
      setStatus("草稿已保存。请从通知记录确认发布。");
      list.load();
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  async function confirm() {
    if (!preview?.action) return;
    setBusy(true); setError(""); setStatus("");
    try {
      const { action, record } = preview;
      await api.changeInboxNotice(action, { id: record.id, expectedRevision: record.expectedRevision });
      if (draft.id === record.id) setDraft(createDraft());
      setPreview(null);
      setStatus(action === "publish" ? "通知已发布。" : "通知已撤回。");
      list.load();
    } catch (failure) {
      setPreview(null);
      setError(errorMessage(failure));
    } finally { setBusy(false); }
  }

  function inspect(notice: AdminInboxNotice, action?: NonNullable<NoticePreview["action"]>) {
    setPreview({ record: { ...notice, expectedRevision: notice.revision }, action });
  }

  return <section className="admin-section" aria-label="通知管理">
    <h2>{draft.expectedRevision ? "编辑草稿" : "新建通知"}</h2>
    <InboxErrorMessage text={error || list.error} onReauthenticate={onReauthenticate} />
    {status && <p role="status">{status}</p>}
    <form className="admin-form admin-inbox-form" onSubmit={(event) => void save(event)}>
      <Field label="通知标题" required><Input value={draft.title} maxLength={120} disabled={busy} onChange={(_, data) => setDraft({ ...draft, title: data.value })} /></Field>
      <Field label="通知标签" hint="自由填写；无需设置固定分类。" required><Input value={draft.tag} maxLength={40} disabled={busy} onChange={(_, data) => setDraft({ ...draft, tag: data.value })} /></Field>
      {tags.length > 0 && <div className="admin-inbox-actions" aria-label="复用已用标签">
        {tags.map((tag) => <Button key={tag} size="small" disabled={busy} onClick={() => setDraft({ ...draft, tag })}>{tag}</Button>)}
      </div>}
      <Field label="发送对象"><RadioGroup layout="horizontal" value={draft.audience} onChange={(_, data) => setDraft({ ...draft, audience: data.value === "selected" ? "selected" : "all" })}>
        <Radio value="all" label="全体用户" disabled={busy} /><Radio value="selected" label="指定用户" disabled={busy} />
      </RadioGroup></Field>
      {draft.audience === "selected" && <Field label="收件人账号 ID" hint="填写 Liteasy Subject ID；每行一个，或用逗号分隔，最多 100 个。" required>
        <Textarea value={draft.recipients} maxLength={31_000} rows={3} disabled={busy} onChange={(_, data) => setDraft({ ...draft, recipients: data.value })} />
      </Field>}
      <Field label="到期时间" hint="使用本地时区；留空则一直可见，直到撤回。"><Input type="datetime-local" value={draft.expiresAt} disabled={busy} onChange={(_, data) => setDraft({ ...draft, expiresAt: data.value })} /></Field>
      <Field label="通知正文" hint="纯文本，不解析 HTML。" required>
        <Textarea value={draft.body} maxLength={8000} rows={7} resize="vertical" disabled={busy} onChange={(_, data) => setDraft({ ...draft, body: data.value })} />
      </Field>
      <div className="admin-inbox-actions">
        <Button appearance="primary" icon={<SaveRegular />} type="submit" disabled={busy || !draft.title.trim() || !draft.tag.trim() || !draft.body.trim() || (draft.audience === "selected" && !draft.recipients.trim())}>保存草稿</Button>
        <Button disabled={busy} onClick={() => { try { setPreview({ record: payload() }); } catch { setError("请输入有效的到期时间。"); } }}>预览草稿</Button>
        {draft.expectedRevision > 0 && <Button disabled={busy} onClick={() => setDraft(createDraft())}>新建草稿</Button>}
      </div>
    </form>
    <div className="admin-inbox-actions"><h2>通知记录</h2><Button icon={<ArrowSyncRegular />} disabled={list.loading || busy} onClick={() => list.load()}>刷新记录</Button></div>
    <ul className="admin-inbox-list">
      {list.items.map((notice) => <li key={notice.id}>
        <div className="admin-inbox-actions"><strong>{notice.title}</strong><Badge appearance="outline">{notice.tag}</Badge>
          <Badge appearance="tint">{notice.status === "published" && notice.expiresAt && Date.parse(notice.expiresAt) <= Date.now() ? "已到期" : noticeStatuses[notice.status]}</Badge>
        </div>
        <small>{audienceDescription(notice.audience, notice.recipients)} · {displayTime(notice.publishedAt ?? notice.createdAt)}</small>
        <div className="admin-inbox-actions">
          <Button size="small" disabled={busy} onClick={() => inspect(notice)}>查看</Button>
          {notice.status === "draft" && <>
            <Button size="small" disabled={busy} onClick={() => setDraft(createDraft(notice))}>编辑</Button>
            <Button size="small" appearance="primary" icon={<SendRegular />} disabled={busy} onClick={() => inspect(notice, "publish")}>发布</Button>
          </>}
          {notice.status === "published" && <Button size="small" disabled={busy} onClick={() => inspect(notice, "revoke")}>撤回</Button>}
        </div>
      </li>)}
    </ul>
    {list.loading ? <Spinner size="tiny" label="正在加载通知" /> : !list.items.length && !list.error ? <p>暂无通知记录。</p> : null}
    {list.next && <Button disabled={list.loading || busy} onClick={() => list.load(list.next)}>加载更多</Button>}
    {preview && <Dialog open onOpenChange={(_, data) => { if (!data.open && !busy) setPreview(null); }}>
      <DialogSurface><DialogBody>
        <DialogTitle>{preview.action === "publish" ? "确认发布通知" : preview.action === "revoke" ? "确认撤回通知" : "通知预览"}</DialogTitle>
        <DialogContent>
          <div className="admin-inbox-text"><strong>{preview.record.title}</strong> <Badge appearance="outline">{preview.record.tag}</Badge></div>
          <p>发送对象：{audienceDescription(preview.record.audience, preview.record.recipients)}</p>
          {preview.record.recipients.length > 0 && <p className="admin-inbox-text">{preview.record.recipients.join("、")}</p>}
          <p>到期时间：{preview.record.expiresAt ? displayTime(preview.record.expiresAt) : "不自动到期"}</p>
          <p className="admin-inbox-text">{preview.record.body}</p>
          {preview.action === "revoke" && <p>撤回后，用户刷新站内信时将不再看到此通知。</p>}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setPreview(null)}>{preview.action ? "取消" : "关闭"}</Button>
          {preview.action && <Button appearance="primary" disabled={busy} onClick={() => void confirm()}>{preview.action === "publish" ? "确认发布" : "确认撤回"}</Button>}
        </DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>}
  </section>;
}

export function InboxFeedbackView({ api, onReauthenticate }: { api: AdminApiClient; onReauthenticate: () => Promise<void> }) {
  const [filter, setFilter] = useState<AdminInboxFeedback["status"]>("pending");
  const fetchPage = useCallback((after: string | null, signal: AbortSignal) => api.inboxFeedback(filter, after, signal), [api, filter]);
  const list = useInboxList(fetchPage);
  const [selected, setSelected] = useState<AdminInboxFeedback | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function resolve(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true); setError(""); setStatus("");
    try {
      await api.resolveInboxFeedback({ id: selected.id, note });
      setSelected(null);
      setStatus("反馈已标记为已处理。");
      list.load();
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  return <section className="admin-section" aria-label="反馈处理">
    <div className="admin-inbox-actions">
      <TabList aria-label="反馈状态" selectedValue={filter} onTabSelect={(_, data) => {
        setSelected(null); setError(""); setFilter(data.value === "resolved" ? "resolved" : "pending");
      }}><Tab value="pending" disabled={busy}>待处理</Tab><Tab value="resolved" disabled={busy}>已处理</Tab></TabList>
      <Button icon={<ArrowSyncRegular />} disabled={busy || list.loading} onClick={() => list.load()}>刷新记录</Button>
    </div>
    <InboxErrorMessage text={error || list.error} onReauthenticate={onReauthenticate} />
    {status && <p role="status">{status}</p>}
    <ul className="admin-inbox-list">
      {list.items.map((item) => <li key={item.id}>
        <Button appearance="subtle" aria-expanded={selected?.id === item.id} disabled={busy} onClick={() => {
          setSelected(selected?.id === item.id ? null : item); setNote(""); setError("");
        }}>{item.title}</Button>
        <small className="admin-inbox-text">提交者：{item.subjectId} · {displayTime(item.createdAt)}</small>
        {selected?.id === item.id && <div>
          <p className="admin-inbox-text">{item.body}</p>
          {item.status === "pending" ? <form className="admin-form admin-inbox-form" onSubmit={(event) => void resolve(event)}>
            <Field label="内部处理备注" hint="仅管理后台可见。"><Textarea value={note} disabled={busy} maxLength={2000} rows={3} onChange={(_, data) => setNote(data.value)} /></Field>
            <div><Button appearance="primary" disabled={busy} type="submit">标记为已处理</Button></div>
          </form> : <p className="admin-inbox-text">内部备注：{item.note || "无"}{item.resolutionAt ? ` · ${displayTime(item.resolutionAt)}` : ""}</p>}
        </div>}
      </li>)}
    </ul>
    {list.loading ? <Spinner size="tiny" label="正在加载反馈" /> : !list.items.length && !list.error ? <p>暂无{filter === "pending" ? "待处理" : "已处理"}反馈。</p> : null}
    {list.next && <Button disabled={busy || list.loading} onClick={() => list.load(list.next)}>加载更多</Button>}
  </section>;
}
