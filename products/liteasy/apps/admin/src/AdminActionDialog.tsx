import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Textarea } from "@fluentui/react-components";
import { AdminPageStatus } from "./AdminPage";

export function AdminActionDialog({ title, detail, consequence, busy, range, reason, onReason, onClose, onConfirm, error, reauthenticate }: {
  title: string; detail: string; consequence?: string; busy: boolean; range?: { min: number; max: number; normalize?: boolean };
  reason: string; onReason: (value: string) => void; onClose: () => void;
  onConfirm: (reason: string) => void; error?: unknown; reauthenticate?: () => void;
}) {
  const value = (range?.normalize ? reason.normalize("NFKC") : reason).trim();
  const valid = !range || (value.length >= range.min && value.length <= range.max);
  return <Dialog open onOpenChange={(_, data) => { if (!data.open && !busy) onClose(); }}>
    <DialogSurface><DialogBody><DialogTitle>{title}</DialogTitle><DialogContent>
      <p className="admin-confirm-detail">{detail}</p>
      {consequence && <p>{consequence}</p>}
      {range && <Field label="原因" required hint={`去除首尾空白后须有 ${range.min}–${range.max} 个字符（当前 ${value.length} 个）。`}>
        <Textarea autoFocus value={reason} onChange={(_, data) => onReason(data.value)} />
      </Field>}
      <AdminPageStatus error={error} />
    </DialogContent><DialogActions>
      <Button disabled={busy} onClick={onClose}>取消</Button>
      {reauthenticate ? <Button appearance="primary" disabled={busy} onClick={reauthenticate}>重新验证 MFA</Button>
        : <Button appearance="primary" disabled={busy || !valid} onClick={() => onConfirm(value)}>确认提交</Button>}
    </DialogActions></DialogBody></DialogSurface>
  </Dialog>;
}
