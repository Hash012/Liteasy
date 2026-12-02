import { AdminPageActions } from "./AdminPage";
import { AccountLabel } from "./AccountLabel";
import { useEffect, useState } from "react";
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, Option, Spinner, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Textarea } from "@fluentui/react-components";
import { accountLabel, AccountPicker } from "./AccountPicker";
import type { AdminApiClient } from "./api";
import { LibraryTargetPicker } from "./LibraryTargetPicker";
import { libraryAdminError, normalizedReason, requiresAuthentication } from "./libraryAdmin";
import type { AuditEvent, DirectoryAccount, LibraryTarget, SupportGrantStatus, SupportGrantSummary } from "./types";

type Props = { onOpenAccount?: (subject: string) => void; api: AdminApiClient; actor: string; onReauthenticate: () => Promise<void> };
type SupportDocument = { documentId: string; fileName: string };
const statuses: Record<SupportGrantStatus, string> = { active: "有效", expired: "已过期", revoked: "已撤销", all: "全部" };

function grantStatus(grant: SupportGrantSummary) {
  return grant.revokedAt ? "revoked" : Date.parse(grant.expiresAt) <= Date.now() ? "expired" : "active";
}

function displayTime(iso: string) {
  return new Date(iso).toLocaleString("zh-CN");
}

function ErrorNotice({ error, fallback, onReauthenticate }: {
  error: unknown;
  fallback: string;
  onReauthenticate: Props["onReauthenticate"];
}) {
  if (!error) return null;
  return <div>
    <p role="alert">{libraryAdminError(error, fallback)}</p>
    {requiresAuthentication(error) && <Button onClick={() => void onReauthenticate()}>重新验证 MFA</Button>}
  </div>;
}

export function SupportAccessView({ api, actor, onReauthenticate, onOpenAccount }: Props) {
  const [status, setStatus] = useState<SupportGrantStatus>("active");
  const [mine, setMine] = useState(false);
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [page, setPage] = useState<{ grants: SupportGrantSummary[]; next: number | null }>();
  const [failure, setFailure] = useState<unknown>();
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<SupportGrantSummary>();
  const [success, setSuccess] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void api.supportGrants(status, mine, offset, controller.signal).then((result) => {
      if (!controller.signal.aborted) setPage(result);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setFailure(cause);
    });
    return () => controller.abort();
  }, [api, status, mine, offset, reload]);

  function clearPage() {
    setPage(undefined);
    setFailure(undefined);
  }

  function reloadPage() {
    clearPage();
    setReload((value) => value + 1);
  }

  if (creating) return <CreateGrant api={api} onReauthenticate={onReauthenticate}
    onBack={() => setCreating(false)} onCreated={() => {
      setCreating(false);
      setSuccess("已创建 PDF 支持授权。");
      setStatus("active");
      setMine(false);
      setOffset(0);
      reloadPage();
    }} />;

  if (selected) return <GrantDetail api={api} actor={actor} grant={selected} onReauthenticate={onReauthenticate}
    onBack={() => { setSelected(undefined); reloadPage(); }} onRevoked={() => {
      setSelected(undefined);
      setSuccess("已撤销 PDF 支持授权。");
      reloadPage();
    }} />;

  return <section className="admin-section">
    <h2>PDF 支持授权</h2>
    <div className="admin-inbox-actions">
      <Field label="授权状态">
        <Dropdown aria-label="授权状态" value={statuses[status]} selectedOptions={[status]} onOptionSelect={(_, data) => {
          const next = data.optionValue as SupportGrantStatus;
          if (next && next !== status) { clearPage(); setStatus(next); setOffset(0); }
        }}>
          {Object.entries(statuses).map(([key, label]) => <Option key={key} value={key}>{label}</Option>)}
        </Dropdown>
      </Field>
      <Checkbox label="我收到的" checked={mine} onChange={(_, data) => { clearPage(); setMine(data.checked === true); setOffset(0); }} />
      <Button appearance="primary" onClick={() => { setSuccess(""); setCreating(true); }}>新建授权</Button>
    </div>
    {success && <p role="status">{success}</p>}
    {failure ? <div><ErrorNotice error={failure} fallback="无法读取支持授权，请重试。" onReauthenticate={onReauthenticate} />
      <Button onClick={reloadPage}>重试</Button></div>
      : !page ? <Spinner size="small" label="正在加载授权" />
        : <>
          {!page.grants.length ? <p>没有符合条件的授权。</p> : <div className="admin-table-wrap">
            <Table size="small" aria-label="PDF 支持授权">
              <TableHeader><TableRow>{["受托人", "文献库", "目标 PDF", "授予人", "到期", "状态", "操作"].map((label) =>
                <TableHeaderCell key={label}>{label}</TableHeaderCell>)}</TableRow></TableHeader>
              <TableBody>{page.grants.map((grant) => <TableRow key={grant.grantId}>
                <TableCell><AccountLabel subject={grant.granteeSubject} account={{ subjectId: grant.granteeSubject, email: grant.granteeEmail ?? null, nickname: null }} onOpen={onOpenAccount} /></TableCell>
                <TableCell>{grant.scopeName ?? grant.scopeId}</TableCell>
                <TableCell>{grant.documentName ?? grant.documentId}</TableCell>
                <TableCell><AccountLabel subject={grant.grantedBy} account={{ subjectId: grant.grantedBy, email: grant.grantedByEmail ?? null, nickname: null }} onOpen={onOpenAccount} /></TableCell>
                <TableCell>{displayTime(grant.expiresAt)}</TableCell>
                <TableCell>{statuses[grantStatus(grant)]}</TableCell>
                <TableCell><Button appearance="subtle" aria-label={`查看授权 ${grant.grantId}`}
                  onClick={() => { setSuccess(""); setSelected(grant); }}>查看授权</Button></TableCell>
              </TableRow>)}</TableBody>
            </Table>
          </div>}
          <div className="admin-inbox-actions">
            {offset > 0 && <Button onClick={() => { clearPage(); setOffset((value) => Math.max(0, value - 15)); }}>上一页</Button>}
            {page.next !== null && <Button onClick={() => {
              if (page.next !== null) { clearPage(); setOffset(page.next); }
            }}>下一页</Button>}
          </div>
        </>}
  </section>;
}

function CreateGrant({ api, onReauthenticate, onBack, onCreated }: Omit<Props, "actor"> & {
  onBack: () => void;
  onCreated: () => void;
}) {
  const [target, setTarget] = useState<LibraryTarget | null>(null);
  const [documentId, setDocumentId] = useState("");
  const [document, setDocument] = useState<SupportDocument | null>(null);
  const [grantee, setGrantee] = useState<DirectoryAccount>();
  const [minutes, setMinutes] = useState("15");
  const [reason, setReason] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [fallback, setFallback] = useState("");
  const durationMinutes = Number(minutes);
  const validDuration = /^\d{1,2}$/.test(minutes) && durationMinutes >= 1 && durationMinutes <= 60;
  const validReason = normalizedReason(reason, 12);
  const validDocument = /^[A-Za-z0-9._:-]{1,300}$/.test(documentId.trim());

  async function inspect() {
    if (!target || !validDocument || busy) return;
    setBusy(true);
    setError(undefined);
    setDocument(null);
    try {
      const result = await api.inspectSupportDocument({ scopeType: target.scopeType, scopeId: target.scopeId, documentId: documentId.trim() });
      setDocument(result.document);
    } catch (cause) {
      setFallback("无法核对 PDF，请检查文献 ID 后重试。");
      setError(cause);
    } finally { setBusy(false); }
  }

  async function grant() {
    if (!target || !document || !grantee || !validReason || !validDuration || !key || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.grantSupport({
        scopeId: target.scopeId, scopeType: target.scopeType, documentId: document.documentId,
        durationMinutes, granteeSubject: grantee.subjectId, reason: validReason, idempotencyKey: key
      });
      onCreated();
    } catch (cause) {
      setFallback("创建授权失败，可使用同一次操作重试。");
      setError(cause);
    } finally { setBusy(false); }
  }

  const errorNotice = <ErrorNotice error={error} fallback={fallback} onReauthenticate={onReauthenticate} />;
  return <section className="admin-section">
    <h2>新建 PDF 支持授权</h2>
    <AdminPageActions><Button disabled={busy} onClick={onBack}>返回授权列表</Button></AdminPageActions>
    <div className="admin-form">
      <LibraryTargetPicker api={api} disabled={busy} target={target} onChange={(next) => {
        setTarget(next);
        setDocumentId("");
        setDocument(null);
        setError(undefined);
      }} />
      {target && <>
        <Field label="文献 ID" required hint="输入支持事项中已经确认的文献 ID。核对需要有效的 MFA。">
          <Input maxLength={300} value={documentId} disabled={busy} onChange={(_, data) => {
            setDocumentId(data.value);
            setDocument(null);
            setError(undefined);
          }} />
        </Field>
        <Button disabled={busy || !validDocument} onClick={() => void inspect()}>核对 PDF</Button>
      </>}
      {document && <>
        <p role="status">已核对 PDF：{document.fileName}</p>
        <AccountPicker api={api} adminsOnly selected={grantee} disabled={busy} onSelect={setGrantee} onClear={() => setGrantee(undefined)} />
        <Field label="有效期（分钟）" required hint="填写 1–60 的整数。">
          <Input inputMode="numeric" maxLength={2} value={minutes} disabled={busy} onChange={(_, data) => setMinutes(data.value)} />
        </Field>
        <Field label="授权原因" required hint="规范化并去除首尾空格后须为 12–1,000 个字符。">
          <Textarea value={reason} maxLength={1000} disabled={busy} onChange={(_, data) => setReason(data.value)} />
        </Field>
        <Button appearance="primary" disabled={busy || !grantee || !validReason || !validDuration}
          onClick={() => { setError(undefined); setKey(crypto.randomUUID()); }}>核对授权</Button>
      </>}
      {!key && errorNotice}
    </div>
    {key && document && grantee && <Dialog open onOpenChange={(_, data) => { if (!data.open && !busy) setKey(""); }}>
      <DialogSurface><DialogBody><DialogTitle>确认授予 PDF 访问</DialogTitle>
        <DialogContent>
          <p>{target?.label} · {document.fileName}</p>
          <p>{accountLabel(grantee)} · {durationMinutes} 分钟</p>
          <p>受托人可在有效期内下载此 PDF。已保存到本地的文件无法通过撤销收回。</p>
          {errorNotice}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setKey("")}>返回修改</Button>
          <Button appearance="primary" disabled={busy || requiresAuthentication(error)} onClick={() => void grant()}>确认授权</Button>
        </DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>}
  </section>;
}

function GrantAudit({ api, grantId }: { api: AdminApiClient; grantId: string }) {
  const [result, setResult] = useState<{ events: AuditEvent[]; nextBefore: string | null }>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load(before?: string) {
    setLoading(true);
    setFailed(false);
    try {
      const page = await api.audit({ supportGrantId: grantId, limit: 20, ...(before ? { before } : {}) });
      setResult(page);
    } catch { setFailed(true); } finally { setLoading(false); }
  }

  const labels: Record<string, string> = {
    support_access_granted: "授予",
    support_access_revoked: "撤销",
    support_document_accessed: "下载"
  };
  return <div className="admin-form">
    <h3>授权审计</h3>
    <Button disabled={loading} onClick={() => void load()}>{result ? "刷新审计记录" : "查看审计记录"}</Button>
    {failed && <p role="alert">无法读取授权审计，请重试。</p>}
    {result && <>
      {result.events.length === 0 ? <p>没有审计记录。</p> : <ul>{result.events.map((event) =>
        <li key={event.auditId}>{displayTime(event.occurredAt)} · {labels[event.action] ?? event.action} · {event.actorId} · {event.traceId}</li>
      )}</ul>}
      {result.nextBefore && <Button disabled={loading} onClick={() => void load(result.nextBefore ?? undefined)}>查看更早的记录</Button>}
    </>}
  </div>;
}

function GrantDetail({ api, actor, grant, onReauthenticate, onBack, onRevoked }: Props & {
  grant: SupportGrantSummary;
  onBack: () => void;
  onRevoked: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [key, setKey] = useState("");
  const [reason, setReason] = useState("");
  const [confirmedReason, setConfirmedReason] = useState("");
  const [, refreshStatus] = useState(false);
  const status = grantStatus(grant);
  useEffect(() => {
    if (grantStatus(grant) !== "active") return;
    const timer = setTimeout(() => refreshStatus(true), Math.max(0, Date.parse(grant.expiresAt) - Date.now() + 10));
    return () => clearTimeout(timer);
  }, [grant]);

  async function download() {
    if (busy || status !== "active" || actor !== grant.granteeSubject) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await api.downloadSupportDocument({ documentId: grant.documentId, grantId: grant.grantId });
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = result.fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) { setError(cause); } finally { setBusy(false); }
  }

  async function revoke() {
    const validReason = normalizedReason(reason, 8);
    if (!validReason || busy) return;
    const retryKey = validReason === confirmedReason ? key : crypto.randomUUID();
    setKey(retryKey);
    setConfirmedReason(validReason);
    setBusy(true);
    setError(undefined);
    try {
      await api.revokeSupport({ grantId: grant.grantId, reason: validReason, idempotencyKey: retryKey });
      onRevoked();
    } catch (cause) { setError(cause); } finally { setBusy(false); }
  }

  const [revoking, setRevoking] = useState(false);
  const errorNotice = <ErrorNotice error={error} fallback="操作失败，请刷新授权状态后重试。" onReauthenticate={onReauthenticate} />;
  return <section className="admin-section">
    <h2>{grant.documentName ?? grant.documentId}</h2>
    <AdminPageActions><Button disabled={busy} onClick={onBack}>返回授权列表</Button></AdminPageActions>
    <dl className="admin-details">
      <div><dt>文献库</dt><dd>{grant.scopeName ?? grant.scopeId}</dd></div>
      <div><dt>受托人</dt><dd>{grant.granteeEmail ?? grant.granteeSubject}</dd></div>
      <div><dt>授予人</dt><dd>{grant.grantedByEmail ?? grant.grantedBy}</dd></div>
      <div><dt>授予时间</dt><dd>{displayTime(grant.grantedAt)}</dd></div>
      <div><dt>到期时间</dt><dd>{displayTime(grant.expiresAt)}</dd></div>
      <div><dt>状态</dt><dd>{statuses[status]}</dd></div>
      <div><dt>授权原因</dt><dd>{grant.reason}</dd></div>
      {grant.revokedAt && <div><dt>撤销记录</dt><dd>{displayTime(grant.revokedAt)} · {grant.revokedBy} · {grant.revokedReason}</dd></div>}
      <div><dt>文献 ID</dt><dd>{grant.documentId}</dd></div>
      <div><dt>授权 ID</dt><dd>{grant.grantId}</dd></div>
    </dl>
    {status === "active" && <div className="admin-inbox-actions">
      {actor === grant.granteeSubject && <Button appearance="primary" disabled={busy} onClick={() => void download()}>下载 PDF</Button>}
      <Button disabled={busy} onClick={() => { setError(undefined); setRevoking(true); }}>撤销授权</Button>
    </div>}
    <GrantAudit api={api} grantId={grant.grantId} />
    {!revoking && errorNotice}
    {revoking && <Dialog open onOpenChange={(_, data) => { if (!data.open && !busy) setRevoking(false); }}>
      <DialogSurface><DialogBody><DialogTitle>确认撤销 PDF 支持授权</DialogTitle>
        <DialogContent>
          <p>{grant.granteeEmail ?? grant.granteeSubject} · {grant.documentName ?? grant.documentId}</p>
          <p>撤销后无法发起新的下载。已保存到本地的文件无法收回。</p>
          <Field label="撤销原因" required hint="规范化并去除首尾空格后须为 8–1,000 个字符。">
            <Textarea value={reason} maxLength={1000} disabled={busy} onChange={(_, data) => setReason(data.value)} />
          </Field>
          {errorNotice}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setRevoking(false)}>取消</Button>
          <Button appearance="primary" disabled={busy || !normalizedReason(reason, 8) || requiresAuthentication(error)}
            onClick={() => void revoke()}>确认撤销</Button>
        </DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>}
  </section>;
}
