import { SelectionToolbar } from "./SelectionToolbar";
import { chartChoice, chartChoices, type ChartCommand } from "./visualizationCommands";
import { submitVisualizationFeedback } from "../visualization/visualizationFeedback";
import { ActionButton as Button } from "../../shared/ui/productPrimitives";
import { GenerationPromptDialog } from "../ai-prompts/GenerationPromptDialog";
import { EvidenceLens } from "../evidence/components/EvidenceLens";
import { thinReadingEvidenceReport } from "./thinReadingEvidenceReport";
import { paperAnchorFromEvidence, paperAnchorLabel, paperAnchorOpenRequest } from "../paper-anchors/paperAnchorEntity";
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Checkbox, Input, Switch, Tooltip } from "@fluentui/react-components";
import {
  ArrowLeftRegular,
  ArrowRightRegular,
  BranchForkRegular,
  CommentRegular,
  DataPieRegular,
  ChevronRightRegular,
  LightbulbRegular,
  LinkRegular,
  TextBulletListTreeRegular,
  WarningRegular
} from "@fluentui/react-icons";
import {
  addThinReadingAnnotation,
  deleteThinReadingAnnotation,
  findThinReadingChildBySource,
  listThinReadingBranchOptions,
  resolveThinReadingClosureState,
  resolveThinReadingSupportMode,
  setThinReadingAnnotationPublic,
  setThinReadingAutoPublic,
  updateThinReadingAnnotation
} from "./thinReadingProjection";
import {
  AssociationGraphLayer,
  AssociationReadingOverlay,
  type PageGraphAnchorView
} from "../associations/AssociationGraphLayer";
import { useAnchorRects } from "../associations/useAnchorRects";
import { listThinReadingPendingPublicAnnotations, listThinReadingPendingRetractions } from "./thinReadingIntuechoSyncQueue";
import { getThinReadingPaperTypeLabel, resolveThinReadingVisualizationIntentRequest } from "./thinReadingPromptRegistry";
import { getThinReadingUiCopy } from "./thinReadingI18n";
import { MermaidPreview } from "../mermaid/MermaidPreview";
import { HtmlDemoPreview } from "../visualization/HtmlDemoPreview";
import {
  useThinReadingCommunityRecommendations,
  type ThinReadingCommunityRecommendationState
} from "./useThinReadingCommunityRecommendations";
import { useThinReadingPaperRelations } from "./useThinReadingPaperRelations";
import type { ThinReadingPaperRelationsTransport } from "./thinReadingPaperRelationsClient";
import type { ForumFeedQuery, ForumPost } from "../forum/forum.types";
import type {
  ThinReadingAnnotationTarget,
  ThinReadingAnchor,
  ThinReadingBranchSource,
  ThinReadingDocument,
  ThinReadingNodeV2,
  ThinReadingEvidenceSpan,
  ThinReadingExternalSource,
  ThinReadingQuickCommand,
  ThinReadingRequestedOutput,
  ThinReadingSummarySentence
} from "./thinReading.types";
import type { MineruFigure } from "../import/import.types";
import type { VisualizationTabData } from "../visualization/visualization.types";
import type { DeepDiveTargetV1, VisualizationArtifactV1 } from "../visualization/visualizationArtifact.types";
import type { MultimodalVisualizationCapability } from "../account/accountCapabilitiesClient";
import type { ThinReadingVisualizationStatus } from "../artifacts/artifact.types";
import { ThinReadingVisualizationRegion } from "./ThinReadingVisualizationRegion";
import { ThinReadingSourceFigures, type ThinReadingSourceFigure } from "./ThinReadingSourceFigures";
import { ThinReadingMarkdown } from "./ThinReadingMarkdown";
import { getThinReadingSummarySentences } from "./thinReadingSummaryMarkup";
import { ThinReadingGraphView } from "./ThinReadingGraphView";
import type { ThinReadingGraphMode } from "./ThinReadingGraphView";
import { ThinReadingGenerationStatus } from "./ThinReadingGenerationStatus";
import "./thinReading.css";
import { SaveArtifactPageButton } from "../notes/SaveArtifactPageButton";
import { notifyNotesSourcesChanged } from "../notes/notesPort";

export type ThinReadingEvidenceOpenRequest = {
  evidenceId: string;
  page: number;
  pageTextEnd?: number;
  pageTextStart?: number;
  textExtraction?: "embedded" | "mineru" | "ocr";
  paperId: string;
  quote: string;
};

export type ThinReadingTabProps = {
  artifactId: string;
  developerDiagnostics?: boolean;
  document: ThinReadingDocument;
  generationProgress?: {
    message: string;
    partialAnswer?: string;
    progress: number;
    runKey?: string;
    stageLabel?: string;
  };
  communityRecommendationState?: ThinReadingCommunityRecommendationState;
  intuechoEndpoint?: string;
  intuechoSessionId?: string;
  paperRelationsEndpoint?: string;
  paperRelationsTransport?: ThinReadingPaperRelationsTransport;
  figures?: readonly MineruFigure[];
  headerAction?: ReactNode;
  onLoadForumFeed?: (query: ForumFeedQuery) => Promise<ForumPost[]>;
  taskFailureMessage?: string;
  onGenerateBranch?: (input: {
    artifactId: string;
    document: ThinReadingDocument;
    source: ThinReadingBranchSource;
    systemPrompt?: string;
  }) => Promise<void>;
  onOpenExternalFullText?: (source: ThinReadingExternalSource) => Promise<void>;
  onOpenGenerationDetails?: () => void;
  onOpenEvidence?: (request: ThinReadingEvidenceOpenRequest) => void;
  onOpenVisualization?: (data: VisualizationTabData) => void;
  autoVisuals?: { enabled: boolean; toggle(enabled: boolean): void };
  onRequestVisualization?: (artifact?: VisualizationArtifactV1) => void;
  onPromoteExternalPaperToLibrary?: (source: ThinReadingExternalSource) => Promise<void>;
  onRetryInterruptedBranch?: () => Promise<void>;
  onSyncIntuecho?: (input: { artifactId: string; document: ThinReadingDocument }) => Promise<void>;
  onToggleVisualization?: (enabled: boolean) => void;
  onUpdateDocument: (artifactId: string, nextDocument: ThinReadingDocument) => void;
  papers: Array<{
    arxivId?: string;
    authors?: readonly string[] | string;
    doi?: string;
    id: string;
    semanticScholarId?: string;
    title: string;
    year?: number | string;
  }>;
  visualizationArtifacts?: readonly VisualizationArtifactV1[];
  visualizationCapability?: MultimodalVisualizationCapability;
  visualizationStatus?: ThinReadingVisualizationStatus;
};

type ThinReadingSelection = {
  range: Range;
  bottom?: number;
  evidenceIds: readonly string[];
  externalSourceIds: readonly string[];
  excerpt: string;
  left: number;
  target: ThinReadingAnnotationTarget;
  top?: number;
};

type SelectionRect = Pick<DOMRect, "bottom" | "left" | "top">;

type RecommendationStage = "article" | "marks" | "graph";

const selectionQuickCommands = (Object.keys(chartChoices) as ChartCommand[]).map(quickCommand => {
  const choice = chartChoice(quickCommand);
  const kind = choice.modality ? choice.label : "最适合的图解";
  return {
    ...choice,
    prompt: quickCommand === "visualize_flow"
      ? "请生成受控的流程可视化：只使用论文证据支持的步骤和关系，并配 2-3 句简短说明。"
      : `请根据选区生成${kind}，只使用论文证据支持的内容，并配简短说明。`,
    quickCommand,
    requestedOutput: "visualization_intent" as const
  };
});

const selectionPopoverGutter = 12;
const selectionPopoverPreferredWidth = 480;
const selectionPopoverMinimumVerticalSpace = 80;

export function resolveThinReadingSelectionPopoverPosition(
  rect: SelectionRect,
  viewport: { height: number; width: number }
) {
  const width = Math.max(0, viewport.width);
  const height = Math.max(0, viewport.height);
  const preferredWidth = Math.min(
    selectionPopoverPreferredWidth,
    Math.max(0, width - selectionPopoverGutter * 2)
  );
  const left = Math.min(
    Math.max(selectionPopoverGutter, rect.left),
    Math.max(selectionPopoverGutter, width - selectionPopoverGutter - preferredWidth)
  );
  const top = Math.max(selectionPopoverGutter, rect.bottom + 10);
  const canPlaceBelow = height - top >= selectionPopoverMinimumVerticalSpace;

  if (!canPlaceBelow && rect.top > selectionPopoverMinimumVerticalSpace) {
    return {
      bottom: Math.max(selectionPopoverGutter, height - rect.top + 10),
      left
    };
  }

  return {
    left,
    top: Math.min(top, Math.max(selectionPopoverGutter, height - selectionPopoverGutter))
  };
}

function sourceLabel(
  source: ThinReadingDocument["nodes"][string]["source"],
  labels: { overview: string; selectedText: string }
): string {
  if (source.kind === "omitted_section") {
    return source.label;
  }
  if (source.kind === "selected_text") {
    return labels.selectedText;
  }
  return labels.overview;
}

function branchSourceLabel(
  source: ThinReadingDocument["nodes"][string]["source"],
  labels: ReturnType<typeof getThinReadingUiCopy>
) {
  if (source.kind === "omitted_section") {
    return labels.omittedSection;
  }
  return sourceLabel(source, labels);
}

type SummaryTextSegment = {
  anchor?: ThinReadingAnchor;
  text: string;
};

export function splitThinReadingSummaryTextByAnchors(input: {
  anchors: readonly ThinReadingAnchor[];
  sentence: ThinReadingSummarySentence;
}): SummaryTextSegment[] {
  const applicableAnchors = input.anchors
    .filter((anchor) => (
      anchor.summarySentenceId === input.sentence.id &&
      anchor.start >= 0 &&
      anchor.end > anchor.start &&
      anchor.end <= input.sentence.text.length &&
      input.sentence.text.slice(anchor.start, anchor.end) === anchor.text
    ))
    .sort((left, right) => left.start - right.start || right.end - left.end);
  const segments: SummaryTextSegment[] = [];
  let cursor = 0;
  for (const anchor of applicableAnchors) {
    if (anchor.start < cursor) {
      continue;
    }
    if (anchor.start > cursor) {
      segments.push({ text: input.sentence.text.slice(cursor, anchor.start) });
    }
    segments.push({ anchor, text: anchor.text });
    cursor = anchor.end;
  }
  if (cursor < input.sentence.text.length || segments.length === 0) {
    segments.push({ text: input.sentence.text.slice(cursor) });
  }
  return segments;
}

export function ThinReadingTab({
  artifactId,
  communityRecommendationState,
  document,
  generationProgress,
  figures = [],
  headerAction,
  intuechoEndpoint,
  intuechoSessionId,
  onLoadForumFeed,
  taskFailureMessage,
  onGenerateBranch,
  onOpenExternalFullText,
  onOpenGenerationDetails,
  onOpenEvidence,
  onOpenVisualization,
  autoVisuals, onRequestVisualization,
  onPromoteExternalPaperToLibrary,
  onRetryInterruptedBranch,
  onSyncIntuecho,
  onToggleVisualization,
  onUpdateDocument,
  paperRelationsEndpoint = "",
  paperRelationsTransport,
  papers,
  visualizationArtifacts = [],
  visualizationCapability,
  visualizationStatus
}: ThinReadingTabProps) {
  const [legacyActiveNodeId, setLegacyActiveNodeId] = useState(document.activeNodeId);
  const displayedActiveNodeId = document.version === "liteasy.thin-reading/v1"
    ? legacyActiveNodeId
    : document.activeNodeId;
  const activeNode = document.nodes[displayedActiveNodeId] ?? document.nodes[document.rootNodeId];
  const activeLegacyEvidence = document.version === "liteasy.thin-reading/v1"
    ? (document.nodes[displayedActiveNodeId] ?? document.nodes[document.rootNodeId]).evidence
    : undefined;
  const fetchedCommunityRecommendationState = useThinReadingCommunityRecommendations({
    endpoint: intuechoEndpoint,
    sessionId: intuechoSessionId,
    scope: activeNode.recommendationScope
  });
  const resolvedCommunityRecommendationState = communityRecommendationState ?? fetchedCommunityRecommendationState;
  const contentRef = useRef<HTMLDivElement>(null);
  const recommendationButtonRef = useRef<HTMLButtonElement>(null);
  const associationReturnFocusRef = useRef<HTMLElement | null>(null);
  const generationLockRef = useRef(false);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [selection, setSelection] = useState<ThinReadingSelection | null>(null);
  const [pendingBranch, setPendingBranch] = useState<ThinReadingBranchSource>();
  const [prompt, setPrompt] = useState("");
  const [selectionPanel, setSelectionPanel] = useState<"annotation" | "chart">();
  const [annotationBody, setAnnotationBody] = useState("");
  const [annotationPublic, setAnnotationPublic] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [retryingInterruptedBranch, setRetryingInterruptedBranch] = useState(false);
  const [generationError, setGenerationError] = useState("");
  const [activeAnchorId, setActiveAnchorId] = useState<string | null>(null);
  const [recommendationStage, setRecommendationStage] = useState<RecommendationStage>("article");
  const [activeSourceId, setActiveSourceId] = useState<string | null>(null);
  const [externalPaperActionId, setExternalPaperActionId] = useState<string | null>(null);
  const [editingAnnotationId, setEditingAnnotationId] = useState<string | null>(null);
  const [editingAnnotationBody, setEditingAnnotationBody] = useState("");
  const [intuechoCollapsed, setIntuechoCollapsed] = useState(false);
  const [graphMode, setGraphMode] = useState<ThinReadingGraphMode | null>(null);
  const [syncingIntuecho, setSyncingIntuecho] = useState(false);
  const [forumPosts, setForumPosts] = useState<ForumPost[]>([]);
  const [forumState, setForumState] = useState<"idle" | "loading" | "ready" | "error" | "unmapped">("idle");
  const [forumRefresh, setForumRefresh] = useState(0);
  const [expandedRecommendationId, setExpandedRecommendationId] = useState<string | null>(null);
  useEffect(() => {
    if (document.version === "liteasy.thin-reading/v1") {
      setLegacyActiveNodeId(document.activeNodeId);
    }
  }, [artifactId, document.activeNodeId, document.version]);
  const paperRelations = useThinReadingPaperRelations({
    artifactId,
    enabled: recommendationStage === "graph",
    endpoint: paperRelationsEndpoint,
    node: activeNode,
    onPersist: (recommendationPaperEdges) => {
      if (document.version === "liteasy.thin-reading/v1") return;
      const node = document.nodes[activeNode.id];
      if (!node) return;
      onUpdateDocument(artifactId, {
        ...document,
        nodes: {
          ...document.nodes,
          [node.id]: {
            ...node,
            evidence: { ...node.evidence, recommendationPaperEdges }
          }
        }
      });
    },
    transport: paperRelationsTransport
  });
  const labels = getThinReadingUiCopy(document.targetLanguage);
  const locale = document.targetLanguage.trim().toLowerCase().startsWith("en") ? "en" : "zh";
  const supportMode = resolveThinReadingSupportMode(activeNode);
  const supportModeLabels = locale === "zh"
    ? {
        ai_interpretation: "AI 独立理解",
        external_only: "仅外部支持",
        paper: "论文内支持",
        paper_and_external: "论文 + 外部支持"
      }
    : {
        ai_interpretation: "AI interpretation",
        external_only: "External sources only",
        paper: "Paper-supported",
        paper_and_external: "Paper + external sources"
      };
  const aiInterpretationLabels = locale === "zh"
    ? {
        disclosure: "本段必须超出论文范围，但外部检索未获得可信来源。以下正文没有论文内或外部文献依据，仅代表 AI 的独立理解，请勿视为论文结论或事实依据。",
        title: "无文献依据：AI 独立理解"
      }
    : {
        disclosure: "This passage must go beyond the paper, but external retrieval found no trustworthy source. The following text has no basis in the paper or external literature and represents only the AI's independent interpretation. Do not treat it as the paper's conclusion or as factual evidence.",
        title: "No literature basis: AI interpretation"
      };
  const generationInProgress = generating || Boolean(generationProgress);
  const paperTitle = useMemo(
    () => papers.find((paper) => document.paperIds.includes(paper.id))?.title ?? labels.untitledPaper,
    [document.paperIds, labels.untitledPaper, papers]
  );
  const linkedPaper = papers.find((paper) => document.paperIds.includes(paper.id));
  const forumLiteratureId = linkedPaper
    ? document.literatureRecords?.[linkedPaper.id]?.literatureId
    : undefined;

  useEffect(() => {
    let active = true;
    if (!onLoadForumFeed) return undefined;
    if (!forumLiteratureId) {
      setForumPosts([]);
      setForumState("unmapped");
      return undefined;
    }
    setForumState("loading");
    void onLoadForumFeed({ literatureId: forumLiteratureId }).then((posts) => {
      if (active) {
        setForumPosts(posts);
        setForumState("ready");
      }
    }).catch(() => active && setForumState("error"));
    return () => {
      active = false;
    };
  }, [activeNode.id, forumLiteratureId, forumRefresh, onLoadForumFeed]);

  useEffect(() => {
    function refreshForumFeed() {
      setForumRefresh((current) => current + 1);
    }
    window.addEventListener("focus", refreshForumFeed);
    return () => window.removeEventListener("focus", refreshForumFeed);
  }, []);
  const primaryIdentity = document.paperIdentities?.[document.paperIds[0] ?? ""]?.primary;
  const parent = activeNode.parentId ? document.nodes[activeNode.parentId] : undefined;
  const branches = listThinReadingBranchOptions(document, activeNode.id);
  const pendingPublicQueue = useMemo(
    () => listThinReadingPendingPublicAnnotations(document),
    [document]
  );
  const pendingRetractions = useMemo(() => listThinReadingPendingRetractions(document), [document]);
  const canGoBack = Boolean(parent);
  const paperTypeLabel = activeNode.paperType
    ? getThinReadingPaperTypeLabel(activeNode.paperType, document.targetLanguage)
    : "";
  const closureState = resolveThinReadingClosureState(activeNode);
  const externalSourceById = useMemo(
    () => new Map((activeNode.evidence.externalSources ?? []).map((source) => [source.id, source])),
    [activeNode.evidence.externalSources]
  );
  const figureById = useMemo(
    () => new Map(figures.map((figure) => [figure.id, figure])),
    [figures]
  );
  const inlineFigures = useMemo(() => {
    const recommendedFigures = activeNode.evidence.recommendedFigures ?? [];
    if (recommendedFigures.length > 0) {
      return recommendedFigures.flatMap((recommendation) => {
        const figure = figureById.get(recommendation.figureId);
        if (!figure) {
          return [];
        }
        return [{
          evidenceIds: recommendation.evidenceIds,
          figure,
          reason: recommendation.reason,
          recommendedBy: "agent" as const
        }];
      });
    }
    const evidencePages = new Set(
      (activeNode.evidence.paperEvidenceSpans ?? [])
        .map((span) => span.page)
        .filter((page): page is number => typeof page === "number" && Number.isFinite(page))
    );
    const contextTerms = `${activeNode.title} ${activeNode.summary}`
      .toLocaleLowerCase()
      .match(/[a-z][a-z0-9-]{2,}|[\u4e00-\u9fff]{2,}/g) ?? [];
    const hasSharedTerm = (figure: MineruFigure) => {
      const description = `${figure.analysis?.title ?? ""} ${figure.analysis?.description ?? ""}`.toLocaleLowerCase();
      return contextTerms.some((term) => description.includes(term));
    };
    const ranked = [...figures].sort((left, right) => {
      const rank = (importance: NonNullable<MineruFigure["analysis"]>["importance"] | undefined) => (
        importance === "primary" ? 0 : importance === "supporting" ? 1 : 2
      );
      return rank(left.analysis?.importance) - rank(right.analysis?.importance);
    });
    const relevant = ranked.filter((figure) => (
      evidencePages.has(figure.page) || hasSharedTerm(figure) ||
      (activeNode.id === document.rootNodeId && figure.analysis?.importance === "primary")
    )).filter((figure) => figure.analysis?.importance !== "reference");
    // A page without a specific source match should stay text-first: showing a merely
    // attractive chart is worse than leaving a reader with an honest gap.
    return relevant.slice(0, 2).map((figure) => ({
      evidenceIds: [] as string[],
      figure,
      reason: figure.analysis?.selectionReason ?? "与当前论点的原文证据页相连，可回到 PDF 核对。",
      recommendedBy: "fallback" as const
    }));
  }, [activeNode, document.rootNodeId, figureById, figures]);

  useEffect(() => {
    setBranchMenuOpen(false);
    setSelection(null);
    setPrompt("");
    setActiveAnchorId(null);
    setActiveSourceId(null);
    associationReturnFocusRef.current = null;
    setRecommendationStage("article");
  }, [activeNode.id]);

  // Escape removes exactly one layer: paper card, graph, then concept marks.
  useEffect(() => {
    if (recommendationStage === "article") return undefined;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (activeSourceId) {
        setActiveSourceId(null);
        const returnTarget = associationReturnFocusRef.current;
        if (returnTarget?.isConnected) {
          returnTarget.focus();
        } else {
          recommendationButtonRef.current?.focus();
        }
        return;
      }
      if (recommendationStage === "graph") {
        setActiveAnchorId(null);
        setRecommendationStage("marks");
        recommendationButtonRef.current?.focus();
        return;
      }
      setActiveAnchorId(null);
      setRecommendationStage("article");
      recommendationButtonRef.current?.focus();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeSourceId, recommendationStage]);

  function update(nextDocument: ThinReadingDocument) {
    if (document.version === "liteasy.thin-reading/v1") return;
    onUpdateDocument(artifactId, nextDocument);
    notifyNotesSourcesChanged();
  }

  function updateAndSyncPublic(nextDocument: ThinReadingDocument) {
    update(nextDocument);
    if (!onSyncIntuecho || (listThinReadingPendingPublicAnnotations(nextDocument).length === 0 &&
      listThinReadingPendingRetractions(nextDocument).length === 0)) return;
    setSyncingIntuecho(true);
    void onSyncIntuecho({ artifactId, document: nextDocument })
      .catch((error) => setGenerationError(error instanceof Error ? error.message : String(error)))
      .finally(() => setSyncingIntuecho(false));
  }

  function goToNode(nodeId: string) {
    if (document.version === "liteasy.thin-reading/v1") {
      setLegacyActiveNodeId(nodeId);
      setBranchMenuOpen(false);
      return;
    }
    update({ ...document, activeNodeId: nodeId });
    setBranchMenuOpen(false);
  }

  function inspectSelection() {
    const currentSelection = window.getSelection();
    const range = currentSelection && currentSelection.rangeCount > 0 ? currentSelection.getRangeAt(0) : null;
    const content = contentRef.current;
    if (!content || !range || !content.contains(range.commonAncestorContainer) || !selectionIsInLayerBody(range)) {
      setSelection(null);
      return;
    }
    // Citation controls are generated by the reader and are outside the saved Markdown text.
    const fragment = range.cloneContents?.();
    const references = fragment?.querySelectorAll("[data-thin-reading-references], .thin-reading__summary-marker");
    references?.forEach((element) => element.remove());
    const excerpt = (references?.length ? fragment?.textContent : currentSelection?.toString())?.trim();
    if (!excerpt) {
      setSelection(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const target = annotationTargetForSelection(range);
    const externalSourceIds = summaryExternalSourceIdsForSelection(range);
    setSelectionPanel(target.kind === "node_summary" ? undefined : "annotation");
    setSelection({
      range: range.cloneRange?.() ?? range,
      evidenceIds: summaryEvidenceIdsForSelection(range),
      externalSourceIds: [...new Set(externalSourceIds)],
      excerpt,
      ...resolveThinReadingSelectionPopoverPosition(rect, {
        height: window.innerHeight,
        width: window.innerWidth
      }),
      target,
    });
  }

  function summaryEvidenceIdsForSelection(range: Range) {
    return summarySourceIdsForSelection(range, "data-thin-reading-summary-evidence-ids");
  }

  function selectionIsInLayerBody(range: Range) {
    const element = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? range.commonAncestorContainer as HTMLElement
      : range.commonAncestorContainer.parentElement;
    return Boolean(
      !element?.closest("[data-thin-reading-ignore-selection]") &&
      element?.closest("[data-thin-reading-layer-body]")
    );
  }

  function summaryExternalSourceIdsForSelection(range: Range) {
    return summarySourceIdsForSelection(range, "data-thin-reading-summary-external-source-ids");
  }

  function summarySourceIdsForSelection(range: Range, attribute: string) {
    const content = contentRef.current;
    if (!content) {
      return [];
    }
    const commonElement = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? range.commonAncestorContainer as HTMLElement
      : range.commonAncestorContainer.parentElement;
    const sentenceElements = [...content.querySelectorAll<HTMLElement>(`[${attribute}]`)];
    const intersecting = sentenceElements.filter((element) => {
      if (typeof range.intersectsNode === "function") {
        return range.intersectsNode(element);
      }
      return element.contains(range.commonAncestorContainer) || commonElement?.contains(element);
    });
    return [...new Set(intersecting.flatMap((element) => (
      (element.getAttribute(attribute) ?? "").split(",").filter(Boolean)
    )))];
  }

  function annotationTargetForSelection(range: Range): ThinReadingAnnotationTarget {
    const element = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? range.commonAncestorContainer as HTMLElement
      : range.commonAncestorContainer.parentElement;
    const targetElement = element?.closest<HTMLElement>("[data-thin-reading-annotation-target]");
    if (targetElement?.dataset.thinReadingAnnotationTarget === "external_knowledge") {
      const source = targetElement.dataset.thinReadingExternalSource;
      if (source) {
        return { kind: "external_knowledge", nodeId: activeNode.id, source };
      }
    }
    if (targetElement?.dataset.thinReadingAnnotationTarget === "recommendation") {
      const recommendationId = targetElement.dataset.thinReadingRecommendationId;
      if (recommendationId) {
        return { kind: "recommendation", nodeId: activeNode.id, recommendationId };
      }
    }
    return { kind: "node_summary", nodeId: activeNode.id };
  }

  useEffect(() => setPendingBranch(undefined), [artifactId, activeNode.id]);

  async function generateBranch(source: ThinReadingBranchSource) {
    const existingChild = findThinReadingChildBySource(document, activeNode.id, source);
    if (existingChild) {
      if (resolveThinReadingVisualizationIntentRequest(source)) await runBranch(source, "");
      else goToNode(existingChild.id);
      return;
    }
    if (!generationInProgress) setPendingBranch(source);
  }

  async function runBranch(source: ThinReadingBranchSource, systemPrompt: string) {
    if (generationLockRef.current || generationInProgress) {
      return;
    }
    generationLockRef.current = true;
    setGenerationError("");
    try {
      const existingChild = findThinReadingChildBySource(document, activeNode.id, source);
      if (existingChild && !resolveThinReadingVisualizationIntentRequest(source)) {
        goToNode(existingChild.id);
        return;
      }
      if (!onGenerateBranch) {
        setGenerationError(labels.unavailableAgent);
        return;
      }
      setGenerating(true);
      const branchDocument = document.version === "liteasy.thin-reading/v1"
        ? { ...document, activeNodeId: activeNode.id }
        : document;
      await onGenerateBranch({ artifactId, document: branchDocument, source, systemPrompt });
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : String(error));
    } finally {
      setGenerating(false);
      generationLockRef.current = false;
    }
  }

  async function retryInterruptedBranch() {
    if (!onRetryInterruptedBranch || generationInProgress) return;
    setGenerationError("");
    setRetryingInterruptedBranch(true);
    try {
      await onRetryInterruptedBranch();
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : String(error));
    } finally {
      setRetryingInterruptedBranch(false);
    }
  }

  function saveSelectionAnnotation() {
    if (!selection || !annotationBody.trim()) return;
    const nextDocument = addThinReadingAnnotation(document, {
      body: annotationBody,
      excerpt: selection.excerpt,
      nodeId: activeNode.id,
      target: selection.target,
      ...(annotationPublic ? { visibility: "pending_public" as const } : {})
    });
    updateAndSyncPublic(nextDocument);
    setAnnotationBody("");
    setSelection(null);
  }

  function buildSelectionBranchSource(input: {
    promptText?: string;
    quickCommand?: ThinReadingQuickCommand;
    requestedOutput?: ThinReadingRequestedOutput;
  } = {}): ThinReadingBranchSource | null {
    if (!selection || selection.target.kind !== "node_summary") {
      return null;
    }
    const trimmedPrompt = input.promptText?.trim() ?? "";
    return {
      kind: "selected_text",
      excerpt: selection.excerpt,
      ...(selection.evidenceIds.length > 0 ? { evidenceIds: selection.evidenceIds } : {}),
      ...(selection.externalSourceIds.length > 0 ? { externalSourceIds: selection.externalSourceIds } : {}),
      ...(trimmedPrompt ? { prompt: trimmedPrompt } : {}),
      ...(input.quickCommand ? { quickCommand: input.quickCommand } : {}),
      ...(input.requestedOutput ? { requestedOutput: input.requestedOutput } : {})
    };
  }

  async function deepenSelection() {
    const source = buildSelectionBranchSource({ promptText: prompt });
    if (!source) return;
    setSelection(null);
    setPrompt("");
    await generateBranch(source);
  }

  async function runSelectionQuickCommand(command: typeof selectionQuickCommands[number]) {
    const supplement = prompt.trim();
    const source = buildSelectionBranchSource({
      promptText: (supplement
        ? `${command.prompt}\n\n用户补充：${supplement}`
        : command.prompt).slice(0, 600),
      quickCommand: command.quickCommand,
      requestedOutput: command.requestedOutput
    });
    if (!source) {
      return;
    }
    setSelection(null);
    setPrompt("");
    await generateBranch(source);
  }

  function annotateBlock(input: {
    excerpt: string;
    target: ThinReadingAnnotationTarget;
  }) {
    update(addThinReadingAnnotation(document, {
      body: input.excerpt,
      excerpt: input.excerpt,
      nodeId: activeNode.id,
      target: input.target
    }));
  }

  function openEvidenceSpan(span: ThinReadingEvidenceSpan) {
    if (!onOpenEvidence || typeof span.page !== "number" || !Number.isFinite(span.page)) {
      return;
    }
    onOpenEvidence({
      evidenceId: span.id,
      page: Math.max(1, Math.trunc(span.page)),
      ...(typeof span.pageTextEnd === "number" ? { pageTextEnd: span.pageTextEnd } : {}),
      ...(typeof span.pageTextStart === "number" ? { pageTextStart: span.pageTextStart } : {}),
      ...(span.textExtraction ? { textExtraction: span.textExtraction } : {}),
      paperId: span.paperId,
      quote: span.quote
    });
  }

  function openSummaryMarkerEvidence(
    event: ReactMouseEvent<HTMLButtonElement>,
    span: ThinReadingEvidenceSpan
  ) {
    event.preventDefault();
    event.stopPropagation();
    openEvidenceSpan(span);
  }

  function preserveTextSelection(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (window.getSelection()?.toString().trim()) {
      event.preventDefault();
    }
  }

  // Clicking a concept in the prose opens the graph on it. The mark keeps its place in the
  // sentence; the layer draws around it rather than replacing the text with a list.
  function toggleActiveAnchor(anchorId: string) {
    if (window.getSelection()?.toString().trim()) {
      return;
    }
    setActiveSourceId(null);
    setActiveAnchorId(recommendationStage === "graph" && activeAnchorId === anchorId ? null : anchorId);
    setRecommendationStage("graph");
  }

  function advanceRecommendationStage() {
    if (recommendationStage === "graph") {
      setActiveAnchorId(null);
      setActiveSourceId(null);
      setRecommendationStage("article");
      return;
    }
    setRecommendationStage(recommendationStage === "article" ? "marks" : "graph");
  }

  function restoreAssociationFocus() {
    const returnTarget = associationReturnFocusRef.current;
    if (returnTarget?.isConnected) {
      returnTarget.focus();
      return;
    }
    recommendationButtonRef.current?.focus();
  }

  function selectAssociationSource(sourceId: string) {
    if (sourceId) {
      associationReturnFocusRef.current = globalThis.document.activeElement instanceof HTMLElement
        ? globalThis.document.activeElement
        : null;
      setActiveSourceId(sourceId);
      return;
    }
    setActiveSourceId(null);
    restoreAssociationFocus();
  }

  function popAssociationStage() {
    if (activeSourceId) {
      setActiveSourceId(null);
      restoreAssociationFocus();
      return;
    }
    setRecommendationStage("marks");
    setActiveAnchorId(null);
    recommendationButtonRef.current?.focus();
  }

  async function runAnchorPaperAction(
    source: ThinReadingExternalSource,
    action: (source: ThinReadingExternalSource) => Promise<void>
  ) {
    if (externalPaperActionId) {
      return;
    }
    setGenerationError("");
    setExternalPaperActionId(source.id);
    try {
      await action(source);
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : String(error));
    } finally {
      setExternalPaperActionId(null);
    }
  }

  function advanceOmittedSection(sectionKey: string, label: string) {
    void generateBranch({ kind: "omitted_section", label, sectionKey });
  }

  async function syncIntuecho() {
    if (!onSyncIntuecho || syncingIntuecho) {
      return;
    }
    setSyncingIntuecho(true);
    try {
      await onSyncIntuecho({ artifactId, document });
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : String(error));
    } finally {
      setSyncingIntuecho(false);
    }
  }

  function handleNextClick() {
    if (branches.length === 1) {
      goToNode(branches[0].nodeId);
      return;
    }
    setBranchMenuOpen((open) => !open);
  }

  const nextLabel = labels.next;
  const previousLabel = labels.previous(parent?.title ?? labels.overview);
  const nodeAnnotations = document.annotations.filter((annotation) => annotation.nodeId === activeNode.id);
  const paperEvidenceSpans = activeNode.evidence.paperEvidenceSpans ?? [];
  const paperAnchors = paperEvidenceSpans.map((span) => paperAnchorFromEvidence({
    ...span, paperTitle: papers.find((paper) => paper.id === span.paperId)?.title,
  }));
  const summarySentences = getThinReadingSummarySentences(activeNode);
  const evidenceReport = thinReadingEvidenceReport({ id: `${artifactId}:${activeNode.id}:evidence`, summary: activeNode.summary, evidence: activeNode.evidence, anchors: paperAnchors });
  const sourceFigures = inlineFigures as readonly ThinReadingSourceFigure[];
  const activeVisualizations = [
    ...(document.version === "liteasy.thin-reading/v2" ? (activeNode as ThinReadingNodeV2).visualizations : []),
    ...visualizationArtifacts.filter((artifact) => artifact.nodeId === activeNode.id)
  ].filter((artifact, index, all) => all.findIndex((candidate) => candidate.artifactId === artifact.artifactId) === index);
  const anchors = activeNode.evidence.anchors ?? [];
  const activeAnchor = anchors.find((anchor) => anchor.id === activeAnchorId) ?? null;
  const marksVisible = recommendationStage !== "article";
  const associationGraphOpen = recommendationStage === "graph";

  /*
   * The association graph over the generated article.
   *
   * The anchors are already in the prose as marks, and the sources they point at are already on
   * the artifact — so all the graph needs is where those marks landed after the text was laid out.
   * That is measured, never computed: the same sentence wraps differently at another width.
   */
  const anchorSourcesByAnchorId = useMemo(() => Object.fromEntries(
    anchors
      .map((anchor) => [
        anchor.id,
        anchor.externalSourceIds.flatMap((sourceId) => {
          const source = externalSourceById.get(sourceId);
          return source ? [source] : [];
        })
      ] as const)
      .filter(([, sources]) => sources.length > 0)
  ), [anchors, externalSourceById]);
  const anchorMeasurement = useAnchorRects({
    containerRef: contentRef,
    enabled: associationGraphOpen,
    signature: `${activeNode.id}|${anchors.length}|${intuechoCollapsed}`
  });
  const graphAnchorViews = useMemo<PageGraphAnchorView[]>(() => anchors.flatMap((anchor) => {
    const rects = anchorMeasurement.rectsByAnchorId[anchor.id];
    return rects && rects.length > 0
      ? [{ anchorId: anchor.id, kind: anchor.kind, quality: anchor.quality, rects, text: anchor.text }]
      : [];
  }), [anchorMeasurement, anchors]);
  const graphSourceCount = useMemo(
    () => Object.values(anchorSourcesByAnchorId).reduce((total, sources) => total + sources.length, 0),
    [anchorSourcesByAnchorId]
  );
  const activeSource = activeSourceId
    ? externalSourceById.get(activeSourceId) ?? null
    : null;
  const associationStateLabel = activeSource
    ? "阅读位"
    : associationGraphOpen
      ? activeAnchor ? "聚焦概念" : "页级关联图"
      : marksVisible ? "概念标记" : "正文";
  const associationStateCopy = activeSource
    ? `正在阅读「${activeSource.title}」`
      : associationGraphOpen
      ? activeAnchor
        ? `正在聚焦「${activeAnchor.text}」及其关联文献`
        : "页级文献关联已展开"
      : anchors.length === 0
        // A disabled control has to say why, or it reads as broken rather than as empty.
        ? "本节无相关推荐"
        : marksVisible
          ? "概念标记已显示"
          : "相关推荐未展开";
  const recommendationTooltip = recommendationStage === "article"
    ? "显示概念标记"
    : recommendationStage === "marks"
      ? "打开页级关联图"
      : "返回正文";
  const visibleGenerationError = generationError || taskFailureMessage;
  const ancestorPath = [] as Array<ThinReadingDocument["nodes"][string]>;
  const visitedNodeIds = new Set<string>();
  let pathNode: ThinReadingDocument["nodes"][string] | undefined = activeNode;
  while (pathNode && !visitedNodeIds.has(pathNode.id)) {
    ancestorPath.unshift(pathNode);
    visitedNodeIds.add(pathNode.id);
    pathNode = pathNode.parentId ? document.nodes[pathNode.parentId] : undefined;
  }

  return (
    <main
      className={`thin-reading is-support-${supportMode.replace(/_/gu, "-")}${
        closureState === "outside_paper" ? " is-external" : ""
      }${closureState === "near_boundary" ? " is-near-boundary" : ""}${
        intuechoCollapsed ? " is-intuecho-collapsed" : ""
      }`}
      aria-label={labels.page}
    >
      <header className="thin-reading__topbar">
        <div className="thin-reading__heading">
          <span className="thin-reading__eyebrow">THIN READING</span>
          <h1>{document.title}</h1>
          <span className="thin-reading__source">
            {labels.source(paperTitle)}
            {primaryIdentity ? ` · ${primaryIdentity.kind}:${primaryIdentity.value}` : ""}
            {primaryIdentity?.kind === "local_paper_id" ? ` (${labels.identityLocalOnly})` : ""}
          </span>
        </div>
        <div className="thin-reading__controls">
          <SaveArtifactPageButton artifactId={artifactId} pageId={activeNode.id}
            title={activeNode.title} text={activeNode.summary} paperIds={document.paperIds}
            paperAnchors={paperAnchors} />
          {headerAction}
          {!generationInProgress && onOpenGenerationDetails ? (
            <Button appearance="subtle" onClick={onOpenGenerationDetails} size="small"
              title={locale === "zh" ? "在 AI 对话中查看生成详情" : "View generation details in the AI conversation"}>
              {locale === "zh" ? "详情" : "Details"}
            </Button>
          ) : null}
          <span className="thin-reading__language">{labels.languageName}</span>
          <Tooltip content="控制生成可视化" positioning="below" relationship="description">
            <span className="thin-reading__visualization-toggle">
              <Switch
                checked={Boolean(visualizationCapability?.allowed && visualizationCapability.enabled)}
                disabled={!visualizationCapability?.allowed}
                label="启用图解"
                onChange={(_, data) => onToggleVisualization?.(data.checked)}
              />
              {autoVisuals && visualizationCapability?.enabled ? <Switch label="自动配图" checked={autoVisuals.enabled} onChange={(_, data) => autoVisuals.toggle(data.checked)} /> : null}
              {onRequestVisualization && !activeVisualizations.length && visualizationCapability?.allowed && visualizationCapability.enabled &&
                visualizationStatus?.status !== "generating" ? (
                <Button appearance="subtle" size="small" onClick={() => onRequestVisualization?.()}
                  disabled={visualizationStatus?.status === "planning" || !visualizationCapability.explicitRequestsAllowed}>
                  {locale === "zh" ? (visualizationStatus?.status === "omitted" ? "重试图解" : "生成图解") : "Generate visual"}
                </Button>
              ) : null}
              {!visualizationCapability?.allowed ? <small>暂不可用</small> : null}
              {visualizationCapability?.allowed && visualizationStatus?.status === "generating" ? <small>生成中</small> : null}
              {visualizationCapability?.allowed && visualizationStatus?.status === "omitted" ? <small>已简化</small> : null}
              {visualizationCapability?.allowed && visualizationStatus?.status === "idle" ? <small>未生成</small> : null}
            </span>
          </Tooltip>
          <div className="thin-reading__depth-nav">
            <button aria-label={previousLabel} disabled={!canGoBack} onClick={() => parent && goToNode(parent.id)} type="button">
              <ArrowLeftRegular aria-hidden="true" />
            </button>
            <span>{labels.depth(activeNode.depth)}</span>
            <div className="thin-reading__next-wrap" onMouseEnter={() => branches.length > 1 && setBranchMenuOpen(true)}>
              <button
                aria-expanded={branches.length > 1 ? branchMenuOpen : undefined}
                aria-haspopup={branches.length > 1 ? "menu" : undefined}
                aria-label={nextLabel}
                disabled={branches.length === 0}
                onClick={handleNextClick}
                onFocus={() => branches.length > 1 && setBranchMenuOpen(true)}
                type="button"
              >
                <ArrowRightRegular aria-hidden="true" />
              </button>
              {branchMenuOpen && branches.length > 1 ? (
                <div className="thin-reading__branch-menu" role="menu" aria-label={labels.generatedBranches}>
                  {branches.map((branch) => (
                    <button className="thin-reading__branch-item" key={branch.nodeId} onClick={() => goToNode(branch.nodeId)} role="menuitem" type="button">
                      <span>{branch.title}</span>
                      <small>{branchSourceLabel(document.nodes[branch.nodeId]?.source ?? activeNode.source, labels)} · {labels.depth(branch.depth)}</small>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      <div className="thin-reading__breadcrumbs" aria-label={labels.thinReadingDepth}>
        {ancestorPath.map((node, index) => (
          <span className="thin-reading__breadcrumb-item" key={node.id}>
            {index > 0 ? <span aria-hidden="true">/</span> : null}
            {node.id === activeNode.id ? (
              <span aria-current="page" className="is-active">{node.id === document.rootNodeId ? labels.overview : node.title}</span>
            ) : (
              <button onClick={() => goToNode(node.id)} type="button">
                {node.id === document.rootNodeId ? labels.overview : node.title}
              </button>
            )}
          </span>
        ))}
      </div>

      {generationInProgress ? (
        <ThinReadingGenerationStatus floating locale={locale} onOpenDetails={onOpenGenerationDetails} />
      ) : null}

      {graphMode === null ? (
        <div className="thin-reading__graph-entry" aria-label="选择薄读结构图形式" role="group">
          <span>结构图</span>
          <button onClick={() => setGraphMode("network")} type="button">
            <BranchForkRegular aria-hidden="true" />
            关系网络
          </button>
          <button onClick={() => setGraphMode("mindmap")} type="button">
            <TextBulletListTreeRegular aria-hidden="true" />
            思维导图
          </button>
        </div>
      ) : (
        <ThinReadingGraphView
          activeNodeId={activeNode.id}
          document={document}
          onClose={() => setGraphMode(null)}
          onOpenInTab={onOpenVisualization
            ? () => onOpenVisualization({
                document,
                id: `thin-reading-graph:${artifactId}`,
                kind: "thin_reading_graph",
                title: `${document.title} · ${graphMode === "mindmap" ? "薄读层次思维导图" : "薄读页面网络"}`,
                viewMode: graphMode
              })
            : undefined}
          onSelectNode={goToNode}
          onViewModeChange={setGraphMode}
          viewMode={graphMode}
        />
      )}

      {/* Kept above the body so the graph never covers its own control. */}
      <div aria-label="相关推荐工具" className="thin-reading__modebar">
        <Tooltip content={recommendationTooltip} positioning="below" relationship="description">
          <Button
            appearance="subtle"
            aria-label="相关推荐"
            aria-pressed={recommendationStage !== "article"}
            className={`thin-reading__mode ${recommendationStage !== "article" ? "is-active" : ""}`}
            disabled={anchors.length === 0}
            icon={<LinkRegular />}
            onClick={advanceRecommendationStage}
            ref={recommendationButtonRef}
            size="small"
            title={recommendationTooltip}
          >
            相关推荐
          </Button>
        </Tooltip>
        <span className="thin-reading__mode-state">
          <span className="thin-reading__mode-pill">{associationStateLabel}</span>
          <span className="thin-reading__mode-copy">{associationStateCopy}</span>
        </span>
      </div>

      <div
        className={`thin-reading__body${associationGraphOpen ? " is-graph-dimmed" : ""}${
          marksVisible ? "" : " is-marks-hidden"
        }`}
        onKeyUp={inspectSelection}
        onMouseUp={inspectSelection}
        ref={contentRef}
      >
        <article className="thin-reading__article" data-testid="thin-reading-node">
          {paperTypeLabel ? <div className="thin-reading__article-meta">{paperTypeLabel}</div> : null}
          <div className="thin-reading__support-mode">{supportModeLabels[supportMode]}</div>
          {closureState === "near_boundary" ? (
            <section className="thin-reading__near-boundary" aria-label={labels.nearBoundary}>
              <strong>{labels.nearBoundary}</strong>
              <span>{labels.nearBoundaryReason}</span>
            </section>
          ) : null}
          {supportMode === "ai_interpretation" ? (
            <section
              aria-label={aiInterpretationLabels.title}
              className="thin-reading__ai-interpretation-notice"
              role="note"
            >
              <WarningRegular aria-hidden="true" />
              <span>
                <strong>{aiInterpretationLabels.title}</strong>
                <span>{aiInterpretationLabels.disclosure}</span>
              </span>
            </section>
          ) : null}
          <h2>{activeNode.title}</h2>
          <ThinReadingVisualizationRegion
            artifacts={activeVisualizations}
            onFeedback={visualizationCapability?.allowed ? submitVisualizationFeedback : undefined}
            onRegenerate={visualizationCapability?.enabled && visualizationCapability.allowed &&
              visualizationCapability.explicitRequestsAllowed && visualizationStatus?.status !== "generating" &&
              visualizationStatus?.status !== "planning" ? onRequestVisualization : undefined}
            explicit={Boolean(resolveThinReadingVisualizationIntentRequest(activeNode.source)) || visualizationStatus?.status === "omitted"}
            onDeepDiveTarget={(target) => void generateBranch({ kind: "visualization_target", target })}
            status={visualizationStatus}
          />
          <section data-testid="thin-reading-prose">
            {activeNode.evidence.readingReview ? <p role="note" className="thin-reading__review-note">{activeNode.evidence.readingReview.note}</p> : null}
            <div
              className="thin-reading__summary"
              data-thin-reading-annotation-target="node_summary"
              data-thin-reading-layer-body
              data-testid="thin-reading-summary"
            >
              <ThinReadingMarkdown
                activeAnchorId={activeAnchor?.id}
                anchors={anchors}
                generating={generationInProgress}
                locale={locale}
                marksVisible={marksVisible}
                paperAnchors={paperAnchors}
                onDeepen={(excerpt, sentence) => void generateBranch({
                  kind: "selected_text",
                  excerpt,
                  ...(sentence.evidenceIds.length > 0 ? { evidenceIds: sentence.evidenceIds } : {}),
                  ...(sentence.externalKnowledge.length > 0 ? { externalSourceIds: sentence.externalKnowledge } : {}),
                  requestedOutput: "explanation"
                })}
                onSelectAnchor={toggleActiveAnchor}
                sentences={summarySentences}
                summary={activeNode.summary}
                renderReferences={(sentence) => <>
                    {sentence.evidenceIds.map((evidenceId, evidenceIndex) => {
                      const span = paperEvidenceSpans.find((candidate) => candidate.id === evidenceId);
                      const canOpenEvidence = Boolean(
                        span &&
                        onOpenEvidence &&
                        typeof span.page === "number" &&
                        Number.isFinite(span.page)
                      );
                      return (
                        <sup key={`${sentence.id}-${evidenceId}`}>
                          {canOpenEvidence ? (
                            <button
                              aria-label={labels.evidenceOpen(sentence.text, evidenceIndex + 1)}
                              className="thin-reading__summary-marker"
                              onClick={(event) => openSummaryMarkerEvidence(event, span!)}
                              title={paperAnchors.find((anchor) => anchor.id === evidenceId)
                                ? paperAnchorLabel(paperAnchors.find((anchor) => anchor.id === evidenceId)!) : "来源待关联"}
                              type="button"
                            >
                              {labels.evidencePaper(evidenceIndex + 1)}
                            </button>
                          ) : (
                            <span
                              className="thin-reading__summary-marker is-static"
                              title="来源位置未记录"
                            >
                              {labels.evidencePaper(evidenceIndex + 1)}
                            </span>
                          )}
                        </sup>
                      );
                    })}
                    {sentence.externalKnowledge.map((sourceId, sourceIndex) => {
                      const source = externalSourceById.get(sourceId);
                      return (
                        <sup key={`${sentence.id}-${sourceId}`}>
                          {source ? (
                            <a
                              aria-label={labels.evidenceExternalOpen(source.title)}
                              className="thin-reading__summary-marker"
                              data-thin-reading-annotation-target="external_knowledge"
                              data-thin-reading-external-source={source.id}
                              href={source.url}
                              onClick={preserveTextSelection}
                              rel="noreferrer"
                              target="_blank"
                              title={`${labels.evidenceExternalRelation(source.relation)} · ${labels.evidenceExternalTitle([source.title])}`}
                            >
                              {labels.evidenceExternal(sourceIndex + 1)}
                            </a>
                          ) : (
                            <span
                              className="thin-reading__summary-marker is-static"
                              title={labels.evidenceExternalTitle([sourceId])}
                            >
                              {labels.evidenceExternal(sourceIndex + 1)}
                            </span>
                          )}
                        </sup>
                      );
                    })}
                </>}
              />
            </div>
            <EvidenceLens report={evidenceReport}
              canOpenPassage={(passage) => !!onOpenEvidence && paperAnchors.some((anchor) => anchor.id === passage.evidenceAnchorId && !!paperAnchorOpenRequest(anchor))}
              onOpenPassage={onOpenEvidence ? (passage) => {
                const anchor = paperAnchors.find((candidate) => candidate.id === passage.evidenceAnchorId);
                const request = anchor ? paperAnchorOpenRequest(anchor) : null;
                if (request) onOpenEvidence(request);
              } : undefined} />
          </section>
          {activeLegacyEvidence ? (
            <section aria-label="旧版薄读来源" className="thin-reading__legacy-source">
              <h3>旧版薄读来源（只读）</h3>
              {activeLegacyEvidence.mermaid ? (
                <MermaidPreview code={activeLegacyEvidence.mermaid} onOpenInTab={() => onOpenVisualization?.({ code: activeLegacyEvidence.mermaid!, id: `mermaid:${artifactId}:${activeNode.id}`, kind: "mermaid", title: `${activeNode.title} · 关系与流程` })} title="关系与流程" />
              ) : null}
              {activeLegacyEvidence.interactiveDemo ? (
                <HtmlDemoPreview
                  description={activeLegacyEvidence.interactiveDemo.description}
                  html={activeLegacyEvidence.interactiveDemo.html}
                  onOpenInTab={onOpenVisualization
                    ? () => onOpenVisualization({
                        description: activeLegacyEvidence.interactiveDemo!.description,
                        html: activeLegacyEvidence.interactiveDemo!.html,
                        id: `html-demo:${artifactId}:${activeNode.id}`,
                        kind: "html_demo",
                        title: activeLegacyEvidence.interactiveDemo!.title
                      })
                    : undefined}
                  title={activeLegacyEvidence.interactiveDemo.title}
                />
              ) : null}
            </section>
          ) : null}
          <ThinReadingSourceFigures
            figures={sourceFigures.slice(0, 2)}
            nodeId={activeNode.id}
            onSelectTarget={(target: DeepDiveTargetV1) => void generateBranch({ kind: "visualization_target", target })}
          />
          {activeNode.omittedSections.length > 0 ? (
            <section className="thin-reading__omitted" aria-label={labels.omittedRegion}>
              <div className="thin-reading__omitted-actions">
                {activeNode.omittedSections.map((section) => (
                  <button
                    aria-label={labels.deepenOmittedSection(section.label)}
                    disabled={generationInProgress}
                    key={section.id}
                    onClick={() => advanceOmittedSection(section.sectionKey, section.label)}
                    type="button"
                  >
                    <span className="thin-reading__omitted-copy">
                      <span className="thin-reading__omitted-cue">{labels.deepenOmittedAction}</span>
                      <span className="thin-reading__omitted-topic">{section.label}</span>
                    </span>
                    <span className="thin-reading__omitted-icon">
                      <ArrowRightRegular aria-hidden="true" />
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}
          {visibleGenerationError ? <div className="thin-reading__error">{visibleGenerationError}</div> : null}
          {onRetryInterruptedBranch ? (
            <div className="thin-reading__recovery">
              <button disabled={generationInProgress || retryingInterruptedBranch} onClick={() => void retryInterruptedBranch()} type="button">
                {retryingInterruptedBranch ? labels.retryingInterrupted : labels.retryInterrupted}
              </button>
              <small>{labels.retryInterruptedDescription}</small>
            </div>
          ) : null}
          <section className="thin-reading__annotations" aria-label={labels.annotationRegion}>
            <div className="thin-reading__annotation-toolbar">
              <h3>{labels.annotate}</h3>
              <label>
                <input
                  checked={document.annotationSettings.autoPublic}
                  onChange={(event) => update(setThinReadingAutoPublic(document, event.currentTarget.checked))}
                  type="checkbox"
                />
                {labels.autoPublic}
              </label>
            </div>
            {nodeAnnotations.length > 0 ? nodeAnnotations.map((annotation) => (
              <article className="thin-reading__annotation" key={annotation.id}>
                <small>{annotation.excerpt}</small>
                {editingAnnotationId === annotation.id ? (
                  <>
                    <textarea
                      aria-label={labels.editAnnotation}
                      disabled={syncingIntuecho}
                      onChange={(event) => setEditingAnnotationBody(event.target.value)}
                      value={editingAnnotationBody}
                    />
                    <div className="thin-reading__annotation-actions">
                      <button disabled={syncingIntuecho} onClick={() => {
                        updateAndSyncPublic(updateThinReadingAnnotation(document, annotation.id, editingAnnotationBody));
                        setEditingAnnotationId(null);
                      }} type="button">{labels.save}</button>
                      <button disabled={syncingIntuecho} onClick={() => setEditingAnnotationId(null)} type="button">{labels.cancel}</button>
                    </div>
                  </>
                ) : (
                  <>
                    <p>{annotation.body}</p>
                    {annotation.visibility === "pending_public" ? <span className="thin-reading__pending">{labels.pendingSync}</span> : null}
                    {annotation.syncState?.status === "synced" && annotation.visibility === "pending_public" ? <span className="thin-reading__pending">{labels.synced}</span> : null}
                    {annotation.publication?.retractReceipt ? <span className="thin-reading__pending">{labels.retracted}</span> :
                      pendingRetractions.some((item) => item.id === annotation.id) ? <span className="thin-reading__pending">{labels.retractionPending}</span> : null}
                    {annotation.syncState?.status === "failed" ? <span className="thin-reading__pending">{labels.syncFailed}</span> : null}
                    <div className="thin-reading__annotation-actions">
                      <label>
                        <input
                          checked={annotation.visibility === "pending_public"}
                          disabled={syncingIntuecho || Boolean(annotation.publication?.pendingRetract || annotation.publication?.retractReceipt)}
                          onChange={(event) => updateAndSyncPublic(setThinReadingAnnotationPublic(document, annotation.id, event.currentTarget.checked))}
                          type="checkbox"
                        />
                        {labels.public}
                      </label>
                      <button disabled={syncingIntuecho} onClick={() => {
                        setEditingAnnotationId(annotation.id);
                        setEditingAnnotationBody(annotation.body);
                      }} type="button">{labels.edit}</button>
                      <button disabled={syncingIntuecho || (!annotation.publication?.retractReceipt && Boolean(annotation.publication?.pendingOperation ||
                        annotation.publication?.pendingRetract || annotation.publication?.remoteAnnotationId || annotation.syncState?.status === "synced"))}
                        onClick={() => update(deleteThinReadingAnnotation(document, annotation.id))} type="button">{labels.delete}</button>
                    </div>
                  </>
                )}
              </article>
            )) : <p className="thin-reading__annotation-empty">{labels.annotationEmpty}</p>}
            {pendingPublicQueue.length + pendingRetractions.length > 0 ? (
              <div className="thin-reading__pending-summary">
                <span>{pendingRetractions.length ? labels.retractionPending : labels.pendingSync} · {pendingPublicQueue.length + pendingRetractions.length}</span>
                <button disabled={!onSyncIntuecho || syncingIntuecho} onClick={() => void syncIntuecho()} type="button">{labels.syncNow}</button>
              </div>
            ) : null}
          </section>
        </article>

        {intuechoCollapsed ? (
          <button
            aria-expanded="false"
            aria-label={labels.expandIntuecho}
            className="thin-reading__intuecho-floating"
            onClick={() => setIntuechoCollapsed(false)}
            title={labels.expandIntuecho}
            type="button"
          >
            <LightbulbRegular aria-hidden="true" />
          </button>
        ) : (
          <aside className="thin-reading__intuecho" aria-label={labels.recommendationRegion}>
                <button
                  aria-expanded="true"
                  aria-label={labels.collapseIntuecho}
                  className="thin-reading__intuecho-toggle"
                  onClick={() => setIntuechoCollapsed(true)}
                  title={labels.collapseIntuecho}
                  type="button"
                >
                  <ChevronRightRegular aria-hidden="true" />
                </button>
            <div className="thin-reading__intuecho-mark">∿</div>
            <h2>论坛</h2>
            <p className="thin-reading__intuecho-caption">{labels.communityRecommendationCaption}</p>
            {onLoadForumFeed ? (
              <div className="thin-reading__forum-feed">
                {forumState === "loading" ? <span>正在读取共享批注…</span> : null}
                {forumState === "error" ? <span>论坛暂时无法连接。</span> : null}
                {forumState === "unmapped" ? <span>补全文献身份后可读取共享批注。</span> : null}
                {forumState === "ready" && forumPosts.length === 0 ? <span>暂无相关批注。</span> : null}
                {forumPosts.map((post) => (
                  <a
                    className="thin-reading__forum-post"
                    href={`${import.meta.env.VITE_FORUM_WEB_URL ?? "http://127.0.0.1:5174"}/?literatureId=${encodeURIComponent(forumLiteratureId ?? "")}`}
                    key={post.id}
                    rel="noreferrer"
                    target="_blank"
                  >
                    <strong>{post.title ?? "共享批注"}</strong>
                    <span>{post.body}</span>
                    <small>{post.author_name} · 有帮助 {post.helpful}</small>
                  </a>
                ))}
              </div>
            ) : null}
                {resolvedCommunityRecommendationState.status === "unconfigured" ? (
                  <p className="thin-reading__recommendation-empty">{labels.communityRecommendationUnconfigured}</p>
                ) : null}
                {resolvedCommunityRecommendationState.status === "unavailable" ? (
                  <p className="thin-reading__recommendation-empty">{labels.communityRecommendationUnavailable}</p>
                ) : null}
                {resolvedCommunityRecommendationState.status === "loading" ? (
                  <p className="thin-reading__recommendation-empty" role="status">{labels.communityRecommendationLoading}</p>
                ) : null}
                {resolvedCommunityRecommendationState.status === "error" ? (
                  <p className="thin-reading__error" role="alert">
                    {labels.communityRecommendationFailed(resolvedCommunityRecommendationState.message)}
                  </p>
                ) : null}
                {resolvedCommunityRecommendationState.status === "ready" ? (
                  resolvedCommunityRecommendationState.recommendations.length === 0 ? (
                    <p className="thin-reading__recommendation-empty">{labels.communityRecommendationEmpty}</p>
                  ) : (
                    <div className="thin-reading__recommendations">
                      {resolvedCommunityRecommendationState.recommendations.map((recommendation) => (
                        <div
                          className={`thin-reading__recommendation${expandedRecommendationId === recommendation.id ? " is-expanded" : ""}`}
                          data-thin-reading-annotation-target="recommendation"
                          data-thin-reading-recommendation-id={recommendation.id}
                          key={recommendation.id}
                          onClick={() => setExpandedRecommendationId((current) => current === recommendation.id ? null : recommendation.id)}
                        >
                          <strong>{recommendation.relationship}</strong>
                          <small className="thin-reading__recommendation-source">{labels.communityRecommendation}</small>
                          <span>{recommendation.note}</span>
                          <div className="thin-reading__recommendation-actions">
                            <button onClick={(event) => { event.stopPropagation(); annotateBlock({
                              excerpt: recommendation.note,
                              target: { kind: "recommendation", nodeId: activeNode.id, recommendationId: recommendation.id }
                            }); }} type="button">{labels.annotate}</button>
                            <a href={`${import.meta.env.VITE_FORUM_WEB_URL ?? "http://127.0.0.1:5174"}/annotations/${encodeURIComponent(recommendation.id)}`} onClick={(event) => event.stopPropagation()} rel="noreferrer" target="_blank">Web</a>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : null}
          </aside>
        )}

        {/* Inside the body, in the body's own coordinates: the layer scrolls with the article and
            never re-lays-out while the reader moves through it. */}
        {associationGraphOpen ? (
          <AssociationGraphLayer
            activeSourceId={activeSourceId}
            anchors={graphAnchorViews}
            documentHeight={anchorMeasurement.height}
            focusedAnchorId={activeAnchorId}
            frameWidth={anchorMeasurement.width}
            onClose={popAssociationStage}
            onFocusAnchor={setActiveAnchorId}
            onSelectSource={selectAssociationSource}
            paperEdges={paperRelations.edges}
            sourcesByAnchor={anchorSourcesByAnchorId}
          />
        ) : null}
      </div>

      {associationGraphOpen ? (
        <AssociationReadingOverlay
          activeSource={activeSource}
          anchorCount={graphAnchorViews.length}
          anchored="viewport"
          emptyAnchorsMessage="这一节的正文没有可展开的概念。"
          emptySourcesMessage="这些概念还没有检索到可验证的关联文献。"
          onAddToLibrary={onPromoteExternalPaperToLibrary
            ? (source) => void runAnchorPaperAction(source, onPromoteExternalPaperToLibrary)
            : undefined}
          onClose={popAssociationStage}
          onOpenFullText={onOpenExternalFullText
            ? (source) => void runAnchorPaperAction(source, onOpenExternalFullText)
            : undefined}
          onSelectSource={selectAssociationSource}
          sourceCount={graphSourceCount}
        />
      ) : null}

      {pendingBranch ? <GenerationPromptDialog task="thin_reading" title="深入薄读" onClose={() => setPendingBranch(undefined)} onConfirm={(systemPrompt) => {
        const source = pendingBranch; setPendingBranch(undefined); void runBranch(source, systemPrompt);
      }} /> : null}
      {selection ? (
        <SelectionToolbar range={selection.range} close={() => setSelection(null)}>
          {selection.target.kind === "node_summary" ? (
            <Input size="small" aria-label={labels.deepenPrompt} placeholder={labels.deepenPrompt}
              maxLength={600} value={prompt} onChange={(_, data) => setPrompt(data.value)} />
          ) : <strong>{labels.annotate}</strong>}
          {selection.target.kind === "node_summary" && (
            <div className="thin-reading__selection-actions">
              <Button appearance="subtle" icon={<LightbulbRegular />} size="small" type="button" disabled={generationInProgress} onClick={() => {
                const source = buildSelectionBranchSource({ promptText: ("请解释所选文字，说明术语和上下文。" + prompt).slice(0, 600), requestedOutput: "explanation" });
                if (source) { setSelection(null); setPrompt(""); void generateBranch(source); }
              }}>解释</Button>
              <Button size="small" appearance="subtle" icon={<BranchForkRegular />} disabled={generationInProgress}
                onClick={() => void deepenSelection()} type="button">{labels.deepen}</Button>
              <Button size="small" appearance="subtle" icon={<DataPieRegular />} type="button"
                aria-expanded={selectionPanel === "chart"} onClick={() => setSelectionPanel(selectionPanel === "chart" ? undefined : "chart")}>
                生成图解
              </Button>
              <Button size="small" appearance="subtle" icon={<CommentRegular />} type="button"
                aria-expanded={selectionPanel === "annotation"} onClick={() => setSelectionPanel(selectionPanel === "annotation" ? undefined : "annotation")}>
                {labels.annotate}
              </Button>
            </div>
          )}
          {selectionPanel === "chart" && (
            <div className="thin-reading__chart-picker" aria-label="快捷命令列表" role="group">
              {selectionQuickCommands.map((command) => {
                const cap = visualizationCapability;
                const reason = !cap ? "" : !cap.allowed || !cap.explicitRequestsAllowed ? "暂无权限"
                  : !cap.enabled ? "请先启用图解" : !cap.serviceAvailable ? "服务不可用"
                  : !cap.quota.available ? "额度不足"
                  : command.modality && !cap.availableModalities.includes(command.modality) ? "暂未配置" : "";
                return <Button size="small" key={command.quickCommand} type="button" aria-label={command.label}
                  disabled={generationInProgress || Boolean(reason)}
                  onClick={() => void runSelectionQuickCommand(command)}>
                  {command.label}{reason && <small> · {reason}</small>}
                </Button>;
              })}
            </div>
          )}
          {selectionPanel === "annotation" && (
            <div className="thin-reading__selection-note">
              <Input size="small" aria-label={labels.annotate} placeholder="写下批注" value={annotationBody}
                onChange={(_, data) => setAnnotationBody(data.value)} />
              <Checkbox checked={annotationPublic} label={labels.public} onChange={(_, data) => setAnnotationPublic(data.checked === true)} />
              <Button size="small" appearance="primary" disabled={!annotationBody.trim()} onClick={saveSelectionAnnotation} type="button">
                {labels.saveAnnotation}
              </Button>
            </div>
          )}
        </SelectionToolbar>
      ) : null}
    </main>
  );
}
