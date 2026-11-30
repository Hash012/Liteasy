import { useEffect, useId, useState, type FormEvent } from "react";
import { Button, Field, Input, Spinner, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Textarea } from "@fluentui/react-components";
import { ArrowSyncRegular, SaveRegular } from "@fluentui/react-icons";
import { AdminApiError, type AdminApiClient } from "./api";
import type { CloudModelUsage } from "./types";

const number = new Intl.NumberFormat("zh-CN");

function requestError(error: unknown) {
  if (error instanceof AdminApiError) {
    if (["model_quota_revision_conflict", "model_quota_day_changed"].includes(error.code)) return "额度已变更或北京时间已跨日。请重新查询用户后再调整。";
    if (error.status === 403) return "需要平台管理员权限；调整额度还需要重新验证 MFA。";
    return error.message;
  }
  return "云端模型数据暂不可用，请稍后重试。";
}

export function CloudModelQuotaView({ api, knownSubjects, onReauthenticate }: {
  api: AdminApiClient;
  knownSubjects: string[];
  onReauthenticate: () => Promise<void>;
}) {
  const [overview, setOverview] = useState<CloudModelUsage>();
  const [refresh, setRefresh] = useState(0);
  const [overviewError, setOverviewError] = useState("");
  const [user, setUser] = useState<{ subject: string; usage: CloudModelUsage }>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const subjectsId = useId();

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
    const subject = String(new FormData(event.currentTarget).get("subject") ?? "").trim();
    if (!subject) return;
    setBusy(true); setUser(undefined); setNotice(""); setError("");
    try { setUser({ subject, usage: await api.cloudModelUsageForUser(subject) }); }
    catch (cause) { setError(requestError(cause)); }
    finally { setBusy(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    const data = new FormData(event.currentTarget);
    setBusy(true); setNotice(""); setError("");
    try {
      const { today } = await api.setCloudModelQuota({
        subject: user.subject, day: user.usage.today.day, expectedRevision: user.usage.today.revision ?? 0,
        limitTokens: Number(data.get("limitTokens")), reason: String(data.get("reason") ?? "").trim()
      });
      setUser({ ...user, usage: { ...user.usage, today } });
      setNotice("当日额度已更新；历史用量未更改。");
    } catch (cause) { setError(requestError(cause)); }
    finally { setBusy(false); }
  }

  return <section className="admin-section" aria-label="云端模型额度">
    <h2>云端模型额度</h2>
    <p>按北京时间统计平台云端模型；不含自设 API。总计为输入加输出，缓存命中不重复计算。</p>
    <Button appearance="subtle" icon={<ArrowSyncRegular />} onClick={() => setRefresh((value) => value + 1)}>刷新全平台用量</Button>
    {overviewError ? <p role="alert">{overviewError}</p> : !overview ? <Spinner size="tiny" label="正在读取全平台用量…" /> : <>
      <p>全平台今日用量：<strong>{number.format(overview.today.totalTokens)}</strong> tokens；预留及待确认：{number.format(overview.today.reservedTokens)} tokens。</p>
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
    <form className="admin-form" onSubmit={findUser}>
      <Field label="用户主体 ID" required><Input name="subject" list={subjectsId} required /></Field>
      <datalist id={subjectsId}>{knownSubjects.map((subject) => <option key={subject} value={subject} />)}</datalist>
      <Button type="submit" disabled={busy}>查询用户额度</Button>
    </form>
    {error ? <div><p role="alert">{error}</p><Button onClick={() => void onReauthenticate()}>重新验证 MFA</Button></div> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {user ? <form key={`${user.subject}:${user.usage.today.day}:${user.usage.today.revision}`} className="admin-form admin-form-spaced" onSubmit={save}>
      <p>{user.subject} · {user.usage.today.day} · 已用 {number.format(user.usage.today.totalTokens)} / {number.format(user.usage.today.limitTokens)} tokens。</p>
      <p>新上限只对当天生效；低于已用量时停止接受新请求，不删改用量。</p>
      <Field label="当日新上限（tokens）" required><Input name="limitTokens" type="number" min={0} max={50_000_000} step={1} required defaultValue={String(user.usage.today.limitTokens)} /></Field>
      <Field label="调整原因" required><Textarea name="reason" required minLength={8} maxLength={1000} /></Field>
      <Button appearance="primary" icon={<SaveRegular />} type="submit" disabled={busy}>保存当日额度</Button>
    </form> : null}
  </section>;
}
