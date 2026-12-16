import { Field, Input } from "@fluentui/react-components";
import { AdminApiError } from "./api";
import type { ProviderConnection } from "./types";

const providerErrors: Record<string, string> = {
  admin_reason_invalid: "原因须为 8–1,000 字符。",
  provider_credential_not_found: "请先保存所选连接的 API Key。",
  provider_endpoint_invalid: "请输入有效的公网 HTTPS API 基础地址。",
  provider_endpoint_unreachable: "服务器无法解析此公网 API 域名。",
  provider_model_in_use: "此模型已启用或仍有请求在处理。请停用并等待请求结束后重试。",
  provider_model_invalid: "请输入有效的供应商模型 ID。",
  provider_model_test_required: "请先测试当前模型及其密钥。",
  provider_revision_conflict: "配置已变更，请刷新后重试。",
  provider_secret_invalid: "API Key 长度或字符不符合要求。",
  provider_secret_purpose_conflict: "对话与图片生成必须使用不同的 API Key。",
  provider_purpose_invalid: "请选择连接用途。",
  visualization_route_id_invalid: "路由 ID 须为 1–120 个字符，只能使用英文字母、数字、点、下划线、冒号和短横线。",
  visualization_route_revision_conflict: "路由 ID 已存在或版本已变化，请更换 ID 或刷新后编辑已有路由。",
  visualization_route_endpoint_invalid: "请留空自动生成接口地址，或使用以 /responses（结构化生成）或 /images/generations（图片生成）结尾的 HTTPS 地址。",
  visualization_route_operations_invalid: "请检查接口协议和路由用途，图片生成和结构化生成需要分别配置。",
  visualization_reason_invalid: "操作原因去除首尾空白后须为 8–1,000 个字符。",
  visualization_route_in_use: "此路由已启用或仍有请求在处理。请停用并等待请求结束后重试。",
  visualization_route_connection_invalid: "请选择与接口地址匹配且已配置密钥的连接。",
  visualization_route_save_disabled: "请先停用路由，再修改配置。",
  visualization_route_test_required: "请先测试当前路由及其密钥。",
  visualization_provider_unavailable: "接口测试失败，请检查服务商连接、密钥和模型用途。",
  visualization_provider_timeout: "供应商响应超时，请检查连接或调整路由超时。"
};

export function providerError(error: unknown) {
  if (error instanceof AdminApiError) {
    const message = providerErrors[error.code] ?? error.message;
    return error.traceId ? message + "（" + error.traceId + "）" : message;
  }
  return "操作失败，请重试。";
}

export function ProviderReason({ disabled }: { disabled: boolean }) {
  return <Field label="操作原因" hint="8–1,000 字符" required>
    <Input aria-label="操作原因" name="reason" disabled={disabled} minLength={8} maxLength={1000} required />
  </Field>;
}

export function connectionValue(connection: Pick<ProviderConnection, "reference" | "origin">) {
  return connection.reference + " " + connection.origin;
}

export function ConnectionOptions({ connections }: { connections: ProviderConnection[] }) {
  return <>
    <option value="">请选择连接</option>
    {connections.map((item) => <option key={connectionValue(item)} value={connectionValue(item)} disabled={!item.configured}>
      {item.name} · {item.baseUrl}{item.configured ? "" : "（缺少密钥）"}
    </option>)}
  </>;
}
