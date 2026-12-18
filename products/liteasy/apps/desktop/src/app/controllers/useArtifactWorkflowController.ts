import { parseMultimodalVisualizationCapability } from "../features/account/accountCapabilitiesClient";
import { redactDiagnostic } from "../features/context/objectContext";
import { beginAiOperation, AiDiagnosticError, type AiOperation, type AiDiagnosticAttempt } from "../features/ai-diagnostics/aiDiagnostics";
import { scheduleGeneration } from "../features/artifacts/generationScheduler";
import { artifactMetadataIssueCount } from "../features/artifacts/artifactMetadataProjection";
import type { ThinReadingPublicationPreview } from "../features/thin-reading/thinReadingIntuechoSyncQueue";
import type { PublicationActorBinding } from "../features/forum/publicationActorBinding";
import { loadDurableEntries, putDurableEntry } from "../features/persistence/durableJsonStore";
import { useEffect, useRef, useState } from "react";
import { useArtifactActions } from "../features/artifacts/useArtifactActions";
import { artifactResourceScope } from "../features/resource-filesystem/artifactResourceProvider";
import {
  useThinReadingVisualizationController,
  type ThinReadingVisualizationCancellationReason,
  type ThinReadingVisualizationNodeInput
} from "./useThinReadingVisualizationController";
import type {
  ArtifactCatalogLoadState,
  ArtifactMutationOutcome,
  ArtifactRegenerationRequest,
  ArtifactTask,
  ArtifactTab,
  ArtifactTaskStage,
  ArtifactType,
  ThinReadingVisualizationGenerationRequest,
  ThinReadingVisualizationStatus
} from "../features/artifacts/artifact.types";
import type { AgentCoreCatalogEntry } from "../features/agent-core/agentCoreConfig";
import type { createArtifactStore } from "../features/artifacts/artifact.store";
import type { RetrievalChunk } from "../features/retrieval/retrieval.types";
import type { Paper, SelectedDocumentSet } from "../features/workspace/workspace.types";
import type { ImportQueueStatus } from "../features/workspace/useWorkspaceActions";
import type { AgentRun } from "../features/agent-api/agentApi.types";
import type { ArtifactResultClient } from "../features/artifacts/artifactResultClient";
import type { ThinReadingBranchSource, ThinReadingDocument } from "../features/thin-reading/thinReading.types";
import type { AgentArtifactGenerationOptions } from "../features/artifacts/useArtifactActions";
import type { DuplicateArtifactGenerationConfirmation } from "../features/artifacts/useArtifactActions";
import type { MineruFigure } from "../features/import/import.types";
import type { MultimodalVisualizationCapability } from "../features/account/accountCapabilitiesClient";
import type { PendingVisualizationRequest } from "../features/visualization/visualizationPendingRequestStore";
import type { ModelTransport } from "../features/models/modelHttpClient";
import { planSavedThinReadingVisualization } from "../features/thin-reading/thinReadingVisualizationPlanning";
import {
  createArtifactLocalRepository,
  type ArtifactLocalRepository
} from "../features/artifacts/artifactLocalRepository";
import {
  persistInterruptedArtifactTasks,
  takeInterruptedArtifactTasks,
  validateThinReadingBranchRecoverySnapshot
} from "../features/artifacts/artifactTaskRecovery";

type ArtifactStore = ReturnType<typeof createArtifactStore>;

type UseArtifactWorkflowControllerInput = {
  artifactStore: ArtifactStore;
  artifactResultClient: ArtifactResultClient;
  loadLocalArtifactResults?: ArtifactResultClient["list"];
  artifactResultScopeKey?: string;
  artifactLibraryKey?: string;
  artifactLocalRepository?: ArtifactLocalRepository;
  automaticThinReadingVisualization?: boolean;
  modelTransport?: ModelTransport;
  confirmDuplicateGeneration?: (
    input: DuplicateArtifactGenerationConfirmation
  ) => boolean;
  cancelAgentRun?: (runId: string, reason?: string) => Promise<void>;
  cancelThinReadingVisualization?: (input: {
    artifactId: string;
    nodeId: string;
    reason: ThinReadingVisualizationCancellationReason;
    requestId: string;
  }) => Promise<void>;
  generateThinReadingVisualization?: (
    request: ThinReadingVisualizationGenerationRequest
  ) => Promise<readonly unknown[]>;
  acknowledgeVisualization?: (requestId: string) => void;
  pendingThinReadingVisualizations?: () => readonly PendingVisualizationRequest[];
  resumeThinReadingVisualization?: (
    request: PendingVisualizationRequest,
    signal: AbortSignal
  ) => Promise<readonly unknown[]>;
  getImportedChunksByPaperId: () => Record<string, RetrievalChunk[]>;
  getImportedChunksForPaperId?: (paperId: string) => RetrievalChunk[];
  getMultimodalVisualizationCapability?: () => unknown;
  getMineruFiguresForPaperId?: (paperId: string) => MineruFigure[];
  getIntuechoEndpoint?: () => string;
  getIntuechoSessionId?: () => string | undefined;
  getActorBinding?: () => PublicationActorBinding | undefined;
  assertCanPublishThinReading?: (document: ThinReadingDocument) => void | Promise<void>;
  confirmPublication?: (preview: ThinReadingPublicationPreview) => Promise<boolean>;
  getGenerationSettings?: () => import("../features/settings/settings.types").SettingsState;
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
  setMultimodalVisualizationPreference?: (
    enabled: boolean
  ) => Promise<MultimodalVisualizationCapability>;
};

type ArtifactWorkflowModel = {
  artifactCatalog: ArtifactTab[];
  artifactCatalogLoadState: ArtifactCatalogLoadState;
  artifactTabs: ArtifactTab[];
  artifactTasks: ArtifactTask[];
  thinReadingVisualizationReadyArtifacts: ReturnType<typeof useThinReadingVisualizationController>["readyArtifacts"];
  thinReadingVisualizationStatuses: Record<string, ThinReadingVisualizationStatus>;
};

type ArtifactWorkflowActions = {
  applyThinReadingDocument: (
    artifactId: string,
    document: Extract<ThinReadingDocument, { version: "liteasy.thin-reading/v2" }>
  ) => void;
  cancelArtifactTask: (taskId: string) => Promise<string>;
  cancelThinReadingVisualization: (
    nodeId: string,
    reason: ThinReadingVisualizationCancellationReason
  ) => Promise<void>;
  closeArtifactTab: (artifactId: string) => void;
  deleteArtifact: (artifactId: string) => Promise<ArtifactMutationOutcome>;
  disposeThinReadingVisualizations: () => void;
  generateThinReadingBranch: (input: {
    artifactId: string;
    document: ThinReadingDocument;
    source: ThinReadingBranchSource;
  }) => Promise<void>;
  handleAssistantArtifact: (artifactType: ArtifactType) => string;
  openSkillDocument: (entry: AgentCoreCatalogEntry) => void;
  openArtifact: (artifactId: string) => string;
  reloadArtifactCatalog: () => Promise<void>;
  renameArtifact: (
    artifactId: string,
    requestedName: string
  ) => Promise<ArtifactMutationOutcome>;
  regenerateArtifact: (request: ArtifactRegenerationRequest) => string;
  syncArtifacts: () => void;
  resumeArtifactTask: (taskId: string) => Promise<void>;
  retryInterruptedThinReadingBranch: (taskId: string) => Promise<void>;
  startAnalysis: (artifactType: ArtifactType) => string;
  startAnalysisWithReceipt: (artifactType: ArtifactType, papers: Paper[], options?: AgentArtifactGenerationOptions) => { message: string; taskIds: string[] };
  startAnalysisForPapers: (artifactType: ArtifactType, papers: Paper[], options?: AgentArtifactGenerationOptions) => string;
  startThinReadingVisualization: (
    input: ThinReadingVisualizationNodeInput
  ) => ReturnType<ReturnType<typeof useThinReadingVisualizationController>["startVisualization"]>;
  planThinReadingVisualization: (input: ThinReadingVisualizationNodeInput) => Promise<void>;
  setThinReadingVisualizationEnabled: (enabled: boolean) => Promise<void>;
  updateThinReadingDocument: (artifactId: string, nextDocument: ThinReadingDocument) => void;
  syncThinReadingAnnotations: (input: { artifactId: string; document: ThinReadingDocument }) => Promise<void>;
};

export function useArtifactWorkflowController({
  artifactStore,
  artifactResultClient,
  loadLocalArtifactResults,
  artifactResultScopeKey,
  artifactLibraryKey,
  artifactLocalRepository,
  automaticThinReadingVisualization,
  modelTransport,
  confirmDuplicateGeneration,
  cancelAgentRun,
  cancelThinReadingVisualization,
  generateThinReadingVisualization,
  getImportedChunksByPaperId,
  getImportedChunksForPaperId,
  getMultimodalVisualizationCapability,
  getMineruFiguresForPaperId,
  getIntuechoEndpoint,
  getIntuechoSessionId,
  getActorBinding,
  assertCanPublishThinReading,
  confirmPublication,
  getGenerationSettings,
  getAssistantLanguage,
  getActiveReaderPaper,
  getModelDiagnosticContext,
  getPaperById,
  getSelectedDocumentSet,
  getSelectedPapers,
  isAgentModelAccessAvailable,
  onAnalysisHint,
  pendingThinReadingVisualizations,
  acknowledgeVisualization,
  queueImportForPapers,
  runAgentAnalysis,
  resumeThinReadingVisualization,
  setMultimodalVisualizationPreference
}: UseArtifactWorkflowControllerInput): {
  actions: ArtifactWorkflowActions;
  model: ArtifactWorkflowModel;
} {
  const [artifactTasks, setArtifactTasks] = useState<ArtifactTask[]>([]);
  const [artifactTabs, setArtifactTabs] = useState<ArtifactTab[]>([]);
  const [artifactCatalog, setArtifactCatalog] = useState<ArtifactTab[]>([]);
  const [artifactCatalogLoadState, setArtifactCatalogLoadState] =
    useState<ArtifactCatalogLoadState>({ status: "idle" });
  const artifactResultClientRef = useRef(artifactResultClient);
  const resourceScope = artifactResourceScope(artifactResultScopeKey);
  const taskScopeKey = artifactLibraryKey ?? artifactResultScopeKey ?? "device";
  const resourceScopeIdRef = useRef(resourceScope.id);
  resourceScopeIdRef.current = resourceScope.id;
  const catalogRequestRef = useRef(0);
  const catalogScopeRef = useRef<string>();
  const localRepositoryRef = useRef<ArtifactLocalRepository | null>(null);
  const persistenceReadyRef = useRef(false);
  const persistenceQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastCatalogRef = useRef<ArtifactTab[]>([]);
  const lastTabsRef = useRef<ArtifactTab[]>([]);
  const artifactActionsRef = useRef<ReturnType<typeof useArtifactActions> | null>(null);
  const visualizationRecoveryScopesRef = useRef(new Set<string>());
  if (!localRepositoryRef.current) {
    localRepositoryRef.current = artifactLocalRepository ?? createArtifactLocalRepository();
  }
  artifactResultClientRef.current = artifactResultClient;

  function persistCatalog(catalog: ArtifactTab[]) {
    const repository = localRepositoryRef.current;
    if (artifactResultScopeKey || !repository || !persistenceReadyRef.current) {
      return;
    }
    persistenceQueueRef.current = persistenceQueueRef.current
      .then(() => repository.replace(catalog))
      .catch(() => {
        onAnalysisHint("本地产物目录未能保存，请检查磁盘空间和写入权限。");
      });
  }

  function handleArtifactCatalogChanged(catalog: ArtifactTab[]) {
    // Token progress updates also synchronize the store. A new array containing
    // the same immutable entries does not mean the saved artifacts have changed.
    if (catalog.length === lastCatalogRef.current.length &&
      catalog.every((entry, index) => entry === lastCatalogRef.current[index])) {
      return;
    }
    lastCatalogRef.current = catalog;
    setArtifactCatalog(catalog);
    persistCatalog(catalog);
  }

  function handleArtifactTabsChanged(tabs: ArtifactTab[]) {
    if (tabs.length === lastTabsRef.current.length &&
      tabs.every((entry, index) => entry === lastTabsRef.current[index])) {
      return;
    }
    lastTabsRef.current = tabs;
    setArtifactTabs(tabs);
  }

  const checkpointWrite = useRef<Promise<void>>();
  const taskPersistenceReady = useRef(false);
  const lastTaskCheckpointRef = useRef<{ scopeKey: string; tasks: ArtifactTask[] }>();
  const diagnostics = useRef(new Map<string, { operation: AiOperation; attempt: AiDiagnosticAttempt; status: ArtifactTask["status"]; stage: string }>());
  function handleArtifactTasksChanged(tasks: ArtifactTask[]) {
    for (const task of tasks) {
      if (task.type === "research_document" || task.type === "skill_doc") continue;
      const previous = diagnostics.current.get(task.id);
      if (task.status === "completed" && previous?.status !== "completed" && task.operationId &&
          ["tree", "ppt", "mindmap", "layered_graph"].includes(task.type)) {
        const key = "authoring:" + JSON.stringify([task.operationId, task.id]);
        void loadDurableEntries("artifact-tasks").then(entries =>
          entries[key] ? putDurableEntry("artifact-tasks", key, undefined) : undefined
        ).catch(() => onAnalysisHint("产物已保存，暂时无法清理分段草稿。"));
      }
      const rawStage = task.failure?.failedStage ?? task.stage;
      const stage = rawStage.includes("sav") ? "save" : rawStage === "auditing_answer" || rawStage.includes("valid") || rawStage.includes("verif") ? "validate"
        : /import|parsing|preparing/.test(rawStage) ? "sources" : rawStage === "completed" ? "complete" : "generate";
      if (previous?.status === task.status && previous.stage === stage) continue;
      if (!previous && task.status !== "queued" && task.status !== "running") continue;
      try {
        const operation = previous?.operation ?? beginAiOperation(task.type === "thin_reading" ? "thin_reading" : "other",
          getModelDiagnosticContext?.().model === "liteasy-cloud" ? "cloud" : "direct", { capability: task.type, operationId: task.operationId });
        const attempt = !previous || task.status === "queued" || previous.status === "failed" ? operation.start() : previous.attempt;
        diagnostics.current.set(task.id, { operation, attempt, stage, status: task.status });
        const outcome = { queued: "created", running: "started", completed: "succeeded", cancelled: "cancelled", failed: "failed" } as const;
        operation.lifecycle(attempt, outcome[task.status], task.failure && task.status === "failed"
          ? new AiDiagnosticError("", task.failure.diagnosticCode ?? task.failure.code ?? "unknown", undefined, task.failure.traceId) : undefined, stage);
      } catch {
        // Telemetry must never prevent a checkpoint or UI update.
      }
    }
    if (taskPersistenceReady.current) {
      const scopeKey = taskScopeKey;
      const checkpointTasks = tasks.filter((task) => (task.type === "thin_reading" || (!!task.pendingResult || !!task.recovery) && task.type !== "research_document") && task.status !== "completed");
      const previous = lastTaskCheckpointRef.current;
      const unchanged = previous?.scopeKey === scopeKey && previous.tasks.length === checkpointTasks.length &&
        checkpointTasks.every((task, index) => {
          const previousTask = previous.tasks[index];
          if (task.type !== "thin_reading") {
            return task.id === previousTask.id && task.status === previousTask.status &&
              task.agentRunId === previousTask.agentRunId && task.recovery === previousTask.recovery &&
              task.pendingResult === previousTask.pendingResult && task.failure === previousTask.failure;
          }
          const keys = Object.keys(task) as (keyof ArtifactTask)[];
          return keys.length === Object.keys(previousTask).length && keys.every((key) => task[key] === previousTask[key]);
        });
      if (!unchanged) {
        const checkpoint = { scopeKey, tasks: checkpointTasks };
        lastTaskCheckpointRef.current = checkpoint;
        checkpointWrite.current = putDurableEntry("artifact-tasks", scopeKey, checkpointTasks);
        void checkpointWrite.current.catch(() => {
          if (lastTaskCheckpointRef.current === checkpoint) lastTaskCheckpointRef.current = undefined;
          onAnalysisHint("进度未能保存，退出后可能无法续传。请检查磁盘空间和写入权限。");
        });
      }
    }
    persistInterruptedArtifactTasks(tasks.filter(task => task.type !== "research_document"), artifactResultScopeKey);
    setArtifactTasks(tasks);
  }

  const thinReadingVisualization = useThinReadingVisualizationController({
    acknowledgeVisualization,
    pendingVisualizations: pendingThinReadingVisualizations,
    automaticPlanningEnabled: automaticThinReadingVisualization,
    cancelGeneration: cancelThinReadingVisualization,
    generateVisualization: generateThinReadingVisualization ? request =>
      scheduleGeneration(artifactStore, request.manual ? 2 : 0, async () => {
        request.signal.throwIfAborted();
        return generateThinReadingVisualization(request);
      }) : undefined,
    getCapability: () => getMultimodalVisualizationCapability?.(),
    getThinReadingDocument: (artifactId) => {
      const tab = artifactStore.getOpenTabs().find((candidate) => candidate.artifactId === artifactId) ??
        artifactStore.getCatalog().find((candidate) => candidate.artifactId === artifactId);
      const document = tab?.type === "thin_reading" ? tab.thinReadingDocument : undefined;
      return document?.version === "liteasy.thin-reading/v2" ? document : undefined;
    },
    onDocumentUpdated: (document) => {
      const actions = artifactActionsRef.current;
      if (actions) {
        actions.applyThinReadingDocument(document.artifactId, document);
      }
    },
    planVisualization: artifactResultScopeKey && getGenerationSettings
      ? (input, availableModalities, signal) => scheduleGeneration(artifactStore, input.manual ? 2 : 0, async () => {
        signal.throwIfAborted();
        return planSavedThinReadingVisualization({
          ...input, availableModalities, modelTransport, settings: getGenerationSettings(), signal
        });
      })
      : undefined,
    resumeVisualization: resumeThinReadingVisualization,
    saveThinReadingDocument: async (artifactId, document, signal) => {
      const actions = artifactActionsRef.current;
      if (!actions) {
        throw new Error("thin_reading_visualization_persistence_unavailable");
      }
      await actions.persistThinReadingDocument(artifactId, document, {
        commitMode: "none",
        signal
      });
    },
    setVisualizationPreference: setMultimodalVisualizationPreference
  });

  const visualizationCapability = parseMultimodalVisualizationCapability(getMultimodalVisualizationCapability?.());
  const visualizationReady = visualizationCapability?.allowed && visualizationCapability.enabled && visualizationCapability.serviceAvailable;
  useEffect(() => {
    if (artifactCatalogLoadState.status !== "ready" || !artifactResultScopeKey ||
      !pendingThinReadingVisualizations || !resumeThinReadingVisualization ||
      visualizationRecoveryScopesRef.current.has(artifactResultScopeKey)) {
      return;
    }
    // Account capabilities can arrive after the local catalog. Recovery must not cancel a live job during startup.
    if (!visualizationReady) return;
    const pending = pendingThinReadingVisualizations();
    if (pending.length === 0) return;
    visualizationRecoveryScopesRef.current.add(artifactResultScopeKey);
    pending.forEach((request) => {
      void thinReadingVisualization.resumePendingVisualization(request);
    });
  }, [artifactCatalogLoadState.status, artifactResultScopeKey, artifactLibraryKey, visualizationReady, pendingThinReadingVisualizations, resumeThinReadingVisualization]);

  const artifactActions = useArtifactActions({
    artifactStore,
    artifactResultClient,
    resourceScope,
    getCurrentResourceScopeId: () => resourceScopeIdRef.current,
    confirmDuplicateGeneration,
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
    variableTransport: modelTransport,
    getAssistantLanguage,
    getActiveReaderPaper,
    getModelDiagnosticContext,
    getPaperById,
    getSelectedDocumentSet,
    getSelectedPapers,
    isAgentModelAccessAvailable,
    onAnalysisHint,
    onArtifactCatalogChanged: handleArtifactCatalogChanged,
    onArtifactTabsChanged: handleArtifactTabsChanged,
    flushCheckpoint: async () => { await checkpointWrite.current; },
    onArtifactTasksChanged: handleArtifactTasksChanged,
    onThinReadingDocumentPersisted: ({ artifactId, document, nodeId, retryVisualization }) => {
      const node = document.nodes[nodeId];
      if (node) {
        void thinReadingVisualization.visualizeSavedNode({ artifactId, document, node }, retryVisualization);
      }
    },
    queueImportForPapers,
    runAgentAnalysis
  });
  artifactActionsRef.current = artifactActions;

  async function reloadArtifactCatalog() {
    const requestId = ++catalogRequestRef.current;
    const scopeId = artifactLibraryKey ?? resourceScope.id;
    const scopeChanged = catalogScopeRef.current !== scopeId;
    catalogScopeRef.current = scopeId;
    const entriesBeforeRefresh = new Map(artifactStore.getCatalog().map((entry) => [entry.artifactId, entry]));
    const catalogLocation = !artifactResultScopeKey && loadLocalArtifactResults ? { deviceLocal: true } : {};
    setArtifactCatalogLoadState(previous => ({ ...(scopeChanged ? {} : previous), ...catalogLocation, status: "loading" }));
    persistenceReadyRef.current = false;
    if (scopeChanged) {
      diagnostics.current.clear();
      for (const task of artifactStore.getTasks()) {
        if (task.agentRunId && (task.status === "running" || task.status === "queued")) {
          void cancelAgentRun?.(task.agentRunId, "workspace_changed").catch(() => undefined);
        }
      }
      if (artifactLibraryKey) visualizationRecoveryScopesRef.current.clear();
      thinReadingVisualization.dispose("workflow_disposed", { resetStatuses: true });
      artifactStore.clearAccountArtifacts();
      thinReadingVisualization.hydrateReadyArtifacts([], { replace: true });
      artifactActions.syncArtifacts();
    }
    const current = () => requestId === catalogRequestRef.current && scopeId === catalogScopeRef.current;
    try {
      let entries: ArtifactTab[];
      let readStatus: { issueCount: number; readOnly: boolean } | undefined;
      if (artifactResultScopeKey) {
        const client = artifactResultClientRef.current;
        const results = await client.list();
        if (!current()) return;
        entries = results.map((result) => artifactActions.restoreArtifactResult(result, { commit: false }));
        readStatus = client.getReadStatus?.();
      } else {
        const cachedArtifacts = await localRepositoryRef.current?.list() ?? [];
        if (!current()) return;
        const localResults = await loadLocalArtifactResults?.() ?? [];
        if (!current()) return;
        entries = [...cachedArtifacts, ...localResults.map((result) => artifactActions.restoreArtifactResult(result, { commit: false }))];
        const cachedStatus = localRepositoryRef.current?.getReadStatus?.();
        const resultStatus = loadLocalArtifactResults ? artifactResultClientRef.current.getReadStatus?.() : undefined;
        readStatus = { issueCount: (cachedStatus?.issueCount ?? 0) + (resultStatus?.issueCount ?? 0), readOnly: Boolean(cachedStatus?.readOnly || resultStatus?.readOnly) };
      }
      const issueCount = Math.max(readStatus?.issueCount ?? 0, entries.reduce((count, entry) => count + artifactMetadataIssueCount(entry), 0));
      readStatus = { issueCount, readOnly: Boolean(readStatus?.readOnly || issueCount) };
      // Preserve results created or edited while a same-scope request was pending.
      const concurrentEdits = scopeChanged ? [] : artifactStore.getCatalog().filter((entry) => entriesBeforeRefresh.get(entry.artifactId) !== entry);
      artifactStore.replaceAccountCatalog([...entries, ...concurrentEdits]);
      // Reading is never an instruction to replace storage with a display
      // projection. Synchronize first; only later actual edits may persist.
      artifactActions.syncArtifacts();
      persistenceReadyRef.current = !artifactResultScopeKey && !readStatus?.readOnly;
      thinReadingVisualization.hydrateReadyArtifacts(
        artifactStore.getCatalog().flatMap((tab) => {
          const document = tab.type === "thin_reading" ? tab.thinReadingDocument : undefined;
          return document?.version === "liteasy.thin-reading/v2"
            ? Object.values(document.nodes).flatMap((node) => node.visualizations)
            : [];
        }),
        { replace: true }
      );
      setArtifactCatalogLoadState({ status: "ready", ...catalogLocation, ...(readStatus?.issueCount ? readStatus : {}) });
    } catch (error) {
      if (!current()) return;
      const message = catalogLocation.deviceLocal ? "无法读取本机产物，请检查资料库访问权限后重试。"
        : redactDiagnostic(error instanceof Error ? error.message : String(error)).slice(0, 240);
      setArtifactCatalogLoadState((previous) => ({ ...previous, message, status: "error" }));
      onAnalysisHint(artifactResultScopeKey && !artifactLibraryKey ? `同步 Agent 产物服务失败：${message}` : `加载本地产物记录失败：${message}`);
    }
  }

  useEffect(() => {
    let active = true;

    async function restoreArtifacts() {
      taskPersistenceReady.current = false;
      const [durable] = await Promise.all([loadDurableEntries("artifact-tasks"), reloadArtifactCatalog()]);
      const saved = durable[taskScopeKey];
      if (!active) {
        return;
      }
      const legacyTasks = takeInterruptedArtifactTasks(artifactResultScopeKey);
      const interruptedTasks = [...new Map([...legacyTasks, ...(Array.isArray(saved) ? saved as ArtifactTask[] : [])].map((task) => [task.id, task])).values()];
      taskPersistenceReady.current = true;
      let recoverableBranchCount = 0;
      interruptedTasks.forEach((task) => {
        if (artifactStore.getTask(task.id)) return;
        const tab = task.artifactId
          ? artifactStore.getCatalog().find((candidate) => candidate.artifactId === task.artifactId)
          : undefined;
        const document = tab?.type === "thin_reading" ? tab.thinReadingDocument : undefined;
        const validation = task.thinReadingBranchRecovery && document
          ? validateThinReadingBranchRecoverySnapshot(task.thinReadingBranchRecovery, document)
          : undefined;
        if (validation?.valid) {
          recoverableBranchCount += 1;
          artifactStore.restoreInterruptedTask(task);
          return;
        }
        artifactStore.restoreInterruptedTask({
          ...task,
          thinReadingBranchRecovery: undefined
        });
        // Variable segments use the model proxy, which cannot replay accepted
        // requests. Wait for explicit consent before spending quota again.
        if (task.type === "paper_variables" && task.status === "running") return;
        if ("recovery" in task && task.recovery && !task.pendingResult && !task.thinReadingBranchRecovery &&
          ((task.status === "queued" && !task.agentRunId) || (task.status === "running" && (task as ArtifactTask).recovery?.options?.idempotencyKey))) {
          void artifactActions.resumeArtifactTask(task.id).catch(() => onAnalysisHint("任务恢复失败，请检查原始资料。"));
        }
      });
      if (interruptedTasks.length > 0) {
        onAnalysisHint(
          recoverableBranchCount > 0
            ? "检测到应用重启前未完成的生成任务，已标记为中断；可核验的薄读分支可重新提交同一输入。"
             : interruptedTasks.every(task => task.type === "thin_reading")
              ? "检测到未完成的薄读任务，请在任务面板查看状态。"
              : "已恢复生成任务，请在任务面板查看状态。"
        );
      }
      artifactActions.syncArtifacts();
    }

    void restoreArtifacts().catch(() => { if (active) onAnalysisHint("无法读取已保存的任务进度，请先核对产物库再决定是否重新生成。"); });
    return () => {
      active = false;
      catalogRequestRef.current += 1;
    };
  }, [artifactResultScopeKey, artifactLibraryKey]);

  return {
    actions: {
      syncArtifacts: artifactActions.syncArtifacts,
      applyThinReadingDocument: artifactActions.applyThinReadingDocument,
      cancelArtifactTask: artifactActions.cancelArtifactTask,
      cancelThinReadingVisualization: thinReadingVisualization.cancelVisualization,
      closeArtifactTab: artifactActions.closeArtifactTab,
      deleteArtifact: artifactActions.deleteArtifact,
      disposeThinReadingVisualizations: thinReadingVisualization.dispose,
      generateThinReadingBranch: artifactActions.generateThinReadingBranch,
      handleAssistantArtifact: artifactActions.handleAssistantArtifact,
      openArtifact: artifactActions.openArtifact,
      reloadArtifactCatalog,
      renameArtifact: async (artifactId, requestedName) => {
        const current = artifactStore.getCatalog().find((tab) => tab.artifactId === artifactId);
        if (!current || current.type === "skill_doc") {
          return {
            message: "找不到可重命名的已保存多模态产物。",
            status: "error"
          };
        }
        try {
          const renamed = await artifactResultClient.rename(artifactId, requestedName);
          if (!artifactStore.renameCatalogEntry(artifactId, renamed.title)) {
            return {
              message: "产物已改名，但当前列表未找到对应条目；刷新文献库后即可看到。",
              status: "error"
            };
          }
          artifactActions.syncArtifacts();
          const message = `已重命名多模态产物：${renamed.title}`;
          onAnalysisHint(message);
          return { message, status: "success" };
        } catch (error) {
          const message = `重命名多模态产物失败：${error instanceof Error ? error.message : String(error)}`;
          onAnalysisHint(message);
          return { message, status: "error" };
        }
      },
      openSkillDocument: artifactActions.openSkillDocument,
      regenerateArtifact: artifactActions.regenerateArtifact,
      resumeArtifactTask: artifactActions.resumeArtifactTask,
      retryInterruptedThinReadingBranch: artifactActions.retryInterruptedThinReadingBranch,
      startAnalysis: artifactActions.startAnalysis,
      startAnalysisForPapers: artifactActions.startAnalysisForPapers,
      startAnalysisWithReceipt: artifactActions.startAnalysisWithReceipt,
      startThinReadingVisualization: thinReadingVisualization.startVisualization,
      planThinReadingVisualization: (input) => thinReadingVisualization.visualizeSavedNode({ ...input, manual: true }),
      setThinReadingVisualizationEnabled: thinReadingVisualization.setEnabled,
      updateThinReadingDocument: artifactActions.updateThinReadingDocument,
      syncThinReadingAnnotations: artifactActions.syncThinReadingAnnotations
    },
    model: {
      artifactCatalog: catalogScopeRef.current === (artifactLibraryKey ?? resourceScope.id) ? artifactCatalog : [],
      artifactCatalogLoadState,
      artifactTabs,
      artifactTasks,
      thinReadingVisualizationReadyArtifacts: thinReadingVisualization.readyArtifacts,
      thinReadingVisualizationStatuses: thinReadingVisualization.statuses
    }
  };
}
