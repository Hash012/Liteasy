import { AdminPageActions } from "./AdminPage";
import { useEffect, useState, type FormEvent } from "react";
import { Button, Field, Input, Spinner, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Textarea } from "@fluentui/react-components";
import { ArrowSyncRegular, SaveRegular } from "@fluentui/react-icons";
import { AdminApiError, type AdminApiClient } from "./api";
import { PlatformTokenLimit } from "./PlatformTokenLimit";
import { AccountPicker, accountLabel } from "./AccountPicker";
import type { CloudModelUsage, DirectoryAccount } from "./types";

const number = new Intl.NumberFormat("zh-CN");

function requestError(error: unknown) {
  if (error instanceof AdminApiError) {
    if (["model_quota_revision_conflict", "model_quota_day_changed"].includes(error.code)) return "额度已变更或北京时间已跨日。请重新查询用户后再调整。";
    if (error.code === "admin_reason_invalid") return "调整原因规范化并去除首尾空格后须为 8–1,000 个字符。";
    if (error.status === 403) return "需要平台管理员权限；调整额度还需要重新验证 MFA。";
    return error.message;
  }
  return "云端模型数据暂不可用，请稍后重试。";
}

export function CloudModelQuotaView({ api, onReauthenticate, onOpenAiErrors, onBack, initialSubject }: {
  onBack?: () => void;
  initialSubject?: string;
  onOpenAiErrors?: () => void;
  api: AdminApiClient;
  onReauthenticate: () => Promise<void>;
}) {
  const [overview, setOverview] = useState<CloudModelUsage>();
  const [refresh, setRefresh] = useState(0);
  const [overviewError, setOverviewError] = useState("");
  const [user, setUser] = useState<{ subject: string; usage: CloudModelUsage }>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingTarget, setLoadingTarget] = useState(Boolean(initialSubject));
  const [selected, setSelected] = useState<DirectoryAccount>();
  const [mfaRequired, setMfaRequired] = useState(false);

  useEffect(() => {
    if (!initialSubject) return;
    const controller = new AbortController();
    setLoadingTarget(true);
    void api.account(initialSubject, controller.signal).then(async ({ account }) => {
      if (controller.signal.aborted) return;
      if (account.status === "deleted" || account.status === "deletion_pending") {
        setError("此账号已删除或正在删除。"); return;
      }
      setSelected(account);
      const usage = await api.cloudModelUsageForUser(account.subjectId);
      if (!controller.signal.aborted) setUser({ subject: account.subjectId, usage });
    }).catch((cause) => { if (!controller.signal.aborted) setError(requestError(cause)); })
      .finally(() => { if (!controller.signal.aborted) setLoadingTarget(false); });
    return () => controller.abort();
  }, [api, initialSubject]);

  function selectAccount(account?: DirectoryAccount) {
    setSelected(account);
    setUser(undefined);
    setNotice("");
    setError("");
    setMfaRequired(false);
  }

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    setOverviewError("");
    Promise.resolve().then(() => api.cloudModelUsage()).then((usage) => {
      if (cancelled) return;
      setOverview(usage);
      timer = setTimeout(() => setRefresh((value) => value + 1), Math.max(1_000, Math.min(60_000, Date.parse(usage.resetsAt) - Date.now() + 250)));
    }).catch((cause) => { if (!cancelled) { setOverview(undefined); setOverviewError(requestError(cause)); } });
    return () => { cancelled = true; clearTimeout(timer); };
  }, [api, refresh]);

  async function findUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy || loadingTarget) return;
    const subject = selected.subjectId;
    setBusy(true); setUser(undefined); setNotice(""); setError(""); setMfaRequired(false);
    try { setUser({ subject, usage: await api.cloudModelUsageForUser(subject) }); }
    catch (cause) { setError(requestError(cause)); }
    finally { setBusy(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || user.subject !== selected?.subjectId || busy || loadingTarget) return;
    const data = new FormData(event.currentTarget);
    const reason = String(data.get("reason") ?? "").normalize("NFKC").trim();
    setMfaRequired(false);
    setNotice("");
    if (reason.length < 8 || reason.length > 1000) {
      setError("调整原因规范化并去除首尾空格后须为 8–1,000 个字符。");
      return;
    }
    setBusy(true); setError("");
    try {
      const { today } = await api.setCloudModelQuota({
        subject: user.subject, day: user.usage.today.day, expectedRevision: user.usage.today.revision ?? 0,
        limitTokens: Number(data.get("limitTokens")), reason
      });
      setUser({ ...user, usage: { ...user.usage, today } });
      setNotice("当日额度已更新；历史用量未更改。");
    } catch (cause) {
      setError(requestError(cause));
      setMfaRequired(cause instanceof AdminApiError && ["mfa_required", "fresh_authentication_required"].includes(cause.code));
    }
    finally { setBusy(false); }
  }

  return <section className="admin-section" aria-label="云端模型额度">
    <h2>云端模型额度</h2>
    {(onBack || onOpenAiErrors) && <AdminPageActions>
      {onBack && <Button onClick={onBack}>返回配额</Button>}
      {onOpenAiErrors && <Button onClick={onOpenAiErrors}>查看云端额度相关错误</Button>}
    </AdminPageActions>}
    <p>按北京时间统计平台云端模型；不含自设 API。总计为输入加输出，缓存命中不重复计算。</p>
    <Button appearance="subtle" icon={<ArrowSyncRegular />} onClick={() => setRefresh((value) => value + 1)}>刷新全平台用量</Button>
    {overviewError ? <p role="alert">{overviewError}</p> : !overview ? <Spinner size="tiny" label="正在读取全平台用量…" /> : <>
      <p>全平台今日用量：<strong>{number.format(overview.today.totalTokens)}</strong> tokens；预留及待确认：{number.format(overview.today.reservedTokens)} tokens。</p>
      <PlatformTokenLimit api={api} today={overview.today} onReauthenticate={onReauthenticate}
        onRefresh={() => setRefresh((value) => value + 1)}
        onSaved={(result) => setOverview((current) => current && { ...current, today: {
          ...current.today, ...result,
          remainingTokens: Math.max(0, result.limitTokens - current.today.totalTokens - current.today.reservedTokens)
        } })} />
      <div className="admin-table-wrap"><Table size="small" aria-label="全平台近 7 天云端模型用量">
        <TableHeader><TableRow>{["北京时间", "总计", "输入", "输出", "输入中缓存命中"].map((label) => <TableHeaderCell key={label}>{label}</TableHeaderCell>)}</TableRow></TableHeader>
        <TableBody>{overview.days.map((day) => <TableRow key={day.day}>
          <TableCell>{day.day}</TableCell><TableCell>{number.format(day.totalTokens)}</TableCell>
          <TableCell>{number.format(day.inputTokens)}</TableCell><TableCell>{number.format(day.outputTokens)}</TableCell>
          <TableCell>{number.format(day.cachedTokens)}</TableCell>
        </TableRow>)}</TableBody>
      </Table></div>
    </>}
    <h3>调整用户当日额度</h3>
    <AccountPicker api={api} selected={selected} disabled={busy || loadingTarget} onSelect={selectAccount} onClear={() => selectAccount()} />
    <form className="admin-form" onSubmit={findUser}>
      <Button type="submit" disabled={busy || loadingTarget || !selected}>查询用户额度</Button>
    </form>
    {error ? <div><p role="alert">{error}</p>{mfaRequired && <Button onClick={() => void onReauthenticate()}>重新验证 MFA</Button>}</div> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {user ? <form key={`${user.subject}:${user.usage.today.day}:${user.usage.today.revision}`} className="admin-form admin-form-spaced" onSubmit={save}>
      <p>{selected ? accountLabel(selected) : user.subject} · {user.usage.today.day} · 已用 {number.format(user.usage.today.totalTokens)} / {number.format(user.usage.today.limitTokens)} tokens。</p>
      <p>新上限只对当天生效；低于已用量时停止接受新请求，不删改用量。</p>
      <Field label="当日新上限（tokens）" required><Input name="limitTokens" type="number" min={0} max={50_000_000} step={1} required defaultValue={String(user.usage.today.limitTokens)} /></Field>
      <Field label="调整原因" required hint="文本规范化并去除首尾空格后须为 8–1,000 个字符。"><Textarea name="reason" required /></Field>
      <Button appearance="primary" icon={<SaveRegular />} type="submit" disabled={busy}>保存当日额度</Button>
    </form> : null}
  </section>;
}
