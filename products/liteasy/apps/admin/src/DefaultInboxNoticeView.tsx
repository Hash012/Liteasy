import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Textarea } from "@fluentui/react-components";
import { AdminApiError, type AdminApiClient } from "./api";

import type { DefaultInboxNoticeConfiguration, DefaultInboxNoticeDraft as Draft } from "./types";

export function DefaultInboxNoticeView({ api, onReauthenticate }: {
  api: AdminApiClient; onReauthenticate: () => Promise<void>;
}) {
  const [configuration, setConfiguration] = useState<DefaultInboxNoticeConfiguration>();
  const [draft, setDraft] = useState<Draft>();
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState("");

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setError(undefined);
    try {
      const value = await api.defaultInboxNotice(signal);
      if (!signal?.aborted) setConfiguration(value);
    } catch (failure) {
      if (!signal?.aborted) setError(failure);
    }
  }, [api]);
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  async function change(action: "draft" | "publish" | "scan", nextDraft?: Draft) {
    if (!configuration) return;
    setBusy(true);
    setError(undefined);
    setMessage("");
    try {
      const expectedRevision = configuration.revision;
      const saved = await api.changeDefaultInboxNotice(action === "draft"
        ? { action, expectedRevision, draft: nextDraft! }
        : { action, expectedRevision });
      setConfiguration(saved);
      if (action === "draft") setDraft(undefined);
      setPreview(false);
      setMessage({ draft: "草稿已保存，预览后可确认生效。", publish: "默认通知已生效。", scan: "补发任务已提交。" }[action]);
    } catch (failure) {
      setError(failure);
      setPreview(false);
    } finally {
      setBusy(false);
    }
  }

  function saveDraft(event: FormEvent) {
    event.preventDefault();
    if (draft) void change("draft", draft);
  }

  const apiError = error instanceof AdminApiError ? error : undefined;
  return <section className="admin-section" aria-label="默认通知管理">
    <div className="admin-inbox-actions">
      <h2>默认通知管理</h2>
      <Button disabled={busy} onClick={() => void refresh()}>刷新投递状态</Button>
    </div>
    {Boolean(error) && <p role="alert">{apiError?.status === 409
      ? "配置已由其他管理员更新，请刷新并核对后再提交。"
      : apiError?.status === 403 ? "无法完成操作，请确认通知权限及管理员认证状态。" : "默认通知操作失败，请稍后重试。"}</p>}
    {apiError?.status === 403 && <Button onClick={() => void onReauthenticate()}>重新认证</Button>}
    {message && <p role="status">{message}</p>}
    {configuration && <>
      <h3>当前生效通知</h3>
      {configuration.active ? <>
        <p><strong>{configuration.active.title}</strong> · {configuration.active.tag} · {new Date(configuration.active.publishedAt).toLocaleString()}</p>
        <p className="admin-inbox-text">{configuration.active.body}</p>
        <p>累计投递 {configuration.delivered} 个账号{configuration.scanQueued ? " · 补发待执行" : ""}</p>
        {configuration.scannedAt && configuration.scanResult && <p>最近扫描 {new Date(configuration.scannedAt).toLocaleString()} ·
          {configuration.scanResult.failed ? "未完成，将重试" : "已完成"} · 投递 {configuration.scanResult.sent} 个账号</p>}
      </> : <p>未设置</p>}
      <div className="admin-inbox-actions">
        {!draft && <Button disabled={busy} onClick={() => {
          const current = configuration.draft ?? configuration.active;
          setDraft(current ? { title: current.title, tag: current.tag, body: current.body } : { title: "", tag: "", body: "" });
        }}>编辑草稿</Button>}
        {!draft && configuration.draft && <Button disabled={busy} onClick={() => setPreview(true)}>预览草稿</Button>}
        {configuration.active && <Button disabled={busy} onClick={() => void change("scan")}>立即补发</Button>}
      </div>
      {draft && <form className="admin-form admin-inbox-form" onSubmit={saveDraft}>
        <Field label="默认通知标题" required><Input value={draft.title} required maxLength={120} disabled={busy} onChange={(_, data) => setDraft({ ...draft, title: data.value })} /></Field>
        <Field label="默认通知标签" required><Input value={draft.tag} required maxLength={40} disabled={busy} onChange={(_, data) => setDraft({ ...draft, tag: data.value })} /></Field>
        <Field label="默认通知正文" hint="纯文本，最多 8,000 字符。" required><Textarea value={draft.body} required maxLength={8000} rows={6}
          disabled={busy} onChange={(_, data) => setDraft({ ...draft, body: data.value })} /></Field>
        <div className="admin-inbox-actions">
          <Button appearance="primary" type="submit" disabled={busy || Object.values(draft).some((value) => !value.trim())}>保存默认通知草稿</Button>
          <Button disabled={busy} onClick={() => setDraft(undefined)}>取消编辑</Button>
        </div>
      </form>}
      {preview && configuration.draft && <Dialog open onOpenChange={(_, data) => { if (!data.open && !busy) setPreview(false); }}>
        <DialogSurface><DialogBody>
          <DialogTitle>确认默认通知生效</DialogTitle>
          <DialogContent>
            <p><strong>{configuration.draft.title}</strong> · {configuration.draft.tag}</p>
            <p className="admin-inbox-text">{configuration.draft.body}</p>
            <p>{configuration.active ? "新版将发送给尚未收到默认通知的账号。"
              : "将向所有已完成注册的账号发送一次。"}</p>
          </DialogContent>
          <DialogActions>
            <Button disabled={busy} onClick={() => setPreview(false)}>取消</Button>
            <Button appearance="primary" disabled={busy} onClick={() => void change("publish")}>确认生效</Button>
          </DialogActions>
        </DialogBody></DialogSurface>
      </Dialog>}
    </>}
  </section>;
}
