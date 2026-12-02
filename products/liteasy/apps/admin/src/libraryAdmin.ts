import { AdminApiError } from "./api";
import type { LibraryTarget } from "./types";

export function formatBytes(bytes: number | null) {
  if (bytes === null) return "未配置";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let amount = bytes;
  let unit = 0;
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024;
    unit += 1;
  }
  return `${amount.toLocaleString("zh-CN", { maximumFractionDigits: unit ? 2 : 0 })} ${units[unit]}`;
}

export const capacityUnits = { B: 1n, MiB: 1048576n, GiB: 1073741824n };
export type CapacityUnit = keyof typeof capacityUnits;

export function capacityBytes(raw: string, unit: CapacityUnit) {
  const value = raw.trim();
  if (value.length > 64 || !/^\d+(?:\.\d+)?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const numerator = BigInt(whole + fraction) * capacityUnits[unit];
  const denominator = 10n ** BigInt(fraction.length);
  if (numerator % denominator !== 0n || numerator / denominator > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(numerator / denominator);
}

export function normalizedReason(value: string, min: number) {
  const normalized = value.normalize("NFKC").trim();
  return normalized.length >= min && normalized.length <= 1000 ? normalized : null;
}

export function requiresAuthentication(error: unknown) {
  return error instanceof AdminApiError && (error.status === 401 ||
    ["mfa_required", "fresh_authentication_required"].includes(error.code));
}

export function libraryAdminError(error: unknown, fallback: string) {
  if (requiresAuthentication(error)) return "请重新验证 MFA，然后重新确认操作。";
  if (!(error instanceof AdminApiError)) return fallback;
  const messages: Record<string, string> = {
    quota_scope_not_found: "找不到该账号或可管理的组织，请重新选择文献库。",
    quota_revision_conflict: "上限已被其他操作更新。请核对最新上限后重新确认。",
    quota_limit_invalid: "容量必须能精确换算成非负整数字节，且不能超过系统上限。",
    admin_reason_invalid: "请填写规范化后 8–1,000 个字符的调整原因。",
    support_grantee_not_admin: "受托人已不可用或没有有效的平台管理员角色，请重新选择。",
    platform_admin_required: "此操作需要有效的平台管理员角色。",
    library_document_invalid: "请输入支持事项中提供的完整文献 ID。",
    library_document_not_found: "该文献不属于所选文献库，或目前没有可下载的 PDF。",
    support_access_required: "该授权已过期、已撤销，或当前账号不是受托人。",
    support_grant_not_found: "该授权已被撤销或当前不可用。"
  };
  const message = messages[error.code] ?? fallback;
  return error.traceId ? `${message}（${error.traceId}）` : message;
}

const quotaDraftKey = "liteasy-admin-storage-quota-draft";
export type StorageQuotaDraft = { actor: string; expiresAt: number; target: LibraryTarget; amount: string; unit: CapacityUnit; reason: string };

export function readStorageQuotaDraft(actor: string): StorageQuotaDraft | null {
  try {
    const draft: StorageQuotaDraft = JSON.parse(sessionStorage.getItem(quotaDraftKey) ?? "null");
    if (draft?.actor === actor && draft.expiresAt > Date.now() &&
        (draft.target.scopeType === "user" || draft.target.scopeType === "organization") &&
        Object.hasOwn(capacityUnits, draft.unit)) return draft;
  } catch { /* Storage may be unavailable. */ }
  return null;
}

export function saveStorageQuotaDraft(draft: Omit<StorageQuotaDraft, "expiresAt">) {
  try {
    sessionStorage.setItem(quotaDraftKey, JSON.stringify({ ...draft, expiresAt: Date.now() + 15 * 60_000 }));
  } catch { /* Storage may be unavailable. */ }
}

export function clearStorageQuotaDraft() {
  try { sessionStorage.removeItem(quotaDraftKey); } catch { /* Storage may be unavailable. */ }
}
