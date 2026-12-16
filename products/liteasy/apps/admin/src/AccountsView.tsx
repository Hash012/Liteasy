import { AdminPageActions } from "./AdminPage";
import { useEffect, useState, type FormEvent } from "react";
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Dropdown, Field, Input, Link, Option, Spinner, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow
} from "@fluentui/react-components";
import { accountLabel, accountStatusLabels } from "./AccountPicker";
import { AdminApiError, type AdminApiClient } from "./api";
import type { AccountDirectoryDetail, AccountDirectoryRow, DirectoryAccountStatus, PlatformRole } from "./types";

const roles: Record<PlatformRole, string> = {
  platform_admin: "平台管理员",
  developer_diagnostics: "开发诊断员",
  notification_publisher: "通知发布员",
  feedback_operator: "反馈处理员"
};

type Change =
  | { kind: "grant"; role: PlatformRole }
  | { kind: "revoke"; role: PlatformRole; grantId: string }
  | { kind: "status"; status: "active" | "disabled" | "deleted" };

type Draft = { subjectId: string; change: Change; reason: string; idempotencyKey: string };
type StoredDraft = Draft & { actor: string; expiresAt: number };
const draftKey = "liteasy-admin-account-reauthentication";

export function readAccountDraft(actor: string) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(draftKey) ?? "null") as StoredDraft | null;
    return draft?.actor === actor && draft.expiresAt > Date.now() ? draft : null;
  } catch {
    return null;
  }
}

export function clearAccountDraft() {
  try { sessionStorage.removeItem(draftKey); } catch { /* Storage can be disabled by the browser. */ }
}

export function accountSubjectFromHash() {
  const hash = window.location.hash.replace(/%3a/gi, ":");
  return /^#accounts\/([A-Za-z0-9._:-]{1,300})$/.exec(hash)?.[1] ?? "";
}

function accountError(error: unknown) {
  if (!(error instanceof AdminApiError)) return "账号操作未完成，请重试。";
  const messages: Record<string, string> = {
    account_directory_unavailable: "账号目录暂不可用，请稍后重试。",
    account_deletion_started: "该账号已进入删除流程，请从详情继续删除。",
    account_lifecycle_pending_retry: "此次变更尚未完成。请重试以继续同一次操作。",
    account_lifecycle_in_progress: "账号变更正在处理，请稍后重试。",
    account_owns_organization: "此账号仍拥有组织，请先转移组织所有权或删除相关组织。",
    admin_reason_invalid: "原因规范化并去除首尾空格后须为 8–1,000 个字符。",
    admin_self_disable_forbidden: "当前登录账号不能禁用或删除自身。",
    fresh_authentication_required: "MFA 已过期。请重新验证后确认提交。",
    identity_subject_not_found: "账号不存在，请返回列表重新查找。",
    last_platform_admin_required: "至少须保留一名可登录的平台管理员。",
    mfa_required: "此操作需要 MFA。请重新验证后确认提交。",
    platform_admin_change_in_progress: "另一个管理员变更正在处理，请稍后重试。",
    platform_role_already_granted: "该账号已有此角色，请刷新详情。",
    platform_role_grant_not_found: "该授权已变更，请刷新详情。"
  };
  const message = messages[error.code] ??
    (error.status === 401 ? "登录已失效。请重新认证后确认提交。" :
      error.status === 503 ? "账号服务暂不可用，请稍后重试。" : error.message);
  return error.traceId ? `${message}（${error.traceId}）` : message;
}

function changeTitle(change: Change) {
  if (change.kind === "grant") return `授予${roles[change.role]}`;
  if (change.kind === "revoke") return `撤销${roles[change.role]}`;
  return change.status === "deleted" ? "删除账号" : `${accountStatusLabels[change.status]}账号`;
}

function AccountDetails({ api, subjectId, actor, restored, onRefresh, onReauthenticate }: {
  api: AdminApiClient;
  subjectId: string;
  actor: string;
  restored: Draft | null;
  onRefresh: () => void;
  onReauthenticate: () => Promise<void>;
}) {
  const [account, setAccount] = useState<AccountDirectoryDetail>();
  const [refresh, setRefresh] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [unconfirmed, setUnconfirmed] = useState(restored);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [grantRole, setGrantRole] = useState<PlatformRole>();
  const [busy, setBusy] = useState(false);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoadError("");
    void api.account(subjectId, controller.signal).then(({ account }) => {
      if (!controller.signal.aborted) setAccount(account);
    }).catch((cause) => {
      if (!controller.signal.aborted) setLoadError(accountError(cause));
    });
    return () => controller.abort();
  }, [api, refresh, subjectId]);

  function begin(change: Change, reason = "") {
    setError("");
    setResult("");
    setMfaRequired(false);
    setDraft({ subjectId, change, reason, idempotencyKey: crypto.randomUUID() });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft || busy) return;
    const reason = draft.reason.normalize("NFKC").trim();
    if (reason.length < 8 || reason.length > 1000) {
      setError("原因规范化并去除首尾空格后须为 8–1,000 个字符。");
      return;
    }
    const input = { reason, idempotencyKey: draft.idempotencyKey };
    setBusy(true);
    setError("");
    setMfaRequired(false);
    try {
      const { change } = draft;
      if (change.kind === "grant") await api.grantRole({ ...input, role: change.role, subjectId });
      else if (change.kind === "revoke") await api.revokeRole({ ...input, grantId: change.grantId, subjectId });
      else await api.accountStatus({ ...input, status: change.status, subjectId });
      setDraft(null);
      setUnconfirmed(null);
      clearAccountDraft();
      setResult(`${changeTitle(change)}已完成。`);
      setAccount(undefined);
      setRefresh((value) => value + 1);
      onRefresh();
    } catch (cause) {
      setError(accountError(cause));
      setMfaRequired(cause instanceof AdminApiError &&
        (cause.status === 401 || ["fresh_authentication_required", "mfa_required"].includes(cause.code)));
      if (!(cause instanceof AdminApiError) || cause.status >= 500) {
        setRefresh((value) => value + 1);
        onRefresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function reauthenticate() {
    if (!draft) return;
    setBusy(true);
    try {
      sessionStorage.setItem(draftKey, JSON.stringify({ ...draft, actor, expiresAt: Date.now() + 15 * 60 * 1000 }));
      await onReauthenticate();
    } catch (cause) {
      setError(accountError(cause));
    } finally {
      setBusy(false);
    }
  }

  function closeDraft() {
    setDraft(null);
    setUnconfirmed(null);
    clearAccountDraft();
  }

  const loadFailure = loadError && <div role="alert">{loadError} <Button onClick={() => setRefresh((value) => value + 1)}>重试读取</Button></div>;
  if (!account) return loadFailure || <Spinner size="small" label="正在读取账号…" />;
  const currentGrants = account.grants.filter((grant) => grant.state !== "revoked");
  const pastGrants = account.grants.filter((grant) => grant.state === "revoked");
  const availableRoles = account.availableRoles.filter((role) => !currentGrants.some((grant) => grant.role === role));
  const chosenRole = grantRole && availableRoles.includes(grantRole) ? grantRole : availableRoles[0];
  const canManage = account.status === "active" || account.status === "disabled";
  const canChangeStatus = actor !== subjectId || account.status === "disabled";

  return <>
    <h2>{accountLabel(account)}</h2>
    {loadFailure}
    <dl className="admin-account-profile">
      <dt>邮箱验证</dt><dd>{account.email ? (account.emailVerified ? "已验证" : "未验证") : "无邮箱"}</dd>
      <dt>昵称</dt><dd>{account.nickname ?? "未填写"}</dd>
      <dt>账号状态</dt><dd>{accountStatusLabels[account.status]}</dd>
      <dt>Subject ID</dt><dd>{subjectId}</dd>
      {account.statusReason && <><dt>最近状态变更</dt><dd>{account.statusUpdatedAt && `${new Date(account.statusUpdatedAt).toLocaleString()} · `}{account.statusReason}</dd></>}
    </dl>
    {result && <p role="status">{result}</p>}
    {unconfirmed && !draft && <Button appearance="primary" onClick={() => { setDraft(unconfirmed); setError(""); }}>核对并继续上次操作</Button>}
    <h3>当前平台角色</h3>
    {currentGrants.length ? <ul className="admin-account-options">{currentGrants.map((grant) => <li key={grant.grantId}>
      <span>{roles[grant.role]}{grant.state === "pending_activation" ? "（待激活）" : ""}</span>
      {canManage && <Button size="small" onClick={() => begin({ kind: "revoke", role: grant.role, grantId: grant.grantId })}>撤销{roles[grant.role]}</Button>}
    </li>)}</ul> : <p>无</p>}
    {canManage && chosenRole && <div className="admin-inbox-actions">
      <Field label="新增角色"><Dropdown value={roles[chosenRole]} selectedOptions={[chosenRole]}
        onOptionSelect={(_, data) => { setGrantRole(data.optionValue as PlatformRole); }}>
        {availableRoles.map((role) => <Option key={role} value={role}>{roles[role]}</Option>)}
      </Dropdown></Field>
      <Button onClick={() => begin({ kind: "grant", role: chosenRole })}>授予角色</Button>
    </div>}
    <h3>已撤销的角色</h3>
    {pastGrants.length ? <ul>{pastGrants.map((grant) => <li key={grant.grantId}>
      {roles[grant.role]}{grant.revokedAt && ` · ${new Date(grant.revokedAt).toLocaleString()}`}
      {grant.revokedReason && ` · ${grant.revokedReason}`}
    </li>)}</ul> : <p>无</p>}
    {canManage && canChangeStatus && <>
      <h3>账号状态</h3>
      <Button onClick={() => begin({ kind: "status", status: account.status === "active" ? "disabled" : "active" })}>
        {account.status === "active" ? "禁用账号" : "启用账号"}
      </Button>
    </>}
    {actor !== subjectId && account.status !== "deleted" && <>
      <h3>删除账号</h3>
      <p>删除会结束该用户的会话，并清理 Liteasy 和 Intuecho 中关联的账号数据。组织所有者须先处理组织归属。</p>
      <Button onClick={() => begin({ kind: "status", status: "deleted" }, account.deletionReason ?? "")}>
        {account.status === "deletion_pending" ? "继续删除" : "删除账号"}
      </Button>
    </>}
    <Dialog open={Boolean(draft)} onOpenChange={(_, data) => { if (!data.open && !busy) closeDraft(); }}>
      <DialogSurface>
        {draft && <form onSubmit={(event) => void submit(event)}>
          <DialogBody>
            <DialogTitle>确认{changeTitle(draft.change)}</DialogTitle>
            <DialogContent className="admin-form">
              <p>{accountLabel(account)} · {subjectId}</p>
              {draft.change.kind === "status" && draft.change.status === "disabled" && <p>禁用会阻止用户登录并撤销现有会话。</p>}
              {draft.change.kind === "status" && draft.change.status === "deleted" && <p>此操作会撤销会话并清理 Liteasy 与 Intuecho 的账号数据。</p>}
              <Field label="变更原因" required hint="文本规范化并去除首尾空格后须为 8–1,000 个字符。">
                <Input autoFocus value={draft.reason} disabled={busy} required
                  onChange={(_, data) => {
                    setDraft({ ...draft, reason: data.value, idempotencyKey: crypto.randomUUID() });
                    setError("");
                  }} />
              </Field>
              {error && <p role="alert">{error}</p>}
              {mfaRequired && <Button type="button" disabled={busy} onClick={() => void reauthenticate()}>重新验证 MFA</Button>}
            </DialogContent>
            <DialogActions>
              <Button type="button" disabled={busy} onClick={closeDraft}>取消</Button>
              <Button type="submit" disabled={busy || mfaRequired} appearance="primary">确认提交</Button>
            </DialogActions>
          </DialogBody>
        </form>}
      </DialogSurface>
    </Dialog>
  </>;
}

export function AccountsView({ api, actor, onReauthenticate, onOpenAiErrors, onOpenQuotas, onOpenForum }: {
  api: AdminApiClient;
  actor: string;
  onReauthenticate: () => Promise<void>;
  onOpenAiErrors?: (subject: string) => void;
  onOpenQuotas?: (subject: string) => void;
  onOpenForum?: (subject: string) => void;
}) {
  const [restored] = useState(() => readAccountDraft(actor));
  const [subjectId, setSubjectId] = useState(() => accountSubjectFromHash() || restored?.subjectId || "");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<{ q: string; role: PlatformRole | ""; status: DirectoryAccountStatus | "" }>({ q: "", role: "", status: "" });
  const [offsets, setOffsets] = useState([0]);
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState<{ accounts: AccountDirectoryRow[]; next: number | null }>();
  const [directoryReady, setDirectoryReady] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (typeof api.usageDirectory !== "function") return;
    void api.usageDirectory().then((status) => setDirectoryReady(status.complete === true)).catch(() => setDirectoryReady(false));
  }, [api, refresh]);
  useEffect(() => {
    if (restored && !accountSubjectFromHash()) window.history.replaceState(null, "", `#accounts/${restored.subjectId}`);
    const followHash = () => setSubjectId(accountSubjectFromHash());
    window.addEventListener("hashchange", followHash);
    return () => window.removeEventListener("hashchange", followHash);
  }, [restored]);
  useEffect(() => {
    if (subjectId) return;
    const controller = new AbortController();
    setPage(undefined);
    setError("");
    void api.accounts({ ...filters, offset: offsets[offsets.length - 1] }, controller.signal).then((result) => {
      if (!controller.signal.aborted) setPage(result);
    }).catch((cause) => {
      if (!controller.signal.aborted) setError(accountError(cause));
    });
    return () => controller.abort();
  }, [api, filters, offsets, refresh, subjectId]);

  return <section className="admin-section" aria-label="账号与角色">
    {subjectId ? <>
      <AdminPageActions>
        <Button as="a" href="#accounts" onClick={() => setSubjectId("")}>返回账号列表</Button>
        {onOpenQuotas && <Button onClick={() => onOpenQuotas(subjectId)}>查看配额</Button>}
        {onOpenForum && <Button onClick={() => onOpenForum(subjectId)}>查看论坛治理</Button>}
        {onOpenAiErrors && <Button onClick={() => onOpenAiErrors(subjectId)}>查看 AI 错误</Button>}
      </AdminPageActions>
      <AccountDetails key={subjectId} api={api} subjectId={subjectId} actor={actor}
        restored={restored?.subjectId === subjectId && readAccountDraft(actor) ? restored : null}
        onRefresh={() => setRefresh((value) => value + 1)} onReauthenticate={onReauthenticate} />
    </> : <>
      <h2>账号目录</h2>
      <form className="admin-inbox-actions" onSubmit={(event) => {
        event.preventDefault();
        setOffsets([0]);
        setFilters((current) => ({ ...current, q: query.trim() }));
      }}>
        <Field label="邮箱或 Subject ID"><Input value={query} maxLength={320} onChange={(_, data) => setQuery(data.value)} /></Field>
        <Field label="平台角色"><Dropdown value={filters.role ? roles[filters.role] : "全部角色"} selectedOptions={[filters.role || "all"]}
          onOptionSelect={(_, data) => {
            setOffsets([0]);
            setFilters((current) => ({ ...current, role: data.optionValue === "all" ? "" : data.optionValue as PlatformRole }));
          }}>
          <Option value="all">全部角色</Option>
          {Object.entries(roles).map(([value, title]) => <Option key={value} value={value}>{title}</Option>)}
        </Dropdown></Field>
        <Field label="账号状态"><Dropdown value={filters.status ? accountStatusLabels[filters.status] : "全部状态"} selectedOptions={[filters.status || "all"]}
          onOptionSelect={(_, data) => {
            setOffsets([0]);
            setFilters((current) => ({ ...current, status: data.optionValue === "all" ? "" : data.optionValue as DirectoryAccountStatus }));
          }}>
          <Option value="all">全部状态</Option>
          {Object.entries(accountStatusLabels).map(([value, title]) => <Option key={value} value={value}>{title}</Option>)}
        </Dropdown></Field>
        <Button type="submit" appearance="primary">查询</Button>
      </form>
      {directoryReady === false && <p role="status">注册时间索引尚未就绪。请先在概览中刷新用户数量，再重试账号目录。</p>}
      {error ? <p role="alert">{error} <Button onClick={() => setRefresh((value) => value + 1)}>重试</Button></p>
        : !page ? <Spinner size="small" label="正在读取账号目录…" /> : <>
        {page.accounts.length ? <div className="admin-table-wrap"><Table size="small" aria-label="账号目录">
          <TableHeader><TableRow>{["邮箱", "昵称", "注册时间", "平台角色", "账号状态", "Subject ID"].map((title) => <TableHeaderCell key={title}>{title}</TableHeaderCell>)}</TableRow></TableHeader>
          <TableBody>{page.accounts.map((account) => <TableRow key={account.subjectId}>
            <TableCell><Link href={`#accounts/${account.subjectId}`} aria-label={account.email ?? `查看账号 ${account.subjectId}`}>
              {account.email ?? "查看账号"}
            </Link></TableCell>
            <TableCell>{account.nickname ?? "未填写"}</TableCell>
            <TableCell>{account.createdAt && Number.isFinite(Date.parse(account.createdAt)) ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(account.createdAt)) : "—"}</TableCell>
            <TableCell>{account.grants.map((grant) => `${roles[grant.role]}${grant.state === "pending_activation" ? "（待激活）" : ""}`).join("、") || "无"}</TableCell>
            <TableCell>{accountStatusLabels[account.status]}</TableCell>
            <TableCell>{account.subjectId}</TableCell>
          </TableRow>)}</TableBody>
        </Table></div> : <p>{page.next !== null ? "本页没有匹配的账号，可继续查找。" : "没有匹配的账号。"}</p>}
        <div className="admin-inbox-actions">
          <Button disabled={offsets.length < 2} onClick={() => setOffsets((previous) => previous.slice(0, -1))}>上一页</Button>
          <Button disabled={page.next === null} onClick={() => { if (page.next !== null) setOffsets([...offsets, page.next]); }}>下一页</Button>
        </div>
      </>}
    </>}
  </section>;
}
