import { ModelUpstreamError } from "./modelUpstreamProviders.mjs";
import { maxCloudRequestTokens } from "./cloudModelUsageRepository.mjs";
import { ModelProxyError } from "./modelProxyError.mjs";
import { AccountLifecycleError } from "./accountLifecycleError.mjs";
export { ModelProxyError } from "./modelProxyError.mjs";

const maximumPromptChars = 240_000;
const maximumOutputChars = 2_000_000;
const maximumSchemaBytes = 64 * 1024;

const maximumOutputTokens = 16_384;
const minimumOutputTokens = 16;

function exactFields(value, allowed, code) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.has(key))) {
    throw new ModelProxyError(code);
  }
}

function outputFormat(value) {
  if (value === undefined) return undefined;
  exactFields(value, new Set(["name", "schema", "strict"]), "model_output_format_invalid");
  if (typeof value.name !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value.name) ||
    value.strict !== true || !value.schema || typeof value.schema !== "object" || Array.isArray(value.schema)) {
    throw new ModelProxyError("model_output_format_invalid");
  }
  const serialized = JSON.stringify(value.schema);
  if (Buffer.byteLength(serialized, "utf8") > maximumSchemaBytes) {
    throw new ModelProxyError("model_output_format_too_large", 413);
  }
  return {
    name: value.name,
    schema: value.schema,
    strict: true
  };
}

function imageInputs(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 12) throw new ModelProxyError("model_images_invalid");
  let totalBytes = 0;
  return value.map((image) => {
    exactFields(image, new Set(["mediaType", "base64", "label"]), "model_images_invalid");
    if (typeof image.mediaType !== "string" || !/^image\/(png|jpeg|gif|webp)$/.test(image.mediaType) ||
      typeof image.label !== "string" || image.label.length > 1000 || image.label.includes("\u0000") ||
      typeof image.base64 !== "string" || !image.base64.length)
      throw new ModelProxyError("model_images_invalid");
    if (image.base64.length > Math.ceil(5 * 1024 * 1024 / 3) * 4) throw new ModelProxyError("model_images_too_large", 413);
    if (image.base64.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(image.base64)) throw new ModelProxyError("model_images_invalid");
    const bytes = Buffer.from(image.base64, "base64");
    if (bytes.toString("base64") !== image.base64 || bytes.length < 12) throw new ModelProxyError("model_images_invalid");
    totalBytes += bytes.length;
    if (totalBytes > 5 * 1024 * 1024) throw new ModelProxyError("model_images_too_large", 413);
    const signatureMatches = image.mediaType === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : image.mediaType === "image/jpeg" ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : image.mediaType === "image/gif" ? /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString("ascii"))
      : bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
    if (!signatureMatches) throw new ModelProxyError("model_images_invalid");
    return { mediaType: image.mediaType, base64: image.base64, label: image.label };
  });
}

function generationInput(value) {
  exactFields(value, new Set([
    "outputFormat", "prompt", "images", "capability"
  ]), "model_request_invalid");
  if (typeof value.prompt !== "string" || value.prompt.trim().length === 0 || value.prompt.includes("\u0000")) {
    throw new ModelProxyError("model_prompt_invalid");
  }
  if (value.prompt.length > maximumPromptChars) {
    throw new ModelProxyError("model_prompt_too_large", 413);
  }
  return {
    outputFormat: outputFormat(value.outputFormat),
    prompt: value.prompt,
    ...(value.images !== undefined ? { images: imageInputs(value.images) } : {})
  };
}

function publicResult(answer) {
  return {
    answer,
    execution: {
      backend: "cloud",
      mode: "live",
      provider: "cloud"
    }
  };
}

function publicError(error, phase) {
  if (error instanceof ModelProxyError) return error;
  if (error instanceof AccountLifecycleError) return new ModelProxyError("model_account_ineligible", 403);
  if (error instanceof ModelUpstreamError) {
    return new ModelProxyError(error.code, error.status);
  }
  const failure = new ModelProxyError("model_provider_unavailable", 503);
  failure.diagnosticPhase = phase;
  failure.diagnosticCode = phase === "accounting" ? "model_accounting_unavailable" : "internal_error";
  return failure;
}

const modelCapabilities = new Set(["paper_variables", "tree", "ppt", "thin_reading", "mindmap", "layered_graph", "comparison_table", "visualization", "assistant", "quick_ask", "other"]);

export class ModelProxyService {
  constructor({ loadPolicy, logger = console, providers, resolveProvider, usageRepository }) {
    this.loadPolicy = loadPolicy;
    this.logger = logger;
    this.providers = providers;
    this.resolveProvider = resolveProvider;
    this.usageRepository = usageRepository;
  }

  async #prepare(body, context, state) {
    state.phase = "admission";
    const input = generationInput(body);
    if (body.capability !== undefined && !modelCapabilities.has(body.capability)) throw new ModelProxyError("model_request_invalid", 400);
    const policy = await this.loadPolicy();
    const provider = this.resolveProvider ? await this.resolveProvider()
      : Object.hasOwn(this.providers, policy.defaultProvider) ? this.providers[policy.defaultProvider] : null;
    if (!provider?.countInput || !provider.generateMetered || !provider.streamMetered) {
      throw new ModelProxyError("model_provider_unavailable", 503);
    }
    if (policy.defaultProvider === "openai") context.setDiagnosticRoute?.();
    if (input.images?.length && provider.supportsImages !== true) throw new ModelProxyError("model_images_unsupported", 415);
    const { reservedTokens, resetsAt } = await this.usageRepository.reserve({
      requestId: context.requestId, subject: context.subjectId, source: context.sourceIp,
      capability: body.capability,
      ...(provider.chatModelId ? { chatModelId: provider.chatModelId } : {})
    });
    state.reserved = true;
    state.phase = "provider";
    const modelInput = { ...input, signal: context.signal };
    const inputTokens = await provider.countInput(modelInput);
    if (inputTokens + minimumOutputTokens > maxCloudRequestTokens) throw new ModelProxyError("model_prompt_too_large", 413);
    // Match the desktop variable planner. Other capabilities keep their existing limit.
    const outputBudget = body.capability === "paper_variables" ? 4096 : maximumOutputTokens;
    const outputLimit = Math.min(outputBudget, reservedTokens - inputTokens);
    if (outputLimit < minimumOutputTokens) throw new ModelProxyError("model_quota_insufficient", 429, { resetsAt });
    if (context.signal?.aborted) throw new ModelProxyError("model_request_aborted", 499);
    state.phase = "accounting";
    // The provider can omit structured prompt overhead from its preflight count.
    // Keep the standard reservation ceiling even when the segment output is capped.
    state.bound = Math.min(reservedTokens, inputTokens + maximumOutputTokens);
    await this.usageRepository.submit(context.requestId, context.subjectId, state.bound);
    return { input: { ...modelInput, outputLimit }, provider };
  }

  async #finish(state, context, usage) {
    if (!state.reserved) return;
    if (usage) state.usage = usage;
    try {
      await this.usageRepository.finish(context.requestId, state.usage);
      state.reserved = false;
    } catch {
      this.logger.error?.("[model-proxy] accounting_write_failed", { traceId: context.traceId });
      throw new ModelProxyError("model_accounting_unavailable", 503);
    }
    if (state.usage && state.usage.inputTokens + state.usage.outputTokens > state.bound) {
      this.logger.error?.("[model-proxy] accounting_bound_exceeded", { traceId: context.traceId });
      throw new ModelProxyError("model_accounting_unavailable", 503);
    }
  }

  async generate(body, context) {
    const state = {};
    try {
      const { input, provider } = await this.#prepare(body, context, state);
      state.phase = "provider";
      const { answer, usage, complete } = await provider.generateMetered(input);
      await this.#finish(state, context, usage);
      if (!usage) throw new ModelProxyError("model_usage_pending", 502);
      if (!complete) throw new ModelProxyError("model_response_incomplete", 502);
      if (typeof answer !== "string" || !answer.length || answer.length > maximumOutputChars) {
        throw new ModelProxyError("model_provider_response_invalid", 502);
      }
      return publicResult(answer);
    } catch (error) {
      throw publicError(error, state.phase);
    } finally {
      await this.#finish(state, context);
    }
  }

  async *generateStream(body, context) {
    const state = {};
    let outputChars = 0;
    let settled = false;
    try {
      const { input, provider } = await this.#prepare(body, context, state);
      state.phase = "provider";
      for await (const { delta, usage, complete } of provider.streamMetered(input)) {
        if (complete !== undefined) {
          await this.#finish(state, context, usage);
          if (!usage) throw new ModelProxyError("model_usage_pending", 502);
          if (!complete) throw new ModelProxyError("model_response_incomplete", 502);
          settled = true;
        }
        if (typeof delta !== "string" || delta.length === 0) continue;
        outputChars += delta.length;
        if (outputChars > maximumOutputChars) throw new ModelProxyError("model_provider_response_invalid", 502);
        yield delta;
      }
      if (!settled) throw new ModelProxyError("model_usage_pending", 502);
      if (!outputChars) throw new ModelProxyError("model_provider_response_invalid", 502);
    } catch (error) {
      throw publicError(error, state.phase);
    } finally {
      await this.#finish(state, context);
    }
  }
}
