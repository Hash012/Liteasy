import { comparisonResult, invalidComparison } from "./comparisonResult";
import { VariableResultView } from "../paper-variables/VariableResultView";
import { artifactTypeLabels } from "./artifactLibraryIndex";
import { DeleteRegular, ArrowSyncRegular } from "@fluentui/react-icons";
import { ResearchDocumentDetails } from "../research-skills/ResearchDocumentDetails";
import { DisclosureSection } from "../../shared/ui/productPrimitives";
import { GenerationPromptEditor } from "../ai-prompts/GenerationPromptEditor";
import { artifactPromptTask } from "../ai-prompts/generationPrompts";
import { Button } from "@fluentui/react-components";
import { AssistantMarkdown } from "../assistant/AssistantMarkdown";
import { PaperAnchorReferences } from "../paper-anchors/PaperAnchorReferences";
import { paperAnchorsForArtifact } from "../paper-anchors/paperAnchorAdapters";
import { paperAnchorOpenRequest } from "../paper-anchors/paperAnchorEntity";
import { useEffect, useMemo, useState } from "react";
import type {
  ArtifactRegenerationRequest,
  ArtifactTab,
  ArtifactTask,
  ArtifactType
} from "./artifact.types";
import { DynamicCanvas, OutlineTree } from "../generative-ui/DynamicCanvas";
import type { UIDslActionRef } from "../generative-ui/generativeUi.types";
import { ObsidianLikeGraphCanvas } from "../layered-reading/ObsidianLikeGraphCanvas";
import { MermaidPreview } from "../mermaid/MermaidPreview";
import { defaultGraphViewState } from "../layered-reading/layeredReading.types";
import { ThinReadingTab } from "../thin-reading/ThinReadingTab";
import type { ThinReadingVisualizationNodeInput } from "../thin-reading/thinReading.types";
import { ThinReadingGenerationStatus } from "../thin-reading/ThinReadingGenerationStatus";
import type {
  ThinReadingBranchSource,
  ThinReadingDocument,
  ThinReadingExternalSource
} from "../thin-reading/thinReading.types";
import type { ThinReadingPaperRelationsTransport } from "../thin-reading/thinReadingPaperRelationsClient";
import type { ForumFeedQuery, ForumPost } from "../forum/forum.types";
import type { MineruFigure } from "../import/import.types";
import type { VisualizationTabData } from "../visualization/visualization.types";
import type { VisualizationArtifactV1 } from "../visualization/visualizationArtifact.types";
import type { MultimodalVisualizationCapability } from "../account/accountCapabilitiesClient";
import type { ThinReadingVisualizationStatus } from "./artifact.types";
import { AgentLiveWorkPanel } from "../agent-work/AgentLiveWorkPanel";
import { ArtifactExportMenu } from "./ArtifactExportMenu";
import { presentArtifactFailure } from "./artifactFailurePresentation";
import { exportArtifactDocument } from "./artifactDocumentExport";
import type {
  ArtifactDocumentFormat,
  ArtifactExportOutcome
} from "./artifactExport.types";

type ArtifactTabsProps = {
  activeArtifactId?: string | null;
  analysisHint: string;
  canStartAnalysis: boolean;
  canOpenTaskDetails?: (taskId: string) => boolean;
  developerDiagnostics?: boolean;
  externalKnowledgeEndpoint?: string;
  paperRelationsTransport?: ThinReadingPaperRelationsTransport;
  intuechoEndpoint?: string;
  intuechoSessionId?: string;
  mineruFiguresByPaperId?: Record<string, MineruFigure[]>;
  onLoadForumFeed?: (query: ForumFeedQuery) => Promise<ForumPost[]>;
  onActivateArtifact?: (artifactId: string) => void;
  onDynamicAction?: (action: UIDslActionRef) => void;
  onDeleteArtifact?: (artifactId: string) => string | void | Promise<string | void>;
  onExportArtifact?: (
    tab: ArtifactTab,
    format: ArtifactDocumentFormat
  ) => Promise<ArtifactExportOutcome>;
  onOpenEvidence?: (request: ArtifactEvidenceOpenRequest) => void;
  onOpenTaskDetails?: (taskId: string) => void;
  onOpenVisualization?: (data: VisualizationTabData) => void;
  onOpenExternalFullText?: (source: ThinReadingExternalSource) => Promise<void>;
  onPromoteExternalPaperToLibrary?: (source: ThinReadingExternalSource) => Promise<void>;
  onSyncThinReadingAnnotations?: (input: { artifactId: string; document: ThinReadingDocument }) => Promise<void>;
  onGenerateThinReadingBranch?: (input: {
    artifactId: string;
    document: ThinReadingDocument;
    source: ThinReadingBranchSource;
  }) => Promise<void>;
  onRegenerateArtifact?: (
    request: ArtifactRegenerationRequest
  ) => string | void | Promise<string | void>;
  onRetryInterruptedThinReadingBranch?: (taskId: string) => Promise<void>;
  onUpdateThinReadingDocument?: (artifactId: string, nextDocument: ThinReadingDocument) => void;
  onToggleThinReadingVisualization?: (enabled: boolean) => void;
  autoVisuals?: { enabled: boolean; toggle(enabled: boolean): void };
  onPlanThinReadingVisualization?: (input: ThinReadingVisualizationNodeInput) => Promise<void>;
  onStartAnalysis: (artifactType: ArtifactType) => void;
  selectedCount: number;
  selectionLocked: boolean;
  tasks: ArtifactTask[];
  tabs: ArtifactTab[];
  thinReadingVisualizationCapability?: MultimodalVisualizationCapability;
  thinReadingVisualizationReadyArtifacts?: readonly VisualizationArtifactV1[];
  thinReadingVisualizationStatuses?: Record<string, ThinReadingVisualizationStatus>;
};

export type ArtifactEvidenceOpenRequest = {
  evidenceId: string;
  page: number;
  pageTextEnd?: number;
  pageTextStart?: number;
  textExtraction?: "embedded" | "mineru" | "ocr";
  paperId: string;
  quote: string;
};

const taskStatusLabels: Record<ArtifactTask["status"], string> = {
  cancelled: "已终止",
  completed: "已完成",
  failed: "失败",
  queued: "准备中",
  running: "分析中"
};

const taskStageLabels: Record<ArtifactTask["stage"], string> = {
  auditing_answer: "核验回答",
  cancelled: "已终止",
  completed: "生成完成",
  failed: "生成失败",
  generating_answer: "流式生成",
  preparing_context: "准备上下文",
  retrieving_evidence: "检索论文证据",
  saving_result: "持久保存",
  structuring_artifact: "构建产物结构",
  thin_reading_generating_branch: "生成薄读下一层",
  thin_reading_generating_root: "生成薄读总述",
  thin_reading_parsing_document: "解析论文文本",
  thin_reading_planning: "规划薄读路径",
  thin_reading_repairing_trace: "修复句级证据映射",
  thin_reading_retrieving_evidence: "检索薄读证据",
  thin_reading_retrieving_external_knowledge: "检索外部文献",
  thin_reading_saving: "保存薄读节点",
  thin_reading_validating: "核验薄读证据",
  waiting_for_import: "等待 PDF 解析"
};

const verificationStatusLabels = {
  fail: "审计未通过",
  pass: "审计通过",
  review: "需复核"
} as const;

function mermaidBlocks(value: string | undefined) {
  if (!value) return [];
  return [...value.matchAll(/```mermaid\s*([\s\S]*?)```/gi)]
    .map((match) => match[1].trim())
    .filter(Boolean);
}

// Persisted artifacts may predate fields added to the reading workflow. Normalize at
// the display boundary so an older result can never crash the entire workbench.
function normalizeThinReadingDocument(document: ThinReadingDocument): ThinReadingDocument {
  return {
    ...document,
    annotationSettings: document.annotationSettings ?? { autoPublic: false },
    annotations: document.annotations ?? [],
    pendingPublicAnnotationIds: document.pendingPublicAnnotationIds ?? []
  };
}

export function ArtifactTabs({
  activeArtifactId,
  analysisHint,
  canStartAnalysis,
  canOpenTaskDetails,
  developerDiagnostics = false,
  externalKnowledgeEndpoint,
  paperRelationsTransport,
  intuechoEndpoint,
  intuechoSessionId,
  mineruFiguresByPaperId,
  onLoadForumFeed,
  onActivateArtifact,
  onDynamicAction,
  onDeleteArtifact,
  onExportArtifact = async (tab, format) => {
    await exportArtifactDocument(tab, format);
    return {
      record: {
        artifactId: tab.artifactId,
        exportedAt: new Date().toISOString(),
        fileName: `${tab.title}.${format === "markdown" ? "md" : format}`,
        format,
        id: `browser-export-${Date.now()}`,
        location: "browser",
        status: "browser_managed",
        title: tab.title
      },
      status: "download_started"
    };
  },
  onGenerateThinReadingBranch,
  onOpenEvidence,
  onOpenTaskDetails,
  onOpenVisualization,
  onOpenExternalFullText,
  onPromoteExternalPaperToLibrary,
  onSyncThinReadingAnnotations,
  onRegenerateArtifact,
  onRetryInterruptedThinReadingBranch,
  onUpdateThinReadingDocument,
  onToggleThinReadingVisualization,
  autoVisuals, onPlanThinReadingVisualization,
  onStartAnalysis,
  selectedCount,
  selectionLocked,
  tasks,
  tabs,
  thinReadingVisualizationCapability,
  thinReadingVisualizationReadyArtifacts = [],
  thinReadingVisualizationStatuses = {}
}: ArtifactTabsProps) {
  const [regenerationOpen, setRegenerationOpen] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState<string>();
  const [supplementalContext, setSupplementalContext] = useState("");
  const [submittingRegeneration, setSubmittingRegeneration] = useState(false);
  const [deletingArtifact, setDeletingArtifact] = useState(false);
  const [graphMode, setGraphMode] = useState(false);
  const [graphView, setGraphView] = useState(defaultGraphViewState);
  const selectedTab = tabs.find((tab) => tab.artifactId === activeArtifactId) ?? tabs[0] ?? null;
  const comparison = useMemo(() => selectedTab?.type === "comparison_table" && selectedTab.answer?.trim()
    ? comparisonResult(selectedTab.answer, selectedTab.papers?.length) : undefined, [selectedTab]);
  const activeTab = comparison !== undefined && selectedTab
    ? { ...selectedTab, answer: comparison ?? invalidComparison } : selectedTab;
  const paperAnchors = useMemo(() => activeTab ? paperAnchorsForArtifact(activeTab) : [], [activeTab]);
  const activePreview = activeTab?.preview;
  const activeTask = activeTab
    ? tasks.find(task => task.artifactId === activeTab.artifactId) ?? null
    : tasks[0] ?? null;
  const activeThinReadingTask = tasks.find((task) => (
    task.type === "thin_reading" && task.artifactId === activeTab?.artifactId &&
    (task.status === "running" || task.status === "queued")
  )) ?? tasks.find((task) => task.type === "thin_reading" && task.artifactId === activeTab?.artifactId);
  const activeVerification = activeTab?.verification ?? activeTab?.mindmapArtifact?.verification;
  const activeMindmapSources = activeTab?.mindmapArtifact?.sources;
  const activeFailure = activeTask?.failure
    ? presentArtifactFailure(activeTask.failure, developerDiagnostics)
    : undefined;

  function openDetailsFor(task: ArtifactTask | undefined | null) {
    return task && onOpenTaskDetails && canOpenTaskDetails?.(task.id)
      ? () => onOpenTaskDetails(task.id)
      : undefined;
  }

  function thinReadingTaskStatus(task: ArtifactTask) {
    return (
      <ThinReadingGenerationStatus
        failureMessage={task.failure
          ? presentArtifactFailure(task.failure, false).message
          : "生成任务未完成，请稍后重试。"}
        onOpenDetails={openDetailsFor(task)}
        status={task.status === "failed" || task.status === "cancelled" ? task.status : "running"}
      />
    );
  }

  useEffect(() => {
    setRegenerationOpen(false);
    setSupplementalContext("");
    setGraphMode(activeTab?.type === "layered_graph");
    setGraphView(defaultGraphViewState);
  }, [activeTab?.artifactId]);

  async function submitRegeneration() {
    if (!activeTab || activeTab.type === "skill_doc" || !onRegenerateArtifact) {
      return;
    }
    const trimmedContext = supplementalContext.trim();
    if (!trimmedContext) {
      return;
    }
    setSubmittingRegeneration(true);
    try {
      await onRegenerateArtifact({
        artifactId: activeTab.artifactId,
        artifactType: activeTab.type,
        papers: activeTab.papers ?? [],
        supplementalContext: trimmedContext,
        ...(systemPrompt !== undefined ? { systemPrompt } : {})
      });
      setRegenerationOpen(false);
      setSupplementalContext("");
    } finally {
      setSubmittingRegeneration(false);
    }
  }

  async function deleteActiveArtifact() {
    if (!activeTab || activeTab.type === "skill_doc" || !onDeleteArtifact) {
      return;
    }
    const confirmed = window.confirm(
      `确认删除多模态产物“${activeTab.title}”吗？\n\n持久化 JSON 文件也会被删除，此操作无法撤销。`
    );
    if (!confirmed) {
      return;
    }
    setDeletingArtifact(true);
    try {
      await onDeleteArtifact(activeTab.artifactId);
    } finally {
      setDeletingArtifact(false);
    }
  }

  if (activeTab?.type === "thin_reading") {
    if (!activeTab.thinReadingDocument) {
      return activeThinReadingTask && activeThinReadingTask.status !== "completed"
        ? <div className="artifact-layout">{thinReadingTaskStatus(activeThinReadingTask)}</div>
        : <div className="artifact-empty">薄读内容缺失</div>;
    }

    const document = normalizeThinReadingDocument(activeTab.thinReadingDocument);
    return (
      <ThinReadingTab
        artifactId={activeTab.artifactId}
        developerDiagnostics={developerDiagnostics}
        document={document}
        headerAction={(
          <ArtifactExportMenu
            onExport={onExportArtifact}
            tab={{ ...activeTab, thinReadingDocument: document }}
          />
        )}
        intuechoEndpoint={intuechoEndpoint}
        intuechoSessionId={intuechoSessionId}
        generationProgress={activeThinReadingTask && (activeThinReadingTask.status === "running" || activeThinReadingTask.status === "queued") ? {
          message: activeThinReadingTask.message,
          partialAnswer: activeThinReadingTask.partialAnswer,
          progress: activeThinReadingTask.progress,
          runKey: activeThinReadingTask.id,
          stageLabel: taskStageLabels[activeThinReadingTask.stage]
        } : undefined}
        taskFailureMessage={activeThinReadingTask?.status === "failed"
          ? activeThinReadingTask.failure
            ? presentArtifactFailure(activeThinReadingTask.failure, developerDiagnostics).message
            : "生成任务未完成，请稍后重试。"
          : undefined}
        onRetryInterruptedBranch={activeThinReadingTask?.status === "failed" &&
          activeThinReadingTask.thinReadingBranchRecovery && onRetryInterruptedThinReadingBranch
          ? () => onRetryInterruptedThinReadingBranch(activeThinReadingTask.id)
          : undefined}
        onGenerateBranch={onGenerateThinReadingBranch}
        onOpenGenerationDetails={openDetailsFor(activeThinReadingTask)}
        onOpenExternalFullText={onOpenExternalFullText}
        onOpenEvidence={onOpenEvidence}
        onPromoteExternalPaperToLibrary={onPromoteExternalPaperToLibrary}
        onSyncIntuecho={onSyncThinReadingAnnotations}
        onLoadForumFeed={onLoadForumFeed}
        onUpdateDocument={onUpdateThinReadingDocument ?? (() => undefined)}
        onToggleVisualization={onToggleThinReadingVisualization}
        autoVisuals={autoVisuals}
        onRequestVisualization={onPlanThinReadingVisualization && document.version === "liteasy.thin-reading/v2" ? (artifact) => {
          if (document.version === "liteasy.thin-reading/v2") {
            void onPlanThinReadingVisualization?.({ artifactId: activeTab.artifactId, document, node: document.nodes[document.activeNodeId], regenerateId: artifact?.artifactId });
          }
        } : undefined}
        paperRelationsEndpoint={externalKnowledgeEndpoint}
        paperRelationsTransport={paperRelationsTransport}
        papers={activeTab.papers ?? []}
        visualizationArtifacts={thinReadingVisualizationReadyArtifacts}
        visualizationCapability={thinReadingVisualizationCapability}
        visualizationStatus={activeTab.thinReadingDocument.version === "liteasy.thin-reading/v2"
          ? thinReadingVisualizationStatuses[activeTab.thinReadingDocument.activeNodeId]
          : undefined}
        figures={[
          ...(activeTab.figures ?? []),
          ...(activeTab.papers ?? []).flatMap((paper) => mineruFiguresByPaperId?.[paper.id] ?? [])
        ].filter((figure, index, figures) => figures.findIndex((candidate) => (
          candidate.dataUrl === figure.dataUrl || candidate.id === figure.id
        )) === index)}
      />
    );
  }

  if (!activeTab && activeTask?.type === "thin_reading" && activeTask.status !== "completed") {
    return <div className="artifact-layout">{thinReadingTaskStatus(activeTask)}</div>;
  }

  return (
    <div className="artifact-layout">
      <div className="artifact-toolbar">
        <span className="artifact-title">{activeTab ? artifactTypeLabels[activeTab.type] : activeTask ? artifactTypeLabels[activeTask.type] : "产物"}</span>
        <div className="artifact-toolbar-actions">
          {activeTask && (
            <span className={`artifact-status-badge ${activeTask.status}`}>
              {taskStatusLabels[activeTask.status]}
            </span>
          )}
          {activeTab && comparison !== null ? <ArtifactExportMenu onExport={onExportArtifact} tab={activeTab} /> : null}
        </div>
      </div>

      {tabs.length > 1 ? (
        <nav aria-label="产物历史" className="artifact-history-list">
          {tabs.map((tab) => (
            <button
              aria-current={tab.artifactId === activeTab?.artifactId ? "page" : undefined}
              className={tab.artifactId === activeTab?.artifactId ? "active" : ""}
              key={tab.artifactId}
              onClick={() => onActivateArtifact?.(tab.artifactId)}
              title={tab.title}
              type="button"
            >
              <span>{tab.title}</span>
              {tab.createdAt ? (
                <time dateTime={tab.createdAt}>
                  {new Date(tab.createdAt).toLocaleString("zh-CN", {
                    day: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                    month: "2-digit"
                  })}
                </time>
              ) : null}
            </button>
          ))}
        </nav>
      ) : null}

      {activeTask && activeTask.status !== "completed" &&
      activeTask.type === "thin_reading" ? (
        thinReadingTaskStatus(activeTask)
      ) : activeTask && activeTask.status !== "completed" ? (
        <section className={`artifact-progress-panel ${activeTask.status}`} aria-live="polite">
          <div className="artifact-progress-copy">
            <div>
              <strong>{activeFailure?.message ?? activeTask.message}</strong>
              <small>当前阶段：{taskStageLabels[activeTask.stage]}</small>
            </div>
            <span>{activeTask.progress}%</span>
          </div>
          <div
            aria-label="Agent 分析进度"
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={activeTask.progress}
            className="artifact-progress-track"
            role="progressbar"
          >
            <span style={{ width: `${activeTask.progress}%` }} />
          </div>
          <div className="artifact-live-output">
            <AgentLiveWorkPanel
              markdown={activeTask.partialAnswer}
              message=""
              progress={activeTask.progress}
              runKey={activeTask.id}
              stageLabel={taskStageLabels[activeTask.stage]}
            />
            {activeTask.partialOutlineNodes && activeTask.partialOutlineNodes.length > 0 ? (
              <div className="artifact-stream-tree" aria-label="正在生成的树形预览">
                <OutlineTree
                  nodes={activeTask.partialOutlineNodes.map((node) => ({ ...node }))}
                  variant={activeTask.type === "mindmap" || activeTask.type === "layered_graph" ? "mindmap" : "tree"}
                />
              </div>
            ) : null}
          </div>
          {activeTask.failure && activeFailure ? (
            <DisclosureSection className="artifact-failure-diagnostic" defaultOpen title={<>查看错误信息与恢复建议</>}>

              <dl>
                <div><dt>原因</dt><dd>{activeFailure.message}</dd></div>
                <div><dt>失败阶段</dt><dd>{taskStageLabels[activeTask.failure.failedStage]}</dd></div>
                <div><dt>时间</dt><dd>{activeTask.failure.occurredAt}</dd></div>

              </dl>
              <ul>
                {activeTask.failure.recovery.map((item) => <li key={item}>{item}</li>)}
              </ul>
              <DisclosureSection title="技术详情"><dl><div><dt>错误类型</dt><dd>{activeFailure.code}</dd></div>
                {activeFailure.traceId ? (
                  <div><dt>追踪编号</dt><dd>{activeFailure.traceId}</dd></div>
                ) : null}
                {activeFailure.diagnostics ? (
                  <>
                    <div><dt>内部异常</dt><dd>{activeFailure.diagnostics.message}</dd></div>
                    {activeFailure.diagnostics.endpoint ? (
                      <div><dt>服务端点</dt><dd>{activeFailure.diagnostics.endpoint}</dd></div>
                    ) : null}
                    {activeFailure.diagnostics.provider ? (
                      <div><dt>Provider</dt><dd>{activeFailure.diagnostics.provider}</dd></div>
                    ) : null}
                    {activeFailure.diagnostics.model ? (
                      <div><dt>Model</dt><dd>{activeFailure.diagnostics.model}</dd></div>
                    ) : null}
                  </>
                ) : null}
              </dl></DisclosureSection>
            </DisclosureSection>
          ) : null}
        </section>
      ) : null}

      {tabs.length === 0 ? (
        <div
          className="artifact-empty"
          title="从顶栏 AI 工作台选择论文和能力。"
        >
          从顶栏 AI 工作台选择论文，开始薄读或生成内容。
        </div>
      ) : activeTab?.type === "skill_doc" ? (
        <div className="artifact-card skill-doc-card">
          <div className="skill-doc-header">
            <div>
              <h2 className="artifact-card-title">{activeTab.title}</h2>
              {activeTab.sourcePath ? (
                <div className="skill-doc-path">{activeTab.sourcePath}</div>
              ) : null}
            </div>
          </div>
          <pre
            aria-label={`Skill 文档内容：${activeTab.title}`}
            className="skill-doc-editor"
          >{activeTab.markdown ?? ""}</pre>
        </div>
      ) : (
        <div className="artifact-card">
          <div className="artifact-card-heading">
            <div>
              <h2 className="artifact-card-title">{activeTab.title}</h2>
              {activeTab.papers && activeTab.papers.length > 0 ? (
                <div aria-label="产物来源论文" className="artifact-source-papers">
                  <span>基于 {activeTab.papers.length} 篇论文</span>
                  <ul>
                    {activeTab.papers.map((paper) => (
                      <li key={paper.id} title={paper.title}>{paper.title}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="artifact-source-papers missing">历史产物未记录来源论文</div>
              )}
            </div>
            <div className="artifact-card-actions">
              {activeTab.intuitionGraph ? (
                <Button size="small"
                  appearance="secondary"
                  onClick={() => setGraphMode((current) => !current)}
                  type="button"
                >
                  {graphMode ? "查看原产物" : "星图阅读"}
                </Button>
              ) : null}
              {onRegenerateArtifact && activeTab.type !== "research_document" && activeTab.type !== "paper_variables" && activeTab.papers && activeTab.papers.length > 0 ? (
                <Button size="small"
                  appearance="secondary" icon={<ArrowSyncRegular />}
                  onClick={() => { setSystemPrompt(undefined); setRegenerationOpen(true); }}
                  type="button"
                >
                  补充资料并重新生成
                </Button>
              ) : null}
              {onDeleteArtifact ? (
                <Button size="small"
                  aria-label={`删除产物：${activeTab.title}`}
                  appearance="subtle" icon={<DeleteRegular />}
                  disabled={deletingArtifact}
                  onClick={() => void deleteActiveArtifact()}
                  type="button"
                >
                  {deletingArtifact ? "正在删除…" : "删除产物"}
                </Button>
              ) : null}
            </div>
          </div>
          {activeTab.researchDocument ? <ResearchDocumentDetails document={activeTab.researchDocument} /> : null}
          {activeTab.resultPath && activeTab.researchDocument ? (
            <div className="artifact-result-meta">
              科研文档已保存到本机 · 固定版本 · 结论待核对
            </div>
          ) : null}
          {activeTab.regeneratedFromArtifactId ? (
            <div className="artifact-result-meta">
              已为原产物补充资料并重新生成
            </div>
          ) : null}
          {activeVerification ? (
            <div className={`artifact-verification-summary ${activeVerification.status}`}>
              <span>{verificationStatusLabels[activeVerification.status]}</span>
              {activeVerification.errors.length > 0 ? (
                <span>错误：{activeVerification.errors.length}</span>
              ) : null}
              {activeVerification.warnings.length > 0 ? (
                <span>警告：{activeVerification.warnings.length}</span>
              ) : null}
            </div>
          ) : null}
          {activeMindmapSources ? (
            <div className="artifact-source-layer-summary" aria-label="思维导图来源层">
              <span>论文证据：{activeMindmapSources.selectedPapers.length}</span>
              <span>外部补充：{activeMindmapSources.externalReferences.length}</span>
              <span>模型推断：{activeMindmapSources.inferences.length}</span>
            </div>
          ) : null}
          {activeMindmapSources?.externalReferences.length ? (
            <DisclosureSection className="artifact-external-reference-index" defaultOpen title={<>外部补充来源</>}>

              <ul>
                {activeMindmapSources.externalReferences.map((reference) => (
                  <li key={reference.refId}>
                    <strong>{reference.sourceTitle}</strong>
                    <span>{reference.summary}</span>
                  </li>
                ))}
              </ul>
            </DisclosureSection>
          ) : null}
          <div className="artifact-card-body" key={`body-${activeTab.artifactId}`}>
            {!activeTab.authoredArtifact && mermaidBlocks(activeTab.answer).map((code, index) => (
              <MermaidPreview code={code} key={`${activeTab.artifactId}-mermaid-${index}`} onOpenInTab={() => onOpenVisualization?.({ code, id: `mermaid:${activeTab.artifactId}:${index}`, kind: "mermaid", title: `${activeTab.title} · 关系与流程` })} title="关系与流程" />
            ))}
            {activeTab.type === "paper_variables" && activeTab.variables ? (
              <VariableResultView result={activeTab.variables} paperId={activeTab.papers?.length === 1 ? activeTab.papers[0].id : undefined}
                onOpenEvidence={onOpenEvidence} />
            ) : graphMode && activeTab.intuitionGraph ? (
              <ObsidianLikeGraphCanvas
                graph={activeTab.intuitionGraph}
                renderEvidence={ids => {
                  const sources = paperAnchors.filter(anchor => anchor.evidenceIds.some(id => ids.includes(id)));
                  return sources.length ? <PaperAnchorReferences key={JSON.stringify(ids)} anchors={sources}
                    label={`节点原文（${sources.length}）`} open={false}
                    onOpen={onOpenEvidence ? anchor => {
                      const request = paperAnchorOpenRequest(anchor);
                      if (request) onOpenEvidence(request);
                    } : undefined} /> : null;
                }}
                onOpenInTab={onOpenVisualization ? () => onOpenVisualization({ graph: activeTab.intuitionGraph!, id: `intuition-graph:${activeTab.artifactId}`, kind: "intuition_graph", title: `${activeTab.title} · 认知图` }) : undefined}
                onViewChange={setGraphView}
                view={graphView}
              />
            ) : activeTab.type === "comparison_table" && activeTab.answer?.trim() ? (
              <AssistantMarkdown className="artifact-comparison-answer assistant-markdown" value={activeTab.answer} paperAnchors={paperAnchors} />
            ) : activeTab.uiDsl ? (
              <DynamicCanvas document={activeTab.uiDsl} displayedArtifactId={activeTab.authoredArtifact ? activeTab.artifactId : undefined} paperAnchors={paperAnchors}
                onOpenPaperAnchor={onOpenEvidence ? (anchor) => {
                  const request = paperAnchorOpenRequest(anchor);
                  if (request) onOpenEvidence(request);
                } : undefined}
                onAction={(action) => onDynamicAction?.(action)} />
            ) : activePreview ? (
              <>
                <div className="mindmap-node root">{activePreview.rootLabel}</div>
                <div className="mindmap-children">
                  {activePreview.nodes.map((node) => (
                    <div className="mindmap-node" key={node}>
                      {node}
                    </div>
                  ))}
                </div>
              </>
            ) : activeTab.answer ? (
              <AssistantMarkdown value={activeTab.answer} paperAnchors={paperAnchors} />
            ) : (
              <p>没有可显示的正文，请检查原始资料或重新生成。</p>
            )}
          </div>
          {activeTab.type !== "comparison_table" && activeTab.answer && (activeTab.uiDsl || activeTab.intuitionGraph || activePreview) && !activeTab.authoredArtifact && !activeTab.variables ? (
            <DisclosureSection className="artifact-agent-answer" title={<>查看分析记录</>}>

              <AssistantMarkdown className="artifact-agent-answer-body assistant-markdown" value={activeTab.answer} paperAnchors={paperAnchors} />
            </DisclosureSection>
          ) : null}
          {activeTab.outlineMarkdown ? (
            <DisclosureSection className="artifact-outline-markdown" title={<>查看文字大纲</>}>

              <AssistantMarkdown value={activeTab.outlineMarkdown} paperAnchors={paperAnchors} />
            </DisclosureSection>
          ) : null}
          <PaperAnchorReferences
            key={activeTab.artifactId}
            open={paperAnchors.length <= 3}
            anchors={paperAnchors}
            className="artifact-evidence-index"
            label={`论文原文证据（${paperAnchors.length} 条）${onOpenEvidence ? " · 点击跳转 PDF" : ""}`}
            onOpen={onOpenEvidence ? (anchor) => {
              const request = paperAnchorOpenRequest(anchor);
              if (request) onOpenEvidence(request);
            } : undefined}
          />
        </div>
      )}

      {regenerationOpen && activeTab && activeTab.type !== "skill_doc" ? (
        <div
          aria-label="补充资料并重新生成产物"
          aria-modal="true"
          className="artifact-regenerate-backdrop"
          role="dialog"
        >
          <form
            className="artifact-regenerate-dialog"
            onSubmit={(event) => {
              event.preventDefault();
              void submitRegeneration();
            }}
          >
            <div className="artifact-regenerate-heading">
              <div>
                <strong>补充资料并重新生成</strong>
                <p>仍基于原来的 {activeTab.papers?.length ?? 0} 篇论文，新结果会另存为历史产物。</p>
              </div>
              <button
                aria-label="关闭补充资料对话框"
                onClick={() => setRegenerationOpen(false)}
                type="button"
              >
                ×
              </button>
            </div>
            <label htmlFor={`artifact-supplement-${activeTab.artifactId}`}>
              补充文本、引用或分析要求
            </label>
            <textarea
              autoFocus
              id={`artifact-supplement-${activeTab.artifactId}`}
              onChange={(event) => setSupplementalContext(event.target.value)}
              placeholder="粘贴论文正文、引用、页码、读书笔记，或说明希望补强的章节……"
              rows={10}
              value={supplementalContext}
            />
            <GenerationPromptEditor task={artifactPromptTask(activeTab.type)} value={systemPrompt} onChange={setSystemPrompt} disabled={submittingRegeneration} />
            <div className="artifact-regenerate-actions">
              <button onClick={() => setRegenerationOpen(false)} type="button">取消</button>
              <button
                disabled={!supplementalContext.trim() || submittingRegeneration}
                type="submit"
              >
                {submittingRegeneration ? "正在启动…" : "另存并重新生成"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
