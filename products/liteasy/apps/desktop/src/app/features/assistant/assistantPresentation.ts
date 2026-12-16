import type { AssistantMode, SelectedSetStatus } from "./assistant.types";
import type { AgentApiErrorCode } from "../agent-api/agentApi.types";

/** Display only: the complete context label and message remain available to the model. */
export function compactContextLabel(label: string) {
  const characters = Array.from(label);
  return characters.length > 20 ? `${characters.slice(0, 20).join("")}…` : label;
}

const assistantErrorMessages: Record<AgentApiErrorCode, string> = {
  confirmation_not_found: "确认请求已失效，请重新执行该操作。",
  execution_failed: "AI 任务未完成，请稍后重试。",
  idempotency_conflict: "请求状态已经变化，请刷新后重试。",
  invalid_request: "请求内容不符合要求，请调整后重试。",
  run_not_found: "AI 任务已失效，请重新发起。",
  session_closed: "AI 会话已结束，请重新打开对话。",
  session_not_found: "AI 会话已失效，请重新登录或重新打开对话。",
  unsupported_operation: "当前 AI 操作暂不支持。"
};

function isAgentApiErrorCode(value: unknown): value is AgentApiErrorCode {
  return typeof value === "string" && value in assistantErrorMessages;
}

function assistantErrorCode(error: unknown): AgentApiErrorCode | "assistant_service_unavailable" {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    isAgentApiErrorCode(error.code)
  ) return error.code;
  return "assistant_service_unavailable";
}

export function getModeLabel(mode: AssistantMode) {
  if (mode === "command") {
    return "命令";
  }

  if (mode === "qa") {
    return "问答";
  }

  return "名词解释";
}

export function getModeHint(mode: AssistantMode) {
  if (mode === "command") {
    return "输入 / 开始软件命令；普通输入会结合 PDF 选区或当前文献上下文回答。";
  }

  if (mode === "qa") {
    return "普通输入会结合 PDF 选区或当前文献上下文回答。";
  }

  return "输入要解释的概念，助手会结合当前论文上下文给出简明说明。";
}

export function getSelectedSetReadyMessage(selectedSetStatus: SelectedSetStatus) {
  if (selectedSetStatus.selectedCount === 0) {
    return "用 @ 添加论文上下文，或从顶栏 AI 工作台选择论文和能力。";
  }

  if (selectedSetStatus.importedCount < selectedSetStatus.selectedCount) {
    return "请先将当前选中文献集导入 AI 流程，再进行问答或解释。";
  }

  return null;
}

export function getAssistantErrorMessage(
  error: unknown,
  _options: { developerDiagnostics?: boolean } = {}
) {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
    const hints = new Map([
      ["model_provider_timeout", "模型响应超时，请缩小资料范围后重试。"],
      ["desktop_timeout", "连接超时，请检查网络后重试。"],
      ["model_response_incomplete", "模型响应中断，未收到完整结果，请重试。"],
      ["model_provider_rate_limited", "模型请求过于频繁，请稍后重试。"],
      ["model_prompt_too_large", "资料超出模型输入限制，请减少资料后重试。"],
      ["source_access_revoked", "当前账号无法访问来源，请检查文献授权。"]
    ]);
    const hint = hints.get(error.code);
    if (hint) return hint;
  }
  const code = assistantErrorCode(error);
  return code === "assistant_service_unavailable"
    ? "暂时无法回复，请稍后重试。"
    : assistantErrorMessages[code];
}

export function getAuditVerdictLabel(verdict: "pass" | "review" | "fail") {
  if (verdict === "pass") {
    return "通过";
  }

  if (verdict === "review") {
    return "需复核";
  }

  return "未通过";
}
