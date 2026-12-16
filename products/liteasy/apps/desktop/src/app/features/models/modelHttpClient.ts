import { AiDiagnosticError, aiDiagnosticVersion } from "../ai-diagnostics/aiDiagnostics";
import { accountAuthenticatedFetch, AccountRequestNotDispatchedError } from "../account/accountAuthenticatedFetch";
import { cloudModelErrorMessage } from "./cloudModelErrors";
import type { GenerateAnswerInput, ModelGenerationResult } from "./modelGateway";
import type { ModelExecutionTrace } from "./modelExecution";
import { validateModelImages } from "./modelImages";
import {
  assertModelResponseSize, createBoundedModelFrames, createModelTextBudget,
  MODEL_RESPONSE_LIMITS, modelTextBytes, readBoundedModelStream, readBoundedModelText
} from "./modelResponseBudget";

export type ModelClientSource = "cloud_proxy";
export const cloudModelUsageChanged = "liteasy.cloud-model-usage-changed";

export type ModelTransportRequest = {
  body: string;
  headers: Record<string, string>;
  method: "POST";
  signal?: AbortSignal;
  url: string;
};

export type ModelTransportResponse = {
  body?: ReadableStream<Uint8Array> | null;
  json: () => Promise<unknown>;
  ok: boolean;
  status: number;
};

export type ModelTransport = (
  request: ModelTransportRequest
) => Promise<ModelTransportResponse>;

type BearerModelTransportInput = {
  /**
   * Development-only escape hatch for a loopback dev-cloud whose upstream key
   * stays on the server. Never enable this for a remote endpoint.
   */
  allowUnauthenticatedLocalDev?: boolean;
  fetchImpl?: typeof fetch;
  getAccessToken: () => string | null | undefined;
  getAccountEndpoint?: () => string | undefined;
};

type CreateHttpModelClientInput = {
  endpoint: string;
  source: ModelClientSource;
  transport?: ModelTransport;
};

function buildModelServiceUrl(endpoint: string, stream = false) {
  return `${endpoint.replace(/\/+$/, "")}/v1/model/${stream ? "generate-stream" : "generate"}`;
}

type AnswerPayload = {
  answer: string;
  reasoning_content?: string;
  execution?: {
    backend?: string;
    mode?: string;
    provider?: string;
  };
};

function isAnswerPayload(payload: unknown): payload is AnswerPayload {
  return (
    typeof payload === "object" &&
    payload !== null &&
    "answer" in payload &&
    typeof payload.answer === "string"
  );
}

async function readBackendError(response: ModelTransportResponse) {
  const value = await response.json().catch(() => null);
  const payload = value as { code?: unknown; message?: unknown; error?: unknown; traceId?: unknown } | null;
  const code = typeof payload?.code === "string" ? payload.code
    : [401, 403].includes(response.status) ? "desktop_auth" : "unknown";
  const traceId = typeof payload?.traceId === "string" ? payload.traceId : undefined;
  const trace = traceId ? `（${traceId}）` : "";
  const detail = cloudModelErrorMessage(code) ?? (typeof payload?.message === "string" ? payload.message
    : typeof payload?.error === "string" ? payload.error : typeof payload?.code === "string" ? code : "");
  return { code, detail: detail ? detail + trace : "", traceId };
}

function buildExecutionTrace(
  payload: AnswerPayload,
  endpoint: string,
  source: ModelClientSource
): ModelExecutionTrace {
  const backend = payload.execution?.backend === "dev_cloud" ? "dev_cloud" : "http_service";
  const mode =
    payload.execution?.mode === "live"
      ? "live"
      : "unknown";

  return {
    backend,
    endpoint,
    mode,
    provider: typeof payload.execution?.provider === "string" ? payload.execution.provider : "unknown",
    source
  };
}

async function defaultTransport(request: ModelTransportRequest): Promise<ModelTransportResponse> {
  return accountAuthenticatedFetch(request.url, {
    body: request.body,
    headers: request.headers,
    method: request.method,
    redirect: "error",
    signal: request.signal
  });
}

export function createBearerModelTransport({
  allowUnauthenticatedLocalDev = false,
  fetchImpl = accountAuthenticatedFetch,
  getAccessToken,
  getAccountEndpoint
}: BearerModelTransportInput): ModelTransport {
  return async (request) => {
    let accessToken = getAccessToken()?.trim();
    const url = new URL(request.url);
    const local = url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (accessToken && getAccountEndpoint) {
      const endpoint = getAccountEndpoint();
      if (!endpoint || new URL(endpoint).origin !== url.origin) {
        if (!(allowUnauthenticatedLocalDev && local)) throw new Error("云端模型地址与当前账号服务不匹配。");
        accessToken = undefined;
      }
    }
    if (!accessToken && !(allowUnauthenticatedLocalDev && local)) {
      throw new Error("请先登录 Liteasy 账号使用云端模型，或在设置 → AI 接入中配置自己的 API key。");
    }
    return fetchImpl(request.url, {
      body: request.body,
      headers: {
        ...request.headers,
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
      },
      method: request.method,
      redirect: "error",
      signal: request.signal
    });
  };
}

async function readStreamingAnswer(input: {
  endpoint: string;
  generateInput: GenerateAnswerInput;
  response: ModelTransportResponse;
  source: ModelClientSource;
}) {
  if (!input.response.body) {
    throw new Error(`模型流式响应缺少可读数据（${input.source}）`);
  }
  let answer = "";
  let reasoning = "";
  let completedPayload: AnswerPayload | null = null;
  const budget = createModelTextBudget();
  const frames = createBoundedModelFrames(/\n/, MODEL_RESPONSE_LIMITS.ndjsonFrameBytes, (line) => {
    if (completedPayload || !line.trim()) return;
    let event: unknown;
    try { event = JSON.parse(line); }
    catch { throw new Error(`模型流式响应格式无效（${input.source}）`); }
    if (!event || typeof event !== "object") return;
    if ("type" in event && event.type === "error") {
      const localized = "code" in event ? cloudModelErrorMessage(event.code) : null;
      const detail = localized ?? ("message" in event && typeof event.message === "string" ? event.message
        : "code" in event && typeof event.code === "string" ? event.code
          : "error" in event && typeof event.error === "string" ? event.error : "unknown_stream_error");
      const trace = "traceId" in event && typeof event.traceId === "string" ? `（${event.traceId}）` : "";
      throw new AiDiagnosticError(`模型流式请求失败（${input.source}）：${detail}${trace}`,
        "code" in event && typeof event.code === "string" ? event.code : "unknown", input.response.status,
        "traceId" in event && typeof event.traceId === "string" ? event.traceId : undefined);
    }
    if ("type" in event && event.type === "delta" && "delta" in event && typeof event.delta === "string") {
      budget.answer(event.delta);
      answer += event.delta;
      input.generateInput.onDelta?.(event.delta, answer);
    }
    if ("type" in event && event.type === "reasoning_delta" && "delta" in event && typeof event.delta === "string") {
      budget.reasoning(event.delta);
      reasoning += event.delta;
      input.generateInput.onReasoningDelta?.(event.delta, reasoning);
    }
    if ("type" in event && event.type === "completed" && isAnswerPayload(event)) {
      assertModelResponseSize(modelTextBytes(event.answer), MODEL_RESPONSE_LIMITS.answerBytes, "正文");
      if (event.reasoning_content) assertModelResponseSize(modelTextBytes(event.reasoning_content), MODEL_RESPONSE_LIMITS.reasoningBytes, "推理内容");
      completedPayload = event;
    }
  });
  await readBoundedModelStream(input.response.body, (chunk) => {
    frames.push(chunk);
    return !completedPayload;
  }, input.generateInput.signal);
  frames.finish();

  if (!completedPayload) {
    throw new Error(`模型流式响应未正常完成（${input.source}）`);
  }
  if (input.generateInput.requireTerminal && !(completedPayload as AnswerPayload).answer.trim()) throw new Error("模型完成回执没有可保存的正文。");
  return {
    ...(input.generateInput.requireTerminal ? { terminal: "completed" as const } : {}),
    answer: (completedPayload as AnswerPayload).answer || answer,
    trace: buildExecutionTrace(completedPayload as AnswerPayload, input.endpoint, input.source)
  };
}

export function createHttpModelClient({
  endpoint,
  source,
  transport = defaultTransport
}: CreateHttpModelClientInput) {
  return async (input: GenerateAnswerInput): Promise<ModelGenerationResult> => {
    input.signal?.throwIfAborted();
    validateModelImages(input.images);
    const attempt = input.diagnosticAttempt;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Idempotency-Key": attempt?.attemptId ?? crypto.randomUUID()
    };
    if (attempt?.includeContext) {
      headers["X-Liteasy-AI-Context"] = [attempt.feature, attempt.operationId, aiDiagnosticVersion, attempt.retryId ?? "", attempt.trackRecovery ? 1 : 0].join(";");
    }
    const transportRequest: ModelTransportRequest = {
      body: JSON.stringify({
        capability: input.capability ?? "other",
        ...(input.outputFormat ? { outputFormat: input.outputFormat } : {}),
        prompt: input.prompt,
        ...(input.images?.length ? { images: input.images } : {})
      }),
      headers,
      method: "POST",
      url: buildModelServiceUrl(endpoint, Boolean(input.onDelta))
    };
    if (input.signal) {
      transportRequest.signal = input.signal;
    }
    let receivedResponse = false;
    try {
      const response = await transport(transportRequest);
      receivedResponse = true;
      if (input.signal?.aborted) await response.body?.cancel(input.signal.reason).catch(() => undefined);
      input.signal?.throwIfAborted();

      if (!response.ok) {
        const { code, detail, traceId } = await readBackendError(response);
        if (input.images?.length && /model_request_invalid|model request is invalid|model_images_unsupported|does not support image/i.test(detail ?? ""))
          throw new AiDiagnosticError("当前云端服务或所选模型尚不支持图片上下文。请更新服务或选择支持图片的模型连接后重试。", code, response.status, traceId);
        throw new AiDiagnosticError(
          detail
            ? `模型服务请求失败（${source} ${response.status}）：${detail}`
            : `模型服务请求失败（${source} ${response.status}）`, code, response.status, traceId
        );
      }

      if (input.onDelta) {
        return await readStreamingAnswer({ endpoint, generateInput: input, response, source });
      }

      const payload = response.body
        ? JSON.parse(await readBoundedModelText(response.body, input.signal))
        : await response.json();
      input.signal?.throwIfAborted();
      if (!isAnswerPayload(payload)) {
        throw new Error(`模型服务返回格式无效（${source}）`);
      }

      assertModelResponseSize(modelTextBytes(payload.answer), MODEL_RESPONSE_LIMITS.answerBytes, "正文");
      if (typeof payload.reasoning_content === "string") {
        assertModelResponseSize(modelTextBytes(payload.reasoning_content), MODEL_RESPONSE_LIMITS.reasoningBytes, "推理内容");
        input.onReasoningDelta?.(payload.reasoning_content, payload.reasoning_content);
      }
      return {
        answer: payload.answer,
        trace: buildExecutionTrace(payload, endpoint, source)
      };
    } catch (error) {
      if (error instanceof AiDiagnosticError || input.signal?.aborted ||
        error instanceof AccountRequestNotDispatchedError || error instanceof Error && error.name === "AbortError") throw error;
      if (error instanceof TypeError && !receivedResponse) throw new AiDiagnosticError(error.message, "desktop_network");
      if (error instanceof Error && receivedResponse) throw new AiDiagnosticError(error.message, "desktop_response_invalid");
      throw error;
    } finally {
      globalThis.dispatchEvent?.(new Event(cloudModelUsageChanged));
    }
  };
}
