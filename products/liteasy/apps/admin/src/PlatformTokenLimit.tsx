import { useState } from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input } from "@fluentui/react-components";
import { AdminApiError, type AdminApiClient } from "./api";
import { normalizedReason, requiresAuthentication } from "./libraryAdmin";
import type { CloudModelUsageToday } from "./types";

const maxTokens = 1_000_000_000;
const format = new Intl.NumberFormat("zh-CN");

export function PlatformTokenLimit({ api, today, onRefresh, onSaved, onReauthenticate, actionOnly = false }: {
  api: AdminApiClient;
  today: CloudModelUsageToday;
  actionOnly?: boolean;
  onRefresh: () => void;
  onSaved: (result: { limitTokens: number; revision: number }) => void;
  onReauthenticate: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<{ amount: string; reason: string; key: string; revision: number; original: number }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [needsMfa, setNeedsMfa] = useState(false);
  const limit = Number(draft?.amount);
  const validLimit = /^\d{1,10}$/.test(draft?.amount ?? "") && limit <= maxTokens;
  const reason = normalizedReason(draft?.reason ?? "", 8);
  const changed = draft !== undefined && draft.revision !== today.revision;

  async function save() {
    if (!draft || !validLimit || !reason || busy || changed) return;
    setBusy(true);
    setMessage("");
    try {
      onSaved(await api.setCloudModelPlatformQuota({
        expectedRevision: draft.revision, limitTokens: limit, reason, idempotencyKey: draft.key
      }));
      setDraft(undefined);
      setMessage("全平台每日上限已更新。");
      onRefresh();
    } catch (error) {
      setNeedsMfa(requiresAuthentication(error));
      if (error instanceof AdminApiError && error.code === "model_platform_quota_revision_conflict") {
        onRefresh();
        setMessage("上限已被其他管理员修改。请刷新后核对最新上限。");
      } else {
        setMessage(requiresAuthentication(error) ? "请重新验证 MFA，再重新提交。" : "保存失败，请重试。");
      }
    } finally { setBusy(false); }
  }

  return <>
    {!actionOnly && <div className="admin-form"><h3>全平台每日 Token 上限</h3>
    <p>上限 {format.format(today.limitTokens)} · 剩余 {format.format(today.remainingTokens)} tokens</p>
    {today.meteringEnabled === false && <p>当前部署未启用平台云端模型，已保存的上限会在启用后适用。</p>}
    {today.blocked && <p>今日云端模型因计量异常已暂停接收新请求。</p>}
    </div>}
    <Button disabled={today.revision === undefined} onClick={() => {
      setMessage("");
      setNeedsMfa(false);
      setDraft({ amount: String(today.limitTokens), reason: "", revision: today.revision ?? 0,
        original: today.limitTokens, key: crypto.randomUUID() });
    }}>修改平台每日上限</Button>
    {!draft && message && <p role="status">{message}</p>}
    <Dialog open={Boolean(draft)} onOpenChange={(_, data) => { if (!data.open && !busy) setDraft(undefined); }}>
      <DialogSurface>{draft && <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <DialogBody>
          <DialogTitle>修改平台每日上限</DialogTitle>
          <DialogContent className="admin-form">
            <p>当前上限 {format.format(today.limitTokens)} tokens。保存后对新的请求立即生效，此后每天按此上限计算。</p>
            <Field label="平台新上限（tokens）" required hint="请输入 0–1,000,000,000 的整数。0 表示暂停接收新的平台云端模型请求。">
              <Input inputMode="numeric" maxLength={10} value={draft.amount} disabled={busy}
                onChange={(_, data) => setDraft({ ...draft, amount: data.value, key: crypto.randomUUID() })} />
            </Field>
            {validLimit && limit < today.totalTokens + today.reservedTokens &&
              <p>新上限低于今日已用和预留总量，新的请求可能被拒绝。已接收的请求会继续结算。</p>}
            <Field label="平台额度调整原因" required hint="规范化并去除首尾空格后须为 8–1,000 个字符。">
              <Input value={draft.reason} maxLength={1000} disabled={busy}
                onChange={(_, data) => setDraft({ ...draft, reason: data.value, key: crypto.randomUUID() })} />
            </Field>
            {message && <p role="alert">{message}</p>}
            {needsMfa && <Button onClick={() => void onReauthenticate()}>重新验证 MFA</Button>}
            {changed && <Button onClick={() => {
              setDraft({ ...draft, revision: today.revision ?? 0, original: today.limitTokens, key: crypto.randomUUID() });
              setMessage("");
            }}>确认已核对最新上限</Button>}
          </DialogContent>
          <DialogActions>
            <Button type="button" disabled={busy} onClick={() => { setDraft(undefined); setMessage(""); }}>取消</Button>
            <Button appearance="primary" type="submit" disabled={busy || changed || needsMfa || !validLimit || !reason || limit === draft.original}>保存平台上限</Button>
          </DialogActions>
        </DialogBody>
      </form>}</DialogSurface>
    </Dialog>
  </>;
}
