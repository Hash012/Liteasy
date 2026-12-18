import { comparisonResult, invalidComparison } from "./comparisonResult";
import { sha256Hex } from "../paper-identity/paperIdentity";
import { AiDiagnosticError } from "../ai-diagnostics/aiDiagnostics";
import { analyzeVariables, type VariablePart } from "../paper-variables/variableAnalysis";
import { assertExternalPaperSources } from "../models/externalSourcePolicy";
import { cancelQueuedGeneration, scheduleGeneration } from "./generationScheduler";
import { artifactMetadataIssueCount, projectArtifactMetadata } from "./artifactMetadataProjection";
import { artifactPromptTask, getGenerationPrompt } from "../ai-prompts/generationPrompts";
import { getAccountSessionGeneration } from "../account/accountSessionStorage";
import { createArtifactResourceService, artifactResourceScope } from "../resource-filesystem/artifactResourceProvider";
import type { ResourceScope } from "../resource-filesystem/resourceFile.types";
import { parseAuthoredArtifact, type AuthoredArtifact } from "../artifact-workflow/authoredArtifact";
import type { ContextRef } from "../context/objectContext";
import { removeThinReadingCheckpoint } from "../thin-reading/adaptiveThinReading";
import { paperAnchorFromEvidence } from "../paper-anchors/paperAnchorEntity";
import { resolveThinReadingVisualizationIntentRequest } from "../thin-reading/thinReadingPromptRegistry";
import { isThinReadingBodyExcerpt } from "../thin-reading/thinReadingSummaryMarkup";
import type { RetrievalChunk } from "../retrieval/retrieval.types";
import type { AgentCoreCatalogEntry } from "../agent-core/agentCoreConfig";
import type { Paper, SelectedDocumentSet } from "../workspace/workspace.types";
import type { ImportQueueStatus } from "../workspace/useWorkspaceActions";
import { buildArtifactPreview } from "./artifactPreview";
import type {
  ArtifactRegenerationRequest,
  ArtifactMutationOutcome,
  ArtifactTab,
  ArtifactTask,
  ArtifactTaskStage,
  ArtifactType
} from "./artifact.types";
import type { createArtifactStore } from "./artifact.store";
import { generateCenterArtifactUIDslDocument } from "../generative-ui/uiDslGenerator";
import type { AgentCitation, AgentRun } from "../agent-api/agentApi.types";
import type {
  MindmapArtifact,
  MindmapArtifactWorkflowMetadata,
  MindmapVerificationReport
} from "../artifact-workflow/mindmapArtifact.types";
import type { CompletedMultiPaperAnalysis } from "../paper-analysis/analysis.types";
import type { ArtifactResultClient } from "./artifactResultClient";
import type { MineruFigure } from "../import/import.types";
import {
  buildArtifactOutline,
  outlineToMarkdown,
  parseStreamingOutlineMarkdown
} from "./artifactOutline";
import { createOutlineGraph } from "../intuition-graph/createBaseGraph";
import {
  advanceThinReadingDocument,
  applyThinReadingAnnotationSyncResults,
  createThinReadingDocument,
  findThinReadingChildBySource,
  truncateThinReadingTitle
} from "../thin-reading/thinReadingProjection";
import {
  bindThinReadingPublicationIntents,
  createHttpIntuechoSyncAdapter,
  listThinReadingPendingPublicAnnotations,
  listThinReadingPendingRetractions,
  prepareThinReadingPublications,
  thinReadingPublicationExcerpts,
  type ThinReadingPublicationPreview
} from "../thin-reading/thinReadingIntuechoSyncQueue";
import { normalizePublicationAuthorProfile, normalizePublicationActorBinding, samePublicationActor, type PublicationActorBinding } from "../forum/publicationActorBinding";
import { createForumClient } from "../forum/forumClient";
import { lookupThinReadingPublications, sameThinReadingPendingPublication, type ThinReadingMatchedPublication } from "../thin-reading/thinReadingPublicationLookup";
import {
  createThinReadingBranchRecoverySnapshot,
  validateThinReadingBranchRecoverySnapshot
} from "./artifactTaskRecovery";
import { cloneThinReadingV1AsV2 } from "../thin-reading/thinReadingVersioning";
import {
  extractArtifactTraceId,
  isModelAuthenticationFailure,
  presentArtifactFailure,
  resolveArtifactFailureCode
} from "./artifactFailurePresentation";
import { resolveThinReadingTargetLanguage } from "../thin-reading/thinReadingAgent";
import { describeDeepDiveTarget, isDeepDiveTargetBoundToNode } from "../thin-reading/thinReadingDeepDiveTarget";
import type {
  ThinReadingBranchSource,
  ThinReadingDocument,
  ThinReadingGenerationContext,
  ThinReadingNodeSeed
} from "../thin-reading/thinReading.types";
import type { DeepDiveTargetV1 } from "../visualization/visualizationArtifact.types";

type ArtifactStore = ReturnType<typeof createArtifactStore>;

// Survives controller rerenders, but never serializes runtime promises.
const variableRequests = new WeakMap<ArtifactTask, AbortController>();
const activeExecutions = new WeakMap<ArtifactStore, Map<string, Promise<void>>>();
function trackExecution(store: ArtifactStore, taskId: string) {
  const tasks = activeExecutions.get(store) ?? new Map<string, Promise<void>>();
  activeExecutions.set(store, tasks);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  tasks.set(taskId, pending);
  return () => { if (tasks.get(taskId) === pending) tasks.delete(taskId); finish(); };
}


type AgentArtifactMetadata = {
  authoredArtifact?: AuthoredArtifact;
  paperAnchors?: import("../paper-anchors/paperAnchorEntity").PaperAnchorEntity[];
  analysis?: CompletedMultiPaperAnalysis;
  artifactWorkflow?: MindmapArtifactWorkflowMetadata;
  thinReading?: {
    context?: ThinReadingGenerationContext;
    rootSeed?: ThinReadingNodeSeed;
  };
};

type VerifiedMindmapMetadata = {
  mindmapArtifact: MindmapArtifact;
  verification: MindmapVerificationReport;
};

export type AgentArtifactGenerationOptions = {
  variableCheckpoint?: { revision: string; parts: VariablePart[]; diagnostics?: string[] };
  /** Reused when the same persisted generation attempt is replayed after interruption. */
  idempotencyKey?: string;
  reconcileOnly?: boolean;
  origin?: import("../assistant/assistantSessionContracts").AssistantOrigin;
  systemPrompt?: string;
  contextRefs?: ContextRef[];
  knowledgeSnapshot?: {
    papers: Paper[];
    chunks: Record<string, RetrievalChunk[]>;
    settings?: import("../settings/settings.types").SettingsState;
  };
  regeneratedFromArtifactId?: string;
  sourcePaperIds?: string[];
  supplementalContext?: string;
  thinReadingContext?: ThinReadingGenerationContext;
};

export type GenerateThinReadingBranchInput = {
  artifactId: string;
  document: ThinReadingDocument;
  source: ThinReadingBranchSource;
  systemPrompt?: string;
  resumeTaskId?: string;
};

export type DuplicateArtifactGenerationConfirmation = {
  artifactType: Exclude<ArtifactType, "skill_doc">;
  existingArtifacts: ArtifactTab[];
  papers: Paper[];
};

type UseArtifactActionsInput = {
  artifactStore: ArtifactStore;
  artifactResultClient: ArtifactResultClient;
  resourceScope?: ResourceScope;
  getCurrentResourceScopeId?: () => string;
  confirmDuplicateGeneration?: (
    input: DuplicateArtifactGenerationConfirmation
  ) => boolean;
  cancelAgentRun?: (runId: string, reason?: string) => Promise<void>;
  getImportedChunksByPaperId: () => Record<string, RetrievalChunk[]>;
  getImportedChunksForPaperId?: (paperId: string) => RetrievalChunk[];
  getMineruFiguresForPaperId?: (paperId: string) => MineruFigure[];
  getIntuechoEndpoint?: () => string;
  getIntuechoSessionId?: () => string | undefined;
  getActorBinding?: () => PublicationActorBinding | undefined;
  assertCanPublishThinReading?: (document: ThinReadingDocument) => void | Promise<void>;
  confirmPublication?: (preview: ThinReadingPublicationPreview) => Promise<boolean>;
  variableTransport?: import("../models/modelHttpClient").ModelTransport;
  getGenerationSettings?: () => import("../settings/settings.types").SettingsState;
  getAssistantLanguage?: () => string;
  getActiveReaderPaper?: () => Paper | null;
  getModelDiagnosticContext?: () => {
    endpoint?: string;
    model?: string;
    provider?: string;
  };
  getPaperById?: (paperId: string) => Paper | undefined;
  getSelectedDocumentSet: () => SelectedDocumentSet;
  getSelectedPapers: () => Paper[];
  isAgentModelAccessAvailable?: () => boolean;
  onAnalysisHint: (message: string) => void;
  onArtifactCatalogChanged: (catalog: ArtifactTab[]) => void;
  onArtifactTabsChanged: (tabs: ArtifactTab[]) => void;
  flushCheckpoint?: () => Promise<void>;
  onArtifactTasksChanged: (tasks: ArtifactTask[]) => void;
  onThinReadingDocumentPersisted?: (input: {
    artifactId: string;
    document: Extract<ThinReadingDocument, { version: "liteasy.thin-reading/v2" }>;
    nodeId: string;
    retryVisualization?: boolean;
  }) => void;
  queueImportForPapers: (
    papers: Paper[],
    onComplete?: () => void,
    onFailure?: (input: { error: Error; paper: Paper }) => void
  ) => ImportQueueStatus;
  runAgentAnalysis: (
    artifactType: ArtifactType,
    onProgress: (input: {
      agentRunId?: string;
      message: string;
      partialAnswer?: string;
      partialOutlineNodes?: ArtifactTask["partialOutlineNodes"];
      progress: number;
      stage: ArtifactTaskStage;
    }) => void,
    options?: AgentArtifactGenerationOptions
  ) => Promise<AgentRun>;
};

class ArtifactSavedOutsideCurrentScope extends Error {
  constructor() {
    super("结果已保存至原账户；当前账户已切换，请返回原账户查看。");
  }
}

function projectAuthoredOutline(authoredArtifact: Extract<AuthoredArtifact, { kind: "outline" }>) {
  return authoredArtifact.nodes.map((node) => ({ ...node, kind: "section" as const, parentId: node.parentId ?? undefined }));
}

function getArtifactTitle(type: ArtifactType) {
  if (type === "thin_reading") {
    return "薄读";
  }

  if (type === "tree") {
    return "Literature Tree Analysis";
  }

  if (type === "ppt") {
    return "Literature PPT Outline";
  }

  if (type === "comparison_table") {
    return "论文对比表";
  }

  if (type === "layered_graph") {
    return "Layered Literature Graph";
  }

  return "Literature Mind Map";
}
function createArtifactId(taskId: string) {
  return taskId.replace("artifact-task-", "artifact-");
}

function buildFailureRecovery(message: string, failedStage: ArtifactTaskStage) {
  const normalized = message.toLowerCase();
  if (
    normalized.includes("文本索引") ||
    normalized.includes("重新导入来源 pdf") ||
    failedStage === "thin_reading_parsing_document"
  ) {
    return [
      "确认来源 PDF 仍位于当前本地文献库中，然后重新执行导入。",
      "若 PDF 没有文字层，请检查 OCR 语言设置并查看导入阶段返回的具体页码错误。"
    ];
  }
  if (
    normalized.includes("ai 独立理解质量审阅未通过") ||
    normalized.includes("成文质量审阅") ||
    normalized.includes("结构质量门") ||
    normalized.includes("数值命题门") ||
    normalized.includes("证据复核未通过")
  ) {
    return [
      "系统已阻止保存未通过结构、证据或安全复核的正文。",
      "可使用相同输入重新生成；显式选择来源时，请确认该来源能够直接支持当前问题。"
    ];
  }
  if (
    normalized.includes("审计未通过") ||
    normalized.includes("verification failed") ||
    normalized.includes("artifact workflow")
  ) {
    return [
      "检查当前文献是否包含足够的可引用证据后重新生成。",
      "若问题持续，请调整选中文献或联系管理员并提供失败时间。"
    ];
  }
  if (isModelAuthenticationFailure(message)) {
    return [
      "登录或重新登录 Liteasy 账号后再次执行。",
      "向管理员提供失败时间和页面显示的错误编号，不要发送账号密码或密钥。"
    ];
  }
  if (
    normalized.includes("404") ||
    normalized.includes("not found") ||
    normalized.includes("unsupported route")
  ) {
    if (
      failedStage === "thin_reading_retrieving_external_knowledge" ||
      normalized.includes("外部文献检索") ||
      normalized.includes("external-knowledge")
    ) {
      return [
        "外部文献检索服务当前不可用，请稍后重试。",
        "若问题持续，请联系管理员并提供失败时间和当前任务阶段。"
      ];
    }
    return [
      "模型服务当前不支持该请求，请稍后重试。",
      "若问题持续，请联系管理员并提供失败时间和当前任务阶段。"
    ];
  }
  if (normalized.includes("429") || normalized.includes("rate limit")) {
    return ["检查上游账号额度与限流状态，稍后重试。"];
  }
  if (
    normalized.includes("failed to fetch") ||
    normalized.includes("econnrefused") ||
    normalized.includes("连接失败")
  ) {
    return [
      "检查网络连接后重试。",
      "若问题持续，请联系管理员并提供失败时间。"
    ];
  }
  return [
    "稍后重新执行当前任务。",
    "若问题持续，请联系管理员并提供失败时间和当前任务阶段。"
  ];
}

function formatVerificationFailure(
  verification: MindmapVerificationReport | undefined,
  fallback: string
) {
  const messages = verification?.errors.map((issue) => issue.message).filter(Boolean) ?? [];
  return messages.length > 0 ? messages.join("；") : fallback;
}

function requireVerifiedMindmapMetadata(
  artifactWorkflow: MindmapArtifactWorkflowMetadata | undefined
): VerifiedMindmapMetadata {
  if (!artifactWorkflow) {
    throw new Error("思维导图审计未通过：缺少 Artifact Workflow 审计结果。");
  }

  const verification = artifactWorkflow.verification ?? artifactWorkflow.mindmap.verification;
  if (
    artifactWorkflow.status !== "verified" ||
    artifactWorkflow.mindmap.verification.status !== "pass" ||
    verification.status !== "pass"
  ) {
    throw new Error(
      `思维导图审计未通过：${formatVerificationFailure(verification, "workflow 未返回可保存的通过态产物。")}`
    );
  }

  return {
    mindmapArtifact: artifactWorkflow.mindmap,
    verification
  };
}

function requireThinReadingSeed(
  metadata: AgentArtifactMetadata,
  fallbackContext: ThinReadingGenerationContext
) {
  const rootSeed = metadata.thinReading?.rootSeed;
  if (!rootSeed) {
    throw new Error("薄读 Agent run 缺少可持久化的 rootSeed。");
  }
  return {
    context: metadata.thinReading?.context ?? fallbackContext,
    rootSeed
  };
}

function createRootThinReadingContext(input: {
  artifactId: string;
  figures?: readonly MineruFigure[];
  papers: Paper[];
  targetLanguage: string;
}): ThinReadingGenerationContext {
  const primaryPaper = input.papers[0];
  return {
    availableFigures: toThinReadingFigureCandidates(input.figures),
    artifactId: input.artifactId,
    depth: 0,
    paperIds: input.papers.map((paper) => paper.id),
    primaryPaperId: primaryPaper?.id,
    primaryPaperTitle: primaryPaper?.title,
    source: { kind: "root_overview" },
    targetLanguage: input.targetLanguage
  };
}

function toThinReadingFigureCandidates(figures: readonly MineruFigure[] | undefined) {
  const importanceRank = (importance: "primary" | "supporting" | "reference" | undefined) => (
    importance === "primary" ? 0 : importance === "supporting" ? 1 : importance === "reference" ? 3 : 2
  );
  const candidates = (figures ?? [])
    .map((figure) => ({
      description: figure.analysis?.description,
      id: figure.id,
      importance: figure.analysis?.importance,
      kind: figure.analysis?.kind,
      page: figure.page,
      placement: figure.analysis?.placement,
      title: figure.analysis?.title ?? figure.alt
    }))
    .sort((left, right) => (
      importanceRank(left.importance) - importanceRank(right.importance) ||
      left.page - right.page ||
      left.id.localeCompare(right.id)
    ))
    .slice(0, 24);
  return candidates.length > 0 ? candidates : undefined;
}

function isThinReadingOmittedSectionSource(
  node: ThinReadingDocument["nodes"][string],
  source: ThinReadingBranchSource
) {
  return source.kind === "omitted_section" && node.omittedSections.some((section) => (
    section.sectionKey === source.sectionKey && section.label === source.label
  ));
}

function isValidThinReadingVisualizationTarget(
  document: ThinReadingDocument,
  node: ThinReadingDocument["nodes"][string],
  target: DeepDiveTargetV1,
  figures: readonly MineruFigure[]
) {
  if (document.version === "liteasy.thin-reading/v1" || !isDeepDiveTargetBoundToNode(target, node)) return false;
  return target.kind === "generated_object" || figures.some((candidate) => candidate.id === target.sourceFigureId);
}

function thinReadingAncestorSummaries(
  document: ThinReadingDocument,
  nodeId: string
): NonNullable<ThinReadingGenerationContext["ancestorSummaries"]> {
  const path: Array<NonNullable<ThinReadingGenerationContext["ancestorSummaries"]>[number]> = [];
  const visited = new Set<string>();
  let node: ThinReadingDocument["nodes"][string] | undefined = document.nodes[nodeId];
  while (node && !visited.has(node.id)) {
    path.unshift({ nodeId: node.id, summary: node.summary, title: node.title });
    visited.add(node.id);
    node = node.parentId ? document.nodes[node.parentId] : undefined;
  }
  return path;
}

function thinReadingTitleForSource(source: ThinReadingBranchSource, targetLanguage: string) {
  if (source.kind === "omitted_section") {
    return source.label;
  }
  const excerpt = source.kind === "visualization_target"
    ? describeDeepDiveTarget(source.target)
    : source.excerpt;
  return truncateThinReadingTitle(
    excerpt,
    targetLanguage.startsWith("en") ? "Selected passage" : "正文选区"
  );
}

const artifactTypeLabels: Record<Exclude<ArtifactType, "skill_doc">, string> = {
  paper_variables: "变量总览",
  research_document: "科研文档",
  comparison_table: "对比表",
  layered_graph: "分层关系图",
  mindmap: "思维导图",
  ppt: "PPT",
  thin_reading: "薄读",
  tree: "提纲"
};

function normalizePaperIds(papers: Array<{ id: string }>) {
  return [...new Set(papers.map((paper) => paper.id))].sort();
}

function papersForArtifactScope(
  artifactType: ArtifactType,
  papers: Paper[],
  activeReaderPaper?: Paper | null
) {
  // Thin reading starts from one paper; cross-paper artifacts retain the full selection.
  if (artifactType !== "thin_reading") {
    return papers;
  }
  const readerPaper = activeReaderPaper && papers.find((paper) => paper.id === activeReaderPaper.id);
  return readerPaper ? [readerPaper] : papers.slice(0, 1);
}

function createThinReadingResultDocument(input: {
  agentRun?: AgentRun;
  analysis?: CompletedMultiPaperAnalysis;
  answer?: string;
  citations?: AgentCitation[];
  createdAt: string;
  document: ThinReadingDocument;
  existing?: ArtifactTab;
  figures?: MineruFigure[];
  mineruTextChunks?: RetrievalChunk[];
  papers: Array<{ id: string; title: string }>;
  uiDsl?: ArtifactTab["uiDsl"];
  supplementalContext?: string;
}) {
  const activeNode = input.document.nodes[input.document.activeNodeId] ??
    input.document.nodes[input.document.rootNodeId];
  return {
    agent: {
      apiVersion: input.agentRun?.apiVersion ?? "liteasy.agent/v1",
      runId: input.agentRun?.runId ?? input.existing?.agentRunId ?? `local-update-${input.document.artifactId}`,
      sessionId: input.agentRun?.sessionId ?? "thin-reading-local",
      status: "completed" as const
    },
    supplementalContext: input.supplementalContext ?? input.existing?.supplementalContext,
    analysis: input.analysis ?? input.existing?.analysis,
    answer: input.answer ?? input.existing?.answer ?? activeNode.summary,
    artifactId: input.document.artifactId,
    artifactType: "thin_reading" as const,
    citations: input.citations ?? input.existing?.citations ?? [],
    createdAt: input.createdAt,
    figures: input.figures ?? input.existing?.figures,
    mineruTextChunks: input.mineruTextChunks ?? input.existing?.mineruTextChunks,
    papers: input.papers,
    thinReadingDocument: input.document,
    title: "薄读",
    uiDsl: input.uiDsl,
    version: "liteasy.agent-artifact/v1" as const
  };
}

export function findDuplicateArtifacts(
  catalog: ArtifactTab[],
  artifactType: Exclude<ArtifactType, "skill_doc">,
  papers: Array<{ id: string }>
) {
  const sourcePaperIds = normalizePaperIds(papers);
  return catalog.filter((artifact) => {
    if (artifact.type !== artifactType || !artifact.papers) {
      return false;
    }
    const artifactPaperIds = normalizePaperIds(artifact.papers);
    return artifactPaperIds.length === sourcePaperIds.length &&
      artifactPaperIds.every((paperId, index) => paperId === sourcePaperIds[index]);
  });
}

function confirmDuplicateGenerationInBrowser(_input: DuplicateArtifactGenerationConfirmation) {
  // Native confirm dialogs can be suppressed by embedded browser shells. Since every
  // generation is persisted as a new artifact, a repeat never overwrites prior work.
  return true;
}

export function useArtifactActions({
  artifactStore,
  artifactResultClient,
  resourceScope,
  getCurrentResourceScopeId,
  confirmDuplicateGeneration = confirmDuplicateGenerationInBrowser,
  cancelAgentRun,
  getImportedChunksByPaperId,
  getImportedChunksForPaperId,
  getMineruFiguresForPaperId,
  getIntuechoEndpoint,
  getIntuechoSessionId,
  getActorBinding,
  assertCanPublishThinReading,
  confirmPublication,
  getGenerationSettings,
  variableTransport,
  getAssistantLanguage,
  getActiveReaderPaper,
  getModelDiagnosticContext,
  getPaperById,
  getSelectedDocumentSet,
  getSelectedPapers,
  isAgentModelAccessAvailable,
  onAnalysisHint,
  onArtifactCatalogChanged,
  onArtifactTabsChanged,
  flushCheckpoint,
  onArtifactTasksChanged,
  onThinReadingDocumentPersisted,
  queueImportForPapers,
  runAgentAnalysis
}: UseArtifactActionsInput) {
  const resources = createArtifactResourceService({ client: artifactResultClient,
    scope: resourceScope ?? artifactResourceScope(), getCurrentScopeId: getCurrentResourceScopeId,
    getCurrentSessionGeneration: resourceScope?.kind === "account" ? getAccountSessionGeneration : undefined });
  const runArtifactAnalysis: typeof runAgentAnalysis = async (...args) => {
    resources.assertCurrent();
    const result = await runAgentAnalysis(...args);
    resources.assertCurrent();
    return result;
  };
  const saveArtifact = async (document: Parameters<ArtifactResultClient["save"]>[0], signal?: AbortSignal) => {
    if (document.artifactType === "comparison_table" && document.answer?.trim()) {
      const table = comparisonResult(document.answer, document.papers?.length);
      if (!table) throw new Error(invalidComparison);
      document = { ...document, answer: table };
    }
    const receipt = await resources.saveArtifact(document, { signal });
    if (!receipt.publishable) throw new ArtifactSavedOutsideCurrentScope();
    return receipt.resultPath;
  };
  async function saveGeneratedArtifact(taskId: string, document: Parameters<ArtifactResultClient["save"]>[0], tab: ArtifactTab) {
    const scopeId = (resourceScope ?? artifactResourceScope()).id;
    const frozen = structuredClone({ scopeId, document, tab });
    artifactStore.updateTask(taskId, { pendingResult: frozen });
    syncArtifacts(taskId);
    if (flushCheckpoint) await flushCheckpoint();
    resources.assertCurrent();
    const current = artifactStore.getTask(taskId);
    if (!current || current.status === "cancelled" || current.pendingResult !== frozen) return;
    const resultPath = await saveArtifact(frozen.document);
    artifactStore.completeTask(taskId, { ...frozen.tab, resultPath });
  }
  function handleSavedOutsideScope(taskId: string, error: unknown) {
    if (!(error instanceof ArtifactSavedOutsideCurrentScope)) return false;
    if (artifactStore.getTask(taskId)) {
      artifactStore.updateTask(taskId, { status: "completed", stage: "completed", progress: 100,
        message: error.message, pendingResult: undefined, recovery: undefined, thinReadingBranchRecovery: undefined,
        partialAnswer: undefined, partialOutlineNodes: undefined });
      syncArtifacts(taskId);
    }
    onAnalysisHint(error.message);
    return true;
  }
  const modelLoginRequiredMessage = "请在设置 → AI 接入中配置自己的 API key，或登录 Liteasy 使用云端模型。";

  function modelAccessFailureMessage() {
    return isAgentModelAccessAvailable?.() === false
      ? modelLoginRequiredMessage
      : undefined;
  }

  function syncArtifacts(_taskId?: string) {
    onArtifactTasksChanged(artifactStore.getTasks().map((task) => ({ ...task })));
    onArtifactCatalogChanged(artifactStore.getCatalog());
    onArtifactTabsChanged([...artifactStore.getOpenTabs()]);
  }

  function importedChunksForPaper(paperId: string) {
    return getImportedChunksForPaperId?.(paperId) ??
      getImportedChunksByPaperId()[paperId] ??
      [];
  }

  function importedChunksForPapers(papers: Paper[]) {
    // A reader or workbench request has its own sources, independent of library checkboxes.
    return Object.fromEntries(papers.map((paper) => [paper.id, importedChunksForPaper(paper.id)]));
  }

  async function ensureThinReadingPaperImported(paper: Paper) {
    if (importedChunksForPaper(paper.id).length > 0) {
      return;
    }
    if (!paper.sourcePath) {
      throw new Error(
        `《${paper.title}》缺少本地 PDF 路径，无法重新建立薄读文本索引。请在文献库中重新导入该 PDF。`
      );
    }

    onAnalysisHint(`《${paper.title}》的薄读文本索引已失效，正在从原 PDF 自动重新建立。`);
    await new Promise<void>((resolve, reject) => {
      const status = queueImportForPapers(
        [paper],
        resolve,
        ({ error }) => reject(new Error(
          `《${paper.title}》重新建立薄读文本索引失败：${error.message}`
        ))
      );
      if (status === "already_imported") {
        if (importedChunksForPaper(paper.id).length > 0) {
          resolve();
        } else {
          reject(new Error(
            `《${paper.title}》的导入记录不包含可引用文本，请重新导入该 PDF。`
          ));
        }
      } else if (status === "importing") {
        reject(new Error(
          `《${paper.title}》正在建立文本索引，请等待导入完成后重试。`
        ));
      } else if (status === "idle") {
        reject(new Error(`无法为《${paper.title}》启动 PDF 文本索引。`));
      }
    });

    if (importedChunksForPaper(paper.id).length === 0) {
      throw new Error(
        `《${paper.title}》导入完成，但没有生成可引用文本索引。请检查 PDF 解析结果后重试。`
      );
    }
  }

  function startArtifactTask(...args: Parameters<typeof executeArtifactTask>) {
    const [type, , , id] = args;
    if (id && artifactStore.getTask(id)?.status !== "queued") return;
    return scheduleGeneration(artifactStore, type === "thin_reading" ? 1 : 2, async () => {
      if (id && artifactStore.getTask(id)?.status !== "queued") return;
      await executeArtifactTask(...args);
    }, id).catch(error => {
      if (error?.name !== "AbortError") throw error;
    });
  }

  async function executeArtifactTask(
    artifactType: ArtifactType,
    selectedPapers: Paper[],
    workspaceChunksByPaperId: Record<string, RetrievalChunk[]>,
    queuedTaskId?: string,
    generationOptions?: AgentArtifactGenerationOptions
  ) {
    // Persist a key with the recovery snapshot so a replay after a crash
    // attaches to the original server run instead of starting another one.
    generationOptions = { ...generationOptions, idempotencyKey: generationOptions?.idempotencyKey ??
      `artifact:${artifactType}:${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}` };
    const accessFailure = modelAccessFailureMessage();
    if (accessFailure) {
      if (queuedTaskId) {
        const failedStage = artifactType === "thin_reading"
          ? "thin_reading_planning"
          : "preparing_context";
        artifactStore.failTask(queuedTaskId, {
          code: "model_authentication_failed",
          failedStage,
          message: accessFailure,
          occurredAt: new Date().toISOString(),
          recovery: buildFailureRecovery(accessFailure, failedStage)
        });
        syncArtifacts(queuedTaskId);
      }
      onAnalysisHint(accessFailure);
      return;
    }
    generationOptions = { ...generationOptions, systemPrompt: getGenerationPrompt(artifactPromptTask(artifactType), getGenerationSettings?.(), generationOptions?.systemPrompt) };
    const scopedPapers = papersForArtifactScope(artifactType, selectedPapers, getActiveReaderPaper?.());
    // Recovery must not retain unrelated papers from the workspace text index.
    const importedChunksByPaperId = Object.fromEntries(scopedPapers
      .filter((paper) => workspaceChunksByPaperId[paper.id])
      .map((paper) => [paper.id, workspaceChunksByPaperId[paper.id]]));
    const taskId = queuedTaskId ?? artifactStore.createTask(artifactType);
    if (artifactType === "thin_reading") openThinReadingPreview(taskId, scopedPapers);
    if (!queuedTaskId) {
      syncArtifacts(taskId);
    }
    if (artifactStore.getTask(taskId)?.status === "cancelled") {
      return;
    }
    if (artifactType === "thin_reading") generationOptions = { ...generationOptions, knowledgeSnapshot: generationOptions?.knowledgeSnapshot ?? {
      papers: structuredClone(scopedPapers), chunks: structuredClone(importedChunksByPaperId),
      settings: getGenerationSettings?.() ? structuredClone(getGenerationSettings!()) : undefined
    } };
    artifactStore.updateTask(taskId, { recovery: { papers: scopedPapers, chunks: importedChunksByPaperId, options: generationOptions } });
    artifactStore.startTask(taskId);
    syncArtifacts(taskId);

    const finishExecution = trackExecution(artifactStore, taskId);
    try {
      if (artifactType === "skill_doc") {
        throw new Error("Skill 文档不是论文分析模态");
      }
      const onProgress = (progress: {
        agentRunId?: string;
        message: string;
        publicReasoning?: string;
        partialAnswer?: string;
        partialOutlineNodes?: ArtifactTask["partialOutlineNodes"];
        progress: number;
        stage: ArtifactTaskStage;
      }) => {
        if (artifactStore.getTask(taskId)?.status === "cancelled") {
          if (progress.agentRunId && cancelAgentRun) {
            void cancelAgentRun(
              progress.agentRunId,
              "用户在 Agent 启动前终止了多模态产物生成"
            ).catch((error) => {
              onAnalysisHint(
                `终止请求未能送达 Agent：${error instanceof Error ? error.message : String(error)}`
              );
            });
          }
          return;
        }
        artifactStore.updateTask(taskId, progress);
        syncArtifacts(taskId);
      };
      const thinReadingArtifactId = artifactType === "thin_reading"
        ? createArtifactId(taskId)
        : undefined;
      const thinReadingTargetLanguage = resolveThinReadingTargetLanguage(getAssistantLanguage?.());
      let thinReadingContext = artifactType === "thin_reading"
          ? generationOptions?.thinReadingContext ?? createRootThinReadingContext({
            artifactId: thinReadingArtifactId!,
            figures: scopedPapers.flatMap((paper) => getMineruFiguresForPaperId?.(paper.id) ?? []),
            papers: scopedPapers,
            targetLanguage: thinReadingTargetLanguage
          })
        : undefined;
      if (thinReadingContext) thinReadingContext = { ...thinReadingContext,
        generationMode: thinReadingContext.generationMode ?? generationOptions?.knowledgeSnapshot?.settings?.["thin_reading.mode"] ?? "fast"
      };
      const rootThinReadingPaperId = thinReadingContext?.source.kind === "root_overview"
        ? thinReadingContext.primaryPaperId
        : undefined;
      const effectiveGenerationOptions: AgentArtifactGenerationOptions | undefined =
        artifactType === "thin_reading"
          ? {
              ...generationOptions,
              sourcePaperIds:
                rootThinReadingPaperId !== undefined
                  ? rootThinReadingPaperId
                    ? [rootThinReadingPaperId]
                    : scopedPapers.map((paper) => paper.id)
                  : generationOptions?.sourcePaperIds ?? scopedPapers.map((paper) => paper.id),
              thinReadingContext
            }
          : generationOptions;
      artifactStore.updateTask(taskId, { recovery: { papers: scopedPapers, chunks: importedChunksByPaperId, options: effectiveGenerationOptions } });
      syncArtifacts(taskId);
      if (flushCheckpoint) await flushCheckpoint();
      if (artifactStore.getTask(taskId)?.status !== "running") return;
      resources.assertCurrent();
      if (artifactType === "paper_variables") {
        const paper = scopedPapers[0];
        const settings = getGenerationSettings?.();
        if (!settings || !paper || scopedPapers.length !== 1) throw new Error("请选择一篇论文后重试。");
        const check = () => {
          resources.assertCurrent();
          const current = getPaperById?.(paper.id);
          if (getPaperById && (!current || current.contentHash !== paper.contentHash)) throw new Error("论文已变化，请重新确认解析。");
          assertExternalPaperSources([current ?? paper]);
          if (artifactStore.getTask(taskId)?.status !== "running") throw new Error("解析已停止。");
        };
        check();
        onProgress({ message: "正在解析变量与符号", progress: 20, stage: "generating_answer" });
        const checkpoint = generationOptions?.variableCheckpoint;
        const controller = new AbortController();
        const task = artifactStore.getTask(taskId)!;
        variableRequests.set(task, controller);
        const analyze = () => analyzeVariables({
          chunks: (importedChunksByPaperId[paper.id] ?? []).filter(chunk => chunk.paperId === paper.id),
          signal: controller.signal, requestKey: generationOptions!.idempotencyKey!, settings, transport: variableTransport, check, revision: checkpoint?.revision, parts: checkpoint?.parts ?? [], diagnostics: checkpoint?.diagnostics,
          checkpoint: async (parts, revision, total, diagnostics) => {
            check();
            artifactStore.updateTask(taskId, { recovery: { papers: scopedPapers, chunks: importedChunksByPaperId,
              options: { ...generationOptions, variableCheckpoint: { revision, parts, diagnostics } } } });
            onProgress({ message: `已解析 ${parts.length}/${total} 段`, progress: 20 + Math.round(70 * parts.length / total), stage: "generating_answer" });
            await flushCheckpoint?.();
          }
        });
        // Windows sharing an origin must not queue a second paid request behind the first.
        const lockKey = "liteasy-variable-" + sha256Hex(JSON.stringify([(resourceScope ?? artifactResourceScope()).id, paper.id]));
        const variables = navigator.locks
          ? await navigator.locks.request(lockKey, { ifAvailable: true }, lock => {
              if (!lock) throw new Error("其他窗口正在解析这篇论文的变量，请在原窗口查看进度。");
              check();
              return analyze();
            })
          : await analyze();
        check();
        variables.contentHash = paper.contentHash;
        const artifactId = "variables-" + crypto.randomUUID();
        const title = ("变量总览 · " + paper.title).slice(0, 160);
        const answer = variables.items.map(item => `### ${item.symbol} · ${item.name}\n\n${item.role} · ${item.definition || "原文未明确说明"}\n\n${item.calculation}`).join("\n\n") || "未找到有证据支持的变量。";
        const common = { title, artifactId, answer, variables, createdAt: new Date().toISOString(),
          papers: [{ id: paper.id, title: paper.title }], citations: [], regeneratedFromArtifactId: generationOptions?.regeneratedFromArtifactId };
        onProgress({ message: "正在保存变量总览", progress: 95, stage: "saving_result" });
        await saveGeneratedArtifact(taskId, { ...common, artifactType, version: "liteasy.agent-artifact/v1",
          agent: { apiVersion: "v1", runId: taskId, sessionId: taskId, status: "completed" } },
          { ...common, type: artifactType, preview: buildArtifactPreview(scopedPapers, importedChunksByPaperId) });
        syncArtifacts(taskId);
        return;
      }
      const agentRun = effectiveGenerationOptions
        ? await runArtifactAnalysis(artifactType, onProgress, effectiveGenerationOptions)
        : await runArtifactAnalysis(artifactType, onProgress);
      if (effectiveGenerationOptions?.reconcileOnly && (agentRun.status === "failed" || agentRun.status === "cancelled")) {
        artifactStore.updateTask(taskId, { recoveredAfterRestart: false,
          recovery: { papers: scopedPapers, chunks: importedChunksByPaperId, options: { ...effectiveGenerationOptions, reconcileOnly: false } } });
      }
      if (!artifactStore.getTask(taskId) || artifactStore.getTask(taskId)?.status === "cancelled" || agentRun.status === "cancelled") {
        artifactStore.cancelTask(taskId);
        syncArtifacts(taskId);
        return;
      }
      if (agentRun.status !== "completed") {
        throw new Error(`Agent run 未完成：${agentRun.status}`);
      }
      let answerEvent = [...agentRun.events]
        .reverse()
        .find((event) => event.type === "assistant.message");
      if (!answerEvent || answerEvent.type !== "assistant.message") {
        throw new Error("Agent run 没有返回分析结果");
      }
      if (artifactType === "comparison_table") {
        const table = comparisonResult(answerEvent.message, selectedPapers.length);
        if (!table) throw new Error(invalidComparison);
        answerEvent = { ...answerEvent, message: table };
      }
      const metadata =
        answerEvent.metadata &&
        typeof answerEvent.metadata === "object" &&
        !Array.isArray(answerEvent.metadata)
          ? answerEvent.metadata as AgentArtifactMetadata
          : {};
      if (["tree", "ppt", "mindmap", "layered_graph"].includes(artifactType)) {
        onProgress({ message: "正在核对生成内容与证据", progress: 91, stage: "auditing_answer" });
      }
      const authoredArtifact = metadata.authoredArtifact ? parseAuthoredArtifact(
        metadata.authoredArtifact,
        metadata.analysis ? new Set(metadata.analysis.evidence.map(item => item.id)) : undefined
      ) : undefined;
      if (artifactType === "ppt" && authoredArtifact?.kind !== "slides") {
        throw new Error("演示文稿未返回可展示的幻灯片内容，尚未保存，请重试。");
      }
      if (!metadata.analysis && !authoredArtifact) {
        throw new Error("Agent run 缺少可持久化的 AnalysisRun/Evidence/Claim");
      }
      const verifiedMindmap = artifactType === "mindmap" && metadata.artifactWorkflow
        ? requireVerifiedMindmapMetadata(metadata.artifactWorkflow)
        : undefined;
      if ((artifactType === "mindmap" || artifactType === "layered_graph") && (authoredArtifact?.kind !== "outline" || !metadata.analysis)) {
        throw new Error("产物缺少有原文证据的结构化内容，请重试。");
      }
      const rawArtifactId = artifactType === "thin_reading"
        ? thinReadingArtifactId!
        : `${createArtifactId(taskId)}-${agentRun.runId}`;
      const artifactId = rawArtifactId
        .replace(/[^A-Za-z0-9._-]/g, "-")
        .slice(0, 120);
      const title = authoredArtifact?.title ?? (artifactType === "comparison_table"
        ? `${getArtifactTitle(artifactType)} · ${selectedPapers.map(paper => paper.title).join("、")}`.slice(0, 160)
        : getArtifactTitle(artifactType));
      const createdAt = new Date().toISOString();
      if (artifactType === "thin_reading") {
        const thinReading = requireThinReadingSeed(metadata, thinReadingContext!);
        const thinReadingDocument = createThinReadingDocument({
          artifactId,
          papers: scopedPapers.map((paper) => ({ ...paper })),
          rootSeed: thinReading.rootSeed,
          targetLanguage: thinReading.context.targetLanguage
        });
        artifactStore.updateTask(taskId, {
          message: "正在原子保存薄读结果",
          progress: 95,
          stage: "thin_reading_saving"
        });
        syncArtifacts(taskId);
        const document = createThinReadingResultDocument({
          agentRun,
          analysis: metadata.analysis!,
          answer: answerEvent.message,
          citations: answerEvent.citations,
          createdAt,
          document: thinReadingDocument,
          supplementalContext: generationOptions?.supplementalContext,
          figures: scopedPapers.flatMap((paper) => getMineruFiguresForPaperId?.(paper.id) ?? []),
          mineruTextChunks: scopedPapers.flatMap((paper) =>
            getImportedChunksForPaperId?.(paper.id) ?? importedChunksByPaperId[paper.id] ?? []
          ),
          papers: scopedPapers.map((paper) => ({ id: paper.id, title: paper.title }))
        });
        await saveGeneratedArtifact(taskId, document, {
          agentRunId: agentRun.runId,
          analysis: metadata.analysis,
          answer: answerEvent.message,
          artifactId,
          citations: answerEvent.citations,
          createdAt,
          figures: document.figures,
          mineruTextChunks: document.mineruTextChunks,
          papers: document.papers,
          supplementalContext: document.supplementalContext,
          thinReadingDocument,
          title: "薄读",
          type: "thin_reading"
        });
        syncArtifacts(taskId);
        onThinReadingDocumentPersisted?.({
          artifactId,
          document: thinReadingDocument,
          nodeId: thinReadingDocument.activeNodeId
        });
        onAnalysisHint("薄读已生成并保存，可在论文下的薄读条目中重新打开。");
        return;
      }
      const evidenceOutlineNodes = metadata.analysis ? buildArtifactOutline({
        analysis: metadata.analysis,
        papers: selectedPapers,
        title
      }) : [];
      const generatedOutlineNodes = artifactType === "tree" || artifactType === "mindmap" || artifactType === "layered_graph"
        ? parseStreamingOutlineMarkdown(answerEvent.message)
        : [];
      const outlineNodes = authoredArtifact?.kind === "outline"
        ? projectAuthoredOutline(authoredArtifact)
        : generatedOutlineNodes.length >= 4 ? generatedOutlineNodes : evidenceOutlineNodes;
      const outlineMarkdown = outlineToMarkdown(outlineNodes);
      const uiDsl = generateCenterArtifactUIDslDocument({
        artifactId,
        artifactType,
        authoredArtifact,
        importedChunksByPaperId,
        outlineNodes,
        selectedPapers,
        title
      });
      const intuitionGraph = metadata.analysis && authoredArtifact?.kind === "outline" && (artifactType === "mindmap" || artifactType === "layered_graph")
        ? createOutlineGraph({
            analysis: metadata.analysis,
            outline: authoredArtifact,
            artifactId,
            workId: selectedPapers.length === 1 ? `local:${selectedPapers[0].id}` : `selection:${metadata.analysis.run.id}`
          })
        : undefined;
      const document = {
        agent: {
          apiVersion: agentRun.apiVersion,
          runId: agentRun.runId,
          sessionId: agentRun.sessionId,
          status: "completed" as const
        },
        analysis: metadata.analysis,
        authoredArtifact,
        paperAnchors: metadata.paperAnchors,
        sourceContextRefs: generationOptions?.contextRefs,
        answer: answerEvent.message,
        artifactId,
        artifactType,
        citations: answerEvent.citations ?? [],
        createdAt,
        intuitionGraph,
        ...(verifiedMindmap
          ? {
              mindmapArtifact: verifiedMindmap.mindmapArtifact,
              verification: verifiedMindmap.verification
            }
          : {}),
        outlineMarkdown,
        outlineNodes,
        papers: selectedPapers.map((paper) => ({
          arxivId: paper.arxivId,
          authors: paper.authors,
          doi: paper.doi,
          id: paper.id,
          semanticScholarId: paper.semanticScholarId,
          title: paper.title,
          year: paper.year
        })),
        regeneratedFromArtifactId: generationOptions?.regeneratedFromArtifactId,
        supplementalContext: generationOptions?.supplementalContext,
        title,
        uiDsl,
        version: "liteasy.agent-artifact/v1" as const
      };
      artifactStore.updateTask(taskId, {
        message: "正在原子保存结果并发布产物",
        progress: 95,
        stage: "saving_result"
      });
      syncArtifacts(taskId);
      await saveGeneratedArtifact(taskId, document, {
        agentRunId: agentRun.runId,
        analysis: metadata.analysis,
        authoredArtifact,
        paperAnchors: metadata.paperAnchors,
        sourceContextRefs: generationOptions?.contextRefs,
        answer: answerEvent.message,
        artifactId,
        citations: answerEvent.citations,
        createdAt,
        intuitionGraph,
        ...(verifiedMindmap
          ? {
              mindmapArtifact: verifiedMindmap.mindmapArtifact,
              verification: verifiedMindmap.verification
            }
          : {}),
        outlineMarkdown,
        outlineNodes,
        papers: document.papers,
        preview: buildArtifactPreview(selectedPapers, importedChunksByPaperId),
        regeneratedFromArtifactId: document.regeneratedFromArtifactId,
        title,
        type: artifactType,
        supplementalContext: document.supplementalContext,
        uiDsl
      });
      syncArtifacts(taskId);
      if (thinReadingContext) void removeThinReadingCheckpoint(thinReadingContext).catch((error) => onAnalysisHint(`薄读已保存，但临时草稿清理失败：${String(error)}`));
      onAnalysisHint("Agent 分析完成并已保存。");
    } catch (error) {
      if (handleSavedOutsideScope(taskId, error)) return;
      if (artifactStore.getTask(taskId)?.status === "cancelled") {
        syncArtifacts(taskId);
        return;
      }
      const currentTask = artifactStore.getTask(taskId);
      const message = error instanceof Error ? error.message : String(error);
      const modelContext = getModelDiagnosticContext?.() ?? {};
      const failedStage = currentTask?.stage ?? "generating_answer";
      const traceId = (error instanceof AiDiagnosticError ? error.traceId : undefined) ?? extractArtifactTraceId(message);
      const failure = {
        ...modelContext,
        ...(error instanceof AiDiagnosticError ? { diagnosticCode: error.code } : {}),
        code: resolveArtifactFailureCode(message, failedStage),
        failedStage,
        message,
        occurredAt: new Date().toISOString(),
        recovery: currentTask?.pendingResult ? ["重试保存已有结果"] : buildFailureRecovery(message, failedStage),
        ...(traceId ? { traceId } : {})
      };
      artifactStore.failTask(taskId, failure);
      syncArtifacts(taskId);
      onAnalysisHint(`Agent 分析失败：${presentArtifactFailure(failure).message}`);
    } finally {
      const current = artifactStore.getTask(taskId);
      if (current) variableRequests.delete(current);
      finishExecution();
    }
  }

  async function cancelArtifactTask(taskId: string) {
    const task = artifactStore.getTask(taskId);
    if (!task || task.status === "completed" || task.status === "failed" || task.status === "cancelled") {
      return "该生成任务已经结束。";
    }
    if (task.stage === "saving_result" || task.stage === "thin_reading_saving") {
      const message = "内容正在保存，请等待保存结果；此时无法中断写入。";
      onAnalysisHint(message);
      return message;
    }

    variableRequests.get(task)?.abort();
    cancelQueuedGeneration(artifactStore, taskId);
    artifactStore.cancelTask(taskId);
    syncArtifacts(taskId);
    if (task.agentRunId && cancelAgentRun) {
      try {
        await cancelAgentRun(task.agentRunId, "用户终止了多模态产物生成");
      } catch (error) {
        onAnalysisHint(
          `终止请求未能送达 Agent：${error instanceof Error ? error.message : String(error)}`
        );
        return "任务已在界面中终止，但 Agent 终止请求发送失败。";
      }
    }
    const message = task.type === "paper_variables" ? "变量解析已中断，已完成的分段已保留。" : task.type !== "thin_reading"
      ? "已中断生成。可在任务列表中查看进度。" : task.agentRunId
      ? "已中断生成；薄读草稿与上下文已保留，可以继续。"
      : "已中断等待中的任务；可以继续薄读。";
    onAnalysisHint(message);
    return message;
  }

  function openThinReadingPreview(taskId: string, papers: Paper[]) {
    const artifactId = artifactStore.getTask(taskId)?.artifactId ?? createArtifactId(taskId);
    artifactStore.updateTask(taskId, { artifactId });
    if (!artifactStore.getOpenTabs().some((tab) => tab.artifactId === artifactId)) {
      artifactStore.openPreviewTab({ artifactId, title: "薄读", type: "thin_reading",
        papers: papers.map((paper) => ({ id: paper.id, title: paper.title })) });
    }
  }

  function startAnalysisForPapers(artifactType: ArtifactType, selectedPapers: Paper[], generationOptions?: AgentArtifactGenerationOptions, accepted?: (id: string) => void) {
    if (artifactType === "comparison_table" && new Set(selectedPapers.map(paper => paper.id)).size < 2) {
      const message = "生成对比表至少需要两篇不同的论文。";
      onAnalysisHint(message);
      return message;
    }
    selectedPapers = structuredClone(selectedPapers);
    generationOptions = { ...generationOptions, systemPrompt: getGenerationPrompt(artifactPromptTask(artifactType), getGenerationSettings?.(), generationOptions?.systemPrompt) };
    const scopedPapers = papersForArtifactScope(artifactType, selectedPapers, getActiveReaderPaper?.());
    if (scopedPapers.length === 0 && !generationOptions?.contextRefs?.length) {
      const message = "请通过 @ 指定论文，或在顶栏 AI 工作台选择论文后再生成产物。";
      onAnalysisHint(message);
      return message;
    }
    const accessFailure = modelAccessFailureMessage();
    if (accessFailure) {
      onAnalysisHint(accessFailure);
      return accessFailure;
    }
    const sourcePaperIds = scopedPapers.map((paper) => paper.id);
    const settings = getGenerationSettings?.();
    const model = getModelDiagnosticContext?.();
    const generationKey = JSON.stringify([(resourceScope ?? artifactResourceScope()).id, model?.provider, model?.model,
      settings?.["assistant.context_window"], artifactType === "thin_reading" ? settings?.["thin_reading.mode"] : null,
      getAssistantLanguage?.(), generationOptions.regeneratedFromArtifactId, generationOptions.thinReadingContext]);
    const pendingTask = artifactStore.getTasks().find((task) => task.type === artifactType && task.generationKey === generationKey &&
      (task.status === "queued" || task.status === "running") &&
      JSON.stringify(task.recovery?.options?.contextRefs ?? []) === JSON.stringify(generationOptions?.contextRefs ?? []) &&
      task.recovery?.options?.systemPrompt === generationOptions?.systemPrompt &&
      task.recovery?.options?.supplementalContext === generationOptions?.supplementalContext &&
      task.sourcePaperIds?.length === sourcePaperIds.length && scopedPapers.every((paper, index) =>
        task.sourcePaperIds?.[index] === paper.id && task.recovery?.papers[index]?.contentHash === paper.contentHash));
    if (pendingTask) {
      accepted?.(pendingTask.id);
      if (artifactType === "thin_reading") { openThinReadingPreview(pendingTask.id, scopedPapers); syncArtifacts(pendingTask.id); }
      const message = artifactType === "thin_reading" ? "该论文的薄读正在生成，可在薄读页面查看进度。" : "该论文的同类产物正在生成，可在对话中查看进度。";
      onAnalysisHint(message);
      return message;
    }
    if (artifactType !== "skill_doc" && artifactType !== "paper_variables" && !generationOptions.regeneratedFromArtifactId) {
      const existingArtifacts = findDuplicateArtifacts(
        artifactStore.getCatalog(),
        artifactType,
        scopedPapers
      );
      if (
        existingArtifacts.length > 0 &&
        !confirmDuplicateGeneration({
          artifactType,
          existingArtifacts,
          papers: scopedPapers
        })
      ) {
        const message = `已取消重复生成“${artifactTypeLabels[artifactType]}”产物。`;
        onAnalysisHint(message);
        return message;
      }
    }
    const taskId = artifactStore.createTask(artifactType);
    artifactStore.updateTask(taskId, { generationKey, origin: generationOptions?.origin ?? { kind: "workflow_entry", entryPoint: "ai_workbench", initiatedBy: { type: "user", id: "local" } }, recovery: { papers: scopedPapers, chunks: {}, options: generationOptions }, sourcePaperIds, message: "正在准备论文，解析完成后自动开始生成。", stage: "waiting_for_import", progress: 5 });
    if (artifactType === "thin_reading") openThinReadingPreview(taskId, scopedPapers);
    syncArtifacts(taskId);
    const begin = () => {
      if (artifactStore.getTask(taskId)?.status === "cancelled") return;
      void startArtifactTask(artifactType, scopedPapers, importedChunksForPapers(scopedPapers), taskId, {
        ...generationOptions, sourcePaperIds: scopedPapers.map((paper) => paper.id)
      });
    };
    const importStatus = generationOptions?.contextRefs?.length ? "already_imported" : queueImportForPapers(scopedPapers, begin, ({ error, paper }) => {
      const failedStage = artifactType === "thin_reading" ? "thin_reading_parsing_document" : "waiting_for_import";
      const message = `《${paper.title}》PDF 导入失败：${error.message}`;
      artifactStore.failTask(taskId, {
        code: resolveArtifactFailureCode(message, failedStage), failedStage, message,
        occurredAt: new Date().toISOString(), recovery: ["确认论文文件可读取且包含正文后重试。"]
      });
      syncArtifacts(taskId);
    });
    if (importStatus === "already_imported") begin();
    if (importStatus === "idle") {
      artifactStore.failTask(taskId, {
        code: "document_processing_failed", failedStage: "waiting_for_import", message: "无法启动论文解析。",
        occurredAt: new Date().toISOString(), recovery: ["检查论文来源后重试。"]
      });
      syncArtifacts(taskId);
    }
    if (artifactStore.getTask(taskId)?.status !== "failed") accepted?.(taskId);
    const message = artifactStore.getTask(taskId)?.status === "failed"
      ? artifactStore.getTask(taskId)!.message
      : importStatus === "already_imported" ? "论文已准备好，正在生成产物。" : "正在解析论文，完成后将自动生成产物。";
    onAnalysisHint(message);
    return message;
  }

  function startAnalysisWithReceipt(artifactType: ArtifactType, papers: Paper[], options?: AgentArtifactGenerationOptions) {
    const taskIds: string[] = [];
    const message = startAnalysisForPapers(artifactType, papers, options, id => taskIds.push(id));
    return { message, taskIds };
  }

  function startAnalysis(artifactType: ArtifactType) {
    const selectedSet = getSelectedDocumentSet();
    if (selectedSet.documentIds.length === 0) {
      const message = "请从顶栏 AI 工作台选择论文和能力。";
      onAnalysisHint(message);
      return message;
    }

    return startAnalysisForPapers(artifactType, getSelectedPapers());
  }

  function handleAssistantArtifact(artifactType: ArtifactType) {
    const selectedSet = getSelectedDocumentSet();
    if (selectedSet.documentIds.length === 0) {
      const message = "请从顶栏 AI 工作台选择论文和能力。";
      onAnalysisHint(message);
      return message;
    }

    return startAnalysis(artifactType);
  }

  function regenerateArtifact(request: ArtifactRegenerationRequest) {
    const existing = artifactStore
      .getCatalog()
      .find((tab) => tab.artifactId === request.artifactId);
    if (!existing || existing.type === "skill_doc" || artifactMetadataIssueCount(existing) > 0) {
      const message = "找不到可重新生成的论文分析产物。";
      onAnalysisHint(message);
      return message;
    }
    const accessFailure = modelAccessFailureMessage();
    if (accessFailure) {
      onAnalysisHint(accessFailure);
      return accessFailure;
    }
    if (request.papers.length === 0) {
      const message = "该历史产物没有记录来源论文，无法按原文献集重新生成。";
      onAnalysisHint(message);
      return message;
    }
    const generationOptions: AgentArtifactGenerationOptions = {
      systemPrompt: getGenerationPrompt(artifactPromptTask(request.artifactType), getGenerationSettings?.(), request.systemPrompt),
      regeneratedFromArtifactId: request.artifactId,
      sourcePaperIds: request.papers.map((paper) => paper.id),
      supplementalContext: request.supplementalContext
    };
    return startAnalysisForPapers(request.artifactType, request.papers.map(paper => ({ ...paper })), generationOptions);
  }

  function closeArtifactTab(artifactId: string) {
    artifactStore.closeTab(artifactId);
    syncArtifacts();
  }

  async function deleteArtifact(artifactId: string): Promise<ArtifactMutationOutcome> {
    const existing = artifactStore
      .getCatalog()
      .find((tab) => tab.artifactId === artifactId);
    if (!existing || existing.type === "skill_doc") {
      const message = "找不到可删除的已保存多模态产物。";
      onAnalysisHint(message);
      return { message, status: "error" };
    }
    try {
      await artifactResultClient.delete(artifactId);
      artifactStore.removeCatalogEntry(artifactId);
      syncArtifacts();
      const message = `已删除多模态产物：${existing.title}`;
      onAnalysisHint(message);
      return { message, status: "success" };
    } catch (error) {
      const message = `删除多模态产物失败：${error instanceof Error ? error.message : String(error)}`;
      onAnalysisHint(message);
      return { message, status: "error" };
    }
  }

  function openArtifact(artifactId: string) {
    const entry = artifactStore.getCatalog().find((tab) => tab.artifactId === artifactId);
    if (entry && artifactMetadataIssueCount(entry) > 0) {
      const message = "此产物的来源元数据不可读，已保留原始记录；暂时仅显示目录信息。";
      onAnalysisHint(message);
      return message;
    }
    const opened = artifactStore.openCatalogEntry(artifactId);
    if (!opened) {
      const message = "找不到已保存的多模态产物。";
      onAnalysisHint(message);
      return message;
    }
    syncArtifacts();
    return "已打开保存的多模态产物。";
  }

  function restoreArtifactResult(raw: Awaited<ReturnType<ArtifactResultClient["list"]>>[number], options: { commit?: boolean } = {}) {
    const result = projectArtifactMetadata(raw);
    if (artifactMetadataIssueCount(result) > 0) {
      const tab: ArtifactTab = { artifactId: result.artifactId, title: result.title, type: result.artifactType,
        createdAt: result.createdAt, papers: result.papers };
      if (options.commit !== false) { artifactStore.upsertCatalogEntry(tab); syncArtifacts(); }
      return tab;
    }
    const outline = result.authoredArtifact?.kind === "outline" ? result.authoredArtifact : undefined;
    const outlineNodes = outline ? projectAuthoredOutline(outline) : result.outlineNodes ?? (result.analysis
      ? buildArtifactOutline({
          analysis: result.analysis,
          papers: result.papers,
          title: result.title
        })
      : undefined);
    let intuitionGraph = result.intuitionGraph;
    if (!intuitionGraph && outline && result.analysis && (result.artifactType === "mindmap" || result.artifactType === "layered_graph")) {
      try {
        intuitionGraph = createOutlineGraph({
          analysis: result.analysis, outline, artifactId: result.artifactId,
          workId: result.papers.length === 1 ? `local:${result.papers[0].id}` : `selection:${result.analysis.run.id}`
        });
      } catch {
        // A legacy outline with incomplete evidence must not block the rest of the catalog.
        // Leave its graph unavailable and keep the stored document untouched.
      }
    }
    const uiDsl = result.authoredArtifact?.kind === "slides"
      ? generateCenterArtifactUIDslDocument({ artifactId: result.artifactId, artifactType: result.artifactType,
          authoredArtifact: parseAuthoredArtifact(result.authoredArtifact), importedChunksByPaperId: {}, selectedPapers: result.papers, title: result.title })
      : outlineNodes && (result.artifactType === "tree" || result.artifactType === "mindmap" || result.artifactType === "layered_graph")
      ? generateCenterArtifactUIDslDocument({
          artifactId: result.artifactId,
          artifactType: result.artifactType,
          importedChunksByPaperId: {},
          outlineNodes,
          selectedPapers: result.papers,
          title: result.title
        })
      : result.uiDsl;
    const tab: ArtifactTab = {
      agentRunId: result.agent.runId,
      analysis: result.analysis,
      answer: result.artifactType === "comparison_table" && result.answer?.trim()
        ? comparisonResult(result.answer, result.papers?.length) ?? invalidComparison : result.answer,
      artifactId: result.artifactId,
      citations: result.citations,
      createdAt: result.createdAt,
      figures: result.figures,
      mineruTextChunks: result.mineruTextChunks,
      intuitionGraph,
      mindmapArtifact: result.mindmapArtifact,
      outlineMarkdown: outline && outlineNodes ? outlineToMarkdown(outlineNodes) : result.outlineMarkdown ?? (outlineNodes ? outlineToMarkdown(outlineNodes) : undefined),
      outlineNodes,
      papers: result.papers,
      regeneratedFromArtifactId: result.regeneratedFromArtifactId,
      resultPath: `liteasy://agent-artifacts/${encodeURIComponent(result.artifactId)}`,
      researchDocument: result.researchDocument,
      variables: result.variables,
      thinReadingDocument: result.thinReadingDocument,
      title: result.title,
      type: result.artifactType,
      authoredArtifact: result.authoredArtifact,
      paperAnchors: result.paperAnchors,
      sourceContextRefs: result.sourceContextRefs,
      supplementalContext: result.supplementalContext,
      uiDsl,
      verification: result.verification
    };
    if (options.commit !== false) { artifactStore.upsertCatalogEntry(tab); syncArtifacts(); }
    return tab;
  }

  function openSkillDocument(entry: AgentCoreCatalogEntry) {
    const artifactId = `skill-doc-${entry.id}`;
    const title = `${entry.label.trim() || "技能"} · 使用说明`;
    artifactStore.upsertTab({
      artifactId,
      markdown: entry.docMarkdown ?? `# ${title}\n\n${entry.description}`,
      title,
      type: "skill_doc"
    });
    syncArtifacts();
  }

  async function generateThinReadingBranch({
    artifactId,
    document,
    source,
    systemPrompt,
    resumeTaskId
  }: GenerateThinReadingBranchInput) {
    if (document.version === "liteasy.thin-reading/v1") {
      const cloneArtifactId = `${artifactId}-v2-${Date.now().toString(36)}`;
      const cloneCreatedAt = new Date().toISOString();
      const clone = cloneThinReadingV1AsV2(document, {
        artifactId: cloneArtifactId,
        createdAt: cloneCreatedAt
      });
      const existingV1 = artifactStore.getOpenTabs().find((tab) => tab.artifactId === artifactId) ??
        artifactStore.getCatalog().find((tab) => tab.artifactId === artifactId);
      if (!existingV1 || existingV1.type !== "thin_reading") {
        throw new Error("找不到可继续深入的薄读产物。");
      }
      const cloneEntry = {
        ...existingV1,
        artifactId: cloneArtifactId,
        createdAt: cloneCreatedAt,
        thinReadingDocument: clone,
        title: `${existingV1.title}（副本）`
      };
      const resultPath = await saveArtifact(createThinReadingResultDocument({
        createdAt: cloneCreatedAt,
        document: clone,
        existing: cloneEntry,
        figures: existingV1.figures,
        mineruTextChunks: existingV1.mineruTextChunks,
        papers: existingV1.papers ?? [],
        uiDsl: existingV1.uiDsl
      }));
      artifactStore.upsertTab({ ...cloneEntry, resultPath });
      syncArtifacts();
      return generateThinReadingBranch({ artifactId: cloneArtifactId, document: clone, source, systemPrompt });
    }
    const runningTask = artifactStore.getTasks().find((task) => (
      task.type === "thin_reading" && task.artifactId === artifactId &&
      (task.status === "queued" || task.status === "running")
    ));
    if (runningTask) {
      onAnalysisHint("薄读生成已经在运行，请等待当前任务完成，系统不会重复提交同一页面的生成请求。");
      throw new Error("该薄读页面已有生成任务正在运行，请勿重复点击。");
    }
    const existing = artifactStore.getOpenTabs().find((tab) => tab.artifactId === artifactId) ??
      artifactStore.getCatalog().find((tab) => tab.artifactId === artifactId);
    if (!existing || existing.type !== "thin_reading") {
      throw new Error("找不到可继续深入的薄读产物。");
    }
    const primaryPaperId = document.paperIds[0];
    if (!primaryPaperId) {
      throw new Error("该薄读产物缺少主论文，无法继续生成下一层。");
    }
    const scopedDocument = {
      ...document,
      literatureRecords: document.literatureRecords?.[primaryPaperId]
        ? { [primaryPaperId]: document.literatureRecords[primaryPaperId] }
        : undefined,
      paperIds: [primaryPaperId],
      paperIdentities: document.paperIdentities?.[primaryPaperId]
        ? { [primaryPaperId]: document.paperIdentities[primaryPaperId] }
        : undefined
    };
    const activeNode = scopedDocument.nodes[scopedDocument.activeNodeId] ?? scopedDocument.nodes[scopedDocument.rootNodeId];
    const validBodySelection = source.kind === "selected_text" && isThinReadingBodyExcerpt(
      activeNode,
      source.excerpt,
      activeNode.evidence.paperEvidenceSpans?.map((span) => paperAnchorFromEvidence({
        ...span,
        paperTitle: existing.papers?.find((paper) => paper.id === span.paperId)?.title
      }))
    );
    const validVisualizationTarget = source.kind === "visualization_target" && isValidThinReadingVisualizationTarget(
      scopedDocument,
      activeNode,
      source.target,
      getMineruFiguresForPaperId?.(primaryPaperId) ?? []
    );
    if (!validBodySelection && !validVisualizationTarget && !isThinReadingOmittedSectionSource(activeNode, source)) {
      throw new Error("薄读只能从当前层正文选区或当前层列出的未覆盖模块继续深入。");
    }
    const existingChild = findThinReadingChildBySource(scopedDocument, activeNode.id, source);
    if (existingChild) {
      const next = { ...scopedDocument, activeNodeId: existingChild.id };
      if (!resolveThinReadingVisualizationIntentRequest(source)) {
        updateThinReadingDocument(artifactId, next);
        return;
      }
      // Changing the stored revision while a request is running invalidates that request.
      // Only persist the navigation when there is a new visualization decision or result.
      const child = next.nodes[existingChild.id];
      const paper = getPaperById?.(primaryPaperId) ?? getSelectedPapers().find(({ id }) => id === primaryPaperId);
      const contentHash = paper?.contentHash;
      if (contentHash && /^[a-f0-9]{64}$/.test(contentHash) && !child.visualizations.length && !child.visualizationDecision) {
        const normalize = (text: string) => text.normalize("NFKC").replace(/\s+/gu, " ").trim();
        const chunks = importedChunksForPaper(primaryPaperId);
        const adopted = new Set(child.evidence.paperEvidence);
        const spans = child.evidence.paperEvidenceSpans?.map((span) => {
          if (!adopted.has(span.id) || span.paperId !== primaryPaperId || span.paperAnchor?.source.documentHash) return span;
          const quote = normalize(span.quote);
          if (!quote || !chunks.some((chunk) => chunk.page === span.page && normalize(chunk.snippet).includes(quote))) return span;
          return { ...span, paperAnchor: paperAnchorFromEvidence({ ...span, documentHash: contentHash, paperTitle: paper.title }) };
        });
        next.nodes = { ...next.nodes, [child.id]: { ...child, evidence: { ...child.evidence, paperEvidenceSpans: spans } } };
      }
      applyThinReadingDocument(artifactId, next);
      onThinReadingDocumentPersisted?.({ artifactId, document: next, nodeId: existingChild.id, retryVisualization: true });
      return;
    }
    const accessFailure = modelAccessFailureMessage();
    if (accessFailure) {
      onAnalysisHint(accessFailure);
      throw new Error(accessFailure);
    }
    const persistedPaper = (existing.papers ?? []).find((paper) => paper.id === primaryPaperId);
    if (!persistedPaper) {
      throw new Error("该薄读产物缺少来源论文，无法继续生成下一层。");
    }
    const activeReaderPaper = getActiveReaderPaper?.();
    const restoredRecovery = resumeTaskId ? artifactStore.getTask(resumeTaskId)?.recovery : undefined;
    const primaryPaper = restoredRecovery?.papers.find((paper) => paper.id === primaryPaperId) ?? getPaperById?.(primaryPaperId) ??
      getSelectedPapers().find((paper) => paper.id === primaryPaperId) ??
      (activeReaderPaper?.id === primaryPaperId ? activeReaderPaper : undefined);
    if (!primaryPaper) {
      throw new Error(
        `《${persistedPaper.title}》已不在当前文献库中，无法重新建立薄读文本索引。请重新导入原 PDF。`
      );
    }
    const papers = [{ id: persistedPaper.id, title: persistedPaper.title }] as Paper[];
    const selectedExternalSources = source.kind === "selected_text" && source.externalSourceIds?.length
      ? (activeNode.evidence.externalSources ?? []).filter((externalSource) => (
        source.externalSourceIds?.includes(externalSource.id)
      ))
      : undefined;
    const taskId = resumeTaskId ?? artifactStore.createTask("thin_reading");
    const capturedSystemPrompt = getGenerationPrompt("thin_reading", getGenerationSettings?.(), restoredRecovery?.options?.systemPrompt ?? systemPrompt);
    const finishExecution = trackExecution(artifactStore, taskId);
    try {
      let recoverySnapshot;
      try {
        recoverySnapshot = createThinReadingBranchRecoverySnapshot({
          artifactId,
          document: scopedDocument,
          parentNodeId: activeNode.id,
          primaryPaperId,
          source
        });
      } catch {
        // A normal branch may still run; only bounded, auditable inputs are restart-recoverable.
      }
      artifactStore.updateTask(taskId, {
        artifactId, status: "queued", failure: undefined, agentRunId: undefined,
        recovery: restoredRecovery ?? { papers: [structuredClone(primaryPaper)], chunks: {}, options: { systemPrompt: capturedSystemPrompt } },
        ...(recoverySnapshot ? { thinReadingBranchRecovery: recoverySnapshot } : {})
      });
      syncArtifacts(taskId);
      try {
        if (!restoredRecovery?.chunks[primaryPaperId]?.length) await ensureThinReadingPaperImported(primaryPaper);
      } catch (error) {
        if (artifactStore.getTask(taskId)?.status === "cancelled") return;
        const message = error instanceof Error ? error.message : String(error);
        const failedStage = "thin_reading_parsing_document";
        artifactStore.failTask(taskId, {
          code: resolveArtifactFailureCode(message, failedStage),
          failedStage,
          message,
          occurredAt: new Date().toISOString(),
          recovery: buildFailureRecovery(message, "thin_reading_parsing_document")
        });
        syncArtifacts(taskId);
        throw error;
      }
      if (artifactStore.getTask(taskId)?.status === "cancelled") return;
      artifactStore.startTask(taskId);
      syncArtifacts(taskId);
      const context: ThinReadingGenerationContext = restoredRecovery?.options?.thinReadingContext ?? {
        generationMode: getGenerationSettings?.()["thin_reading.mode"] ?? "fast",
        ancestorSummaries: thinReadingAncestorSummaries(scopedDocument, activeNode.id),
        availableFigures: toThinReadingFigureCandidates(
          getMineruFiguresForPaperId?.(primaryPaperId)
        ),
        artifactId,
        depth: activeNode.depth + 1,
        paperIds: [primaryPaperId],
        primaryPaperId,
        primaryPaperIdentity: scopedDocument.paperIdentities?.[primaryPaperId]
          ? scopedDocument.paperIdentities[primaryPaperId].primary
          : undefined,
        primaryPaperTitle: primaryPaper.title,
        parentClaims: activeNode.evidence.claims ? [...activeNode.evidence.claims] : undefined,
        parentEvidenceSpans: activeNode.evidence.paperEvidenceSpans
          ? [...activeNode.evidence.paperEvidenceSpans]
          : undefined,
        parentNodeId: activeNode.id,
        parentWithinPaperClosure: activeNode.withinPaperClosure,
        parentSummary: activeNode.summary,
        parentTitle: activeNode.title,
        prompt: source.kind === "selected_text"
          ? source.prompt
          : source.kind === "visualization_target"
            ? `请围绕 ${describeDeepDiveTarget(source.target)} 进行深入解读，严格绑定该对象的证据。`
            : undefined,
        selectedExternalSources,
        source,
        targetLanguage: document.targetLanguage
      };
      const generationOptions: AgentArtifactGenerationOptions = {
        ...restoredRecovery?.options,
        systemPrompt: capturedSystemPrompt,
        supplementalContext: restoredRecovery?.options?.supplementalContext ?? existing.supplementalContext, sourcePaperIds: [primaryPaperId], thinReadingContext: context,
        knowledgeSnapshot: restoredRecovery?.options?.knowledgeSnapshot ?? { papers: [structuredClone(primaryPaper)], chunks: structuredClone(importedChunksForPapers([primaryPaper])), settings: getGenerationSettings?.() ? structuredClone(getGenerationSettings!()) : undefined }
      };
      artifactStore.updateTask(taskId, { recovery: { papers: [primaryPaper], chunks: generationOptions.knowledgeSnapshot?.chunks ?? {}, options: generationOptions } });
      syncArtifacts(taskId);
      const onProgress = (progress: {
        agentRunId?: string;
        message: string;
        partialAnswer?: string;
        partialOutlineNodes?: ArtifactTask["partialOutlineNodes"];
        progress: number;
        stage: ArtifactTaskStage;
      }) => {
        if (artifactStore.getTask(taskId)?.status === "cancelled") {
          if (progress.agentRunId) void cancelAgentRun?.(progress.agentRunId, "用户中断薄读").catch(() => {});
          return;
        }
        artifactStore.updateTask(taskId, progress);
        syncArtifacts(taskId);
      };
      try {
        const agentRun = await scheduleGeneration(artifactStore, 2, async () => {
          if (artifactStore.getTask(taskId)?.status !== "running") return;
          return runArtifactAnalysis("thin_reading", onProgress, generationOptions);
        });
        if (!agentRun) return;
        if (artifactStore.getTask(taskId)?.status === "cancelled") return;
        if (agentRun.status !== "completed") {
          throw new Error(`薄读 Agent run 未完成：${agentRun.status}`);
        }
        const answerEvent = [...agentRun.events]
          .reverse()
          .find((event) => event.type === "assistant.message");
        if (!answerEvent || answerEvent.type !== "assistant.message") {
          throw new Error("薄读 Agent run 没有返回下一层结果。");
        }
        const metadata =
          answerEvent.metadata &&
          typeof answerEvent.metadata === "object" &&
          !Array.isArray(answerEvent.metadata)
            ? answerEvent.metadata as AgentArtifactMetadata
            : {};
        if (!metadata.analysis) {
          throw new Error("薄读 Agent run 缺少可持久化的 AnalysisRun/Evidence/Claim");
        }
        const thinReading = requireThinReadingSeed(metadata, context);
        const nextDocument = advanceThinReadingDocument(scopedDocument, {
          parentNodeId: activeNode.id,
          seed: thinReading.rootSeed,
          source,
          title: thinReadingTitleForSource(source, document.targetLanguage)
        });
        if (nextDocument.version !== "liteasy.thin-reading/v2") {
          throw new Error("thin_reading_v1_read_only");
        }
        artifactStore.updateTask(taskId, {
          message: "正在保存薄读下一层",
          progress: 95,
          stage: "thin_reading_saving"
        });
        syncArtifacts(taskId);
        const createdAt = existing.createdAt ?? new Date().toISOString();
        await saveGeneratedArtifact(taskId, createThinReadingResultDocument({
          agentRun,
          analysis: metadata.analysis,
          answer: answerEvent.message,
          citations: answerEvent.citations,
          createdAt,
          document: nextDocument,
          existing,
          figures: existing.figures,
          papers,
          uiDsl: existing.uiDsl
        }), {
          ...existing,
          agentRunId: agentRun.runId,
          analysis: metadata.analysis,
          answer: answerEvent.message,
          citations: answerEvent.citations,
          papers,
          thinReadingDocument: nextDocument
        });
        syncArtifacts(taskId);
        onThinReadingDocumentPersisted?.({
          artifactId,
          document: nextDocument,
          nodeId: nextDocument.activeNodeId
        });
        void removeThinReadingCheckpoint(context).catch((error) => onAnalysisHint(`薄读已保存，但临时草稿清理失败：${String(error)}`));
        onAnalysisHint("薄读下一层已由 Agent 生成并已保存。");
      } catch (error) {
        if (handleSavedOutsideScope(taskId, error)) return;
        if (artifactStore.getTask(taskId)?.status === "cancelled") return;
        const message = error instanceof Error ? error.message : String(error);
        const modelContext = getModelDiagnosticContext?.() ?? {};
        const failedStage = artifactStore.getTask(taskId)?.stage ?? "generating_answer";
        const traceId = extractArtifactTraceId(message);
        const failure = {
          ...modelContext,
          code: resolveArtifactFailureCode(message, failedStage),
          failedStage,
          message,
          occurredAt: new Date().toISOString(),
          recovery: buildFailureRecovery(message, failedStage),
          ...(traceId ? { traceId } : {})
        };
        artifactStore.failTask(taskId, failure);
        syncArtifacts(taskId);
        onAnalysisHint(`薄读下一层生成失败：${presentArtifactFailure(failure).message}`);
        throw new Error(presentArtifactFailure(failure).message);
      }
    } finally {
      finishExecution();
    }
  }

  async function retryInterruptedThinReadingBranch(taskId: string) {
    await activeExecutions.get(artifactStore)?.get(taskId);
    const task = artifactStore.getTask(taskId);
    const snapshot = task?.thinReadingBranchRecovery;
    if (!task || !["failed", "cancelled"].includes(task.status) || !snapshot) {
      throw new Error("该失败任务缺少可验证的薄读分支输入，不能重新提交。");
    }
    const existing = artifactStore.getOpenTabs().find((tab) => tab.artifactId === snapshot.artifactId) ??
      artifactStore.getCatalog().find((tab) => tab.artifactId === snapshot.artifactId);
    const document = existing?.type === "thin_reading" ? existing.thinReadingDocument : undefined;
    if (!document) {
      throw new Error("原薄读文档不可用，不能重新提交失败任务。");
    }
    const validation = validateThinReadingBranchRecoverySnapshot(snapshot, document);
    if (!validation.valid) {
      throw new Error(`原输入无法通过当前文档核验：${validation.reason}`);
    }
    onAnalysisHint("正在使用已核验的同一薄读输入创建新的模型请求。");
    await generateThinReadingBranch({
      artifactId: snapshot.artifactId,
      document: { ...document, activeNodeId: snapshot.parentNodeId },
      resumeTaskId: taskId,
      source: snapshot.source
    });
  }

  async function persistThinReadingDocument(
    artifactId: string,
    nextDocument: Extract<ThinReadingDocument, { version: "liteasy.thin-reading/v2" }>,
    options: {
      commitMode?: "after_save" | "before_save" | "none";
      signal?: AbortSignal;
    } = {}
  ) {
    const existing = artifactStore.getOpenTabs().find((tab) => tab.artifactId === artifactId) ??
      artifactStore.getCatalog().find((tab) => tab.artifactId === artifactId);
    if (!existing || existing.type !== "thin_reading") {
      throw new Error("找不到可保存的薄读产物。");
    }
    const primaryPaperId = nextDocument.paperIds[0];
    const papers = primaryPaperId
      ? (existing.papers ?? []).filter((paper) => paper.id === primaryPaperId)
      : [];
    const commitDocument = () => {
      artifactStore.upsertTab({
        ...existing,
        papers,
        thinReadingDocument: nextDocument
      });
      syncArtifacts();
    };
    if ((options.commitMode ?? "before_save") === "before_save") {
      commitDocument();
    }
    await saveArtifact(createThinReadingResultDocument({
      createdAt: existing.createdAt ?? new Date().toISOString(),
      document: nextDocument,
      existing,
      papers,
      uiDsl: existing.uiDsl
    }), options.signal);
    if (options.commitMode === "after_save") {
      commitDocument();
    }
  }

  function applyThinReadingDocument(
    artifactId: string,
    nextDocument: Extract<ThinReadingDocument, { version: "liteasy.thin-reading/v2" }>
  ) {
    const existing = artifactStore.getOpenTabs().find((tab) => tab.artifactId === artifactId) ??
      artifactStore.getCatalog().find((tab) => tab.artifactId === artifactId);
    if (!existing || existing.type !== "thin_reading") {
      throw new Error("找不到可应用的薄读产物。");
    }
    const primaryPaperId = nextDocument.paperIds[0];
    artifactStore.upsertTab({
      ...existing,
      papers: primaryPaperId
        ? (existing.papers ?? []).filter((paper) => paper.id === primaryPaperId)
        : [],
      thinReadingDocument: nextDocument
    });
    syncArtifacts();
  }

  function updateThinReadingDocument(artifactId: string, nextDocument: NonNullable<ArtifactTab["thinReadingDocument"]>) {
    if (nextDocument.version === "liteasy.thin-reading/v1") {
      onAnalysisHint("旧版薄读仅供查看；请先从深入操作创建新版副本。");
      return;
    }
    const previous = (artifactStore.getOpenTabs().find((tab) => tab.artifactId === artifactId) ??
      artifactStore.getCatalog().find((tab) => tab.artifactId === artifactId))?.thinReadingDocument;
    const boundDocument = previous
      ? bindThinReadingPublicationIntents(previous, nextDocument, normalizePublicationActorBinding(getActorBinding?.()))
      : nextDocument;
    void persistThinReadingDocument(artifactId, boundDocument as typeof nextDocument).catch((error) => {
      onAnalysisHint(`薄读本地状态保存失败：${error instanceof Error ? error.message : String(error)}`);
    });
  }

  async function syncThinReadingRetractions(
    artifactId: string,
    document: Extract<ThinReadingDocument, { version: "liteasy.thin-reading/v2" }>,
    actor: PublicationActorBinding,
    endpoint: string
  ) {
    const candidates = listThinReadingPendingRetractions(document);
    if (candidates.some((annotation) => !samePublicationActor(annotation.publication?.actorBinding, actor, { includeGeneration: false }))) {
      throw new Error("撤回任务缺少原账号归属，请使用原账号核实；本地批注已保留。");
    }
    if (!confirmPublication) throw new Error("撤回预览暂不可用，未发送请求。");
    if (!await confirmPublication({ actorBinding: actor, operation: "retract", items: candidates.map((annotation) => ({
      annotationId: annotation.id, queueKey: `${artifactId}:${annotation.id}`, body: annotation.body, excerpt: annotation.excerpt
    })) })) return;
    if (!samePublicationActor(actor, getActorBinding?.())) throw new Error("账号或会话已变化，请重新确认撤回。");
    const unknown = candidates.filter((annotation) => !annotation.publication?.pendingRetract &&
      !annotation.publication?.remoteAnnotationId && annotation.syncState?.status !== "synced");
    const storedBeforeLookup = (artifactStore.getOpenTabs().find((tab) => tab.artifactId === artifactId) ??
      artifactStore.getCatalog().find((tab) => tab.artifactId === artifactId))?.thinReadingDocument;
    function assertStoredOriginals() {
      const stored = (artifactStore.getOpenTabs().find((tab) => tab.artifactId === artifactId) ??
        artifactStore.getCatalog().find((tab) => tab.artifactId === artifactId))?.thinReadingDocument;
      if (unknown.length && stored !== storedBeforeLookup) throw new Error("本地原发布请求或批注已变化，请重新核实后撤回。");
      if (unknown.some((annotation) => {
        const original = stored?.annotations.find((item) => item.id === annotation.id);
        return !samePublicationActor(original?.publication?.actorBinding, actor, { includeGeneration: false }) ||
          !sameThinReadingPendingPublication(original?.publication?.pendingOperation, annotation.publication?.pendingOperation);
      })) throw new Error("本地保存的原发布请求已变化，请重新核实后撤回。");
    }
    assertStoredOriginals();
    const matches = unknown.length ? await lookupThinReadingPublications({ actor, annotations: unknown, artifactId, endpoint,
      getActorBinding, sessionId: getIntuechoSessionId?.() }) : new Map<string, ThinReadingMatchedPublication>();
    assertStoredOriginals();
    const ids = new Set(candidates.filter((annotation) => !unknown.includes(annotation) || matches.has(annotation.id)).map((annotation) => annotation.id));
    if (ids.size === 0) throw new Error("原发布结果尚未核实，无法确认撤回对象；原请求和本地批注已保留。");
    const prepared = { ...document, annotations: document.annotations.map((annotation) => {
      if (!ids.has(annotation.id)) return annotation;
      const remoteAnnotationId = annotation.publication?.pendingRetract?.remoteAnnotationId ?? annotation.publication?.remoteAnnotationId ??
        (annotation.syncState?.status === "synced" ? annotation.syncState.intuechoAnnotationId : matches.get(annotation.id)?.remoteAnnotationId ?? "");
      const pendingRetract = annotation.publication?.pendingRetract ?? {
        annotationId: annotation.id, queueKey: `${artifactId}:${annotation.id}`, remoteAnnotationId,
        operation: "retract" as const, revision: (matches.get(annotation.id)?.publicationRevision ?? 1) + 1, updatedAt: annotation.updatedAt
      };
      return { ...annotation, publication: { ...annotation.publication, actorBinding: actor, remoteAnnotationId,
        pendingRetract, outcome: "unknown" as const }, syncState: undefined };
    }) };
    await persistThinReadingDocument(artifactId, prepared, { commitMode: "after_save" });
    if (!samePublicationActor(actor, getActorBinding?.())) throw new Error("账号或会话已变化，撤回任务保留在原账号。");
    const operations = prepared.annotations.flatMap((annotation) => ids.has(annotation.id) && annotation.publication?.pendingRetract
      ? [annotation.publication.pendingRetract] : []);
    const response = await createForumClient({ apiBaseUrl: endpoint, getActorBinding, sessionId: getIntuechoSessionId?.() })
      .applyAnnotationPublications(operations, actor);
    if (!samePublicationActor(actor, getActorBinding?.())) throw new Error("账号或会话已变化，撤回结果需由原账号核实。");
    const current = (artifactStore.getOpenTabs().find((tab) => tab.artifactId === artifactId) ??
      artifactStore.getCatalog().find((tab) => tab.artifactId === artifactId))?.thinReadingDocument;
    if (!current || current.version !== "liteasy.thin-reading/v2") return;
    const byId = new Map(response.results.map((result) => [result.annotationId, result]));
    const next = { ...current, annotations: current.annotations.map((annotation) => {
      const result = byId.get(annotation.id);
      if (!result || !annotation.publication?.pendingRetract) return annotation;
      if (result.state === "retracted") return { ...annotation, visibility: "private" as const, syncState: undefined,
        publication: { actorBinding: actor, remoteAnnotationId: result.remoteAnnotationId, retractReceipt: result } };
      return { ...annotation, syncState: { status: "failed" as const, lastAttemptAt: new Date().toISOString(),
        error: result.state === "failed" ? `撤回结果待核实。${result.error}` : "撤回回执无法核实。" } };
    }) };
    await persistThinReadingDocument(artifactId, next);
    const count = response.results.filter((result) => result.state === "retracted").length;
    onAnalysisHint(`已确认撤回 ${count} 条批注；未确认的任务和本地原件继续保留。`);
  }

  async function syncThinReadingAnnotations(input: {
    artifactId: string;
    document: ThinReadingDocument;
  }) {
    if (input.document.version === "liteasy.thin-reading/v1") {
      throw new Error("旧版薄读仅供查看，不能同步或保存批注。");
    }
    const endpoint = getIntuechoEndpoint?.().trim() ?? "";
    if (!endpoint) {
      throw new Error("尚未配置 Intuecho HTTPS 同步端点；批注仍保留在本地等待同步队列。");
    }
    const actor = normalizePublicationActorBinding(getActorBinding?.());
    if (!actor) throw new Error("请先完成账号验证，再同步公开批注。");
    const current = (artifactStore.getOpenTabs().find((tab) => tab.artifactId === input.artifactId) ??
      artifactStore.getCatalog().find((tab) => tab.artifactId === input.artifactId))?.thinReadingDocument;
    const document = { ...input.document, annotations: input.document.annotations.map((annotation) => {
      const stored = current?.annotations.find((item) => item.id === annotation.id);
      return !annotation.publication && stored?.publication && stored.updatedAt === annotation.updatedAt &&
        stored.body === annotation.body && stored.excerpt === annotation.excerpt && stored.visibility === annotation.visibility
        ? { ...annotation, publication: stored.publication } : annotation;
    }) };
    if (listThinReadingPendingRetractions(document).length > 0) {
      await syncThinReadingRetractions(input.artifactId, document, actor, endpoint);
      return;
    }
    if (!assertCanPublishThinReading) throw new Error("无法确认薄读来源是否允许公开，批注已保留在本地。");
    await assertCanPublishThinReading(document);
    if (!samePublicationActor(actor, getActorBinding?.())) throw new Error("账号或会话已变化，请重新确认同步。");
    const authorProfile = await createForumClient({ apiBaseUrl: endpoint, getActorBinding, sessionId: getIntuechoSessionId?.() })
      .readPublicationAuthorProfile(actor);
    if (!samePublicationActor(actor, getActorBinding?.())) throw new Error("账号或会话已变化，请重新确认发布资料。");
    const prepared = prepareThinReadingPublications(document, actor, { resumePublication: true, authorProfile });
    const pending = listThinReadingPendingPublicAnnotations(prepared);
    if (pending.length === 0) {
      return;
    }
    const profileById = new Map(prepared.annotations.map((annotation) => [annotation.id, normalizePublicationAuthorProfile(annotation.publication?.authorProfile)]));
    if (pending.some((item) => !profileById.get(item.annotationId) || profileById.get(item.annotationId)?.author.id !== actor.subject ||
      item.pendingOperation?.expectedAuthorProfileRevision !== profileById.get(item.annotationId)?.profile.revision)) {
      throw new Error("原发布任务未保存可核实的资料预览；请先核实结果或撤回，不能直接重发。");
    }
    if (!confirmPublication) throw new Error("发布预览暂不可用，未发送请求。");
    if (!await confirmPublication({ actorBinding: actor, authorProfile, operation: "publish", items: pending.map((item) => ({
      annotationId: item.annotationId, queueKey: item.queueKey, body: item.pendingOperation?.body ?? item.body, excerpt: item.excerpt,
      excerpts: thinReadingPublicationExcerpts(item), authorProfile: profileById.get(item.annotationId)
    })) })) return;
    if (!samePublicationActor(actor, getActorBinding?.())) throw new Error("账号或会话已变化，请重新确认发布。");
    // This entry is invoked only by the explicit sync action. Persist the exact
    // original payload, including a prior unknown result, before retrying it.
    await persistThinReadingDocument(input.artifactId, prepared as Extract<ThinReadingDocument, { version: "liteasy.thin-reading/v2" }>, { commitMode: "after_save" });
    if (!samePublicationActor(actor, getActorBinding?.())) throw new Error("账号或会话已变化，同步任务仍保留在原账号。");
    const results = await createHttpIntuechoSyncAdapter({
      endpoint,
      getActorBinding,
      sessionId: getIntuechoSessionId?.()
    }).syncPendingAnnotations(pending);
    if (!samePublicationActor(actor, getActorBinding?.())) throw new Error("账号或会话已变化，同步结果需由原账号核实。");
    const currentTab = artifactStore.getOpenTabs().find((tab) => tab.artifactId === input.artifactId) ??
      artifactStore.getCatalog().find((tab) => tab.artifactId === input.artifactId);
    if (!currentTab || currentTab.type !== "thin_reading" || !currentTab.thinReadingDocument) {
      return;
    }
    const expectedUpdatedAtByAnnotationId = new Map(pending.map((item) => [item.annotationId, item.pendingOperation?.updatedAt ?? item.updatedAt]));
    const applied = applyThinReadingAnnotationSyncResults(
      currentTab.thinReadingDocument,
      results,
      new Date().toISOString(),
      expectedUpdatedAtByAnnotationId
    );
    const nextDocument = { ...applied, annotations: applied.annotations.map((annotation) => {
      const result = results.find((item) => item.annotationId === annotation.id);
      const sent = pending.find((item) => item.annotationId === annotation.id)?.pendingOperation;
      if (result?.status !== "failed" || result.error !== "AUTHOR_PROFILE_CHANGED" ||
          !samePublicationActor(annotation.publication?.actorBinding, actor) ||
          !sameThinReadingPendingPublication(annotation.publication?.pendingOperation, sent)) return annotation;
      // This exact server rejection precedes every write. A later explicit
      // action may preview a fresh profile; ambiguous outcomes keep the original.
      const { pendingOperation: _pending, authorProfile: _profile, outcome: _outcome, ...publication } = annotation.publication!;
      return { ...annotation, publication };
    }) };
    await persistThinReadingDocument(input.artifactId, nextDocument as Extract<ThinReadingDocument, { version: "liteasy.thin-reading/v2" }>);
    const synced = results.filter((result) => result.status === "synced").length;
    const failed = results.filter((result) => result.status === "failed").length;
    onAnalysisHint(
      failed > 0
        ? `Intuecho 同步完成：${synced} 条已确认，${failed} 条仍在本地队列等待重试。`
        : `Intuecho 已确认同步 ${synced} 条共享批注。`
    );
  }

  async function resumeArtifactTask(taskId: string) {
    // A click during execution must not queue a new retry if that execution fails.
    const active = activeExecutions.get(artifactStore)?.get(taskId);
    if (active && artifactStore.getTask(taskId)?.status === "running") return active;
    await active;
    const task = artifactStore.getTask(taskId);
    if (!task || !["failed", "cancelled"].includes(task.status)) return;
    if (task.pendingResult) {
      if (task.pendingResult.scopeId !== (resourceScope ?? artifactResourceScope()).id) throw new Error("结果属于原资料库，请返回原资料库重试保存。");
      resources.assertCurrent();
      const pending = task.pendingResult;
      const finish = trackExecution(artifactStore, taskId);
      artifactStore.updateTask(taskId, { status: "running", stage: task.type === "thin_reading" ? "thin_reading_saving" : "saving_result", message: "正在重试保存已有结果", failure: undefined });
      syncArtifacts(taskId);
      try {
        await saveGeneratedArtifact(taskId, pending.document, pending.tab);
        if (pending.tab.thinReadingDocument?.version === "liteasy.thin-reading/v2") onThinReadingDocumentPersisted?.({ artifactId: pending.tab.artifactId, document: pending.tab.thinReadingDocument, nodeId: pending.tab.thinReadingDocument.activeNodeId });
        onAnalysisHint("已有结果已保存，未重新生成。");
      } catch (error) {
        if (!handleSavedOutsideScope(taskId, error)) artifactStore.failTask(taskId, { failedStage: task.type === "thin_reading" ? "thin_reading_saving" : "saving_result", message: error instanceof Error ? error.message : String(error), occurredAt: new Date().toISOString(), recovery: ["重试保存已有结果"] });
      } finally { syncArtifacts(taskId); finish(); }
      return;
    }
    if (task.thinReadingBranchRecovery) return retryInterruptedThinReadingBranch(taskId);
    if (!task.recovery) throw new Error("此旧任务没有恢复快照，请重新指定论文生成。");
    const snapshot = task.recovery;
    // A restart leaves the server outcome ambiguous, so replay the same key.
    // A user retry after a recorded failure is a new attempt and needs a new key.
    // Explicit variable retries keep validated parts but need a fresh proxy key.
    const resumeOptions = task.type !== "paper_variables" && (task.recoveredAfterRestart || snapshot.options?.reconcileOnly) && snapshot.options?.idempotencyKey
      ? { ...snapshot.options, reconcileOnly: true }
      : { ...snapshot.options, idempotencyKey: undefined, reconcileOnly: undefined };
    artifactStore.updateTask(taskId, { status: "queued", failure: undefined, agentRunId: undefined, message: "正在恢复原论文与对话上下文" });
    syncArtifacts(taskId);
    const begin = () => {
      const hasSnapshot = snapshot.papers.every(paper => snapshot.chunks[paper.id]?.length);
      const current = task.type === "paper_variables" || !hasSnapshot ? importedChunksForPapers(snapshot.papers) : undefined;
      // A re-import can change the text without changing the PDF hash. Let the
      // segment revision check reject obsolete checkpoints before dispatch.
      const chunks = current && snapshot.papers.every(paper => current[paper.id]?.length) ? current : snapshot.chunks;
      void startArtifactTask(task.type, snapshot.papers, chunks, taskId, resumeOptions);
    };
    if (snapshot.papers.every((paper) => snapshot.chunks[paper.id]?.length)) begin();
    else {
      const status = queueImportForPapers(snapshot.papers, begin, ({ error }) => {
        artifactStore.failTask(taskId, { failedStage: "waiting_for_import", message: error.message, occurredAt: new Date().toISOString(), recovery: ["检查文件后继续"] });
        syncArtifacts(taskId);
      });
      if (status === "already_imported") begin();
      if (status === "idle") {
        artifactStore.failTask(taskId, { failedStage: "waiting_for_import", message: "无法启动论文解析，请检查文件后重试。",
          occurredAt: new Date().toISOString(), recovery: ["重新关联原文件"] });
        syncArtifacts(taskId);
      }
    }
  }

  return {
    cancelArtifactTask,
    closeArtifactTab,
    deleteArtifact,
    handleAssistantArtifact,
    openArtifact,
    openSkillDocument,
    applyThinReadingDocument,
    persistThinReadingDocument,
    regenerateArtifact,
    resumeArtifactTask,
    retryInterruptedThinReadingBranch,
    generateThinReadingBranch,
    restoreArtifactResult,
    startAnalysis,
    startAnalysisForPapers,
    startAnalysisWithReceipt,
    startArtifactTask,
    syncThinReadingAnnotations,
    syncArtifacts,
    updateThinReadingDocument
  };
}
