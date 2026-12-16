import { agentContextLimit, withModelContextBudget } from "../context/modelContextBudget";
import type { ModelTransport } from "../models/modelHttpClient";
import { getActiveModelProvider, getModelForSettings } from "../models/modelPolicy";
import { createModelGatewayFromSettings } from "../models/modelRuntime";
import type { SettingsState } from "../settings/settings.types";
import { runVisualizationDecisionPlanner } from "../visualization/visualizationDecisionPlanner";
import type { GeneratedVisualizationModality } from "../visualization/visualizationArtifact.types";
import { resolveThinReadingVisualizationIntentRequest } from "./thinReadingPromptRegistry";
import type { ThinReadingDocumentV2, ThinReadingNodeV2, VisualizationIntentV1 } from "./thinReading.types";

export async function planSavedThinReadingVisualization(input: {
  manual?: boolean;
  availableModalities: readonly GeneratedVisualizationModality[];
  document: ThinReadingDocumentV2;
  modelTransport?: ModelTransport;
  node: ThinReadingNodeV2;
  settings: SettingsState;
  signal: AbortSignal;
}): Promise<VisualizationIntentV1 | null> {
  const { availableModalities, document, modelTransport, node, settings, signal } = input;
  const adopted = new Set(node.evidence.paperEvidence);
  const evidence = (node.evidence.paperEvidenceSpans ?? []).flatMap(({ id, page, quote }) => (
    adopted.has(id) && page && quote.trim() ? [{ id, page, quote }] : []
  ));
  if (!evidence.length) return null;

  const request = resolveThinReadingVisualizationIntentRequest(node.source);
  const gateway = withModelContextBudget(createModelGatewayFromSettings(settings, {
    cloudTransport: modelTransport,
    feature: "thin_reading"
  }), agentContextLimit(settings["assistant.context_window"]));
  const planning = await runVisualizationDecisionPlanner({
    availableModalities: request?.candidateModalities?.filter(m => availableModalities.includes(m)) ?? availableModalities,
    evidence,
    generate: async ({ prompt, schema, schemaName }) => {
      const result = await gateway.generateAnswer({
        capability: "visualization",
        model: getModelForSettings(settings),
        outputFormat: { name: schemaName, schema, strict: true },
        prompt,
        provider: getActiveModelProvider(settings),
        requireLive: true,
        signal
      });
      return { text: result.answer };
    },
    question: [
      node.source.kind === "selected_text"
        ? node.source.prompt || "判断图形能否帮助解释这段薄读。"
        : `判断图形能否帮助理解本层主题 ${node.title}`,
      ...(node.source.kind === "selected_text" ? [`所选文字（仅作定位）：${node.source.excerpt.slice(0, 600)}`] : []),
      `薄读正文（仅作定位）：${node.summary.slice(0, 2_400)}`
    ].join("\n"),
    requestedBy: input.manual || request ? "explicit_user_request" : "automatic",
    title: document.title
  });
  return planning.intent ? {
    ...planning.intent,
    ...(request?.graphSubtype ? { graphSubtype: request.graphSubtype } : {}),
    nodeId: node.id,
    purpose: request?.purpose ?? planning.intent.purpose
  } : null;
}
