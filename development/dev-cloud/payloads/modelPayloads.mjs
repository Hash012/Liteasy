import { createDeepSeekChatCompletionsProvider } from "../providers/deepseekChatCompletions.mjs";
import { validateModelImageProvider } from "./modelImages.mjs";
import {
  createOpenAIResponsesProvider,
  createOpenAIResponsesStreamProvider,
  isRetryableOpenAIResponsesError
} from "../providers/openaiResponses.mjs";

// These are bounded fallbacks for compatible gateways. The configured/requested
// model is still tried first so OPENAI_MODEL remains authoritative.
export const openAIModelFailoverOrder = [
  "gpt-6.1-terra"
];

function resolveModelCandidates(model) {
  const preferredModel = typeof model === "string" ? model.trim() : "";
  return [...new Set([
    ...(preferredModel ? [preferredModel] : []),
    ...openAIModelFailoverOrder
  ])];
}

function isUnavailableModelError(error) {
  if (!error || typeof error !== "object") {
    return false;
  }
  const message = error instanceof Error ? error.message : "";
  const hasUnavailableModelMessage =
    /\bmodel\b[\s\S]*(?:not supported|not found|does not exist|unavailable)/i.test(message) ||
    /模型[\s\S]*(?:不支持|不存在|不可用)/.test(message);
  if ((error.status === 400 || error.status === 404) && hasUnavailableModelMessage) {
    return true;
  }
  return isUnavailableModelError(error.cause);
}

function modelLabel(model) {
  return model.replace(/^gpt-/i, "GPT ").replace(/-/g, " ");
}

function createAllModelsUnavailableError(lastError, candidates) {
  const attempted = candidates.map(modelLabel).join(" → ");
  return new Error(
    `模型服务暂时不可用：已依次尝试 ${attempted}，候选模型不可用或上游服务暂时异常。请稍后重试。`,
    lastError ? { cause: lastError } : undefined
  );
}

/**
 * Retry another candidate for transient upstream failures or an explicitly
 * unavailable model. Other permanent request/auth failures remain visible.
 */
export function createOpenAIModelFailoverProvider(provider) {
  return async (input) => {
    let lastError;
    const candidates = resolveModelCandidates(input.model);
    for (const model of candidates) {
      try {
        return await provider({ ...input, model });
      } catch (error) {
        if (!isRetryableOpenAIResponsesError(error) && !isUnavailableModelError(error)) {
          throw error;
        }
        lastError = error;
      }
    }
    throw createAllModelsUnavailableError(lastError, candidates);
  };
}

export function createOpenAIModelFailoverStreamProvider(provider) {
  return async function* streamWithModelFailover(input) {
    let lastError;
    const candidates = resolveModelCandidates(input.model);
    for (const model of candidates) {
      let emittedOutput = false;
      try {
        for await (const delta of provider({ ...input, model })) {
          emittedOutput = true;
          yield delta;
        }
        return;
      } catch (error) {
        // Never splice two answers together: after any visible delta, surface
        // the original stream error instead of changing models mid-answer.
        if (
          emittedOutput ||
          (!isRetryableOpenAIResponsesError(error) && !isUnavailableModelError(error))
        ) {
          throw error;
        }
        lastError = error;
      }
    }
    throw createAllModelsUnavailableError(lastError, candidates);
  };
}

function clampScore(score) {
  return Math.max(0, Math.min(1, Number(score.toFixed(2))));
}

function getAuditVerdict(score) {
  if (score >= 0.8) {
    return "pass";
  }

  if (score >= 0.55) {
    return "review";
  }

  return "fail";
}

export function buildProviderRegistry(config) {
  const openaiProvider =
    config.openaiApiKey && config.openaiApiKey.length > 0
      ? createOpenAIModelFailoverProvider(createOpenAIResponsesProvider({
          apiBaseUrl: config.openaiApiBaseUrl,
          apiKey: config.openaiApiKey,
          reasoningEffort: config.openaiReasoningEffort
        }))
      : null;
  const deepseekProvider =
    config.deepseekApiKey && config.deepseekApiKey.length > 0
      ? createDeepSeekChatCompletionsProvider({
          apiBaseUrl: config.deepseekApiBaseUrl,
          apiKey: config.deepseekApiKey
        })
      : null;

  return {
    deepseek: deepseekProvider,
    openai: openaiProvider
  };
}

export function buildStreamingProviderRegistry(config) {
  return {
    openai:
      config.openaiApiKey && config.openaiApiKey.length > 0
        ? createOpenAIModelFailoverStreamProvider(createOpenAIResponsesStreamProvider({
            apiBaseUrl: config.openaiApiBaseUrl,
            apiKey: config.openaiApiKey,
            reasoningEffort: config.openaiReasoningEffort
          }))
        : null
  };
}

export function buildModelAuditPayload(body) {
  const citations = Array.isArray(body.citations) ? body.citations : [];
  const hasTraceableCitation = citations.some(
    (citation) => typeof citation?.snippet === "string" && citation.snippet.length > 0
  );
  const answer = typeof body.answer === "string" ? body.answer : "";
  const retrievalConfidence =
    typeof body.retrievalConfidence === "number" ? body.retrievalConfidence : 0.5;
  const score = clampScore(
    retrievalConfidence + (hasTraceableCitation ? 0 : -0.2) + (answer.length >= 12 ? 0 : -0.15)
  );

  return {
    audit: {
      model: "deterministic-citation-check/v1",
      rationale:
        hasTraceableCitation && answer.length >= 12
          ? "确定性检查发现回答包含可追溯引用。"
          : "确定性检查发现回答依据不足，需要人工复核。",
      score,
      verdict: getAuditVerdict(score)
    }
  };
}

export async function generateAnswer(body, providers) {
  validateModelImageProvider(body);
  const { capability: _capability, ...providerBody } = body;
  const providerId = typeof body.provider === "string" ? body.provider : "openai";
  const liveProvider = providers[providerId];

  if (liveProvider) {
    return {
      answer: await liveProvider(providerBody),
      execution: {
        backend: "dev_cloud",
        mode: "live",
        provider: providerId
      }
    };
  }

  throw new Error(`当前开发云未配置真实 provider：${providerId}`);
}

export async function* generateAnswerStream(body, providers, streamingProviders) {
  validateModelImageProvider(body);
  const { capability: _capability, ...providerBody } = body;
  const providerId = typeof body.provider === "string" ? body.provider : "openai";
  const streamProvider = streamingProviders[providerId];

  if (streamProvider) {
    let answer = "";
    let pendingDelta = "";
    for await (const delta of streamProvider(providerBody)) {
      answer += delta;
      pendingDelta += delta;
      if (pendingDelta.length >= 80) {
        yield { delta: pendingDelta, type: "delta" };
        pendingDelta = "";
      }
    }
    if (pendingDelta.length > 0) {
      yield { delta: pendingDelta, type: "delta" };
    }
    yield {
      answer,
      execution: {
        backend: "dev_cloud",
        mode: "live",
        provider: providerId
      },
      type: "completed"
    };
    return;
  }

  const completed = await generateAnswer(body, providers);
  yield { delta: completed.answer, type: "delta" };
  yield { ...completed, type: "completed" };
}
