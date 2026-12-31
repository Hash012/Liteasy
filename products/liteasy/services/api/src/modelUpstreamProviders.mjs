const maximumUpstreamBodyBytes = 4 * 1024 * 1024;
const maximumUpstreamErrorBodyBytes = 16 * 1024;

export class ModelUpstreamError extends Error {
  constructor(code, status, internalDetail) {
    super(code);
    this.name = "ModelUpstreamError";
    this.code = code;
    this.status = status;
    this.internalDetail = internalDetail;
  }
}

function upstreamUrl(baseUrl, path) {
  return `${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

function requestSignal(signal, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function transportError(error, signal) {
  if (signal?.aborted) {
    return new ModelUpstreamError("model_request_aborted", 499, "client request aborted");
  }
  if (error?.name === "TimeoutError" || error?.name === "AbortError") {
    return new ModelUpstreamError("model_provider_timeout", 504, String(error));
  }
  return new ModelUpstreamError("model_provider_unavailable", 503, String(error));
}

async function readChunk(reader, signal) {
  try {
    return await reader.read();
  } catch (error) {
    throw transportError(error, signal);
  }
}

async function readBody(response, signal, maximumBytes = maximumUpstreamBodyBytes) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let byteLength = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await readChunk(reader, signal);
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > maximumBytes) {
        await reader.cancel().catch(() => {});
        throw new ModelUpstreamError(
          "model_provider_response_invalid",
          502,
          `upstream response exceeded ${maximumBytes} bytes`
        );
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

async function readErrorBodyBytes(response, signal, maximumBytes = maximumUpstreamErrorBodyBytes) {
  if (!response.body) return { byteLength: 0, truncated: false };
  const reader = response.body.getReader();
  let byteLength = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await readChunk(reader, signal);
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > maximumBytes) {
        byteLength = maximumBytes;
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
  return { byteLength, truncated };
}

function statusError(response, errorBodyBytes, truncated = false) {
  const status = response.status;
  const diagnostic = `upstream status=${status} errorBodyBytes=${errorBodyBytes}${truncated ? "+" : ""}`;
  if (status === 429) {
    return new ModelUpstreamError("model_provider_rate_limited", 503, diagnostic);
  }
  if (status === 408 || status === 504) {
    return new ModelUpstreamError("model_provider_timeout", 504, diagnostic);
  }
  if (status === 400 || status === 404 || status === 409 || status === 422) {
    return new ModelUpstreamError("model_provider_rejected", 502, diagnostic);
  }
  return new ModelUpstreamError("model_provider_unavailable", 503, diagnostic);
}

async function fetchUpstream(fetchImpl, url, init, signal, timeoutMs) {
  let response;
  try {
    response = await fetchImpl(url, {
      ...init,
      redirect: "error",
      signal: requestSignal(signal, timeoutMs)
    });
  } catch (error) {
    throw transportError(error, signal);
  }
  if (!response.ok) {
    const { byteLength, truncated } = await readErrorBodyBytes(response, signal);
    throw statusError(response, byteLength, truncated);
  }
  return response;
}

async function jsonPayload(response, signal) {
  const text = await readBody(response, signal);
  try {
    return JSON.parse(text);
  } catch {
    throw new ModelUpstreamError(
      "model_provider_response_invalid",
      502,
      "upstream returned invalid JSON"
    );
  }
}

function outputTextFromOpenAi(payload) {
  if (typeof payload?.output_text === "string" && payload.output_text.length > 0) {
    return payload.output_text;
  }
  for (const item of Array.isArray(payload?.output) ? payload.output : []) {
    for (const content of Array.isArray(item?.content) ? item.content : []) {
      if (content?.type === "output_text" && typeof content.text === "string" && content.text.length > 0) {
        return content.text;
      }
    }
  }
  return null;
}

function openAiBody(input, model, stream) {
  return {
    input: input.images?.length ? [{ role: "user", content: [
      { type: "input_text", text: input.prompt },
      ...input.images.flatMap((image) => [
        { type: "input_text", text: image.label },
        { type: "input_image", image_url: `data:${image.mediaType};base64,${image.base64}` },
      ]),
    ] }] : input.prompt,
    model,
    reasoning: { effort: input.reasoningEffort ?? "high" },
    ...(input.outputFormat ? {
      text: {
        format: {
          name: input.outputFormat.name,
          schema: input.outputFormat.schema,
          strict: input.outputFormat.strict,
          type: "json_schema"
        }
      }
    } : {}),
    ...(stream ? { stream: true } : {})
  };
}

async function* ssePayloads(response, signal) {
  if (!response.body) {
    throw new ModelUpstreamError("model_provider_response_invalid", 502, "upstream stream has no body");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let byteLength = 0;

  function readFrame(frame) {
    const data = frame.split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data || data === "[DONE]") return undefined;
    try { return JSON.parse(data); }
    catch { throw new ModelUpstreamError("model_provider_response_invalid", 502, "invalid SSE JSON"); }
  }

  try {
    while (true) {
      const { done, value } = await readChunk(reader, signal);
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > maximumUpstreamBodyBytes) {
        throw new ModelUpstreamError("model_provider_response_invalid", 502, `upstream stream exceeded ${maximumUpstreamBodyBytes} bytes`);
      }
      buffer += decoder.decode(value, { stream: true });
      while (true) {
        const boundary = buffer.match(/\r?\n\r?\n/);
        if (!boundary || boundary.index === undefined) break;
        const frame = readFrame(buffer.slice(0, boundary.index));
        buffer = buffer.slice(boundary.index + boundary[0].length);
        if (frame !== undefined) yield frame;
      }
    }
    const final = readFrame(buffer + decoder.decode());
    if (final !== undefined) yield final;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function providerHeaders(apiKey) {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json"
  };
}

function openAiUsage(payload) {
  const inputTokens = payload?.usage?.input_tokens;
  const outputTokens = payload?.usage?.output_tokens;
  const cachedTokens = payload?.usage?.input_tokens_details?.cached_tokens;
  return [inputTokens, outputTokens, cachedTokens].every((count) => Number.isSafeInteger(count) && count >= 0 && count <= 1_000_000_000) && cachedTokens <= inputTokens
    ? { cachedTokens, inputTokens, outputTokens } : null;
}

function createOpenAiProvider(config, options) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs;
  function request(path, body, signal) {
    return fetchUpstream(fetchImpl, upstreamUrl(config.baseUrl, path), {
      body: JSON.stringify(body), headers: providerHeaders(config.apiKey), method: "POST"
    }, signal, timeoutMs);
  }
  function meteredBody(input, stream) {
    return { ...openAiBody({ ...input, reasoningEffort: config.reasoningEffort }, config.model, stream), max_output_tokens: input.outputLimit, store: false, truncation: "disabled" };
  }
  return Object.freeze({
    supportsImages: true,
    async countInput(input) {
      const { input: content, model, text, reasoning } = openAiBody({ ...input, reasoningEffort: config.reasoningEffort }, config.model, false);
      const response = await request("responses/input_tokens", { input: content, model, text, reasoning, truncation: "disabled" }, input.signal);
      const payload = await jsonPayload(response, input.signal);
      if (!Number.isSafeInteger(payload?.input_tokens) || payload.input_tokens < 1) {
        throw new ModelUpstreamError("model_provider_response_invalid", 502);
      }
      return payload.input_tokens;
    },
    async generateMetered(input) {
      const payload = await jsonPayload(await request("responses", meteredBody(input, false), input.signal), input.signal);
      return { answer: outputTextFromOpenAi(payload), usage: openAiUsage(payload), complete: payload?.status === "completed" };
    },
    async *streamMetered(input) {
      const response = await request("responses", meteredBody(input, true), input.signal);
      for await (const payload of ssePayloads(response, input.signal)) {
        if (payload?.type === "response.output_text.delta" && typeof payload.delta === "string") {
          yield { delta: payload.delta };
        } else if (["response.completed", "response.incomplete", "response.failed"].includes(payload?.type)) {
          yield { usage: openAiUsage(payload.response), complete: payload.type === "response.completed" };
          return;
        }
      }
    }
  });
}

export function createModelUpstreamProviders(config = {}, options = {}) {
  const timeoutMs = config.timeoutMs ?? 120_000;
  const providers = {};
  if (config.providers?.openai) {
    const connection = config.providers.openai;
    providers.openai = createOpenAiProvider({ ...connection,
      reasoningEffort: connection.reasoningEffort ?? config.reasoningEffort ?? "high" }, { ...options, timeoutMs });
  }
  return Object.freeze(providers);
}

export async function probeMeteredModel(provider) {
  const input = {
    prompt: "Reply with the single word OK.",
    outputLimit: 64,
    signal: AbortSignal.timeout(20_000)
  };
  try {
    if (await provider.countInput(input) < 1) return false;
    const regular = await provider.generateMetered(input);
    if (!regular.complete || !regular.answer?.trim() || !regular.usage) return false;
    let receivedText = false;
    for await (const event of provider.streamMetered(input)) {
      if (event.delta?.trim()) receivedText = true;
      if (event.complete !== undefined) return receivedText && event.complete && Boolean(event.usage);
    }
  } catch {
    return false;
  }
  return false;
}
