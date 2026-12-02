import { useEffect, useState } from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, Option, Spinner, Textarea } from "@fluentui/react-components";
import { AdminApiError, type AdminApiClient } from "./api";
import { AdminPageActions } from "./AdminPage";
import { CloudModelQuotaView } from "./CloudModelQuotaView";
import { LibraryTargetPicker } from "./LibraryTargetPicker";
import { capacityBytes, capacityUnits, clearStorageQuotaDraft, formatBytes, libraryAdminError, normalizedReason, readStorageQuotaDraft, requiresAuthentication, saveStorageQuotaDraft, type CapacityUnit } from "./libraryAdmin";
import type { LibraryTarget, StorageQuota } from "./types";

type Props = { api: AdminApiClient; actor: string; initialSubject?: string; onOpenAiErrors?: () => void; onReauthenticate: () => Promise<void> };

export function QuotasView(props: Props) {
  const [pane, setPane] = useState<"model" | "storage" | null>(() => readStorageQuotaDraft(props.actor) ? "storage" : props.initialSubject ? "model" : null);
  if (!pane) return <div className="admin-view admin-two-columns">
    <section className="admin-section">
      <h2>每日模型额度</h2>
      <p>查看模型用量，调整用户当日可用的 Token 数。</p>
      <Button onClick={() => setPane("model")}>管理每日模型额度</Button>
    </section>
    <section className="admin-section">
      <h2>云端文献存储配额</h2>
      <p>查看或调整个人和组织文献库的云端容量。</p>
      <Button onClick={() => setPane("storage")}>管理云端文献存储配额</Button>
    </section>
  </div>;
  function onBack() {
    clearStorageQuotaDraft();
    setPane(null);
  }
  return pane === "model" ? <CloudModelQuotaView initialSubject={props.initialSubject} api={props.api}
    onReauthenticate={props.onReauthenticate} onOpenAiErrors={props.onOpenAiErrors} onBack={onBack} />
    : <StorageQuotaView {...props} onBack={onBack} />;
}

function StorageQuotaView({ api, actor, onReauthenticate, onBack }: Props & { onBack: () => void }) {
  const [draft] = useState(() => readStorageQuotaDraft(actor));
  const [target, setTarget] = useState<LibraryTarget | null>(draft?.target ?? null);
  const [amount, setAmount] = useState(draft?.amount ?? "");
  const [unit, setUnit] = useState<CapacityUnit>(draft?.unit ?? "B");
  const [reason, setReason] = useState(draft?.reason ?? "");
  const [quota, setQuota] = useState<StorageQuota | null>(null);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<{ limitBytes: number; reason: string; expectedRevision: number; idempotencyKey: string }>();
  const [error, setError] = useState("");
  const [needsMfa, setNeedsMfa] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    setLoading(true);
    void api.quota({ scopeId: target.scopeId, scopeType: target.scopeType }).then(({ quota: result }) => {
      if (cancelled) return;
      setQuota(result);
      if (reload === 0 && target !== draft?.target) setAmount(result.limitBytes === null ? "" : String(result.limitBytes));
    }).catch((cause: unknown) => {
      if (cancelled) return;
      setError(libraryAdminError(cause, "暂时无法读取存储配额，请重试。"));
      setNeedsMfa(requiresAuthentication(cause));
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [api, target, draft, reload]);

  function changeTarget(next: LibraryTarget | null) {
    clearStorageQuotaDraft();
    setQuota(null);
    setAmount("");
    setUnit("B");
    setReason("");
    setError("");
    setNeedsMfa(false);
    setSaved(false);
    setLoading(false);
    setReload(0);
    setTarget(next);
  }

  async function save() {
    if (!target || !pending || saving) return;
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const result = await api.saveQuota({ ...pending, scopeId: target.scopeId, scopeType: target.scopeType });
      setQuota(result.quota);
      setReason("");
      setSaved(true);
      setNeedsMfa(false);
      setPending(undefined);
      clearStorageQuotaDraft();
    } catch (cause) {
      setError(libraryAdminError(cause, "保存存储配额失败，可使用同一次操作重试。"));
      setNeedsMfa(requiresAuthentication(cause));
      if (cause instanceof AdminApiError && cause.code === "quota_revision_conflict") {
        setPending(undefined);
        setQuota(null);
        setReload((count) => count + 1);
      }
    } finally { setSaving(false); }
  }

  function reauthenticate() {
    if (target) saveStorageQuotaDraft({ actor, target, amount, unit, reason });
    void onReauthenticate();
  }

  const limit = capacityBytes(amount, unit);
  const validReason = normalizedReason(reason, 8);
  const errorMessage = error && <div>
    <p role="alert">{error}</p>
    {needsMfa && <Button onClick={reauthenticate}>重新验证 MFA 并保留草稿</Button>}
  </div>;

  return <div className="admin-view">
    <section className="admin-section">
      <h2>云端文献存储配额</h2>
      <AdminPageActions><Button onClick={onBack}>返回配额</Button></AdminPageActions>
      <LibraryTargetPicker api={api} target={target} disabled={saving} onChange={changeTarget} />
      {loading && <Spinner size="small" label="正在读取配额" />}
      {target && !loading && !quota && error && !needsMfa && <Button onClick={() => {
        setError("");
        setReload((count) => count + 1);
      }}>重新查询</Button>}
      {!pending && errorMessage}
      {saved && <p role="status">存储配额已更新。</p>}
      {quota && <>
        <dl className="admin-details">
          <div><dt>已用</dt><dd>{formatBytes(quota.usedBytes)}</dd></div>
          <div><dt>上限</dt><dd>{formatBytes(quota.limitBytes)}</dd></div>
          <div><dt>可用</dt><dd>{quota.limitBytes === null ? "—" : formatBytes(Math.max(0, quota.limitBytes - quota.usedBytes))}</dd></div>
          <div><dt>最近更新时间</dt><dd>{quota.updatedAt ? new Date(quota.updatedAt).toLocaleString("zh-CN") : "—"}</dd></div>
        </dl>
        {quota.limitBytes === null && <p>尚未配置上限，新增 PDF 受限。</p>}
        {quota.limitBytes !== null && quota.usedBytes > quota.limitBytes && <p>已超出上限 {formatBytes(quota.usedBytes - quota.limitBytes)}。</p>}
        <p>回收站中的文献在彻底清理前仍占用额度。</p>
        <form className="admin-form" onSubmit={(event) => {
          event.preventDefault();
          if (limit !== null && validReason) {
            setError("");
            setPending({ limitBytes: limit, reason: validReason, expectedRevision: quota.revision, idempotencyKey: crypto.randomUUID() });
          }
        }}>
          <Field label="新上限" required hint="可填小数，换算结果须为非负整数字节。"
            validationState={amount && limit === null ? "error" : undefined}
            validationMessage={amount && limit === null ? "请输入能精确换算为整数字节的容量，且不超过系统上限。" : undefined}>
            <Input inputMode="decimal" value={amount} maxLength={64} onChange={(_, data) => setAmount(data.value)} />
          </Field>
          <Field label="容量单位">
            <Dropdown aria-label="容量单位" value={unit} selectedOptions={[unit]} onOptionSelect={(_, data) => {
              if (data.optionValue && Object.hasOwn(capacityUnits, data.optionValue)) setUnit(data.optionValue as CapacityUnit);
            }}>
              {Object.keys(capacityUnits).map((key) => <Option key={key}>{key}</Option>)}
            </Dropdown>
          </Field>
          <Field label="调整原因" required hint="规范化并去除首尾空格后须为 8–1,000 个字符。">
            <Textarea value={reason} maxLength={1000} onChange={(_, data) => setReason(data.value)} />
          </Field>
          <Button appearance="primary" type="submit" disabled={loading || saving || limit === null || !validReason}>核对变更</Button>
        </form>
      </>}
    </section>
    {pending && quota && <Dialog open onOpenChange={(_, data) => {
      if (!data.open && !saving) setPending(undefined);
    }}>
      <DialogSurface><DialogBody>
        <DialogTitle>确认调整存储配额</DialogTitle>
        <DialogContent>
          <p>{target?.label}</p>
          <p>原上限 {formatBytes(quota.limitBytes)}，新上限 {formatBytes(pending.limitBytes)}（{pending.limitBytes} 字节）。</p>
          <p>预计可用 {formatBytes(Math.max(0, pending.limitBytes - quota.usedBytes))}。</p>
          {pending.limitBytes < quota.usedBytes && <p>现有文献会保留，后续受配额检查的写入将受限。</p>}
          {errorMessage}
        </DialogContent>
        <DialogActions>
          <Button disabled={saving} onClick={() => setPending(undefined)}>返回修改</Button>
          <Button appearance="primary" disabled={saving || needsMfa} onClick={() => void save()}>确认保存</Button>
        </DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>}
  </div>;
}
