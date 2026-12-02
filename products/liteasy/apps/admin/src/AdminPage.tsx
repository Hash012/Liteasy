import { Button, MessageBar, MessageBarBody, Spinner } from "@fluentui/react-components";
import { type ReactNode } from "react";
import { AdminApiError } from "./api";

export function adminError(error: unknown) {
  if (error instanceof AdminApiError) {
    if (error.code === "mfa_required" || error.code === "fresh_authentication_required") return "请重新验证 MFA 后继续。";
    if (error.code === "ANNOTATION_DELETE_HAS_CHILDREN" || error.code === "ANNOTATION_DELETE_CONFLICT") return error.message;
    if (error.status === 409) return "记录已变化，请重新核对后再操作。";
    return [error.message, error.traceId].filter(Boolean).join(" · ");
  }
  return "请求失败，请重试。";
}

export function AdminPageActions({ children }: { children: ReactNode }) {
  return <div className="admin-page-actions">{children}</div>;
}

export function AdminPageStatus({ loading, error, retry, updatedAt, empty }: {
  loading?: boolean; error?: unknown; retry?: () => void; updatedAt?: number; empty?: boolean;
}) {
  return <>
    {loading && <Spinner size="tiny" label="正在加载" />}
    {Boolean(error) && <MessageBar intent="error"><MessageBarBody>{adminError(error)}{" "}
      {retry && <Button size="small" onClick={retry}>重试</Button>}</MessageBarBody></MessageBar>}
    {updatedAt !== undefined && <small className="admin-last-updated">更新于 {new Date(updatedAt).toLocaleString("zh-CN")}</small>}
    {!loading && !error && empty && <div className="admin-empty">没有符合条件的记录</div>}
  </>;
}
