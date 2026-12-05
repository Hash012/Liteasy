import { VisualizationProviderError } from "./visualizationProviderGateway.mjs";

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function responseText(body) {
  if (typeof body?.output_text === "string" && body.output_text.trim()) return body.output_text;
  if (!Array.isArray(body?.output)) return null;
  for (const output of body.output) {
    if (!Array.isArray(output?.content)) continue;
    for (const content of output.content) {
      if (typeof content?.text === "string" && content.text.trim()) return content.text;
    }
  }
  return null;
}

const validTokens = (value) => Number.isSafeInteger(value) && value >= 0;

function usageUnits(value) {
  const usage = object(value);
  if (!usage) return null;
  const units = usage.total_tokens ?? usage.totalTokens ?? usage.units;
  return validTokens(units) ? units : null;
}

function tokenUsage(value) {
  const input = value?.input_tokens ?? value?.prompt_tokens;
  const output = value?.output_tokens ?? value?.completion_tokens;
  const total = usageUnits(value);
  if (validTokens(input) && validTokens(output) && (total === null || total >= input + output)) {
    const cached = value?.input_tokens_details?.cached_tokens ?? value?.prompt_tokens_details?.cached_tokens;
    return {
      inputTokens: input, outputTokens: output, cachedTokens: validTokens(cached) ? Math.min(input, cached) : 0,
      unclassifiedTokens: total === null ? 0 : total - input - output
    };
  }
  return total === null ? undefined : { unclassifiedTokens: total };
}

function providerFailure(body, usage) {
  const error = new VisualizationProviderError("visualization_provider_response_invalid");
  error.usage = usage;
  const cost = explicitCost(body);
  if (cost) error.cost = cost;
  return error;
}

function explicitCost(body) {
  const cost = object(body?.cost);
  const units = usageUnits(body?.usage);
  if (!cost || typeof body?.id !== "string" || !body.id.trim() || body.id.length > 240 ||
    typeof cost.amount !== "number" || !Number.isFinite(cost.amount) || cost.amount < 0 ||
    typeof cost.currency !== "string" || !/^[A-Z]{3}$/.test(cost.currency) || units === null) {
    return null;
  }
  return {
    amount: cost.amount,
    currency: cost.currency,
    providerRequestId: body.id,
    units
  };
}

function structuredPayload(payload) {
  if (!object(payload) || typeof payload.prompt !== "string" || !payload.prompt.trim() ||
    payload.prompt.length > 256 * 1024 || typeof payload.schemaName !== "string" ||
    !/^[A-Za-z][A-Za-z0-9_-]{0,119}$/.test(payload.schemaName) || !object(payload.schema)) {
    throw new VisualizationProviderError("visualization_provider_request_invalid");
  }
  return payload;
}

async function jsonResponse(response) {
  const body = await response?.json().catch(() => null);
  if (!response?.ok) {
    const error = new VisualizationProviderError("visualization_provider_unavailable");
    error.usage = tokenUsage(body?.usage);
    const cost = explicitCost(body);
    if (cost) error.cost = cost;
    throw error;
  }
  if (!object(body)) throw new VisualizationProviderError("visualization_provider_response_invalid");
  return body;
}

async function generateStructured({ payload: payloadInput, request, route, beforeSubmit }) {
  if (typeof request !== "function" || !object(route) || typeof route.model !== "string") {
    throw new VisualizationProviderError("visualization_provider_request_invalid");
  }
  const payload = structuredPayload(payloadInput);
  const format = {
    name: payload.schemaName, schema: payload.schema, strict: true, type: "json_schema"
  };
  const generation = { input: payload.prompt, model: route.model, text: { format } };
  const init = { headers: { "content-type": "application/json" }, method: "POST" };
  if (beforeSubmit) {
    const countEndpoint = new URL(route.endpoint);
    countEndpoint.pathname = countEndpoint.pathname.replace(/\/$/, "") + "/input_tokens";
    const count = await jsonResponse(await request(countEndpoint, {
      ...init, body: JSON.stringify({ ...generation, truncation: "disabled" })
    }));
    if (!Number.isSafeInteger(count.input_tokens) || count.input_tokens < 1) {
      throw new VisualizationProviderError("visualization_provider_response_invalid");
    }
    generation.max_output_tokens = await beforeSubmit(count.input_tokens, 16, 8192);
    generation.truncation = "disabled";
  }
  const body = await jsonResponse(await request(route.endpoint, { ...init, body: JSON.stringify(generation) }));
  const usage = tokenUsage(body.usage);
  const text = responseText(body);
  if (!text) throw providerFailure(body, usage);
  const cost = explicitCost(body);
  return { ...(usage ? { usage } : {}), ...(cost ? { cost } : {}), text };
}

function imagePayload(payload) {
  if (!object(payload) || typeof payload.prompt !== "string" || !payload.prompt.trim() || payload.prompt.length > 32_000 ||
    !Number.isSafeInteger(payload.width) || !Number.isSafeInteger(payload.height) || payload.width < 1 || payload.height < 1 ||
    payload.width > 4096 || payload.height > 4096) {
    throw new VisualizationProviderError("visualization_provider_request_invalid");
  }
  return payload;
}

async function generateImage({ payload: payloadInput, request, route, beforeSubmit }) {
  if (typeof request !== "function" || !object(route) || typeof route.model !== "string") {
    throw new VisualizationProviderError("visualization_provider_request_invalid");
  }
  const payload = imagePayload(payloadInput);
  if (beforeSubmit) await beforeSubmit(0, 40_000, 40_000);
  const response = await request(route.endpoint, {
    body: JSON.stringify({
      model: route.model,
      output_format: "png",
      prompt: payload.prompt,
      quality: "medium",
      size: `${payload.width}x${payload.height}`
    }),
    headers: { "content-type": "application/json" },
    method: "POST",
    responseMaxBytes: 16 * 1024 * 1024
  });
  const body = await jsonResponse(response);
  const encoded = body?.data?.[0]?.b64_json;
  const usage = tokenUsage(body.usage) ?? (beforeSubmit && (encoded || body?.data?.[0]?.url) ? { convertedTokens: 40_000 } : undefined);
  if (typeof encoded !== "string" || encoded.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw providerFailure(body, usage);
  }
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length === 0 || bytes.length > 16 * 1024 * 1024) {
    throw providerFailure(body, usage);
  }
  const cost = explicitCost(body);
  return { bytes, ...(usage ? { usage } : {}), ...(cost ? { cost } : {}), mimeType: "image/png" };
}

async function probe({ request, route }) {
  if (route.operations.includes("image_generation")) {
    if (route.operations.includes("structured_generation")) {
      throw new VisualizationProviderError("visualization_provider_request_invalid");
    }
    const { bytes } = await generateImage({
      request, route, payload: { prompt: "A plain blue circle on a white background.", width: 1024, height: 1024 }
    });
    if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
      throw new VisualizationProviderError("visualization_provider_response_invalid");
    }
    return { authenticated: true, capabilities: ["image_generation", "validation"], reachable: true };
  }
  if (typeof request !== "function" || !object(route) || typeof route.model !== "string") {
    throw new VisualizationProviderError("visualization_provider_request_invalid");
  }
  const response = await request(route.endpoint, {
    body: JSON.stringify({
      input: "Return an empty JSON object.",
      model: route.model,
      text: {
        format: {
          name: "liteasy_visualization_probe",
          schema: { additionalProperties: false, properties: {}, required: [], type: "object" },
          strict: true,
          type: "json_schema"
        }
      }
    }),
    headers: { "content-type": "application/json" },
    method: "POST"
  });
  const body = await jsonResponse(response);
  try {
    const payload = object(JSON.parse(responseText(body)));
    if (!payload || Object.keys(payload).length !== 0) throw new Error();
  } catch {
    throw new VisualizationProviderError("visualization_provider_response_invalid");
  }
  return {
    authenticated: true,
    capabilities: ["structured_generation", "validation"],
    reachable: true
  };
}

export const openAiCompatibleVisualizationAdapter = Object.freeze({
  generateImage,
  generateStructured,
  probe
});

export const productionVisualizationProviderAdapters = Object.freeze({
  openai: openAiCompatibleVisualizationAdapter,
  "openai-compatible": openAiCompatibleVisualizationAdapter
});
