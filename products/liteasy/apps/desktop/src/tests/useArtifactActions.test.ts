import { compileArtifactDocument } from "../app/features/document-export/artifactExportAdapter";
import { renderDocumentHtml } from "../app/features/document-export/documentHtml";
import { createSettingsStore } from "../app/features/settings/settings.store";
import { createLocalArtifactResultClient } from "../app/features/artifacts/localArtifactResultClient";
import { createArtifactResultClient } from "../app/features/artifacts/artifactResultClient";
import { clearStoredAccountSession, storeAccountSession } from "../app/features/account/accountSessionStorage";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createArtifactStore } from "../app/features/artifacts/artifact.store";
import { buildImportedChunksForPaper } from "./fixtures/retrievalFixtures";
import { createThinReadingFixture } from "./fixtures/thinReadingFixtures";
import {
  advanceThinReadingDocument,
  createThinReadingDocument
} from "../app/features/thin-reading/thinReadingProjection";
import { parseThinReadingDocument } from "../app/features/thin-reading/thinReadingVersioning";
import type { AgentArtifactResult, ArtifactTab, ArtifactTask, ArtifactType } from "../app/features/artifacts/artifact.types";
import type { AuthoredArtifact } from "../app/features/artifact-workflow/authoredArtifact";
import type { Paper } from "../app/features/workspace/workspace.types";
import { useArtifactActions } from "../app/features/artifacts/useArtifactActions";
import { getGenerationPrompt } from "../app/features/ai-prompts/generationPrompts";
import type { AgentRun } from "../app/features/agent-api/agentApi.types";
import type { MineruFigure } from "../app/features/import/import.types";
import { v1Fixture } from "./fixtures/thinReadingVersionFixtures";
import { artifactWithSelectedObject } from "./fixtures/visualizationFixtures";
import { createThinReadingBranchRecoverySnapshot, persistInterruptedArtifactTasks, takeInterruptedArtifactTasks } from "../app/features/artifacts/artifactTaskRecovery";
import { artifactResourceScope, createArtifactResourceService } from "../app/features/resource-filesystem/artifactResourceProvider";

function createMindmapArtifact(verificationStatus: "fail" | "pass" = "pass") {
  const verification = {
    checkedAt: "2026-07-20T02:00:00.000Z",
    errors: verificationStatus === "fail"
      ? [{
          code: "missing_selected_paper_coverage",
          message: "选中文献 demo-1 没有被思维导图节点覆盖。"
        }]
      : [],
    repairable: verificationStatus === "fail",
    status: verificationStatus,
    warnings: []
  };

  return {
    artifactId: "artifact-mindmap-1",
    createdAt: "2026-07-20T02:00:00.000Z",
    root: {
      children: [
        {
          children: [],
          confidence: "high",
          id: "node-claim-1",
          label: "ColBERT evidence",
          nodeType: "paper_claim",
          sourceRefs: ["paper:evidence-1"]
        }
      ],
      confidence: "high",
      id: "root",
      label: "ColBERT 思维导图",
      nodeType: "topic",
      sourceRefs: []
    },
    runId: "analysis-1",
    sources: {
      externalReferences: [],
      inferences: [],
      selectedPapers: [{
        evidenceId: "evidence-1",
        paperId: "demo-1",
        paperTitle: "ColBERT",
        refId: "paper:evidence-1",
        snippet: "evidence"
      }]
    },
    title: "ColBERT 思维导图",
    verification,
    version: "liteasy.mindmap-artifact/v1"
  };
}

function createArtifactWorkflow(status: "blocked" | "verified" = "verified") {
  const mindmap = createMindmapArtifact(status === "verified" ? "pass" : "fail");
  return {
    mindmap,
    status,
    verification: mindmap.verification
  };
}

function createCompletedAgentRun(options: {
  artifactWorkflow?: ReturnType<typeof createArtifactWorkflow>;
} = {}): AgentRun {
  return {
    apiVersion: "liteasy.agent/v1",
    completedAt: "2026-07-20T02:00:00.000Z",
    createdAt: "2026-07-20T01:59:00.000Z",
    events: [
      {
        apiVersion: "liteasy.agent/v1",
        citations: [{ page: 2, paperId: "demo-1", snippet: "evidence" }],
        emittedAt: "2026-07-20T02:00:00.000Z",
        eventId: "event-answer",
        message: "Agent generated analysis",
        metadata: {
          analysis: {
            citations: [],
            claims: [],
            evidence: [{ id: "e1", analysisRunId: "analysis-1", chunkId: "chunk-1", page: 2, paperId: "demo-1", paperTitle: "Attention Is All You Need", quote: "The Transformer uses attention.", relevance: 1, retrievalReason: "正文", summary: "Transformer 使用注意力", terms: [] }],
            evidencePrompt: "evidence",
            paperClaims: [],
            retrievalConfidence: 0.9,
            run: {
              completedAt: "2026-07-20T02:00:00.000Z",
              coverage: {
                coveredPaperIds: ["demo-1"],
                missingPaperIds: [],
                ratio: 1,
                selectedPaperIds: ["demo-1"]
              },
              createdAt: "2026-07-20T01:59:00.000Z",
              id: "analysis-1",
              plan: {
                dimensions: ["方法"],
                maxEvidencePerPaper: 2,
                maxTotalEvidence: 12,
                paperIds: ["demo-1"],
                query: "analyze"
              },
              query: "analyze",
              status: "completed"
            }
          },
          authoredArtifact: { version: "liteasy.authored-artifact/v1", kind: "outline", title: "Literature Mind Map", nodes: [
            { id: "n1", parentId: null, label: "Transformer 使用注意力", evidenceIds: ["e1"] },
            { id: "n2", parentId: "n1", label: "注意力建模序列", evidenceIds: ["e1"] }
          ] },
          artifactWorkflow: options.artifactWorkflow ?? createArtifactWorkflow()
        },
        runId: "run-artifact-1",
        sequence: 1,
        sessionId: "session-artifact-1",
        type: "assistant.message"
      }
    ],
    idempotencyKey: "artifact-1",
    input: { artifactType: "mindmap", message: "analyze", mode: "qa" },
    runId: "run-artifact-1",
    sessionId: "session-artifact-1",
    status: "completed"
  };
}

function createCompletedThinReadingRun(): AgentRun {
  const run = createCompletedAgentRun();
  const answerEvent = run.events.find((event) => event.type === "assistant.message");
  if (!answerEvent || answerEvent.type !== "assistant.message") {
    throw new Error("expected assistant answer event");
  }
  answerEvent.message = "ColBERT 的核心是用 MaxSim 保留 token-level matching signals。";
  answerEvent.metadata = {
    ...answerEvent.metadata,
    thinReading: {
      context: {
        artifactId: "artifact-1",
        depth: 0,
        paperIds: ["demo-1"],
        primaryPaperId: "demo-1",
        primaryPaperTitle: "ColBERT",
        source: { kind: "root_overview" },
        targetLanguage: "zh-CN"
      },
      rootSeed: {
        evidence: {
          externalKnowledge: [],
          paperEvidence: ["evidence-1"]
        },
        omittedSections: [
          { id: "section-experiment", label: "实验", sectionKey: "experiment" }
        ],
        recommendations: [
          {
            compatibility: 0.78,
            id: "intuecho-local",
            note: "本地待同步的理解线索。",
            relationship: "方法与问题设定"
          }
        ],
        summary: "ColBERT 的核心是用 MaxSim 保留 token-level matching signals。",
        withinPaperClosure: true
      }
    }
  };
  return {
    ...run,
    input: { artifactType: "thin_reading", message: "thin reading", mode: "qa" }
  };
}

function createCompletedPptRun(options: { objectOnly?: boolean; title?: string } = {}): AgentRun {
  const run = createCompletedAgentRun();
  const authoredArtifact: AuthoredArtifact = {
    version: "liteasy.authored-artifact/v1",
    kind: "slides",
    title: options.title ?? "Literature PPT Outline",
    slides: [{
      id: "slide-model-1", title: "模型组织的研究问题", markdown: "## 方法比较\n\n模型根据指定资料组织的 **演示内容**，含公式 $x^2$。",
      notes: "先交代研究问题，再解释方法与局限。", evidenceIds: []
    }]
  };
  const answer = run.events.find((event) => event.type === "assistant.message")!;
  if (answer.type !== "assistant.message") throw new Error("expected answer");
  answer.metadata = { ...(options.objectOnly ? {} : answer.metadata), authoredArtifact };
  if (options.objectOnly) answer.citations = [];
  run.input = { artifactType: "ppt", message: "生成演示文稿", mode: "qa" };
  return run;
}

async function waitForArtifactTask(store: ReturnType<typeof createArtifactStore>, status: ArtifactTask["status"] = "completed") {
  await act(async () => {
    await vi.waitFor(() => expect(store.getTasks()[0]?.status).toBe(status), { interval: 10, timeout: 2000 });
  });
}

const paper: Paper = {
  id: "demo-1",
  sourcePath: "fixtures/demo-1.pdf",
  title: "ColBERT: Efficient and Effective Passage Search via Contextualized Late Interaction over BERT"
};

function renderArtifactActions(options: {
  variableTransport?: import("../app/features/models/modelHttpClient").ModelTransport;
  activeReaderPaper?: Paper | null;
  allPapers?: Paper[];
  assistantLanguage?: string;
  confirmDuplicateGeneration?: ReturnType<typeof vi.fn>;
  diagnosticContext?: { endpoint: string; model: string; provider: string };
  getCurrentResourceScopeId?: () => string;
  imported?: boolean;
  locked?: boolean;
  modelAccessAvailable?: boolean;
  mineruFiguresByPaperId?: Record<string, MineruFigure[]>;
  resourceScope?: ReturnType<typeof artifactResourceScope>;
  saveArtifactResult?: (document: { artifactId: string }) => Promise<string>;
  selectedPapers?: Paper[];
} = {}) {
  const artifactStore = createArtifactStore();
  const onAnalysisHint = vi.fn();
  const onArtifactCatalogChanged = vi.fn<(catalog: ArtifactTab[]) => void>();
  const onArtifactTabsChanged = vi.fn<(tabs: ArtifactTab[]) => void>();
  const onArtifactTasksChanged = vi.fn<(tasks: ArtifactTask[]) => void>();
  const selectedPapers = options.selectedPapers ?? [paper];
  const selectedDocumentSet = {
    documentIds: selectedPapers.map((item) => item.id),
    locked: options.locked ?? true
  };
  const importedChunks: Record<string, RetrievalChunk[]> = options.imported
    ? Object.fromEntries((options.allPapers ?? selectedPapers).map((item) => [item.id, buildImportedChunksForPaper(item)]))
    : {};
  const queueImportForPapers = vi.fn((queuedPapers: Paper[], onComplete?: () => void) => {
    if (options.imported) {
      return "already_imported";
    }
    window.setTimeout(() => {
      queuedPapers.forEach((item) => {
        importedChunks[item.id] = buildImportedChunksForPaper(item);
      });
      onComplete?.();
    }, 1200);
    return queuedPapers.length > 0 ? "started" : "idle";
  });
  const runAgentAnalysis = vi.fn(async (artifactType: ArtifactType) => {
    if (artifactType === "ppt") return createCompletedPptRun();
    const run = createCompletedAgentRun();
    if (artifactType !== "mindmap" && artifactType !== "layered_graph") {
      const answer = run.events.find(event => event.type === "assistant.message");
      if (answer?.type === "assistant.message" && artifactType === "comparison_table") answer.message = "| 维度 | 甲 | 乙 |\n|---|---|---|\n| 方法 | 检索 | 记忆 |";
      if (answer?.type === "assistant.message" && answer.metadata) delete answer.metadata.authoredArtifact;
    }
    return run;
  });
  const saveArtifactResult = vi.fn(options.saveArtifactResult ?? (async (document: { artifactId: string }) =>
    `development/test-data/agent-results/${document.artifactId}.json`
  ));
  const deleteArtifactResult = vi.fn(async () => undefined);

  const hook = renderHook(() =>
    useArtifactActions({
      artifactStore,
      ...(options.variableTransport ? { variableTransport: options.variableTransport, getGenerationSettings: () => createSettingsStore().getState() } : {}),
      artifactResultClient: {
        delete: deleteArtifactResult,
        list: vi.fn(async () => []),
        save: saveArtifactResult
      },
      confirmDuplicateGeneration: options.confirmDuplicateGeneration,
      getCurrentResourceScopeId: options.getCurrentResourceScopeId,
      resourceScope: options.resourceScope,
      getAssistantLanguage: options.assistantLanguage
        ? () => options.assistantLanguage!
        : undefined,
      getActiveReaderPaper: () => options.activeReaderPaper ?? null,
      getImportedChunksByPaperId: () => Object.fromEntries(selectedPapers.map((item) => [item.id, importedChunks[item.id] ?? []])),
      getImportedChunksForPaperId: (paperId) => importedChunks[paperId] ?? [],
      getMineruFiguresForPaperId: (paperId) => options.mineruFiguresByPaperId?.[paperId] ?? [],
      isAgentModelAccessAvailable: () => options.modelAccessAvailable ?? true,
      getModelDiagnosticContext: options.diagnosticContext
        ? () => options.diagnosticContext!
        : undefined,
      getPaperById: (paperId) => (options.allPapers ?? selectedPapers).find((item) => item.id === paperId),
      getSelectedDocumentSet: () => selectedDocumentSet,
      getSelectedPapers: () => selectedPapers,
      onAnalysisHint,
      onArtifactCatalogChanged,
      onArtifactTabsChanged,
      onArtifactTasksChanged,
      queueImportForPapers,
      runAgentAnalysis
    })
  );

  return {
    artifactStore,
    onAnalysisHint,
    onArtifactCatalogChanged,
    onArtifactTabsChanged,
    onArtifactTasksChanged,
    queueImportForPapers,
    runAgentAnalysis,
    deleteArtifactResult,
    saveArtifactResult,
    rerender: hook.rerender,
    result: hook.result
  };
}

describe("useArtifactActions", () => {
  test("skill documentation uses its readable name while keeping the exact tab identity", () => {
    const actions = renderArtifactActions();
    act(() => actions.result.current.openSkillDocument({ id: "internal-skill-key", label: "论文比较", description: "比较多篇文献。", risk: "low", status: "active" }));
    const tab = actions.artifactStore.getOpenTabs().find(item => item.artifactId === "skill-doc-internal-skill-key")!;
    expect(tab.title).toBe("论文比较 · 使用说明");
    expect(tab.markdown).toBe("# 论文比较 · 使用说明\n\n比较多篇文献。");
    expect(actions.onArtifactTabsChanged).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ artifactId: tab.artifactId, title: tab.title })]));
  });

  test("A02-11 retries the already generated payload after a save failure without another model call", async () => {
    let fail = true;
    const actions = renderArtifactActions({ imported: true, saveArtifactResult: async () => {
      if (fail) throw new Error("disk full");
      return "saved-result.json";
    } });
    act(() => { actions.result.current.startAnalysisForPapers("tree", [paper]); });
    await waitForArtifactTask(actions.artifactStore, "failed");
    const generated = structuredClone(actions.saveArtifactResult.mock.calls[0][0]);
    persistInterruptedArtifactTasks(actions.artifactStore.getTasks());
    const restored = takeInterruptedArtifactTasks()[0];
    expect(restored.pendingResult?.document).toEqual(generated);
    actions.artifactStore.restoreInterruptedTask(restored);
    fail = false;
    await act(async () => { await actions.result.current.resumeArtifactTask(actions.artifactStore.getTasks()[0].id); });
    await waitForArtifactTask(actions.artifactStore);
    expect(actions.runAgentAnalysis).toHaveBeenCalledTimes(1);
    expect(actions.saveArtifactResult.mock.calls[1][0]).toEqual(generated);
    expect(actions.artifactStore.getCatalog()[0].resultPath).toBe("saved-result.json");
  });

  test.each([true, false])("A02-11 suppresses duplicate saves while retry is pending (success=%s)", async success => {
    let attempts = 0;
    let finishSave!: () => void;
    const actions = renderArtifactActions({ imported: true, saveArtifactResult: async () => {
      if (++attempts !== 2) throw new Error("disk full");
      return new Promise<string>((resolve, reject) => {
        finishSave = () => success ? resolve("saved-result.json") : reject(new Error("disk full"));
      });
    } });
    act(() => { actions.result.current.startAnalysisForPapers("tree", [paper]); });
    await waitForArtifactTask(actions.artifactStore, "failed");
    expect(actions.artifactStore.getTasks()[0].failure?.recovery).toEqual(["重试保存已有结果"]);
    const generated = structuredClone(actions.saveArtifactResult.mock.calls[0][0]);
    let retry!: Promise<void>;
    act(() => { retry = actions.result.current.resumeArtifactTask(actions.artifactStore.getTasks()[0].id); });
    await act(async () => { await vi.waitFor(() => expect(finishSave).toBeTypeOf("function")); });
    let duplicate!: Promise<void>;
    act(() => { duplicate = actions.result.current.resumeArtifactTask(actions.artifactStore.getTasks()[0].id); });
    await act(async () => { finishSave(); await Promise.all([retry, duplicate]); });
    expect(actions.runAgentAnalysis).toHaveBeenCalledTimes(1);
    expect(actions.saveArtifactResult).toHaveBeenCalledTimes(2);
    expect(actions.saveArtifactResult.mock.calls[1][0]).toEqual(generated);
    expect(actions.artifactStore.getCatalog()).toHaveLength(success ? 1 : 0);
    if (success) expect(actions.artifactStore.getCatalog()[0].resultPath).toBe("saved-result.json");
    else expect(actions.artifactStore.getTasks()[0].pendingResult?.document).toEqual(generated);
  });

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    clearStoredAccountSession();
    vi.useRealTimers();
  });

  test("rejects an old cloud generation before HTTP save after logout and login to the same account", async () => {
    const session = { userId: "verified-a", sessionId: "old-a-token", email: "a@example.invalid", name: "A", expiresAt: "2030-01-01T00:00:00Z" };
    storeAccountSession(session);
    const scope = artifactResourceScope("https://cloud.example.invalid:verified-a");
    const transport = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ path: "liteasy://agent-artifacts/saved" }) }));
    const cloud = createArtifactResultClient({ getBaseEndpoint: () => "https://cloud.example.invalid", transport });
    const actions = renderArtifactActions({ imported: true, resourceScope: scope,
      getCurrentResourceScopeId: () => scope.id, saveArtifactResult: cloud.save });
    let finish!: (run: AgentRun) => void;
    actions.runAgentAnalysis.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    act(() => { actions.result.current.startAnalysisForPapers("ppt", [paper]); });
    clearStoredAccountSession();
    storeAccountSession({ ...session, sessionId: "new-a-token" });
    actions.rerender();
    finish(createCompletedPptRun());
    await waitForArtifactTask(actions.artifactStore, "failed");
    expect(actions.saveArtifactResult).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect(actions.artifactStore.getCatalog()).toHaveLength(0);
    expect(actions.artifactStore.getTasks()[0].status).toBe("failed");
    act(() => { actions.result.current.startAnalysisForPapers("ppt", [paper]); });
    await waitForArtifactTask(actions.artifactStore);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer new-a-token" })
    }));
    expect(actions.artifactStore.getCatalog()).toHaveLength(1);
  });

  test("does not send an old cloud task to the model after queued import crosses a login", async () => {
    storeAccountSession({ userId: "verified-a", sessionId: "old-a-token", email: "a@example.invalid", name: "A", expiresAt: "2030-01-01T00:00:00Z" });
    const scope = artifactResourceScope("https://cloud.example.invalid:verified-a");
    const actions = renderArtifactActions({ resourceScope: scope, getCurrentResourceScopeId: () => scope.id });
    act(() => { actions.result.current.startAnalysisForPapers("ppt", [paper]); });
    clearStoredAccountSession();
    storeAccountSession({ userId: "verified-a", sessionId: "new-a-token", email: "a@example.invalid", name: "A", expiresAt: "2030-01-01T00:00:00Z" });
    actions.rerender();
    await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
    expect(actions.runAgentAnalysis).not.toHaveBeenCalled();
    expect(actions.saveArtifactResult).not.toHaveBeenCalled();
    expect(actions.artifactStore.getTasks()[0].status).toBe("failed");
  });

  test("account login changes do not invalidate generation into the device library", async () => {
    const actions = renderArtifactActions({ imported: true });
    let finish!: (run: AgentRun) => void;
    actions.runAgentAnalysis.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    act(() => { actions.result.current.startAnalysisForPapers("ppt", [paper]); });
    clearStoredAccountSession();
    storeAccountSession({ userId: "verified-a", sessionId: "new-a-token", email: "a@example.invalid", name: "A", expiresAt: "2030-01-01T00:00:00Z" });
    finish(createCompletedPptRun());
    await waitForArtifactTask(actions.artifactStore);
    expect(actions.saveArtifactResult).toHaveBeenCalledTimes(1);
    expect(actions.artifactStore.getCatalog()).toHaveLength(1);
  });

  test("retains only the requested papers in generation recovery", async () => {
    const unrelatedPaper = { ...paper, id: "unrelated-paper", title: "Unrelated paper" };
    const actions = renderArtifactActions({ imported: true, allPapers: [paper, unrelatedPaper] });
    let finish!: (run: AgentRun) => void;
    actions.runAgentAnalysis.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));

    act(() => { actions.result.current.startAnalysisForPapers("ppt", [paper]); });

    const recovery = actions.artifactStore.getTasks()[0].recovery!;
    expect(Object.keys(recovery.chunks)).toEqual([paper.id]);
    expect(recovery.chunks[paper.id]).toEqual(buildImportedChunksForPaper(paper));
    expect(recovery.papers).toEqual([paper]);
    finish(createCompletedPptRun());
    await waitForArtifactTask(actions.artifactStore);
    expect(actions.artifactStore.getTasks()[0].recovery).toBeUndefined();
  });

  test("publishes the saved result when cancellation is requested during storage", async () => {
    let finishSave!: (path: string) => void;
    const actions = renderArtifactActions({ imported: true,
      saveArtifactResult: () => new Promise((resolve) => { finishSave = resolve; }) });
    act(() => { actions.result.current.startAnalysisForPapers("ppt", [paper]); });
    await act(async () => { await vi.waitFor(() => expect(finishSave).toBeTypeOf("function")); });
    const task = actions.artifactStore.getTasks()[0];
    expect(task.stage).toBe("saving_result");
    expect(actions.artifactStore.cancelTask(task.id)).toBe(false);
    let message = "";
    await act(async () => { message = await actions.result.current.cancelArtifactTask(task.id); });
    expect(message).toContain("内容正在保存");
    expect(task.status).toBe("running");
    finishSave("liteasy://agent-artifacts/saved-slides");
    await waitForArtifactTask(actions.artifactStore);
    expect(actions.artifactStore.getCatalog()).toHaveLength(1);
    expect(actions.artifactStore.getCatalog()[0].resultPath).toBe("liteasy://agent-artifacts/saved-slides");
  });

  test("acknowledges a committed save without publishing the prior account's artifact", async () => {
    let currentScope = "device";
    const actions = renderArtifactActions({ imported: true,
      getCurrentResourceScopeId: () => currentScope,
      saveArtifactResult: async () => { currentScope = "account-other"; return "liteasy://agent-artifacts/saved-slides"; } });
    act(() => { actions.result.current.startAnalysisForPapers("ppt", [paper]); });
    await waitForArtifactTask(actions.artifactStore);
    expect(actions.artifactStore.getCatalog()).toHaveLength(0);
    expect(actions.artifactStore.getOpenTabs()).toHaveLength(0);
    expect(actions.onAnalysisHint).toHaveBeenLastCalledWith("结果已保存至原账户；当前账户已切换，请返回原账户查看。");
  });

  test("syncs all concurrent generation tasks without dropping older sessions", () => {
    const artifactStore = createArtifactStore();
    const firstTaskId = artifactStore.createTask("mindmap");
    const secondTaskId = artifactStore.createTask("tree");
    artifactStore.startTask(firstTaskId);
    artifactStore.startTask(secondTaskId);
    const onArtifactTasksChanged = vi.fn<(tasks: ArtifactTask[]) => void>();
    const hook = renderHook(() =>
      useArtifactActions({
        artifactStore,
        artifactResultClient: {
          delete: vi.fn(async () => undefined),
          list: vi.fn(async () => []),
          save: vi.fn(async () => "development/test-data/agent-results/test.json")
        },
        getImportedChunksByPaperId: () => ({}),
        getSelectedDocumentSet: () => ({ documentIds: [], locked: false }),
        getSelectedPapers: () => [],
        onAnalysisHint: vi.fn(),
        onArtifactCatalogChanged: vi.fn(),
        onArtifactTabsChanged: vi.fn(),
        onArtifactTasksChanged,
        queueImportForPapers: vi.fn(() => "idle"),
        runAgentAnalysis: vi.fn(async () => createCompletedAgentRun())
      })
    );

    act(() => {
      hook.result.current.syncArtifacts(secondTaskId);
    });

    expect(onArtifactTasksChanged).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: secondTaskId, type: "tree" }),
      expect.objectContaining({ id: firstTaskId, type: "mindmap" })
    ]);
  });

  test("directs empty requests to the workbench and accepts selected papers without a library lock", async () => {
    const empty = renderArtifactActions({ selectedPapers: [] });

    let message = "";
    act(() => {
      message = empty.result.current.startAnalysis("mindmap");
    });
    expect(message).toBe("请从顶栏 AI 工作台选择论文和能力。");
    expect(empty.onAnalysisHint).toHaveBeenLastCalledWith(message);

    const unlocked = renderArtifactActions({ locked: false });
    act(() => {
      message = unlocked.result.current.startAnalysis("tree");
    });
    expect(message).toBe("正在解析论文，完成后将自动生成产物。");
    expect(unlocked.queueImportForPapers).toHaveBeenCalledWith([paper], expect.any(Function), expect.any(Function));
    await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
    await waitForArtifactTask(unlocked.artifactStore);
  });

  test("blocks thin-reading before import or task creation when model access requires login", () => {
    const unauthenticated = renderArtifactActions({
      imported: true,
      modelAccessAvailable: false
    });

    let message = "";
    act(() => {
      message = unauthenticated.result.current.startAnalysis("thin_reading");
    });

    expect(message).toBe("请在设置 → AI 接入中配置自己的 API key，或登录 Liteasy 使用云端模型。");
    expect(unauthenticated.onAnalysisHint).toHaveBeenLastCalledWith(message);
    expect(unauthenticated.queueImportForPapers).not.toHaveBeenCalled();
    expect(unauthenticated.runAgentAnalysis).not.toHaveBeenCalled();
    expect(unauthenticated.artifactStore.getTasks()).toEqual([]);
  });

  test("queues imports before starting analysis when selected papers are not imported", async () => {
    const { artifactStore, onAnalysisHint, onArtifactTabsChanged, onArtifactTasksChanged, queueImportForPapers, result } = renderArtifactActions();

    let message = "";
    act(() => {
      message = result.current.startAnalysis("mindmap");
    });

    expect(message).toBe("正在解析论文，完成后将自动生成产物。");
    expect(queueImportForPapers).toHaveBeenCalledWith(
      [paper],
      expect.any(Function),
      expect.any(Function)
    );
    expect(onArtifactTasksChanged).toHaveBeenLastCalledWith([
      expect.objectContaining({
        message: "正在准备论文，解析完成后自动开始生成。",
        progress: 5,
        stage: "waiting_for_import",
        status: "queued",
        type: "mindmap"
      })
    ]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1200);
      await Promise.resolve();
    });
    await waitForArtifactTask(artifactStore);
    expect(onArtifactTabsChanged).toHaveBeenLastCalledWith([
      expect.objectContaining({ title: "Literature Mind Map", type: "mindmap" })
    ]);
    expect(onAnalysisHint).toHaveBeenLastCalledWith(
      expect.stringContaining("Agent 分析完成并已保存")
    );
    expect(onArtifactTasksChanged.mock.lastCall?.[0][0].status).toBe("completed");
    expect(onArtifactTasksChanged.mock.lastCall?.[0][0].recovery).toBeUndefined();
  });

  test("starts analysis immediately when selected papers are already imported", async () => {
    const {
      artifactStore,
      onAnalysisHint,
      onArtifactTabsChanged,
      onArtifactTasksChanged,
      runAgentAnalysis,
      saveArtifactResult,
      result
    } = renderArtifactActions({
      imported: true
    });

    let message = "";
    act(() => {
      message = result.current.startAnalysis("ppt");
    });

    expect(message).toBe("论文已准备好，正在生成产物。");
    expect(onAnalysisHint).toHaveBeenLastCalledWith("论文已准备好，正在生成产物。");
    expect(onArtifactTasksChanged).toHaveBeenCalledWith([
      expect.objectContaining({ status: "running", type: "ppt" })
    ]);

    await waitForArtifactTask(artifactStore);
    expect(onArtifactTabsChanged).toHaveBeenLastCalledWith([
      expect.objectContaining({ title: "Literature PPT Outline", type: "ppt" })
    ]);
    expect(runAgentAnalysis).toHaveBeenCalledWith("ppt", expect.any(Function), { idempotencyKey: expect.stringMatching(/^artifact:ppt:/), sourcePaperIds: ["demo-1"], systemPrompt: getGenerationPrompt("ppt") });
    expect(saveArtifactResult).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: expect.objectContaining({ runId: "run-artifact-1" }),
        artifactType: "ppt",
        version: "liteasy.agent-artifact/v1"
      }),
      undefined
    );
    expect(onAnalysisHint).toHaveBeenLastCalledWith(
      "Agent 分析完成并已保存。"
    );
  });

  test("does not save a PPT when the Agent returns prose without structured slides", async () => {
    const actions = renderArtifactActions({ imported: true });
    actions.runAgentAnalysis.mockResolvedValueOnce(createCompletedAgentRun());
    act(() => { actions.result.current.startAnalysis("ppt"); });
    await waitForArtifactTask(actions.artifactStore, "failed");
    expect(actions.artifactStore.getTasks()[0].failure?.message).toContain("未返回可展示的幻灯片内容");
    expect(actions.saveArtifactResult).not.toHaveBeenCalled();
    expect(actions.artifactStore.getCatalog()).toEqual([]);
    expect(actions.artifactStore.getOpenTabs()).toEqual([]);
  });

  test("generates from fixed object references without selected papers, saves a named resource and restores the slide interface", async () => {
    const documents: AgentArtifactResult[] = [];
    const local = createLocalArtifactResultClient({
      list: async () => structuredClone(documents),
      save: async (document) => {
        documents.push(structuredClone(document));
        return `liteasy-local://agent-artifacts/${document.artifactId}.json`;
      },
      delete: async () => undefined
    });
    const actions = renderArtifactActions({ selectedPapers: [], saveArtifactResult: local.save });
    actions.runAgentAnalysis.mockResolvedValueOnce(createCompletedPptRun({ objectOnly: true, title: "对象资料演示" }));
    const contextRefs = [{ objectId: "note-methods", revision: "revision-3" }];
    act(() => {
      actions.result.current.startAnalysisForPapers("ppt", [], { contextRefs, supplementalContext: "将这份笔记整理成研究组汇报。" });
    });
    await waitForArtifactTask(actions.artifactStore);
    expect(actions.queueImportForPapers).not.toHaveBeenCalled();
    expect(actions.runAgentAnalysis).toHaveBeenCalledWith("ppt", expect.any(Function), expect.objectContaining({ contextRefs, sourcePaperIds: [] }));
    const saved = (await local.list())[0];
    expect(saved).toMatchObject({
      version: "liteasy.agent-artifact/v1", artifactType: "ppt", papers: [], sourceContextRefs: contextRefs,
      authoredArtifact: { kind: "slides", title: "对象资料演示", slides: [expect.objectContaining({ title: "模型组织的研究问题" })] }
    });
    expect(saved.analysis).toBeUndefined();
    const resources = createArtifactResourceService({ client: local, scope: artifactResourceScope() });
    const native = await resources.read(`liteasy://agent-artifacts/${saved.artifactId}`, { representation: "native", maxBytes: 10_000 });
    expect(native.fileName).toBe("对象资料演示.slides.json");
    expect(JSON.parse(native.content)).toEqual({ schema: "liteasy.authored-resource/v1", artifactId: saved.artifactId,
      content: saved.authoredArtifact, sources: { paperAnchors: saved.paperAnchors ?? [], contextRefs } });
    const reopened = renderArtifactActions({ selectedPapers: [] });
    act(() => {
      reopened.result.current.restoreArtifactResult(saved);
      reopened.result.current.openArtifact(saved.artifactId);
    });
    const tab = reopened.artifactStore.getOpenTabs()[0];
    expect(tab).toMatchObject({ title: "对象资料演示", sourceContextRefs: contextRefs, authoredArtifact: saved.authoredArtifact });
    expect(tab.uiDsl?.root).toMatchObject({
      component: "SlideDeck", props: { slides: saved.authoredArtifact?.kind === "slides" ? saved.authoredArtifact.slides : [] }
    });
    expect(reopened.runAgentAnalysis).not.toHaveBeenCalled();
  });

  test.each([false, true])("reads explicit thin-reading sources without library selection (already imported: %s)", async (imported) => {
    const unrelatedPaper = { ...paper, id: "unrelated", title: "Unrelated paper" };
    const { artifactStore, result, runAgentAnalysis, saveArtifactResult } = renderArtifactActions({
      allPapers: [paper, unrelatedPaper], imported, locked: false, selectedPapers: []
    });
    runAgentAnalysis.mockResolvedValueOnce(createCompletedThinReadingRun());

    act(() => { result.current.startAnalysisForPapers("thin_reading", [paper]); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
    await waitForArtifactTask(artifactStore);

    expect(runAgentAnalysis).toHaveBeenCalledWith("thin_reading", expect.any(Function), expect.objectContaining({
      sourcePaperIds: [paper.id],
      knowledgeSnapshot: expect.objectContaining({
        papers: [paper], chunks: { [paper.id]: buildImportedChunksForPaper(paper) }
      })
    }));
    expect(saveArtifactResult).toHaveBeenCalledTimes(1);
    expect(artifactStore.getTasks()[0].status).toBe("completed");
  });

  test("generates a completed thin-reading artifact through Agent for imported papers", async () => {
    const {
      artifactStore,
      onArtifactTabsChanged,
      result,
      runAgentAnalysis,
      saveArtifactResult
    } = renderArtifactActions({
      assistantLanguage: "zh-CN",
      imported: true
    });
    runAgentAnalysis.mockResolvedValueOnce(createCompletedThinReadingRun());

    act(() => {
      result.current.startAnalysis("thin_reading");
    });

    await waitForArtifactTask(artifactStore);

    expect(runAgentAnalysis).toHaveBeenCalledWith(
      "thin_reading",
      expect.any(Function),
      expect.objectContaining({
        sourcePaperIds: [paper.id],
        thinReadingContext: expect.objectContaining({
          artifactId: "artifact-1",
          primaryPaperId: paper.id,
          source: { kind: "root_overview" },
          targetLanguage: "zh-CN"
        })
      })
    );
    expect(saveArtifactResult).toHaveBeenCalledWith(expect.objectContaining({
      artifactType: "thin_reading",
      thinReadingDocument: expect.objectContaining({
        targetLanguage: "zh-CN"
      })
    }), undefined);
    expect(artifactStore.getTasks()[0]).toEqual(expect.objectContaining({
      artifactId: expect.any(String),
      status: "completed",
      type: "thin_reading"
    }));
    expect(onArtifactTabsChanged).toHaveBeenLastCalledWith([
      expect.objectContaining({
        createdAt: expect.any(String),
        papers: [{ id: paper.id, title: paper.title }],
        thinReadingDocument: expect.objectContaining({
          targetLanguage: "zh-CN",
          nodes: expect.any(Object)
        }),
        title: "薄读",
        type: "thin_reading"
      })
    ]);
  });

  test("prefers the active reader paper over earlier selected papers for a root thin reading", async () => {
    const secondPaper: Paper = {
      id: "demo-2",
      sourcePath: "fixtures/demo-2.pdf",
      title: "A second selected paper"
    };
    const {
      artifactStore,
      onArtifactTabsChanged,
      queueImportForPapers,
      result,
      runAgentAnalysis
    } = renderArtifactActions({
      activeReaderPaper: secondPaper,
      imported: true,
      selectedPapers: [paper, secondPaper]
    });
    runAgentAnalysis.mockResolvedValueOnce(createCompletedThinReadingRun());

    act(() => {
      result.current.startAnalysis("thin_reading");
    });

    await waitForArtifactTask(artifactStore);

    expect(queueImportForPapers).toHaveBeenCalledWith(
      [secondPaper],
      expect.any(Function),
      expect.any(Function)
    );
    expect(runAgentAnalysis).toHaveBeenCalledWith(
      "thin_reading",
      expect.any(Function),
      expect.objectContaining({
        sourcePaperIds: [secondPaper.id],
        thinReadingContext: expect.objectContaining({
          paperIds: [secondPaper.id],
          primaryPaperId: secondPaper.id
        })
      })
    );
    expect(onArtifactTabsChanged).toHaveBeenLastCalledWith([
      expect.objectContaining({ papers: [{ id: secondPaper.id, title: secondPaper.title }] })
    ]);
  });

  test("saves generated thin reading and its request context to a reopenable local document", async () => {
    const local = createLocalArtifactResultClient();
    const { result, runAgentAnalysis, artifactStore } = renderArtifactActions({ imported: true, saveArtifactResult: local.save });
    runAgentAnalysis.mockResolvedValueOnce(createCompletedThinReadingRun());
    await act(async () => {
      result.current.startAnalysisForPapers("thin_reading", [paper], { supplementalContext: "请用薄读解释方法与动机" });
      await vi.runAllTimersAsync();
    });
    await waitForArtifactTask(artifactStore);
    const saved = (await createLocalArtifactResultClient().list()).find((item) => item.artifactId === artifactStore.getTasks()[0].artifactId);
    expect(saved).toMatchObject({
      artifactType: "thin_reading", supplementalContext: "请用薄读解释方法与动机",
      papers: [{ id: paper.id, title: paper.title }],
      thinReadingDocument: { version: "liteasy.thin-reading/v2", nodes: expect.any(Object) }
    });
    expect(runAgentAnalysis).toHaveBeenCalledWith("thin_reading", expect.any(Function), expect.objectContaining({ supplementalContext: "请用薄读解释方法与动机" }));
    await local.delete(saved!.artifactId);
  });

  test("passes parent claims and evidence spans when generating a thin-reading branch", async () => {
    const fixture = createThinReadingFixture();
    const document = createThinReadingDocument(fixture);
    const papers = fixture.papers.map((item) => ({ id: item.id, title: item.title }));
    const {
      artifactStore,
      result,
      runAgentAnalysis
    } = renderArtifactActions({
      imported: true,
      selectedPapers: papers
    });
    runAgentAnalysis.mockResolvedValueOnce(createCompletedThinReadingRun());
    artifactStore.upsertTab({
      artifactId: document.artifactId,
      createdAt: "2026-07-28T00:00:00.000Z",
      papers,
      thinReadingDocument: document,
      title: "薄读",
      type: "thin_reading"
    });

    await act(async () => {
      await result.current.generateThinReadingBranch({
        artifactId: document.artifactId,
        document,
        source: { kind: "selected_text", excerpt: "Transformer 用 self-attention" }
      });
    });

    expect(runAgentAnalysis).toHaveBeenCalledWith(
      "thin_reading",
      expect.any(Function),
      expect.objectContaining({
        sourcePaperIds: ["paper-attention"],
        thinReadingContext: expect.objectContaining({
          depth: 1,
          paperIds: ["paper-attention"],
          primaryPaperId: "paper-attention",
          parentClaims: [
            expect.objectContaining({
              id: "thin-reading-claim-attention-core",
              text: expect.stringContaining("self-attention")
            })
          ],
          parentEvidenceSpans: [
            expect.objectContaining({
              id: "evidence-attention-self-attention",
              page: 2,
              quote: expect.stringContaining("Self-attention replaces recurrence")
            })
          ],
          parentNodeId: document.rootNodeId,
          parentSummary: expect.stringContaining("Transformer"),
          source: { kind: "selected_text", excerpt: "Transformer 用 self-attention" }
        })
      })
    );
    expect(artifactStore.getOpenTabs().find((tab) => tab.artifactId === document.artifactId)).toEqual(
      expect.objectContaining({ papers: [{ id: "paper-attention", title: "Attention Is All You Need" }] })
    );
  });

  test("retries a failed thin-reading branch with a valid snapshot without requiring restart recovery", async () => {
    const fixture = createThinReadingFixture();
    const document = createThinReadingDocument(fixture);
    const papers = fixture.papers.map((item) => ({ id: item.id, title: item.title }));
    const sourceSection = document.nodes[document.rootNodeId].omittedSections[0];
    const source = {
      kind: "omitted_section" as const,
      label: sourceSection.label,
      sectionKey: sourceSection.sectionKey
    };
    const { artifactStore, onAnalysisHint, result, runAgentAnalysis } = renderArtifactActions({
      imported: true,
      selectedPapers: papers
    });
    runAgentAnalysis.mockResolvedValueOnce(createCompletedThinReadingRun());
    artifactStore.upsertTab({
      artifactId: document.artifactId,
      papers,
      thinReadingDocument: document,
      title: "薄读",
      type: "thin_reading"
    });
    const taskId = artifactStore.createTask("thin_reading");
    artifactStore.updateTask(taskId, {
      artifactId: document.artifactId,
      thinReadingBranchRecovery: createThinReadingBranchRecoverySnapshot({
        artifactId: document.artifactId,
        document,
        parentNodeId: document.rootNodeId,
        primaryPaperId: document.paperIds[0],
        source
      })
    });
    artifactStore.failTask(taskId, {
      failedStage: "thin_reading_validating",
      message: "审阅服务暂未完成请求。",
      occurredAt: "2026-08-11T05:00:00.000Z",
      recovery: ["重新提交同一输入"]
    });

    expect(artifactStore.getTask(taskId)?.recoveredAfterRestart).toBeUndefined();
    await act(async () => {
      await result.current.retryInterruptedThinReadingBranch(taskId);
    });

    expect(runAgentAnalysis).toHaveBeenCalledWith(
      "thin_reading",
      expect.any(Function),
      expect.objectContaining({ thinReadingContext: expect.objectContaining({ source }) })
    );
    expect(onAnalysisHint).toHaveBeenCalledWith(
      "正在使用已核验的同一薄读输入创建新的模型请求。"
    );
  });

  test("rejects an injected generated-object claim that differs from the selected semantic object", async () => {
    const fixture = createThinReadingFixture();
    const document = createThinReadingDocument(fixture);
    const root = document.nodes[document.rootNodeId];
    const injectedClaim = {
      evidenceIds: ["evidence-attention-self-attention"],
      id: "claim-injected",
      status: "grounded" as const,
      text: "A different claim that is still present on the parent."
    };
    const visualization = {
      ...artifactWithSelectedObject,
      nodeId: root.id,
      spec: {
        ...artifactWithSelectedObject.spec,
        payload: {
          ...artifactWithSelectedObject.spec.payload,
          claims: [...artifactWithSelectedObject.spec.payload.claims, injectedClaim]
        }
      }
    };
    const currentDocument = {
      ...document,
      nodes: {
        ...document.nodes,
        [root.id]: {
          ...root,
          evidence: { ...root.evidence, claims: [...(root.evidence.claims ?? []), injectedClaim] },
          visualizations: [visualization]
        }
      }
    };
    const papers = fixture.papers.map((item) => ({ id: item.id, title: item.title }));
    const { artifactStore, result, runAgentAnalysis } = renderArtifactActions({ imported: true, selectedPapers: papers });
    artifactStore.upsertTab({ artifactId: currentDocument.artifactId, papers, thinReadingDocument: currentDocument, title: "薄读", type: "thin_reading" });

    await expect(result.current.generateThinReadingBranch({
      artifactId: currentDocument.artifactId,
      document: currentDocument,
      source: {
        kind: "visualization_target",
        target: {
          artifactId: visualization.artifactId,
          evidenceClaimIds: ["claim-injected"],
          kind: "generated_object",
          nodeId: root.id,
          objectId: "object-1",
          objectPath: ["object-1"]
        }
      }
    })).rejects.toThrow();

    expect(runAgentAnalysis).not.toHaveBeenCalled();
  });

  test("rejects a source figure that is not recommended by the active node", async () => {
    const fixture = createThinReadingFixture();
    const document = createThinReadingDocument(fixture);
    const papers = fixture.papers.map((item) => ({ id: item.id, title: item.title }));
    const { artifactStore, result, runAgentAnalysis } = renderArtifactActions({
      imported: true,
      mineruFiguresByPaperId: {
        "paper-attention": [{ id: "unbound-figure", alt: "Unbound", dataUrl: "data:image/png;base64,fixture", page: 1, sourcePath: "paper.pdf" }]
      },
      selectedPapers: papers
    });
    artifactStore.upsertTab({ artifactId: document.artifactId, papers, thinReadingDocument: document, title: "薄读", type: "thin_reading" });

    await expect(result.current.generateThinReadingBranch({
      artifactId: document.artifactId,
      document,
      source: {
        kind: "visualization_target",
        target: { evidenceIds: ["evidence-attention-self-attention"], kind: "source_figure", nodeId: document.rootNodeId, sourceFigureId: "unbound-figure" }
      }
    })).rejects.toThrow();

    expect(runAgentAnalysis).not.toHaveBeenCalled();
  });

  test("clones a read-only v1 thin-reading artifact before branch generation", async () => {
    vi.setSystemTime(new Date("2026-08-09T03:04:05.000Z"));
    const document = parseThinReadingDocument(v1Fixture);
    const sourcePaper: Paper = {
      id: "paper-1",
      sourcePath: "fixtures/paper-1.pdf",
      title: "Paper one"
    };
    const {
      artifactStore,
      result,
      runAgentAnalysis
    } = renderArtifactActions({
      imported: true,
      selectedPapers: [sourcePaper]
    });
    runAgentAnalysis.mockResolvedValueOnce(createCompletedThinReadingRun());
    artifactStore.upsertTab({
      artifactId: document.artifactId,
      createdAt: "2026-08-01T00:00:00.000Z",
      papers: [{ id: sourcePaper.id, title: sourcePaper.title }],
      thinReadingDocument: document,
      title: "Legacy thin reading",
      type: "thin_reading"
    });

    await act(async () => {
      await result.current.generateThinReadingBranch({
        artifactId: document.artifactId,
        document,
        source: { kind: "omitted_section", label: "Methods", sectionKey: "methods" }
      });
    });

    const catalog = artifactStore.getCatalog();
    const original = catalog.find((tab) => tab.artifactId === document.artifactId);
    const clone = catalog.find((tab) => (
      tab.type === "thin_reading" &&
      tab.artifactId !== document.artifactId &&
      tab.thinReadingDocument?.version === "liteasy.thin-reading/v2"
    ));
    const cloneDocument = clone?.thinReadingDocument;

    expect(original?.thinReadingDocument).toEqual(document);
    expect(clone?.artifactId).toMatch(/^thin-v1-original-v2-/);
    expect(clone?.title).toBe("Legacy thin reading（副本）");
    expect(cloneDocument?.migrationProvenance).toEqual({
      migratedAt: "2026-08-09T03:04:05.000Z",
      sourceArtifactId: document.artifactId
    });
    expect(cloneDocument?.nodes[cloneDocument.rootNodeId].childIds).toHaveLength(1);
    expect(runAgentAnalysis).toHaveBeenCalledWith(
      "thin_reading",
      expect.any(Function),
      expect.objectContaining({
        sourcePaperIds: ["paper-1"],
        thinReadingContext: expect.objectContaining({
          artifactId: clone?.artifactId,
          parentNodeId: document.rootNodeId,
          source: { kind: "omitted_section", label: "Methods", sectionKey: "methods" }
        })
      })
    );
  });

  test("does not create or branch through a v1 clone when saving the clone fails", async () => {
    const document = parseThinReadingDocument(v1Fixture);
    const sourcePaper: Paper = { id: "paper-1", sourcePath: "fixtures/paper-1.pdf", title: "Paper one" };
    const { artifactStore, result, runAgentAnalysis, saveArtifactResult } = renderArtifactActions({
      imported: true,
      saveArtifactResult: async () => { throw new Error("clone save failed"); },
      selectedPapers: [sourcePaper]
    });
    artifactStore.upsertTab({
      artifactId: document.artifactId,
      createdAt: "2026-08-01T00:00:00.000Z",
      papers: [{ id: sourcePaper.id, title: sourcePaper.title }],
      thinReadingDocument: document,
      title: "Legacy thin reading",
      type: "thin_reading"
    });

    await expect(result.current.generateThinReadingBranch({
      artifactId: document.artifactId,
      document,
      source: { kind: "omitted_section", label: "Methods", sectionKey: "methods" }
    })).rejects.toThrow();

    expect(saveArtifactResult).toHaveBeenCalledTimes(1);
    expect(runAgentAnalysis).not.toHaveBeenCalled();
    expect(artifactStore.getCatalog().filter((tab) => tab.artifactId !== document.artifactId)).toEqual([]);
  });

  test("rejects a second thin-reading branch request while the artifact already has an active task", async () => {
    const fixture = createThinReadingFixture();
    const document = createThinReadingDocument(fixture);
    const papers = fixture.papers.map((item) => ({ id: item.id, title: item.title }));
    const { artifactStore, onAnalysisHint, result, runAgentAnalysis } = renderArtifactActions({
      imported: true,
      selectedPapers: papers
    });
    artifactStore.upsertTab({
      artifactId: document.artifactId,
      papers,
      thinReadingDocument: document,
      title: "薄读",
      type: "thin_reading"
    });
    const runningTaskId = artifactStore.createTask("thin_reading");
    artifactStore.updateTask(runningTaskId, { artifactId: document.artifactId });
    artifactStore.startTask(runningTaskId);

    await expect(result.current.generateThinReadingBranch({
      artifactId: document.artifactId,
      document,
      source: { kind: "selected_text", excerpt: "Transformer 用 self-attention" }
    })).rejects.toThrow("已有生成任务正在运行");

    expect(runAgentAnalysis).not.toHaveBeenCalled();
    expect(onAnalysisHint).toHaveBeenCalledWith(expect.stringContaining("不会重复提交"));
  });

  test("caps thin-reading MinerU figure metadata instead of dropping large figure sets", async () => {
    const fixture = createThinReadingFixture();
    const document = createThinReadingDocument(fixture);
    const figures: MineruFigure[] = Array.from({ length: 30 }, (_, index) => ({
      alt: `Figure ${index}`,
      analysis: {
        description: `Figure description ${index}`,
        importance: index < 3 ? "primary" : index < 18 ? "supporting" : "reference",
        kind: "workflow",
        placement: index < 3 ? "method" : "evidence",
        title: `Figure title ${index}`
      },
      dataUrl: "data:image/png;base64,AAAA",
      id: `figure-${index.toString().padStart(2, "0")}`,
      page: index + 1
    }));
    const papers = fixture.papers.map((item) => ({ id: item.id, title: item.title }));
    const { artifactStore, result, runAgentAnalysis } = renderArtifactActions({
      imported: true,
      mineruFiguresByPaperId: { "paper-attention": figures },
      selectedPapers: papers
    });
    runAgentAnalysis.mockResolvedValueOnce(createCompletedThinReadingRun());
    artifactStore.upsertTab({
      artifactId: document.artifactId,
      createdAt: "2026-07-28T00:00:00.000Z",
      papers,
      thinReadingDocument: document,
      title: "薄读",
      type: "thin_reading"
    });

    await act(async () => {
      await result.current.generateThinReadingBranch({
        artifactId: document.artifactId,
        document,
        source: { kind: "selected_text", excerpt: "Transformer 用 self-attention" }
      });
    });

    expect(runAgentAnalysis).toHaveBeenCalledWith(
      "thin_reading",
      expect.any(Function),
      expect.objectContaining({
        thinReadingContext: expect.objectContaining({
          availableFigures: expect.arrayContaining([
            expect.objectContaining({ id: "figure-00", importance: "primary" }),
            expect.objectContaining({ id: "figure-01", importance: "primary" }),
            expect.objectContaining({ id: "figure-02", importance: "primary" })
          ])
        })
      })
    );
    const availableFigures = runAgentAnalysis.mock.calls[0]?.[2]?.thinReadingContext?.availableFigures;
    expect(availableFigures).toHaveLength(24);
    expect(availableFigures.some((figure: { id: string }) => figure.id === "figure-29")).toBe(false);
  });

  test("rebuilds a historical thin-reading paper index before generating a branch", async () => {
    const fixture = createThinReadingFixture();
    const document = createThinReadingDocument(fixture);
    const sourcePaper: Paper = {
      id: "paper-attention",
      sourcePath: "/library/attention.pdf",
      title: "Attention Is All You Need"
    };
    const currentlySelectedPaper: Paper = {
      id: "paper-current",
      sourcePath: "/library/current.pdf",
      title: "Currently selected paper"
    };
    const {
      artifactStore,
      onAnalysisHint,
      queueImportForPapers,
      result,
      runAgentAnalysis
    } = renderArtifactActions({
      allPapers: [sourcePaper, currentlySelectedPaper],
      imported: false,
      selectedPapers: [currentlySelectedPaper]
    });
    runAgentAnalysis.mockResolvedValueOnce(createCompletedThinReadingRun());
    artifactStore.upsertTab({
      artifactId: document.artifactId,
      createdAt: "2026-07-28T00:00:00.000Z",
      papers: [{ id: sourcePaper.id, title: sourcePaper.title }],
      thinReadingDocument: document,
      title: "薄读",
      type: "thin_reading"
    });

    await act(async () => {
      const generation = result.current.generateThinReadingBranch({
        artifactId: document.artifactId,
        document,
        source: { kind: "omitted_section", label: "实验", sectionKey: "experiment" }
      });
      await vi.advanceTimersByTimeAsync(1200);
      await generation;
    });

    expect(queueImportForPapers).toHaveBeenCalledWith(
      [sourcePaper],
      expect.any(Function),
      expect.any(Function)
    );
    expect(onAnalysisHint).toHaveBeenCalledWith(
      "《Attention Is All You Need》的薄读文本索引已失效，正在从原 PDF 自动重新建立。"
    );
    expect(runAgentAnalysis).toHaveBeenCalledWith(
      "thin_reading",
      expect.any(Function),
      expect.objectContaining({ sourcePaperIds: [sourcePaper.id] })
    );
  });

  test("reports a missing historical source PDF without invoking the model", async () => {
    const fixture = createThinReadingFixture();
    const document = createThinReadingDocument(fixture);
    const { artifactStore, result, runAgentAnalysis } = renderArtifactActions({
      allPapers: [],
      imported: false,
      selectedPapers: []
    });
    artifactStore.upsertTab({
      artifactId: document.artifactId,
      papers: [{ id: "paper-attention", title: "Attention Is All You Need" }],
      thinReadingDocument: document,
      title: "薄读",
      type: "thin_reading"
    });

    await expect(result.current.generateThinReadingBranch({
      artifactId: document.artifactId,
      document,
      source: { kind: "omitted_section", label: "实验", sectionKey: "experiment" }
    })).rejects.toThrow("已不在当前文献库中");
    expect(runAgentAnalysis).not.toHaveBeenCalled();
  });

  test("reuses a branch selected from rendered Markdown without retaining legacy multi-paper refs", async () => {
    const fixture = createThinReadingFixture();
    const root = createThinReadingDocument({
      ...fixture,
      rootSeed: { ...fixture.rootSeed, summary: "**Transformer** 用 [[[self-attention]]] 聚合词元。" }
    });
    const generated = advanceThinReadingDocument(root, {
      parentNodeId: root.rootNodeId,
      seed: fixture.rootSeed,
      source: { kind: "selected_text", excerpt: "Transformer 用 self-attention" },
      title: "实验"
    });
    const document = { ...generated, activeNodeId: generated.rootNodeId };
    const papers = fixture.papers.map((item) => ({ id: item.id, title: item.title }));
    const { artifactStore, result, runAgentAnalysis } = renderArtifactActions({
      imported: true,
      selectedPapers: papers
    });
    artifactStore.upsertTab({
      artifactId: document.artifactId,
      createdAt: "2026-07-28T00:00:00.000Z",
      papers,
      thinReadingDocument: document,
      title: "薄读",
      type: "thin_reading"
    });

    await act(async () => {
      await result.current.generateThinReadingBranch({
        artifactId: document.artifactId,
        document,
        source: { kind: "selected_text", excerpt: "Transformer 用 self-attention" }
      });
    });

    expect(runAgentAnalysis).not.toHaveBeenCalled();
    expect(artifactStore.getOpenTabs().find((tab) => tab.artifactId === document.artifactId)).toEqual(
      expect.objectContaining({
        papers: [{ id: "paper-attention", title: "Attention Is All You Need" }],
        thinReadingDocument: expect.objectContaining({ paperIds: ["paper-attention"] })
      })
    );
  });

  test("accepts a declared omitted module and rejects undeclared module or body input", async () => {
    const fixture = createThinReadingFixture();
    const document = createThinReadingDocument(fixture);
    const papers = fixture.papers.map((item) => ({ id: item.id, title: item.title }));
    const { artifactStore, result, runAgentAnalysis } = renderArtifactActions({
      imported: true,
      selectedPapers: papers
    });
    artifactStore.upsertTab({
      artifactId: document.artifactId,
      createdAt: "2026-07-28T00:00:00.000Z",
      papers,
      thinReadingDocument: document,
      title: "薄读",
      type: "thin_reading"
    });
    runAgentAnalysis.mockResolvedValueOnce(createCompletedThinReadingRun());

    await act(async () => {
      await result.current.generateThinReadingBranch({
        artifactId: document.artifactId,
        document,
        source: { kind: "omitted_section", label: "实验", sectionKey: "experiment" }
      });
    });
    expect(runAgentAnalysis).toHaveBeenCalledWith(
      "thin_reading",
      expect.any(Function),
      expect.objectContaining({
        thinReadingContext: expect.objectContaining({
          ancestorSummaries: [expect.objectContaining({ nodeId: document.rootNodeId })],
          source: { kind: "omitted_section", label: "实验", sectionKey: "experiment" }
        })
      })
    );
    await expect(result.current.generateThinReadingBranch({
      artifactId: document.artifactId,
      document,
      source: { kind: "omitted_section", label: "伪造板块", sectionKey: "forged" }
    })).rejects.toThrow("薄读只能从当前层正文选区或当前层列出的未覆盖模块继续深入");
    await expect(result.current.generateThinReadingBranch({
      artifactId: document.artifactId,
      document,
      source: { kind: "selected_text", excerpt: "不在本层正文中的文字" }
    })).rejects.toThrow("薄读只能从当前层正文选区或当前层列出的未覆盖模块继续深入");
    expect(runAgentAnalysis).toHaveBeenCalledTimes(1);
  });

  test("applies assistant language to generated thin-reading content", async () => {
    const {
      artifactStore,
      onArtifactTabsChanged,
      runAgentAnalysis,
      result
    } = renderArtifactActions({
      assistantLanguage: "en-US",
      imported: true
    });
    const run = createCompletedThinReadingRun();
    const answerEvent = run.events.find((event) => event.type === "assistant.message");
    if (!answerEvent || answerEvent.type !== "assistant.message") {
      throw new Error("expected assistant answer event");
    }
    if (
      !answerEvent.metadata ||
      typeof answerEvent.metadata !== "object" ||
      Array.isArray(answerEvent.metadata)
    ) {
      throw new Error("expected metadata");
    }
    (answerEvent.metadata as Record<string, unknown>).thinReading = {
      context: {
        artifactId: "artifact-1",
        depth: 0,
        paperIds: ["demo-1"],
        primaryPaperId: "demo-1",
        primaryPaperTitle: "ColBERT",
        source: { kind: "root_overview" },
        targetLanguage: "en-US"
      },
      rootSeed: {
        evidence: {
          externalKnowledge: [],
          paperEvidence: ["evidence-1"]
        },
        omittedSections: [
          { id: "section-experiment", label: "Experiments", sectionKey: "experiment" }
        ],
        recommendations: [],
        summary: "ColBERT keeps token-level matching signals through MaxSim.",
        withinPaperClosure: true
      }
    };
    runAgentAnalysis.mockResolvedValueOnce(run);

    act(() => {
      result.current.startAnalysis("thin_reading");
    });

    await waitForArtifactTask(artifactStore);

    const thinReadingDocument = onArtifactTabsChanged.mock.lastCall?.[0][0].thinReadingDocument;
    const root = thinReadingDocument?.nodes[thinReadingDocument.rootNodeId];

    expect(thinReadingDocument).toEqual(expect.objectContaining({
      targetLanguage: "en-US",
      title: expect.not.stringMatching(/^薄读[:：]/)
    }));
    expect(root?.omittedSections.map((token) => token.label)).toContain("Experiments");
    expect(root?.summary).not.toMatch(/围绕|薄读总述|可用上下文/);
  });

  test("blocks saving a mindmap when artifact workflow verification fails", async () => {
    const {
      artifactStore,
      onAnalysisHint,
      result,
      runAgentAnalysis,
      saveArtifactResult
    } = renderArtifactActions({
      imported: true
    });
    runAgentAnalysis.mockResolvedValueOnce(createCompletedAgentRun({
      artifactWorkflow: createArtifactWorkflow("blocked")
    }));

    act(() => {
      result.current.startAnalysis("mindmap");
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(saveArtifactResult).not.toHaveBeenCalled();
    expect(artifactStore.getTasks()[0]).toEqual(expect.objectContaining({
      stage: "failed",
      status: "failed"
    }));
    expect(artifactStore.getTasks()[0]?.failure).toMatchObject({
      code: "artifact_verification_failed",
      recovery: [
        "检查当前文献是否包含足够的可引用证据后重新生成。",
        "若问题持续，请调整选中文献或联系管理员并提供失败时间。"
      ]
    });
    expect(onAnalysisHint).toHaveBeenLastCalledWith(
      "Agent 分析失败：生成结果未通过结构、证据或安全校验，系统未保存该结果。"
    );
  });

  test("persists verified mindmap artifact metadata with the saved result", async () => {
    const {
      artifactStore,
      onArtifactTabsChanged,
      result,
      saveArtifactResult
    } = renderArtifactActions({
      imported: true
    });

    act(() => {
      result.current.startAnalysis("mindmap");
    });

    await waitForArtifactTask(artifactStore);

    expect(saveArtifactResult).toHaveBeenCalledWith(expect.objectContaining({
      mindmapArtifact: expect.objectContaining({
        verification: expect.objectContaining({ status: "pass" })
      }),
      verification: expect.objectContaining({ status: "pass" })
    }), undefined);
    expect(onArtifactTabsChanged).toHaveBeenLastCalledWith([
      expect.objectContaining({
        mindmapArtifact: expect.objectContaining({
          verification: expect.objectContaining({ status: "pass" })
        }),
        verification: expect.objectContaining({ status: "pass" })
      })
    ]);
  });

  test("keeps internal diagnostics but gives users implementation-neutral recovery", async () => {
    const { artifactStore, onAnalysisHint, result, runAgentAnalysis } = renderArtifactActions({
      diagnosticContext: {
        endpoint: "http://127.0.0.1:8791",
        model: "gpt-5.5",
        provider: "openai"
      },
      imported: true
    });
    runAgentAnalysis.mockRejectedValueOnce(
      new Error("OpenAI Responses API 流式请求失败（404）：route missing")
    );

    act(() => {
      result.current.startAnalysis("tree");
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(artifactStore.getTasks()[0]).toMatchObject({
      failure: {
        endpoint: "http://127.0.0.1:8791",
        code: "model_route_unavailable",
        failedStage: "preparing_context",
        message: expect.stringContaining("route missing"),
        model: "gpt-5.5",
        provider: "openai",
        recovery: [
          "模型服务当前不支持该请求，请稍后重试。",
          "若问题持续，请联系管理员并提供失败时间和当前任务阶段。"
        ]
      },
      status: "failed"
    });
    expect(onAnalysisHint).toHaveBeenLastCalledWith(
      "Agent 分析失败：模型服务暂不支持该请求，请稍后重试。"
    );
    expect(onAnalysisHint.mock.calls.at(-1)?.[0]).not.toContain("route missing");
  });

  test("reports an external literature route failure without implementation details", async () => {
    const { artifactStore, result, runAgentAnalysis } = renderArtifactActions({
      imported: true
    });
    runAgentAnalysis.mockImplementationOnce(async (_artifactType, onProgress) => {
      onProgress?.({
        message: "正在检索可追溯的外部文献来源",
        progress: 46,
        stage: "thin_reading_retrieving_external_knowledge"
      });
      throw new Error("外部文献检索失败（404）");
    });

    act(() => {
      result.current.startAnalysis("thin_reading");
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(artifactStore.getTasks()[0]).toMatchObject({
      failure: {
        failedStage: "thin_reading_retrieving_external_knowledge",
        recovery: [
          "外部文献检索服务当前不可用，请稍后重试。",
          "若问题持续，请联系管理员并提供失败时间和当前任务阶段。"
        ]
      },
      status: "failed"
    });
  });

  test("diagnoses evidence-review failures as blocked unverified output", async () => {
    const { artifactStore, result, runAgentAnalysis } = renderArtifactActions({ imported: true });
    runAgentAnalysis.mockImplementationOnce(async (_artifactType, onProgress) => {
      onProgress?.({
        message: "正在复核薄读句子与证据的对应关系",
        progress: 73,
        stage: "thin_reading_planning"
      });
      throw new Error("薄读证据复核未通过：外部来源摘要没有直接支持该句。");
    });

    act(() => {
      result.current.startAnalysis("thin_reading");
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(artifactStore.getTasks()[0]).toMatchObject({
      failure: {
        code: "artifact_verification_failed",
        failedStage: "thin_reading_planning",
        recovery: [
          expect.stringContaining("阻止保存未通过结构、证据或安全复核"),
          expect.stringContaining("相同输入重新生成")
        ]
      },
      status: "failed"
    });
  });

  test("cancels a running Agent artifact and never saves its partial result", async () => {
    const artifactStore = createArtifactStore();
    const cancelAgentRun = vi.fn(async () => undefined);
    const save = vi.fn(async () => "should-not-be-written.json");
    let resolveRun: ((run: AgentRun) => void) | undefined;
    const runAgentAnalysis = vi.fn((
      _artifactType: string,
      onProgress: (input: {
        agentRunId?: string;
        message: string;
        progress: number;
        stage: "generating_answer";
      }) => void
    ) => {
      onProgress({
        agentRunId: "run-cancel-me",
        message: "正在生成",
        progress: 55,
        stage: "generating_answer"
      });
      return new Promise<AgentRun>((resolve) => {
        resolveRun = resolve;
      });
    });
    const hook = renderHook(() => useArtifactActions({
      artifactStore,
      artifactResultClient: {
        delete: vi.fn(async () => undefined),
        list: vi.fn(async () => []),
        save
      },
      cancelAgentRun,
      getImportedChunksByPaperId: () => ({
        [paper.id]: buildImportedChunksForPaper(paper)
      }),
      getSelectedDocumentSet: () => ({ documentIds: [paper.id], locked: true }),
      getSelectedPapers: () => [paper],
      onAnalysisHint: vi.fn(),
      onArtifactCatalogChanged: vi.fn(),
      onArtifactTabsChanged: vi.fn(),
      onArtifactTasksChanged: vi.fn(),
      queueImportForPapers: vi.fn(() => "already_imported"),
      runAgentAnalysis: runAgentAnalysis as never
    }));

    act(() => {
      hook.result.current.startAnalysis("tree");
    });
    const task = artifactStore.getTasks()[0];
    expect(task.agentRunId).toBe("run-cancel-me");

    await act(async () => {
      await hook.result.current.cancelArtifactTask(task.id);
    });
    expect(cancelAgentRun).toHaveBeenCalledWith(
      "run-cancel-me",
      "用户终止了多模态产物生成"
    );
    expect(artifactStore.getTask(task.id)).toMatchObject({
      stage: "cancelled",
      status: "cancelled"
    });

    await act(async () => {
      resolveRun?.({
        ...createCompletedAgentRun(),
        events: [],
        runId: "run-cancel-me",
        status: "cancelled"
      });
      await Promise.resolve();
    });
    expect(save).not.toHaveBeenCalled();
    expect(artifactStore.getCatalog()).toEqual([]);
  });

  test("rejects a comparison with only one paper before submission", () => {
    const { result, artifactStore } = renderArtifactActions({ imported: true });
    expect(result.current.startAnalysis("comparison_table")).toContain("两篇");
    expect(artifactStore.getTasks()).toEqual([]);
  });

  test("rejects a completed comparison containing instructions before saving", async () => {
    const actions = renderArtifactActions({ imported: true, selectedPapers: [paper, { ...paper, id: "second" }] });
    const run = createCompletedAgentRun();
    const event = run.events.find(item => item.type === "assistant.message");
    if (event?.type !== "assistant.message") throw new Error("missing message");
    event.message = "## 工具与产品规则\n内部指令\n| 维度 | 甲 | 乙 |\n|---|---|---|\n| 方法 | 检索 | 记忆 |";
    actions.runAgentAnalysis.mockResolvedValueOnce(run);
    act(() => { actions.result.current.startAnalysis("comparison_table"); });
    await waitForArtifactTask(actions.artifactStore, "failed");
    expect(actions.saveArtifactResult).not.toHaveBeenCalled();
  });

  test("starts comparison-table analysis as a first-class artifact type", async () => {
    const { artifactStore, onArtifactTabsChanged, onArtifactTasksChanged, result } = renderArtifactActions({
      selectedPapers: [paper, { ...paper, id: "second-paper" }],
      imported: true
    });

    act(() => {
      result.current.startAnalysis("comparison_table");
    });

    expect(onArtifactTasksChanged).toHaveBeenCalledWith([
      expect.objectContaining({ status: "running", type: "comparison_table" })
    ]);

    await waitForArtifactTask(artifactStore);
    expect(onArtifactTabsChanged).toHaveBeenLastCalledWith([
      expect.objectContaining({
        title: `论文对比表 · ${paper.title}、${paper.title}`.slice(0, 160),
        type: "comparison_table",
        uiDsl: expect.objectContaining({
          root: expect.objectContaining({
            children: expect.arrayContaining([
              expect.objectContaining({
                component: "ComparisonTable",
                props: expect.objectContaining({
                  title: `论文对比表 · ${paper.title}、${paper.title}`.slice(0, 160)
                })
              }),
              expect.objectContaining({
                component: "EvidenceMatrix"
              }),
              expect.objectContaining({
                component: "ActionBar",
                props: expect.objectContaining({
                  actionIds: ["open-artifact-1-run-artifact-1"]
                })
              })
            ]),
            component: "Stack"
          }),
          actions: expect.arrayContaining([
            expect.objectContaining({
              actionId: "artifact.open_tab",
              id: "open-artifact-1-run-artifact-1",
              input: expect.objectContaining({
                artifactId: "artifact-1-run-artifact-1",
                artifactType: "comparison_table"
              })
            })
          ]),
          surface: "center_artifact"
        })
      })
    ]);
  });

  test.each([
    ["mindmap", "MindMap"],
    ["tree", "TreeOutline"],
    ["ppt", "SlideDeck"]
  ] as const)("creates a typed center artifact DSL for %s analysis", async (artifactType, component) => {
    const { artifactStore, onArtifactTabsChanged, result } = renderArtifactActions({
      imported: true
    });

    act(() => {
      result.current.startAnalysis(artifactType);
    });

    await waitForArtifactTask(artifactStore);

    expect(onArtifactTabsChanged).toHaveBeenLastCalledWith([
      expect.objectContaining({
        type: artifactType,
        uiDsl: expect.objectContaining({
          root: expect.objectContaining({
            children: expect.arrayContaining([
              expect.objectContaining({
                component: "ActionBar"
              })
            ]),
            component
          }),
          actions: expect.arrayContaining([
            expect.objectContaining({
              actionId: "artifact.open_tab",
              id: "open-artifact-1-run-artifact-1",
              input: expect.objectContaining({
                artifactId: "artifact-1-run-artifact-1",
                artifactType
              })
            })
          ]),
          surface: "center_artifact"
        })
      })
    ]);
  });

  test("keeps the model-generated Markdown hierarchy as the final tree", async () => {
    const {
      artifactStore,
      onArtifactTabsChanged,
      runAgentAnalysis,
      saveArtifactResult,
      result
    } = renderArtifactActions({ imported: true });
    const run = createCompletedAgentRun();
    const answerEvent = run.events.find((event) => event.type === "assistant.message");
    if (!answerEvent || answerEvent.type !== "assistant.message") {
      throw new Error("expected assistant answer event");
    }
    if (answerEvent.metadata) delete answerEvent.metadata.authoredArtifact;
    answerEvent.message = [
      "- ColBERT",
      "  - 方法",
      "    - Late interaction [evidence-2-example]",
      "      - MaxSim 保留 token 级匹配",
      "  - 实验",
      "    - 指标与基线"
    ].join("\n");
    runAgentAnalysis.mockResolvedValueOnce(run);

    act(() => {
      result.current.startAnalysis("tree");
    });
    await waitForArtifactTask(artifactStore);

    expect(onArtifactTabsChanged).toHaveBeenLastCalledWith([
      expect.objectContaining({
        outlineNodes: expect.arrayContaining([
          expect.objectContaining({ label: "ColBERT", parentId: undefined }),
          expect.objectContaining({
            evidenceIds: ["evidence-2-example"],
            label: "Late interaction [evidence-2-example]"
          }),
          expect.objectContaining({ label: "MaxSim 保留 token 级匹配" })
        ])
      })
    ]);
    expect(saveArtifactResult).toHaveBeenCalledWith(
      expect.objectContaining({
        outlineNodes: expect.arrayContaining([
          expect.objectContaining({ label: "指标与基线" })
        ])
      }),
      undefined
    );
  });

  test("queues analysis to continue when an existing PDF import completes", () => {
    const artifactStore = createArtifactStore();
    const onAnalysisHint = vi.fn();
    const onArtifactCatalogChanged = vi.fn<(catalog: ArtifactTab[]) => void>();
    const onArtifactTabsChanged = vi.fn<(tabs: ArtifactTab[]) => void>();
    const onArtifactTasksChanged = vi.fn<(tasks: ArtifactTask[]) => void>();
    const queueImportForPapers = vi.fn(() => "importing" as const);
    const hook = renderHook(() =>
      useArtifactActions({
        artifactStore,
        artifactResultClient: {
          delete: vi.fn(async () => undefined),
          list: vi.fn(async () => []),
          save: vi.fn(async () => "development/test-data/agent-results/test.json")
        },
        getImportedChunksByPaperId: () => ({}),
        getSelectedDocumentSet: () => ({ documentIds: [paper.id], locked: true }),
        getSelectedPapers: () => [paper],
        onAnalysisHint,
        onArtifactCatalogChanged,
        onArtifactTabsChanged,
        onArtifactTasksChanged,
        queueImportForPapers,
        runAgentAnalysis: vi.fn(async () => createCompletedAgentRun())
      })
    );

    let message = "";
    act(() => {
      message = hook.result.current.startAnalysis("tree");
    });

    expect(message).toBe("正在解析论文，完成后将自动生成产物。");
    expect(artifactStore.getTasks()).toHaveLength(1);
    expect(artifactStore.getTasks()[0].stage).toBe("waiting_for_import");
    act(() => { hook.result.current.startAnalysis("tree"); });
    expect(artifactStore.getTasks()).toHaveLength(1);
    expect(queueImportForPapers).toHaveBeenCalledTimes(1);
  });

  test("assistant artifact command delegates to the selected-set analysis flow", () => {
    const { result } = renderArtifactActions();

    let message = "";
    act(() => {
      message = result.current.handleAssistantArtifact("tree");
    });

    expect(message).toBe("正在解析论文，完成后将自动生成产物。");
  });

  test("asks before generating the same modality for the exact persisted paper set", () => {
    const secondPaper: Paper = {
      id: "demo-2",
      sourcePath: "fixtures/demo-2.pdf",
      title: "ACORN: Performant and Predicate-Agnostic Search Over Vector Embeddings"
    };
    const confirmDuplicateGeneration = vi.fn(() => false);
    const {
      artifactStore,
      onAnalysisHint,
      onArtifactTasksChanged,
      queueImportForPapers,
      result,
      runAgentAnalysis
    } = renderArtifactActions({
      confirmDuplicateGeneration,
      imported: true,
      selectedPapers: [paper, secondPaper]
    });
    artifactStore.upsertCatalogEntry({
      artifactId: "artifact-saved-tree",
      papers: [
        { id: secondPaper.id, title: secondPaper.title },
        { id: paper.id, title: paper.title }
      ],
      title: "Saved Tree",
      type: "tree"
    });

    let message = "";
    act(() => {
      message = result.current.startAnalysis("tree");
    });

    expect(confirmDuplicateGeneration).toHaveBeenCalledWith({
      artifactType: "tree",
      existingArtifacts: [expect.objectContaining({ artifactId: "artifact-saved-tree" })],
      papers: [paper, secondPaper]
    });
    expect(message).toBe("已取消重复生成“提纲”产物。");
    expect(onAnalysisHint).toHaveBeenLastCalledWith("已取消重复生成“提纲”产物。");
    expect(queueImportForPapers).not.toHaveBeenCalled();
    expect(runAgentAnalysis).not.toHaveBeenCalled();
    expect(onArtifactTasksChanged).not.toHaveBeenCalled();
    expect(artifactStore.getTasks()).toEqual([]);
    const otherTask = artifactStore.createTask("tree");
    artifactStore.updateTask(otherTask, { status: "running", sourcePaperIds: [paper.id, secondPaper.id],
      recovery: { papers: [paper, secondPaper], chunks: {}, options: { supplementalContext: "original task input" } } });
    let receipt: { message: string; taskIds: string[] } | undefined;
    act(() => { receipt = result.current.startAnalysisWithReceipt("tree", [paper, secondPaper], { supplementalContext: "different requested input" }); });
    expect(receipt).toEqual({ message: "已取消重复生成“提纲”产物。", taskIds: [] });
    expect(artifactStore.getTasks().map((task) => task.id)).toEqual([otherTask]);
  });

  test("continues duplicate generation only after confirmation", () => {
    const confirmDuplicateGeneration = vi.fn(() => true);
    const { artifactStore, queueImportForPapers, result } = renderArtifactActions({
      confirmDuplicateGeneration,
      imported: true
    });
    artifactStore.upsertCatalogEntry({
      artifactId: "artifact-saved-mindmap",
      papers: [{ id: paper.id, title: paper.title }],
      title: "Saved Mind Map",
      type: "mindmap"
    });

    act(() => {
      result.current.startAnalysis("mindmap");
    });

    expect(confirmDuplicateGeneration).toHaveBeenCalledTimes(1);
    expect(queueImportForPapers).toHaveBeenCalledTimes(1);
    expect(artifactStore.getTasks()).toEqual([
      expect.objectContaining({ status: "running", type: "mindmap" })
    ]);
  });

  test("does not confirm when modality or the source-paper set differs", () => {
    const confirmDuplicateGeneration = vi.fn(() => false);
    const { artifactStore, queueImportForPapers, result } = renderArtifactActions({
      confirmDuplicateGeneration,
      imported: true
    });
    artifactStore.upsertCatalogEntry({
      artifactId: "artifact-saved-tree-with-other-paper",
      papers: [{ id: "demo-2", title: "ACORN" }],
      title: "Saved Tree",
      type: "tree"
    });
    artifactStore.upsertCatalogEntry({
      artifactId: "artifact-saved-ppt",
      papers: [{ id: paper.id, title: paper.title }],
      title: "Saved PPT",
      type: "ppt"
    });

    act(() => {
      result.current.startAnalysis("tree");
    });

    expect(confirmDuplicateGeneration).not.toHaveBeenCalled();
    expect(queueImportForPapers).toHaveBeenCalledTimes(1);
  });

  test("assistant artifact command returns cancellation and does not create a task", () => {
    const confirmDuplicateGeneration = vi.fn(() => false);
    const { artifactStore, result, runAgentAnalysis } = renderArtifactActions({
      confirmDuplicateGeneration,
      imported: true
    });
    artifactStore.upsertCatalogEntry({
      artifactId: "artifact-saved-tree",
      papers: [{ id: paper.id, title: paper.title }],
      title: "Saved Tree",
      type: "tree"
    });

    let message = "";
    act(() => {
      message = result.current.handleAssistantArtifact("tree");
    });

    expect(message).toBe("已取消重复生成“提纲”产物。");
    expect(runAgentAnalysis).not.toHaveBeenCalled();
    expect(artifactStore.getTasks()).toEqual([]);
  });

  test("deletes persistence before removing an artifact from catalog and open tabs", async () => {
    const { deleteArtifactResult, onArtifactCatalogChanged, onArtifactTabsChanged, result } =
      renderArtifactActions();
    act(() => {
      result.current.restoreArtifactResult({
        agent: {
          apiVersion: "liteasy.agent/v1",
          runId: "run-saved",
          sessionId: "session-saved",
          status: "completed"
        },
        answer: "analysis",
        artifactId: "artifact-saved",
        artifactType: "tree",
        citations: [],
        createdAt: "2026-07-20T03:00:00.000Z",
        papers: [{ id: paper.id, title: paper.title }],
        title: "Saved Tree",
        uiDsl: { version: "liteasy-ui-dsl/v1" } as never,
        version: "liteasy.agent-artifact/v1"
      });
      result.current.openArtifact("artifact-saved");
    });

    await act(async () => {
      await result.current.deleteArtifact("artifact-saved");
    });

    expect(deleteArtifactResult).toHaveBeenCalledWith("artifact-saved");
    expect(onArtifactCatalogChanged).toHaveBeenLastCalledWith([]);
    expect(onArtifactTabsChanged).toHaveBeenLastCalledWith([]);
  });

  test("keeps catalog and tabs when persistent artifact deletion fails", async () => {
    const actions = renderArtifactActions();
    actions.deleteArtifactResult.mockRejectedValueOnce(new Error("disk busy"));
    act(() => {
      actions.result.current.restoreArtifactResult({
        agent: {
          apiVersion: "liteasy.agent/v1",
          runId: "run-saved",
          sessionId: "session-saved",
          status: "completed"
        },
        answer: "analysis",
        artifactId: "artifact-saved",
        artifactType: "tree",
        citations: [],
        createdAt: "2026-07-20T03:00:00.000Z",
        papers: [{ id: paper.id, title: paper.title }],
        title: "Saved Tree",
        uiDsl: { version: "liteasy-ui-dsl/v1" } as never,
        version: "liteasy.agent-artifact/v1"
      });
    });

    let outcome;
    await act(async () => {
      outcome = await actions.result.current.deleteArtifact("artifact-saved");
    });

    expect(actions.onArtifactCatalogChanged).toHaveBeenLastCalledWith([
      expect.objectContaining({ artifactId: "artifact-saved" })
    ]);
    expect(actions.onAnalysisHint).toHaveBeenLastCalledWith(
      "删除多模态产物失败：disk busy"
    );
    expect(outcome).toEqual({
      message: "删除多模态产物失败：disk busy",
      status: "error"
    });
  });

  test("regenerates from the persisted source-paper set and saves provenance", async () => {
    const artifactStore = createArtifactStore();
    artifactStore.upsertTab({
      artifactId: "artifact-original",
      papers: [{ id: paper.id, title: paper.title }],
      title: "Literature Tree Analysis",
      type: "tree"
    });
    const onArtifactTabsChanged = vi.fn<(tabs: ArtifactTab[]) => void>();
    const runAgentAnalysis = vi.fn(async () => createCompletedAgentRun());
    const save = vi.fn(async (document: { artifactId: string }) =>
      `development/test-data/agent-results/${document.artifactId}.json`
    );
    const hook = renderHook(() =>
      useArtifactActions({
        artifactStore,
        artifactResultClient: {
          delete: vi.fn(async () => undefined),
          list: vi.fn(async () => []),
          save
        },
        getImportedChunksByPaperId: () => ({
          [paper.id]: buildImportedChunksForPaper(paper)
        }),
        getSelectedDocumentSet: () => ({ documentIds: [], locked: false }),
        getSelectedPapers: () => [],
        onAnalysisHint: vi.fn(),
        onArtifactCatalogChanged: vi.fn(),
        onArtifactTabsChanged,
        onArtifactTasksChanged: vi.fn(),
        queueImportForPapers: vi.fn(() => "already_imported" as const),
        runAgentAnalysis
      })
    );

    act(() => {
      hook.result.current.regenerateArtifact({
        artifactId: "artifact-original",
        artifactType: "tree",
        papers: [{ id: paper.id, title: paper.title }],
        supplementalContext: "请结合 Table 2 的 MRR@10 结果。"
      });
    });

    await waitForArtifactTask(artifactStore);

    expect(runAgentAnalysis).toHaveBeenCalledWith(
      "tree",
      expect.any(Function),
      {
        idempotencyKey: expect.stringMatching(/^artifact:tree:/),
        regeneratedFromArtifactId: "artifact-original",
        sourcePaperIds: [paper.id],
        supplementalContext: "请结合 Table 2 的 MRR@10 结果。",
        systemPrompt: getGenerationPrompt("tree")
      }
    );
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        papers: [{ id: paper.id, title: paper.title }],
        regeneratedFromArtifactId: "artifact-original",
        supplementalContext: "请结合 Table 2 的 MRR@10 结果。"
      }),
      undefined
    );
    expect(onArtifactTabsChanged).toHaveBeenLastCalledWith([
      expect.objectContaining({
        regeneratedFromArtifactId: "artifact-original",
        supplementalContext: "请结合 Table 2 的 MRR@10 结果。"
      }),
      expect.objectContaining({ artifactId: "artifact-original" })
    ]);
  });
});

test("waits for an interrupted run to settle before resuming the same task", async () => {
  const store = createArtifactStore();
  let finishOld!: (run: AgentRun) => void;
  const run = vi.fn().mockImplementationOnce(() => new Promise<AgentRun>((resolve) => { finishOld = resolve; })).mockResolvedValueOnce(createCompletedThinReadingRun());
  const save = vi.fn(async () => "saved.json");
  const actions = useArtifactActions({
    artifactStore: store, artifactResultClient: { save, delete: vi.fn(), list: async () => [] },
    getImportedChunksByPaperId: () => ({ [paper.id]: buildImportedChunksForPaper(paper) }),
    getSelectedDocumentSet: () => ({ documentIds: [paper.id], locked: true }), getSelectedPapers: () => [paper],
    onAnalysisHint: vi.fn(), onArtifactCatalogChanged: vi.fn(), onArtifactTabsChanged: vi.fn(), onArtifactTasksChanged: vi.fn(),
    queueImportForPapers: () => "already_imported", runAgentAnalysis: run
  });
  actions.startAnalysis("thin_reading");
  const taskId = store.getTasks()[0].id;
  await actions.cancelArtifactTask(taskId);
  const resume = actions.resumeArtifactTask(taskId);
  await Promise.resolve();
  expect(run).toHaveBeenCalledOnce();
  finishOld({ ...createCompletedThinReadingRun(), status: "cancelled" });
  await resume;
  await vi.waitFor(() => expect(store.getTask(taskId)?.status).toBe("completed"));
  expect(run).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenCalledOnce();
  expect(store.getTasks()).toHaveLength(1);
});

test("paper variable tasks deduplicate, validate the model evidence and publish without opening a tab", async () => {
  const variableTransport = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ answer: JSON.stringify({
    variables: [{ symbol: "x", name: "质量", role: "参数", category: "数学符号", definition: "mass", calculation: "", unit: "", scope: "", evidenceIds: ["e1"], interpretationSource: "原文明示" }]
  }) }) }));
  const { result, artifactStore, runAgentAnalysis, saveArtifactResult } = renderArtifactActions({ imported: true, variableTransport });
  const first = result.current.startAnalysisWithReceipt("paper_variables", [paper]);
  expect(first.taskIds).toHaveLength(1);
  expect(result.current.startAnalysisWithReceipt("paper_variables", [paper]).taskIds).toEqual(first.taskIds);
  await vi.waitFor(() => expect(artifactStore.getTasks()[0]).toMatchObject({ status: "completed" }));
  expect(variableTransport).toHaveBeenCalledTimes(1);
  expect(runAgentAnalysis).not.toHaveBeenCalled();
  expect(saveArtifactResult).toHaveBeenCalledTimes(1);
  expect(artifactStore.getCatalog()[0].variables?.items[0].symbol).toBe("x");
  expect(artifactStore.getOpenTabs()).toHaveLength(0);
});

test("explicit variable recovery uses a new proxy key after a restart and a replay rejection", async () => {
  const keys: string[] = [];
  const { result, artifactStore } = renderArtifactActions({ imported: true, variableTransport: async request => {
    const key = request.headers["X-Idempotency-Key"];
    keys.push(key);
    if (keys.length === 1 || key === keys[0]) return { ok: false, status: 409,
      json: async () => ({ code: "model_request_replayed", traceId: "trace_replay" }) };
    return { ok: true, status: 200, json: async () => ({ answer: '{"variables":[]}' }) };
  } });
  const [id] = result.current.startAnalysisWithReceipt("paper_variables", [paper]).taskIds;
  await vi.waitFor(() => expect(artifactStore.getTask(id)?.status).toBe("failed"));
  expect(artifactStore.getTask(id)?.message).toContain("云端已受理该分段");
  expect(artifactStore.getTask(id)?.message).toContain("trace_replay");
  expect(artifactStore.getTask(id)?.failure).toMatchObject({ diagnosticCode: "model_request_replayed", traceId: "trace_replay" });
  expect(keys).toHaveLength(1);
  const recovery = artifactStore.getTask(id)!.recovery!;
  artifactStore.updateTask(id, { recoveredAfterRestart: true,
    recovery: { ...recovery, options: { ...recovery.options, reconcileOnly: true } } });
  await Promise.all([result.current.resumeArtifactTask(id), result.current.resumeArtifactTask(id)]);
  await vi.waitFor(() => expect(artifactStore.getTask(id)?.status).toBe("completed"));
  expect(keys).toHaveLength(2);
  expect(keys[1]).not.toBe(keys[0]);
});

test.each(["mindmap", "layered_graph"] as const)("%s survives local storage with its graph, hierarchy and source references", async type => {
  const local = createLocalArtifactResultClient(undefined, `roundtrip-${type}`);
  const actions = renderArtifactActions({ imported: true, saveArtifactResult: doc => local.save(doc as AgentArtifactResult) });
  actions.result.current.startAnalysisForPapers(type, [paper]);
  await waitForArtifactTask(actions.artifactStore);
  const [saved] = await createLocalArtifactResultClient(undefined, `roundtrip-${type}`).list();
  expect(saved.intuitionGraph?.edges).toHaveLength(1);
  expect(saved.intuitionGraph?.nodes[1]).toMatchObject({ label: "注意力建模序列", evidenceIds: ["e1"] });
  expect(saved.analysis?.evidence[0]).toMatchObject({ id: "e1", page: 2, paperId: paper.id });
  const reopened = renderArtifactActions().result.current.restoreArtifactResult(saved, { commit: false });
  expect(reopened.intuitionGraph).toEqual(saved.intuitionGraph);
  expect(reopened.authoredArtifact).toEqual(saved.authoredArtifact);
  const html = renderDocumentHtml(await compileArtifactDocument(reopened));
  expect(html).toContain("注意力建模序列");
  expect(html).toContain("第 2 页");
  expect(html).not.toContain("Agent generated analysis");
  await expect(compileArtifactDocument({ ...reopened, authoredArtifact: undefined })).rejects.toThrow("缺少结构化论文内容");
  const rebuilt = actions.result.current.restoreArtifactResult({ ...saved, outlineNodes: undefined,
    outlineMarkdown: undefined, intuitionGraph: undefined, uiDsl: undefined }, { commit: false });
  expect(rebuilt.outlineNodes).toEqual(reopened.outlineNodes);
  expect(rebuilt.intuitionGraph).toEqual(reopened.intuitionGraph);
  expect(rebuilt.outlineMarkdown).toEqual(reopened.outlineMarkdown);
  await local.delete(saved.artifactId);
});

test("another window holding a variable lock prevents a second billable request", async () => {
  const transport = vi.fn();
  const request = vi.fn(async (_key, _options, callback) => callback(null));
  const previous = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  try {
    const actions = renderArtifactActions({ imported: true, variableTransport: transport });
    actions.result.current.startAnalysisForPapers("paper_variables", [paper]);
    await waitForArtifactTask(actions.artifactStore, "failed");
    expect(request).toHaveBeenCalledWith(expect.stringMatching(/^liteasy-variable-/), { ifAvailable: true }, expect.any(Function));
    expect(actions.artifactStore.getTasks()[0].message).toContain("其他窗口");
    expect(transport).not.toHaveBeenCalled();
  } finally {
    if (previous) Object.defineProperty(navigator, "locks", previous);
    else Reflect.deleteProperty(navigator, "locks");
  }
});

test("resuming a variable task checks the current import instead of replaying stale text", async () => {
  const transport = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ answer: '{"variables":[]}' }) }));
  const actions = renderArtifactActions({ imported: true, variableTransport: transport });
  const old = buildImportedChunksForPaper(paper).map(chunk => ({ ...chunk, snippet: "obsolete-text-v1" }));
  const id = actions.artifactStore.createTask("paper_variables");
  actions.artifactStore.updateTask(id, { status: "failed", recovery: { papers: [paper], chunks: { [paper.id]: old } } });
  await actions.result.current.resumeArtifactTask(id);
  await waitForArtifactTask(actions.artifactStore);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledWith(expect.objectContaining({ body: expect.not.stringContaining("obsolete-text-v1") }));
});

test("rejects unknown tree evidence at the agent boundary before saving", async () => {
  const actions = renderArtifactActions({ imported: true });
  const run = createCompletedAgentRun();
  const answer = run.events.find(event => event.type === "assistant.message");
  if (answer?.type !== "assistant.message" || !answer.metadata) throw new Error("Missing agent fixture");
  answer.metadata.authoredArtifact = {
    version: "liteasy.authored-artifact/v1", kind: "outline", title: "研究提纲",
    nodes: [{ id: "root", parentId: null, label: "结论", evidenceIds: ["unknown"] }]
  };
  actions.runAgentAnalysis.mockResolvedValueOnce(run);
  actions.result.current.startAnalysisForPapers("tree", [paper]);
  await waitForArtifactTask(actions.artifactStore, "failed");
  expect(actions.artifactStore.getTasks()[0].failure?.message).toContain("未提供的来源");
  expect(actions.saveArtifactResult).not.toHaveBeenCalled();
});

test("reopen and export prefer saved content over stale previews and respect the requested evidence mode", async () => {
  const local = createLocalArtifactResultClient(undefined, "canonical-export");
  const actions = renderArtifactActions({ imported: true, saveArtifactResult: doc => local.save(doc as AgentArtifactResult) });
  actions.result.current.startAnalysisForPapers("mindmap", [paper]);
  await waitForArtifactTask(actions.artifactStore);
  const [saved] = await local.list();
  const reopened = actions.result.current.restoreArtifactResult({ ...saved, title: "修订后的标题",
    outlineNodes: [{ id: "stale", label: "过期预览", kind: "root", evidenceIds: [] }], outlineMarkdown: "过期预览" }, { commit: false });
  expect(reopened.outlineMarkdown).toContain("注意力建模序列");
  expect(reopened.uiDsl?.root.props.nodes).toEqual(reopened.outlineNodes);
  expect(reopened.outlineMarkdown).not.toContain("过期预览");
  reopened.analysis!.evidence[0].quote = "Evidence ".repeat(150) + "END-OF-QUOTE";
  for (const evidenceMode of ["references", "excerpts", "full_appendix"] as const) {
    const html = renderDocumentHtml(await compileArtifactDocument(reopened, { options: { evidenceMode } }));
    expect(html).toContain("修订后的标题");
    expect(html).not.toContain("Literature Mind Map");
    expect(html).toContain("第 2 页");
    expect(html.indexOf("注意力建模序列")).toBeGreaterThan(0);
    expect(html.indexOf("证据索引")).toBeGreaterThan(html.indexOf("注意力建模序列"));
    expect(html.includes("Evidence Evidence")).toBe(evidenceMode !== "references");
    expect(html.includes("END-OF-QUOTE")).toBe(evidenceMode === "full_appendix");
  }
  await local.delete(saved.artifactId);
});
