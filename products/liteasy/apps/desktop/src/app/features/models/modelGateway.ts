import { AiDiagnosticError, type AiDiagnosticAttempt, type AiOperation } from "../ai-diagnostics/aiDiagnostics";
import type { ModelExecutionTrace } from "./modelExecution";
import { validateModelImages, type ModelImageInput } from "./modelImages";

export type ModelPolicy = {
  allowedModels: string[];
  allowedProviders: string[];
};

export type ModelOutputFormat = {
  name: string;
  schema: Record<string, unknown>;
  strict: boolean;
};

export type GenerateAnswerInput = {
  capability?: "paper_variables" | "tree" | "ppt" | "thin_reading" | "mindmap" | "layered_graph" | "comparison_table" | "visualization" | "assistant" | "quick_ask" | "other";
  model: string;
  diagnosticRetryId?: string;
  diagnosticAttempt?: AiDiagnosticAttempt;
  maxOutputTokens?: number;
  onReasoningDelta?: (delta: string, accumulated: string) => void;
  onDelta?: (delta: string, accumulated: string) => void;
  outputFormat?: ModelOutputFormat;
  prompt: string;
  images?: ModelImageInput[];
  provider: string;
  requireLive?: boolean;
  requireTerminal?: boolean;
  signal?: AbortSignal;
};

export type ModelGenerationResult = {
  answer: string;
  trace: ModelExecutionTrace;
  terminal?: "completed";
};

type ModelGatewayDeps = {
  cloudModel: (input: GenerateAnswerInput) => Promise<ModelGenerationResult>;
  policy: ModelPolicy;
  diagnostics?: AiOperation;
};

export function createModelGateway(deps: ModelGatewayDeps) {
  return {
    async generateAnswer(input: GenerateAnswerInput): Promise<ModelGenerationResult> {
      const operation = deps.diagnostics;
      const attempt = operation?.start(input.diagnosticRetryId);
      try {
        validateModelImages(input.images);
        if (!deps.policy.allowedProviders.includes(input.provider)) {
          throw new AiDiagnosticError(`当前云端策略未开放该 provider：${input.provider}`, "model_account_ineligible");
        }
        if (!deps.policy.allowedModels.includes(input.model)) {
          throw new AiDiagnosticError(`当前云端策略未开放该模型：${input.model}`, "model_account_ineligible");
        }
        const result = await deps.cloudModel(attempt ? { ...input, diagnosticAttempt: attempt } : input);
        if (attempt) operation?.recovered(attempt);
        return result;
      } catch (error) {
        if (attempt) operation?.failure(attempt, error, input.signal);
        throw error;
      }
    }
  };
}
