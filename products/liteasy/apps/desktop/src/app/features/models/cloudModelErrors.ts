const cloudModelErrors = {
  model_quota_exhausted: { message: "今日云端模型额度已用完，将在北京时间 00:00 重置。", retryable: false },
  model_quota_insufficient: { message: "剩余额度不足以完成本次请求。可缩短输入，或等待北京时间 00:00 重置。", retryable: false },
  model_platform_quota_exhausted: { message: "云端模型今日已达平台用量上限。", retryable: false },
  model_request_rate_limited: { message: "云端请求过于频繁，请稍后重试。", retryable: true },
  model_account_ineligible: { message: "云端模型需要登录状态正常且邮箱已验证的 Liteasy 账号。", retryable: false },
  model_cloud_disabled: { message: "云端模型暂不可用。", retryable: false },
  model_usage_pending: { message: "本次请求的用量尚未确认，请稍后在设置中查看。", retryable: false }
} as const;

export function cloudModelErrorMessage(code: unknown) {
  return typeof code === "string" && Object.hasOwn(cloudModelErrors, code)
    ? cloudModelErrors[code as keyof typeof cloudModelErrors].message : null;
}

export function identifyCloudModelError(message: string) {
  if (!message.includes("（cloud_proxy")) return null;
  const entry = Object.entries(cloudModelErrors).find(([, error]) => message.includes(error.message));
  return entry ? { code: entry[0], ...entry[1] } : null;
}
