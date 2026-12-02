import { AiDiagnosticError, beginAiOperation } from "../ai-diagnostics/aiDiagnostics";
import type { GenerateAnswerInput, ModelGenerationResult } from "./modelGateway";
import { directModelTransport, type DirectModelTransport } from "./directModelTransport";
import { validateDirectModelConfig, type DirectModelConfig } from "./modelProviders";
import { assertModelResponseSize, createBoundedModelFrames, createModelTextBudget, MODEL_RESPONSE_LIMITS, modelTextBytes } from "./modelResponseBudget";
import { validateModelImages } from "./modelImages";

function parseResponseJson(value: string) {
  try { return JSON.parse(value); }
  catch { throw new AiDiagnosticError("模型响应格式无效，请检查 API 协议与服务商状态。", "desktop_response_invalid"); }
}

export function buildDirectModelBody(config: DirectModelConfig, input: GenerateAnswerInput) {
  validateModelImages(input.images);
  const prompt = input.outputFormat
    ? `${input.prompt}\n\nReturn only JSON matching this schema, without Markdown fences:\n${JSON.stringify(input.outputFormat.schema)}`
    : input.prompt;
  const body: Record<string, unknown> = {
    model: config.model,
    messages: [{ role: "user", content: input.images?.length ? [
      { type: "text", text: prompt },
      ...input.images.flatMap((image) => [
        { type: "text", text: image.label },
        config.protocol === "anthropic"
          ? { type: "image", source: { type: "base64", media_type: image.mediaType, data: image.base64 } }
          : { type: "image_url", image_url: { url: `data:${image.mediaType};base64,${image.base64}` } },
      ]),
    ] : prompt }],
    stream: Boolean(input.onDelta)
  };
  if (input.maxOutputTokens !== undefined && (!Number.isInteger(input.maxOutputTokens) || input.maxOutputTokens < 1 || input.maxOutputTokens > 8192)) throw new Error("输出令牌预算无效。");
  if (config.protocol === "anthropic") body.max_tokens = input.maxOutputTokens ?? 8192;
  else if (input.maxOutputTokens !== undefined) body.max_tokens = input.maxOutputTokens;
  if (config.protocol !== "anthropic" && input.outputFormat && config.outputFormat !== "prompt") {
    body.response_format = config.outputFormat === "json_schema"
      ? { type: "json_schema", json_schema: input.outputFormat }
      : { type: "json_object" };
  }
  return body;
}

function textContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => part?.type === "text" ? part.text ?? "" : "").join("");
  return "";
}

// Decode bytes incrementally: UTF-8 characters and SSE frames can cross IPC chunks.
export function createDirectModelStream(protocol: DirectModelConfig["protocol"], onDelta: NonNullable<GenerateAnswerInput["onDelta"]>, onReasoningDelta?: GenerateAnswerInput["onReasoningDelta"], requireTerminal = false) {
  const budget = createModelTextBudget();
  let answer = "";
  let reasoning = "";
  let completed = false;
  let successfulStop = false;
  let failure: Error | undefined;
  function frame(raw: string) {
    const data = raw.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (!data) return;
    if (data === "[DONE]") { completed = true; return; }
    const event = parseResponseJson(data);
    if (event.error || event.type === "error") throw new AiDiagnosticError("模型服务返回流式错误，请检查服务商状态及模型额度。", "direct_rejected");
    let delta = "";
    let reasoningDelta = "";
    let limitReached = false;
    if (protocol === "anthropic") {
      if (event.type === "content_block_start" && event.content_block?.type === "text") delta = event.content_block.text ?? "";
      if (event.type === "content_block_delta" && event.delta?.type === "text_delta") delta = event.delta.text ?? "";
      if (event.type === "content_block_start" && event.content_block?.type === "thinking") reasoningDelta = event.content_block.thinking ?? "";
      if (event.type === "content_block_delta" && event.delta?.type === "thinking_delta") reasoningDelta = event.delta.thinking ?? "";
      if (event.type === "message_stop") completed = true;
      if (event.type === "message_delta" && ["end_turn", "stop_sequence"].includes(event.delta?.stop_reason)) successfulStop = true;
      limitReached = event.type === "message_delta" && event.delta?.stop_reason === "max_tokens";
    } else {
      const choice = event.choices?.[0];
      if (choice?.finish_reason === "stop") successfulStop = true;
      limitReached = choice?.finish_reason === "length";
      if (choice?.finish_reason === "content_filter") throw new Error("模型服务未能返回内容，请调整请求后重试。");
      delta = textContent(choice?.delta?.content);
      reasoningDelta = textContent(choice?.delta?.reasoning_content ?? choice?.delta?.reasoning);
    }
    if (reasoningDelta) { budget.reasoning(reasoningDelta); reasoning += reasoningDelta; onReasoningDelta?.(reasoningDelta, reasoning); }
    if (delta) { budget.answer(delta); answer += delta; onDelta(delta, answer); }
    if (limitReached) throw new Error("模型输出达到长度上限，请缩小生成范围后重试。");
  }
  const frames = createBoundedModelFrames(/\r?\n\r?\n/, MODEL_RESPONSE_LIMITS.sseFrameBytes, frame);
  return {
    push(chunk: Uint8Array) {
      if (failure) throw failure;
      try { frames.push(chunk); }
      catch (error) {
        failure = error instanceof Error ? error : new Error("模型流式响应无效。");
        throw failure;
      }
    },
    finish() {
      if (failure) throw failure;
      frames.finish();
      if (!completed) throw new Error("模型连接提前结束，响应未完成，请重试。");
      if (requireTerminal && !successfulStop) throw new Error("模型未提供正常完成回执，已保留部分回答。");
      if (!answer.trim()) throw new Error("模型未返回文本，请检查所选模型是否支持对话。");
      return answer;
    }
  };
}

export function createDirectModelClient(inputConfig: DirectModelConfig, transport: DirectModelTransport = directModelTransport) {
  return async (input: GenerateAnswerInput): Promise<ModelGenerationResult> => {
    const operation = input.diagnosticAttempt ? undefined : beginAiOperation("other", "direct");
    const attempt = operation?.start();
    let phase: "admission" | "response" | "connection" = "admission";
    try {
      input.signal?.throwIfAborted();
      const config = validateDirectModelConfig(inputConfig);
      const stream = input.onDelta ? createDirectModelStream(config.protocol, input.onDelta, input.onReasoningDelta, input.requireTerminal) : undefined;
      const body = buildDirectModelBody(config, input);
      phase = "connection";
      const raw = await transport({ config, body, signal: input.signal, onChunk: stream?.push });
      phase = "response";
      input.signal?.throwIfAborted();
      let answer: string;
      if (stream) answer = stream.finish();
      else {
        assertModelResponseSize(modelTextBytes(raw), MODEL_RESPONSE_LIMITS.wireBytes, "响应数据");
        const result = parseResponseJson(raw);
        const stop = config.protocol === "anthropic" ? result.stop_reason : result.choices?.[0]?.finish_reason;
        answer = textContent(config.protocol === "anthropic" ? result.content : result.choices?.[0]?.message?.content);
        const reasoning = config.protocol === "anthropic"
          ? (result.content ?? []).filter((part: { type: string }) => part.type === "thinking").map((part: { thinking: string }) => part.thinking).join("\n")
          : textContent(result.choices?.[0]?.message?.reasoning_content ?? result.choices?.[0]?.message?.reasoning);
        assertModelResponseSize(modelTextBytes(answer), MODEL_RESPONSE_LIMITS.answerBytes, "正文");
        if (reasoning) {
          assertModelResponseSize(modelTextBytes(reasoning), MODEL_RESPONSE_LIMITS.reasoningBytes, "推理内容");
          input.onReasoningDelta?.(reasoning, reasoning);
        }
        if (stop === "length" || stop === "max_tokens") throw new Error("模型输出达到长度上限，请缩小生成范围后重试。");
        if (input.requireTerminal && !["stop", "end_turn", "stop_sequence"].includes(stop)) throw new Error("模型未提供正常完成回执。");
        if (!answer.trim()) throw new Error("模型未返回文本，请检查所选模型是否支持对话。");
      }
      return { answer, ...(input.requireTerminal ? { terminal: "completed" as const } : {}), trace: { backend: "direct_api", endpoint: config.endpoint, mode: "live", provider: config.provider, source: "direct_api" } };
    } catch (error) {
      const typed = error instanceof AiDiagnosticError || input.signal?.aborted || !(error instanceof Error) || error.name === "AbortError"
        ? error : new AiDiagnosticError(error.message, phase === "admission" ? "model_request_invalid"
          : phase === "response" ? "desktop_response_invalid" : "unknown", undefined, undefined, phase);
      if (attempt) operation?.failure(attempt, typed, input.signal);
      throw typed;
    }
  };
}
