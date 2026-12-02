export const aiFeatures = ["assistant", "thin_reading", "quick_ask", "workspace_agent", "visualization", "research", "other"];
export const aiModes = ["cloud", "direct", "visualization", "chatgpt_plan", "codex"];
export const aiPhases = ["admission", "connection", "provider", "response", "accounting", "poll", "download", "render", "execution"];
export const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const tracePattern = /^trace_[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const versionPattern = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[a-z]{1,12}(?:\.\d{1,6})?)?$/;
export const visualizationDiagnosticCodes = ["partial_generation_failed", "provider_result_recovery_required", "internal_failure", "provider_unavailable", "provider_timeout", "modality_unavailable", "validation_failed", "evidence_invalid", "capability_unauthorized", "source_access_revoked", "preference_disabled", "quota_exhausted", "stale_artifact"];
export const aiQueueMaxAge = 72 * 60 * 60 * 1000;

const classifications = {
  platform_quota: ["admission", "平台每日额度触顶", ["model_platform_quota_exhausted"]],
  personal_quota: ["admission", "账号额度不足", ["model_user_quota_exhausted", "model_quota_exhausted", "model_quota_insufficient", "visualization_quota_exceeded", "visualization_quota_unconfigured", "quota_exceeded", "quota_exhausted", "model_quota_day_changed"]],
  account: ["admission", "账号登录或使用权限异常", ["model_account_ineligible", "account_session_changed", "account_auth_required", "desktop_auth", "chatgpt_plan_usage_not_authorized", "chatgpt_refresh_failed_sign_in_required", "preference_disabled", "access_token_invalid", "authorization_required", "visualization_entitlement_revoked", "visualization_source_access_revoked", "visualization_not_allowed", "visualization_preference_disabled", "source_access_revoked", "entitlement_revoked", "capability_unauthorized", "visualization_explicit_request_not_allowed", "visualization_modality_not_allowed"]],
  concurrency: ["admission", "请求过多或已有请求在处理", ["model_request_in_progress", "model_concurrency_limited", "model_source_rate_limited", "model_rate_limited", "model_request_rate_limited", "model_request_expired", "model_request_replayed"]],
  invalid_request: ["admission", "请求数据不符合要求", ["model_request_invalid", "model_prompt_invalid", "model_prompt_too_large", "model_images_invalid", "model_images_too_large", "model_images_unsupported", "model_output_format_invalid", "model_output_format_too_large", "visualization_request_invalid", "visualization_request_id_invalid", "visualization_request_id_reused", "visualization_requested_count_invalid", "visualization_artifact_id_invalid", "visualization_node_id_invalid", "request_json_invalid", "request_content_type_invalid", "request_body_too_large", "invalid_json", "body_too_large", "evidence_invalid", "stale_artifact"]],
  upstream_auth: ["provider", "上游拒绝鉴权", ["direct_auth"]],
  upstream_limit: ["provider", "上游限制，具体原因待确认", ["direct_limit"]],
  upstream_rate: ["provider", "上游限流", ["model_provider_rate_limited", "provider_rate_limited"]],
  upstream_rejected: ["provider", "上游拒绝请求", ["model_provider_rejected", "direct_rejected", "provider_rejected"]],
  upstream_unavailable: ["provider", "上游服务不可用", ["model_provider_unavailable", "provider_unavailable", "model_cloud_disabled", "modality_unavailable", "visualization_asset_unavailable"]],
  timeout: ["connection", "连接或请求超时", ["model_provider_timeout", "desktop_timeout", "provider_timeout"]],
  network: ["connection", "连接中断或网络不可达", ["desktop_network"]],
  response_invalid: ["response", "响应不完整或格式无效", ["model_provider_response_invalid", "model_response_incomplete", "provider_response_invalid", "desktop_response_invalid", "visualization_validation_failed", "validation_failed"]],
  accounting: ["accounting", "额度或用量结算异常", ["model_accounting_unavailable", "model_usage_pending"]],
  partial: ["execution", "可视化任务部分失败", ["partial_generation_failed"]],
  recovery: ["execution", "可视化任务需要恢复", ["provider_result_recovery_required"]],
  local_execution: ["execution", "本地工作台执行失败", ["codex_execution_failed", "chatgpt_plan_failed"]],
  unknown: ["execution", "原因待确认", ["unknown", "internal_error", "internal_failure"]]
};

const codes = new Map(Object.entries(classifications).flatMap(([category, [phase, label, entries]]) =>
  entries.map((code) => [code, { category, phase, label }])
));

export function classifyAiError(code) {
  return codes.get(code) ?? codes.get("unknown");
}

export function diagnosticCode(code) {
  return codes.has(code) ? code : "unknown";
}

export function isAiCancellation(error, signal) {
  return signal?.aborted === true || error?.name === "AbortError" ||
    ["model_request_aborted", "visualization_request_aborted", "visualization_request_cancelled", "account_request_cancelled", "account_session_changed", "chatgpt_inference_cancelled", "chatgpt_receiver_closed", "chatgpt_scope_changed", "chatgpt_account_changed"].includes(typeof error === "string" ? error : error?.code ?? error?.message);
}
