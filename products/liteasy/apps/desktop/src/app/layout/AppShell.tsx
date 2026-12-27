import { Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button as CloseButton } from "@fluentui/react-components";
import { useAutomaticVisualizations } from "../controllers/useAutomaticVisualizations";
import { useArtifactStorageController } from "../controllers/useArtifactStorageController";
import { persistRasterAssets } from "../features/visualization/rasterAssetClient";
import { prepareVisualizationSource } from "../features/visualization/prepareVisualizationSource";
import { useWorkspaceTrash } from "../controllers/useWorkspaceTrash";
import { WorkspaceTrashDialog } from "../features/notes/WorkspaceTrashDialog";
import { usePdfProcessingController } from "../controllers/usePdfProcessingController";
import { useInboxController } from "../controllers/useInboxController";
import { InboxStartupDialog } from "../features/inbox/InboxStartupDialog";
import { InboxPanel } from "../features/inbox/InboxPanel";
import { usePickerReaderActivity } from "../controllers/useContextPickerCatalog";
import { useResearchSkillsController } from "../controllers/useResearchSkillsController";
import { ResearchSkillsContext } from "../features/research-skills/researchSkillsPort";
import { SurfaceErrorBoundary, SurfaceRenderer } from "../shared/ui/SurfaceErrorBoundary";
import { projectLibraryPaperInventory } from "../controllers/libraryPaperInventory";
import { DocumentExportContext } from "../features/document-export/documentExportPort";
import { useCommunitySourceController } from "../controllers/useCommunitySourceController";
import { useSpaceOperationsController } from "../controllers/useSpaceOperationsController";
import { usePublicationPreview } from "../features/forum/usePublicationPreview";
import { normalizePublicationActorBinding } from "../features/forum/publicationActorBinding";
import { assertExternalPaperSources } from "../features/models/externalSourcePolicy";
import { getRecoveryRuntime, localWorkspaceScope } from "../features/local-recovery/runtimeProfile";
import { revealResource } from "../features/resource-links/resourceReveal";
import { useGlobalSearchController } from "../controllers/useGlobalSearchController";
import { GlobalSearchDialog } from "../features/global-search/GlobalSearchDialog";
import { MarkdownEditingContext } from "../features/markdown/MarkdownEditingContext";
import { BibliographicMetadataEditor } from "../features/library/BibliographicMetadataEditor";
import { useResourceLinksController } from "../controllers/useResourceLinksController";
import { ResourceReferencesContext } from "../features/resource-links/ResourceReferencesContext";
import { useBibliographicMetadataController } from "../controllers/useBibliographicMetadataController";
import { useEmptyDockRegionsController } from "../controllers/useEmptyDockRegionsController";
import { VisualAssetContext } from "../features/visual-blocks/AssetImage";
import { useExtensionStudioController } from "../controllers/useExtensionStudioController";
import { WorkflowStudio } from "../features/workflow-studio/WorkflowStudio";
import { useExtensionWorkflowController } from "../controllers/useExtensionWorkflowController";
import { WorkflowInvocation, WorkflowRuns } from "../features/workflows/WorkflowViews";
import { useExtensionWorkbenchController } from "../controllers/useExtensionWorkbenchController";
import { ExtensionWorkbenchContext } from "../features/extensions/extensionWorkbenchContext";
import { ExtensionViewHost } from "../features/extensions/ExtensionViews";
import { createWorkspacePageRestorer } from "../controllers/createWorkspacePageRestorer";
import { WorkspacePageSwitcher } from "../features/workspace/WorkspacePageSwitcher";
import type { WorkspacePageTarget } from "../features/workspace/pageHistory";
import { liteasyPath } from "../features/resource-filesystem/liteasyPath";
import { RecommendationDetails } from "../features/recommendations/RecommendationDetails";
import { RecommendationDiscoveryPage, type RecommendationMode } from "../features/recommendations/RecommendationDiscoveryPage";
import { createProfileMemoryGenerator } from "../features/profile/profileMemoryModel";
import { createAgentAssetNavigator } from "../controllers/agent/createAgentAssetNavigator";
import { createNoteFileService } from "../features/note-files/noteFileService";
import { usePaperAttachmentController } from "../controllers/usePaperAttachmentController";
import { PaperNoteEditor } from "../features/paper-projects/PaperNoteEditor";
import { useExternalNoteController } from "../controllers/useExternalNoteController";
import { ExternalNoteEditor } from "../features/note-files/ExternalNoteEditor";
import { useWindowControls } from "../controllers/useWindowControls";
import { useImmersiveReadingController } from "../controllers/useImmersiveReadingController";
import { GenerationPromptContext } from "../features/ai-prompts/GenerationPromptContext";
import { useLiteratureGuideController } from "../controllers/useLiteratureGuideController";
import { ImmersiveReadingControls } from "./ImmersiveReadingControls";
import { WorkspaceCommandBar } from "./WorkspaceCommandBar";
import { FileStatusBar } from "./FileStatusBar";
import { useRecommendationLibraryController } from "../controllers/useRecommendationLibraryController";
import { noteFileStatus, paperFileStatus, readingFileStatus, usePdfFileStatus, useWorkspaceShellController } from "../controllers/useWorkspaceShellController";
import type { WorkspaceSurface } from "../features/workspace/workspaceShell.types";
import { useWebDavSyncController } from "../controllers/useWebDavSyncController";
import { useDeviceControlController } from "../controllers/useDeviceControlController";
import { DeviceControlContext } from "../features/device-control/DeviceControlPanel";
import { useReadingLibraryController } from "../controllers/useReadingLibraryController";
import { ReadingLibrarySurface } from "../features/reading-library/ReadingLibrarySurface";
import { ResourceLocationButton } from "../features/resource-filesystem/ResourceLocationButton";
import { artifactResourceScope } from "../features/resource-filesystem/artifactResourceProvider";
import { paperCitationOpenRequest } from "../features/paper-anchors/paperAnchorEntity";
import { useAssistantContextCatalog } from "../controllers/useAssistantContextCatalog";
import { usePaperProjectsController } from "../controllers/usePaperProjectsController";
import { useArtifactSessionNavigationController } from "../controllers/useArtifactSessionNavigationController";
import { usePdfMetadataImportController } from "../controllers/usePdfMetadataImportController";
import { extractPdfRecognitionEvidence } from "../features/import/pdfTextExtractor";
import { createPortal } from "react-dom";
import { createDockSurfaceHost, DockSurfaceSlot } from "../features/dock/DockSurfaceSlot";
import { useObjectWorkbenchController } from "../controllers/useObjectWorkbenchController";
import { useApplicationViewController } from "../controllers/useApplicationViewController";
import { useWorkbenchNavigationController } from "../controllers/useWorkbenchNavigationController";
import { useNotesController } from "../controllers/useNotesController";
import { NotesPanel } from "../features/notes/NotesPanel";
import { ResearchWorkbench } from "../features/research-loop/ResearchWorkbench";
import { OrganizationSidebarPanel } from "../features/organization/OrganizationSidebarPanel";
import { useResearchWorkbenchController } from "../controllers/useResearchWorkbenchController";
import { NotesContext } from "../features/notes/notesPort";
import { refOf, objectLink } from "../features/objects/object.types";
import { makeObjectTransfer, writeObjectTransfer } from "../features/object-transfer/objectTransfer";
import { PAPER_CONTEXT_MIME } from "../features/object-transfer/contextTransfer";
import { dockItemRegistry, isBaseDockRegionId, isExtensionDockItemId } from "../features/dock/dockRegistry";
import { useHelpController } from "../controllers/useHelpController";
import { useOnboardingController } from "../controllers/useOnboardingController";
import { OnboardingContext } from "../features/onboarding/onboardingContext";
import { OnboardingTour } from "../features/onboarding/OnboardingTour";
import { useWorkbenchCommandsController } from "../controllers/useWorkbenchCommandsController";
import { useWorkbenchStartController } from "../controllers/useWorkbenchStartController";
import { WorkbenchCommandAvailabilityContext, WorkbenchCommandsContext } from "../features/workbench/workbenchCommandsContext";
import { WorkbenchCommandsDialog } from "../features/workbench/WorkbenchCommandsDialog";
import { HelpPanel } from "../features/help/HelpPanel";
import { HelpContext } from "../features/help/helpContext";
import { builtinHelpProviders } from "../features/help/builtinHelpProvider";
import type { HelpContentProvider } from "../features/help/help.types";
import { ObjectWorkbenchContext } from "../features/objects/objectWorkbenchPort";
import { LocalMcpContext } from "../features/local-mcp/localMcpContext";
import { useLocalAssetMcp } from "../controllers/agent/useLocalAssetMcp";
import { ObjectWorkbench } from "../features/boards/ObjectWorkbench";
import { usePdfQuickAskController } from "../controllers/usePdfQuickAskController";
import { transferQuickAskToConversation } from "../features/pdf/quickAskTransfer";
import { useSelectionLookupController } from "../controllers/useSelectionLookupController";
import { usePaperServicesController } from "../controllers/usePaperServicesController";
import type { CSSProperties } from "react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWorkspaceActions } from "../features/workspace/useWorkspaceActions";
import { useRegisteredWorkspaceActions } from "../features/workspace/useRegisteredWorkspaceActions";
import type { ImportJob, MineruFigure } from "../features/import/import.types";
import { loadPdfBytesForImport } from "../features/import/pdfSourceClient";
import { PaperResourceTab } from "../features/import/PaperResourceTab";
import { PaperReadingWorkspace } from "../features/paper-reading/PaperReadingWorkspace";
import type { PaperResourceKind } from "../features/import/paperResource.types";
import { VisualizationTab } from "../features/visualization/VisualizationTab";
import type { VisualizationTabData } from "../features/visualization/visualization.types";
import type { RetrievalChunk } from "../features/retrieval/retrieval.types";
import { cloneSettingsState } from "../features/settings/settingsStateHelpers";
import type { SettingsState } from "../features/settings/settings.types";
import { resolveTypography } from "../features/settings/typography";
import { resolvePdfReadingBackground } from "../features/settings/viewSettings";
import { useProfileActions } from "../features/profile/useProfileActions";
import {
  createAcademicProfileExport,
  downloadAcademicProfileExport
} from "../features/profile/profileExport";
import type { ControlPlaneTransport } from "../features/models/controlPlaneClient";
import {
  createBearerModelTransport,
  type ModelTransport
} from "../features/models/modelHttpClient";
import { usePolicySync } from "../features/models/usePolicySync";
import { useModelSettingsActions } from "../features/models/useModelSettingsActions";
import {
  resolveCloudEndpoint,
  shouldApplyLocalDevCloudDefaults,
  type DevCloudEnvLike
} from "../features/models/localDevCloudEndpoint";
import { ArtifactTabs } from "../features/artifacts/ArtifactTabs";
import { AiWorkbenchDialog } from "../features/ai-workbench/AiWorkbenchDialog";
import { useAiWorkbenchController } from "../controllers/useAiWorkbenchController";
import type {
  ArtifactOutlineNode,
  ArtifactTaskStage,
  ArtifactType,
  ThinReadingVisualizationGenerationRequest
} from "../features/artifacts/artifact.types";
import type { PendingVisualizationRequest } from "../features/visualization/visualizationPendingRequestStore";
import type { VisualizationArtifactV1 } from "../features/visualization/visualizationArtifact.types";
import { createAssistantHistoryPersistence, createScopedAssistantHistoryPersistence } from "../features/assistant/assistantHistoryPersistence";
import type { ArtifactResultClient } from "../features/artifacts/artifactResultClient";
import { ArtifactBackupPanel } from "../features/artifacts/ArtifactBackupPanel";
import { createArtifactExportClient } from "../features/artifacts/artifactExportClient";
import type { AgentArtifactGenerationOptions } from "../features/artifacts/useArtifactActions";
import type { AgentRun } from "../features/agent-api/agentApi.types";
import type { AccountTransport } from "../features/account/accountSessionClient";
import {
  unavailableMultimodalVisualizationCapability,
  type AccountCapabilitiesTransport,
  type MultimodalVisualizationCapability
} from "../features/account/accountCapabilitiesClient";
import { setMultimodalVisualizationPreference } from "../features/visualization/visualizationControlPlaneClient";
import { getAccountSessionGeneration, loadStoredAccountSession } from "../features/account/accountSessionStorage";
import type { RecommendationTransport } from "../features/recommendations/recommendationClient";
import type { DocumentMetadataTransport } from "../features/metadata/documentMetadataClient";
import type { OrganizationListTransport } from "../features/organization/organizationListClient";
import type { OrganizationSummaryTransport } from "../features/organization/organizationSummaryClient";
import type { OrganizationSharedLibraryManifestTransport } from "../features/organization/organizationSharedLibraryManifestClient";
import { ActivityBar, type ActivityView } from "./ActivityBar";
import { LeftPane, type LeftPaneProps, type LeftRailView } from "./LeftPane";
import { AppDialogs } from "./AppDialogs";
import { ReaderPane } from "./ReaderPane";
import { AssistantSidebar } from "./AssistantSidebar";
import { useAppShellStores } from "./useAppShellStores";
import { useConnectivity } from "../features/network/useConnectivity";
import { PaneResizer } from "./PaneResizer";
import { defaultPaneLayout } from "./paneLayout.types";
import { usePaneLayout } from "./usePaneLayout";
import { useLocalLibrary } from "../features/library/useLocalLibrary";
import type { LibraryPaperChildItem } from "../features/library/LibraryPane";
import type { LocalLibrarySnapshot } from "../features/library/localLibrary.types";
import {
  backupLocalLibrary,
  moveLocalLibraryResource,
  listLegacyLocalLibraryRoots,
  openLocalLibraryInFileManager,
  persistDroppedPdfFiles,
  persistZoteroPdfDirectory,
  readLocalLibraryPdf,
  selectLegacyLocalLibraryRoot,
  setLocalLibraryRoot
} from "../features/library/libraryFileSystemClient";
import { isPaperCacheAvailable } from "../features/library/paperCacheClient";
import { resolveReaderPaper } from "../features/library/cachedReaderPapers";
import { createCloudLibraryStorageClient } from "../features/library/cloudLibraryStorageClient";
import { useWorkspaceSelectionController } from "../controllers/useWorkspaceSelectionController";
import { useCloudAccountController } from "../controllers/useCloudAccountController";
import { useArtifactWorkflowController } from "../controllers/useArtifactWorkflowController";
import { useArtifactExportController } from "../controllers/useArtifactExportController";
import { useKnowledgeSyncController } from "../controllers/useKnowledgeSyncController";
import { useOrganizationShellController } from "../controllers/useOrganizationShellController";
import { useOriginalFileOpenController } from "../controllers/useOriginalFileOpenController";
import { useExternalPaperController } from "../controllers/useExternalPaperController";
import { useLibraryResourceTransferController } from "../controllers/useLibraryResourceTransferController";
import { useTeamAnnotationController } from "../controllers/useTeamAnnotationController";
import {
  createPersistPaperLiterature,
  usePdfAnnotationPublicationController
} from "../controllers/usePdfAnnotationPublicationController";
import type {
  ActionContext,
  DockMoveItemId,
  DockMoveTargetRegion
} from "../features/skills/actionRegistry";
import type { ReaderConversationContext } from "../features/assistant/assistantContext.types";
import { executeUIDslActionRef } from "../features/agent-runtime/dynamicActionExecutor";
import { DynamicCanvas } from "../features/generative-ui/DynamicCanvas";
import type { PdfEvidenceTarget } from "../features/pdf/PdfReader";
import type { Paper } from "../features/workspace/workspace.types";
import { cloneWorkspaceState } from "../features/workspace/workspaceStateHelpers";
import { literatureMetadataRepository } from "../features/paper-identity/literatureMetadataRepository";
import { createLiteratureAuthorityClient } from "../features/paper-identity/literatureAuthorityClient";
import { createPdfLiteratureHints } from "../features/paper-identity/literatureRecord";
import type { LiteratureRecord, LiteratureRelation } from "../features/paper-identity/literature.types";
import { literatureVersionOpenTarget } from "../features/forum/literatureVersioning";
import { canManageOrganizationLibrary } from "../features/organization/organizationStoragePolicy";
import { useForumController } from "../features/forum/useForumController";
import type { UIDslActionRef, UIDslDocument } from "../features/generative-ui/generativeUi.types";
import { generateWorkbenchOverlayUIDslDocument } from "../features/generative-ui/uiDslGenerator";
import { DockRegion } from "../features/dock/DockRegion";
import { useDockLayout } from "../features/dock/useDockLayout";
import type { DockItemId, DockRegionId } from "../features/dock/dock.types";
import { DockLayoutControls } from "./DockLayoutControls";
import { DocumentPdfRegular, DocumentTextRegular, ImageMultipleRegular } from "@fluentui/react-icons";
import {
  createGeneratedThemeStyle,
  type GeneratedThemeInput
} from "../features/theme/generatedTheme";
import { useAssistantAgentController } from "../controllers/agent/useAssistantAgentController";
import { runAgentArtifactAnalysis } from "../controllers/agent/runAgentArtifactAnalysis";
import { usePaperTranslationController } from "../controllers/usePaperTranslationController";
import { useExtensionRuntimeController } from "../controllers/useExtensionRuntimeController";
import type { PluginSandboxTransport } from "../features/extensions/pluginBuilder";
import { getActiveModelEndpoint, getActiveModelProvider, getModelForSettings } from "../features/models/modelPolicy";
import type { AcademicProfileTransport } from "../features/profile/academicProfileClient";

type AppShellProps = {
  helpProviders?: readonly HelpContentProvider[];
  accountCapabilitiesTransport?: AccountCapabilitiesTransport;
  accountTransport?: AccountTransport;
  academicProfileTransport?: AcademicProfileTransport;
  controlPlaneTransport?: ControlPlaneTransport;
  documentMetadataTransport?: DocumentMetadataTransport;
  initialOpenReaderPaperIds?: string[];
  initialSettings?: Partial<SettingsState>;
  initialPapers?: Paper[];
  localDevCloudEnv?: DevCloudEnvLike;
  organizationListTransport?: OrganizationListTransport;
  organizationSharedLibraryManifestTransport?: OrganizationSharedLibraryManifestTransport;
  organizationTransport?: OrganizationSummaryTransport;
  localLibraryLoader?: () => Promise<LocalLibrarySnapshot>;
  modelTransport?: ModelTransport;
  pluginSandboxTransport?: PluginSandboxTransport;
  recommendationTransport?: RecommendationTransport;
};

type RuntimeTheme =
  | { kind: "default" }
  | { kind: "preset"; preset: "playful" }
  | { kind: "generated"; theme: GeneratedThemeInput };

type OpenPaperResource = {
  kind: PaperResourceKind;
  paperId: string;
};

type PaperMineruResources = {
  figures: MineruFigure[];
  textChunks: RetrievalChunk[];
};

function paperResourceTabId(resource: OpenPaperResource) {
  return `paper-resource-${resource.kind}-${resource.paperId}`;
}

export function AppShell({
  helpProviders = builtinHelpProviders,
  accountCapabilitiesTransport,
  accountTransport,
  academicProfileTransport,
  controlPlaneTransport,
  documentMetadataTransport,
  initialOpenReaderPaperIds = [],
  initialPapers,
  initialSettings,
  localDevCloudEnv,
  organizationListTransport,
  organizationSharedLibraryManifestTransport,
  organizationTransport,
  localLibraryLoader,
  modelTransport,
  pluginSandboxTransport,
  recommendationTransport
}: AppShellProps = {}) {
  const { artifactStore, importStoreRef, settingsStoreRef, workspaceStoreRef } = useAppShellStores(
    initialSettings,
    initialPapers
  );
  const extensionRuntime = useExtensionRuntimeController(pluginSandboxTransport
    ? {
        invokeHandler: (request) => pluginSandboxTransport.invokeHandler(request)
      }
    : undefined);
  const agentArtifactRunnerRef = useRef<(
    artifactType: ArtifactType,
    onProgress: (input: {
      agentRunId?: string;
      message: string;
      partialAnswer?: string;
      partialOutlineNodes?: ArtifactOutlineNode[];
      progress: number;
      stage: ArtifactTaskStage;
    }) => void,
    options?: AgentArtifactGenerationOptions
  ) => Promise<AgentRun>>(
    async () => {
      throw new Error("Agent artifact runner is not ready");
    }
  );
  const agentCancelRunnerRef = useRef<(runId: string, reason?: string) => Promise<void>>(
    async () => {
      throw new Error("Agent cancel runner is not ready");
    }
  );
  const assistantHistoryRef = useRef(createAssistantHistoryPersistence());
  const assistantHistoryScopeRef = useRef<string>();
  const artifactResultClientRef = useRef<ArtifactResultClient | null>(null);
  const artifactExportClientRef = useRef<ReturnType<typeof createArtifactExportClient> | null>(null);
  if (!artifactExportClientRef.current) {
    artifactExportClientRef.current = createArtifactExportClient();
  }
  const {
    error: localLibraryError,
    notice: localLibraryNotice,
    refresh: refreshLocalLibrary,
    snapshot: localLibrarySnapshot
  } = useLocalLibrary(localLibraryLoader);
  const pdfFileStatus = usePdfFileStatus();
  const windowControls = useWindowControls();
  const immersive = useImmersiveReadingController();
  const paneLayout = usePaneLayout();
  const dock = useDockLayout();
  const assistantSurfaceHost = useMemo(createDockSurfaceHost, []);
  const connectivity = useConnectivity();
  const isOnline = !getRecoveryRuntime() && connectivity.isOnline;
  const [runtimeTheme, setRuntimeTheme] = useState<RuntimeTheme>({ kind: "default" });
  const [workbenchOverlay, setWorkbenchOverlay] = useState<UIDslDocument | null>(null);
  const [activeCenterArtifactId, setActiveCenterArtifactId] = useState<string | null>(null);
  const [activeSideArtifactIds, setActiveSideArtifactIds] = useState<
    Partial<Record<DockRegionId, string>>
  >({});
  const [openReaderPaperIds, setOpenReaderPaperIds] = useState<string[]>(initialOpenReaderPaperIds);
  const webdavSync = useWebDavSyncController(openReaderPaperIds, localLibrarySnapshot?.rootPath ?? null);
  const [activeReaderPaperId, setActiveReaderPaperId] = useState<string | null>(
    initialOpenReaderPaperIds[0] ?? null
  );
  const [openPaperResources, setOpenPaperResources] = useState<OpenPaperResource[]>([]);
  const [activePaperResourceId, setActivePaperResourceId] = useState<string | null>(null);
  const [openVisualizations, setOpenVisualizations] = useState<VisualizationTabData[]>([]);
  const [activeVisualizationId, setActiveVisualizationId] = useState<string | null>(null);
  const [readerEvidenceTarget, setReaderEvidenceTarget] = useState<PdfEvidenceTarget | null>(null);
  const [registrationWelcomeMessageId, setRegistrationWelcomeMessageId] = useState(0);
  const [organizationOpenRequest, setOrganizationOpenRequest] = useState(0);
  const readerEvidenceRequestRef = useRef(0);
  const [readerConversationContext, setReaderConversationContext] =
    useState<ReaderConversationContext | null>(null);
  const latestArtifactIdRef = useRef<string | null>(null);
  const latestArtifactTaskIdRef = useRef<string | null>(null);
  const cloudAccessTokenRef = useRef<string | undefined>(undefined);

  const allowUnauthenticatedLocalDevModel = import.meta.env.DEV &&
    shouldApplyLocalDevCloudDefaults(undefined, localDevCloudEnv);
  const effectiveModelTransport = useMemo(() => modelTransport ?? createBearerModelTransport({
    allowUnauthenticatedLocalDev: allowUnauthenticatedLocalDevModel,
    getAccessToken: () => cloudAccessTokenRef.current,
    getAccountEndpoint: () => loadStoredAccountSession()?.endpoint
  }), [allowUnauthenticatedLocalDevModel, modelTransport]);
  const resolveIntuechoEndpoint = () =>
    settingsStoreRef.current.getState()["thin_reading.intuecho_endpoint"].trim() ||
    (import.meta.env.VITE_FORUM_API_URL ?? "http://127.0.0.1:4040");
  const getPublicationActorBinding = () => {
    const session = loadStoredAccountSession();
    return normalizePublicationActorBinding(session?.userId && session.issuer ? {
      endpoint: resolveIntuechoEndpoint(), issuer: session.issuer, subject: session.userId,
      scopeType: "user", scopeId: session.userId, sessionGeneration: getAccountSessionGeneration()
    } : undefined);
  };
  const publicationPreview = usePublicationPreview(getPublicationActorBinding, () => {
    const session = loadStoredAccountSession();
    const actor = getPublicationActorBinding();
    return session && actor ? { actor, name: session.name, email: session.email } : undefined;
  });
  const forum = useForumController({
    apiBaseUrl: resolveIntuechoEndpoint(),
    getSessionId: () => cloudAccessTokenRef.current,
    getActorBinding: getPublicationActorBinding
  });


  const workspaceSelection = useWorkspaceSelectionController({
    localLibrarySnapshot,
    workspaceStore: workspaceStoreRef.current
  });
  const workspaceState = workspaceSelection.model.workspaceState;
  const workspaceLabel = workspaceSelection.model.workspaceLabel;
  const workspacePaperIdentityKey = workspaceState.papers.map((paper) => paper.id).join("\u0000");
  const setWorkspaceLabel = workspaceSelection.actions.setWorkspaceLabel;
  const setWorkspaceState = workspaceSelection.actions.setWorkspaceState;
  const [settingsState, setSettingsState] = useState<SettingsState>(() =>
    cloneSettingsState(settingsStoreRef.current.getState())
  );
  useApplicationViewController({
    settings: settingsState,
    onUpdateSetting: (command) => {
      settingsStoreRef.current.apply(command);
      setSettingsState(cloneSettingsState(settingsStoreRef.current.getState()));
    }
  });
  const externalKnowledgeEndpoint = resolveCloudEndpoint(
    settingsState["models.cloud_proxy_endpoint"],
    localDevCloudEnv
  );
  const [importJobsByDocumentId, setImportJobsByDocumentId] = useState<Record<string, ImportJob>>({});
  const [cloudTreeRevisions, setCloudTreeRevisions] = useState({ collection: 0, organization: 0 });
  const savedMineruResourcesRef = useRef<Record<string, PaperMineruResources>>({});
  const [analysisHint, setAnalysisHint] = useState(
    "从顶栏 AI 工作台选择论文和能力，或在阅读页点击 AI 薄读。"
  );
  useEffect(() => {
    if (localLibraryNotice) setAnalysisHint(localLibraryNotice);
  }, [localLibraryNotice]);
  const modelSettings = useModelSettingsActions({
    localDevCloudEnv,
    onSettingsChanged: (nextSettings) => setSettingsState(cloneSettingsState(nextSettings)),
    settingsStore: settingsStoreRef.current
  });
  const readerSources = useRef<Pick<ReturnType<typeof useExternalPaperController>, "cachedReaderPapers" | "originalReaderPapers" | "loadPdfSource"> | null>(null);
  const loadPaperPdfBytes = useCallback(async (sourcePath: string) => {
    const reader = readerSources.current;
    if (reader && [...reader.originalReaderPapers, ...reader.cachedReaderPapers].some(paper => paper.sourcePath === sourcePath)) {
      return reader.loadPdfSource(sourcePath);
    }
    const hasTauriInvoke = typeof window !== "undefined" &&
      typeof (window as Window & { __TAURI_INTERNALS__?: { invoke?: unknown } }).__TAURI_INTERNALS__?.invoke === "function";
    const endpoint = resolveCloudEndpoint(
      settingsState["models.cloud_proxy_endpoint"],
      localDevCloudEnv
    );
    return loadPdfBytesForImport({
      devCloudEndpoint: endpoint,
      readTauriPdf: readLocalLibraryPdf,
      sourcePath,
      tauriAvailable: hasTauriInvoke
    });
  }, [localDevCloudEnv, settingsState]);
  const paperServices = usePaperServicesController({
    settings: settingsState, papers: workspaceState.papers, cloudEndpoint: externalKnowledgeEndpoint,
    getSessionId: () => cloudAccessTokenRef.current ?? null,
    loadPdfSource: loadPaperPdfBytes, onProgress: setAnalysisHint
  });
  const stageImportedPaperIdentityRef = useRef<((input: {
    firstPageText: string;
    paper: Paper;
  }) => Promise<void>) | null>(null);
  function revealDockRegion(regionId: DockRegionId) {
    emptyDockRegions.reveal(regionId);
    workbenchNavigation.reveal(regionId);
  }

  function toggleDockPane(pane: "left" | "right") {
    if (dockPaneCollapsed[pane]) revealDockRegion(pane);
    else paneLayout.setCollapsed(pane, true);
  }

  function openDockedLeftRailView(view: LeftRailView) {
    workbenchNavigation.open(view);
  }

  function openOrganizationPanel() {
    setOrganizationOpenRequest((value) => value + 1);
    openDockedLeftRailView("profile");
  }
  const pdfProcessing = usePdfProcessingController(settingsStoreRef.current, workspaceStoreRef.current, setWorkspaceState);
  const workspaceActions = useWorkspaceActions({
    ...pdfProcessing,
    getReaderPaper: (id) => readerSources.current?.originalReaderPapers.find(paper => paper.id === id)
      ?? readerSources.current?.cachedReaderPapers.find(paper => paper.id === id),
    importStore: importStoreRef.current,
    loadPdfSource: loadPaperPdfBytes,
    moveLocalLibraryResource,
    persistDroppedPdfFiles: typeof window !== "undefined" &&
      typeof (window as Window & { __TAURI_INTERNALS__?: { invoke?: unknown } }).__TAURI_INTERNALS__?.invoke === "function"
      ? persistDroppedPdfFiles
      : undefined,
    onAnalysisHint: setAnalysisHint,
    onImportJobsChanged: setImportJobsByDocumentId,
    onPaperIdentityReady: (input) => stageImportedPaperIdentityRef.current?.(input),
    onWorkspaceChanged: setWorkspaceState,
    ocrLanguage: settingsState["import.ocr_language"],
    workspaceStore: workspaceStoreRef.current
  });
  const mineruFiguresByPaperId = Object.fromEntries(
    Object.entries(importJobsByDocumentId).map(([paperId, job]) => [paperId, job.mineruFigures ?? []])
  ) as Record<string, MineruFigure[]>;
  const { client: artifactClient, artifactDisk, artifactScopeKey, artifactLibraryKey,
    artifactBackup, artifactBackupStatus, flushArtifactBackup, restoreArtifact } = useArtifactStorageController({
    controlPlaneEndpoint: settingsState["models.control_plane_endpoint"],
    cloudEndpoint: settingsState["models.control_plane_endpoint"],
    libraryRoot: localLibrarySnapshot?.rootPath
  });
  artifactResultClientRef.current = artifactClient;

  const multimodalVisualizationCapabilityRef = useRef<MultimodalVisualizationCapability>(
    unavailableMultimodalVisualizationCapability
  );
  const updateMultimodalVisualizationCapabilityRef = useRef<(value: unknown) => void>(() => undefined);
  const cancelVisualizationGenerationRef = useRef<(input: {
    artifactId: string;
    nodeId: string;
    reason: "preference_disabled" | "user_cancelled" | "workflow_disposed";
    requestId: string;
  }) => Promise<void>>(async () => undefined);
  const generateVisualizationRef = useRef<(
    request: ThinReadingVisualizationGenerationRequest
  ) => Promise<readonly VisualizationArtifactV1[]>>(async () => {
    throw new Error("visualization_account_session_required");
  });
  const acknowledgeVisualizationRef = useRef<(id: string) => void>(() => undefined);
  const pendingVisualizationRequestsRef = useRef<() => readonly PendingVisualizationRequest[]>(() => []);
  const resumeVisualizationGenerationRef = useRef<(
    request: PendingVisualizationRequest,
    signal: AbortSignal
  ) => Promise<readonly VisualizationArtifactV1[]>>(async () => {
    throw new Error("visualization_account_session_required");
  });

  const autoVisuals = useAutomaticVisualizations(artifactScopeKey);
  const artifactWorkflow = useArtifactWorkflowController({
    artifactStore,
    automaticThinReadingVisualization: autoVisuals?.enabled,
    modelTransport: effectiveModelTransport,
    artifactResultClient: artifactResultClientRef.current,
    loadLocalArtifactResults: () => artifactResultClientRef.current!.list(),
    artifactResultScopeKey: artifactScopeKey,
    artifactLibraryKey,
    cancelAgentRun: (runId, reason) => agentCancelRunnerRef.current(runId, reason),
    cancelThinReadingVisualization: (input) => cancelVisualizationGenerationRef.current(input),
    generateThinReadingVisualization: (request) => generateVisualizationRef.current(request),
    getGenerationSettings: () => settingsStoreRef.current.getState(),
    getAssistantLanguage: () => settingsStoreRef.current.getState()["assistant.language"],
    getActiveReaderPaper: () => {
      const paperId = activeReaderPaperId;
      return paperId
        ? workspaceStoreRef.current.getState().papers.find((paper) => paper.id === paperId) ?? null
        : null;
    },
    getImportedChunksByPaperId: workspaceActions.getImportedChunksByPaperId,
    getImportedChunksForPaperId: (paperId) =>
      importStoreRef.current.getParsedChunksByDocumentId(paperId),
    getMineruFiguresForPaperId: (paperId) => mineruFiguresByPaperId[paperId] ?? [],
    getMultimodalVisualizationCapability: () => multimodalVisualizationCapabilityRef.current,
    getIntuechoEndpoint: resolveIntuechoEndpoint,
    getIntuechoSessionId: () => cloudAccessTokenRef.current,
    getActorBinding: getPublicationActorBinding,
    confirmPublication: (preview) => publicationPreview.confirm({
      title: preview.operation === "retract" ? "确认撤回薄读批注" : "预览将公开的薄读批注",
      recipient: preview.operation === "retract" ? "从 Intuecho 撤回；已有下载副本不会被远程删除" : "Intuecho 公开批注及广场",
      body: preview.items.map((item, index) => `批注 ${index + 1}\n${item.body}`).join("\n\n"),
      excerpts: preview.items.flatMap((item, index) => (item.excerpts ?? [{ label: "选中摘录", text: item.excerpt }]).map((excerpt) => ({ label: `批注 ${index + 1} · ${excerpt.label}`, text: excerpt.text }))),
      authorProfiles: preview.items.flatMap((item, index) => {
        const profile = item.authorProfile ?? preview.authorProfile;
        return profile ? [{ label: `批注 ${index + 1} 的公开作者资料`, profile }] : [];
      }),
      action: preview.operation === "retract" ? "确认撤回" : "确认公开"
    }),
    assertCanPublishThinReading: (document) => {
      const papers = document.paperIds.map((id) => workspaceStoreRef.current.getState().papers.find((paper) => paper.id === id));
      if (!papers.length || papers.some((paper) => !paper)) throw new Error("无法确认薄读来源，批注仍保留在本机。");
      assertExternalPaperSources(papers.filter((paper): paper is Paper => Boolean(paper)));
    },
    getModelDiagnosticContext: () => {
      const settings = settingsStoreRef.current.getState();
      const provider = getActiveModelProvider(settings);
      return {
        endpoint: getActiveModelEndpoint(settings),
        model: getModelForSettings(settings),
        provider
      };
    },
    getPaperById: (paperId) => resolveReaderPaper({
      paperId,
      originalPapers: readerSources.current?.originalReaderPapers,
      cachedPapers: readerSources.current?.cachedReaderPapers ?? [],
      libraryPapers: workspaceStoreRef.current.getState().papers
    }) ?? undefined,
    getSelectedDocumentSet: () => workspaceStoreRef.current.getSelectedDocumentSet(),
    getSelectedPapers: workspaceActions.getSelectedPapers,
    isAgentModelAccessAvailable: () => Boolean(settingsStoreRef.current.getState()["models.connection_mode"] === "direct" || modelTransport || cloudAccessTokenRef.current),
    onAnalysisHint: setAnalysisHint,
    acknowledgeVisualization: (id) => acknowledgeVisualizationRef.current(id),
    pendingThinReadingVisualizations: () => pendingVisualizationRequestsRef.current(),
    queueImportForPapers: workspaceActions.queueImportForPapers,
    runAgentAnalysis: (artifactType, onProgress, options) =>
      agentArtifactRunnerRef.current(artifactType, onProgress, options),
    resumeThinReadingVisualization: (request, signal) => (
      resumeVisualizationGenerationRef.current(request, signal)
    ),
    setMultimodalVisualizationPreference: (enabled) => {
      const sessionId = cloudAccessTokenRef.current;
      if (!sessionId) {
        return Promise.reject(new Error("multimodal_visualization_preference_unavailable"));
      }
      return setMultimodalVisualizationPreference({
        enabled,
        endpoint: settingsState["models.control_plane_endpoint"],
        sessionId
      }).then((capability) => {
        updateMultimodalVisualizationCapabilityRef.current(capability);
        return capability;
      });
    }
  });
  const {
    artifactCatalog,
    artifactCatalogLoadState,
    artifactTabs,
    artifactTasks,
    thinReadingVisualizationReadyArtifacts,
    thinReadingVisualizationStatuses
  } = artifactWorkflow.model;
  const savedMineruResourcesByPaperId = workspaceState.papers.reduce<Record<string, PaperMineruResources>>(
    (resources, paper) => {
      const artifact = artifactCatalog.find((candidate) => {
        const hasMineruMaterial = (candidate.figures?.length ?? 0) > 0 ||
          (candidate.mineruTextChunks?.length ?? 0) > 0;
        return hasMineruMaterial && candidate.papers?.some((sourcePaper) => (
          sourcePaper.id === paper.id
        ));
      });
      if (artifact && !resources[paper.id]) {
        resources[paper.id] = {
          figures: artifact.figures ?? [],
          textChunks: artifact.mineruTextChunks ?? []
        };
      }
      return resources;
    },
    { ...paperServices.resources }
  );
  savedMineruResourcesRef.current = savedMineruResourcesByPaperId;

  function getPaperMineruResources(paperId: string): PaperMineruResources | null {
    const imported = importJobsByDocumentId[paperId];
    const saved = savedMineruResourcesByPaperId[paperId];
    if (imported?.status !== "parsed" && !saved) return null;
    // The offline PDF.js import may finish before a saved MinerU artifact is
    // rehydrated. Do not let that empty figure array hide high-resolution assets.
    const figureById = new Map<string, MineruFigure>();
    [...(saved?.figures ?? []), ...(imported?.mineruFigures ?? [])].forEach((figure) => {
      figureById.set(figure.id, figure);
    });
    const importedChunks = imported?.parsedChunks ?? [];
    const savedChunks = saved?.textChunks ?? [];
    // Prefer the persisted MinerU text over an earlier PDF.js fallback import;
    // mixing both creates duplicate paragraphs in the ordered reading view.
    const textChunks = importedChunks.some((chunk) => chunk.textExtraction === "mineru") || savedChunks.length === 0
      ? importedChunks
      : savedChunks;
    return {
      figures: [...figureById.values()],
      textChunks
    };
  }

  const savedMineruResourceSignature = Object.keys(paperServices.resources).sort().join("|") + artifactCatalog
    .map((artifact) => `${artifact.artifactId}:${artifact.figures?.length ?? 0}:${artifact.mineruTextChunks?.length ?? 0}`)
    .sort()
    .join("|");

  useEffect(() => {
    const restored: Record<string, ImportJob> = {};
    for (const paper of workspaceState.papers) {
      const material = savedMineruResourcesByPaperId[paper.id];
      const latestJob = importStoreRef.current.getLatestJobByDocumentId(paper.id);
      if (!material || latestJob?.parsedChunks?.some((chunk) => chunk.textExtraction === "mineru") || !paper.sourcePath) {
        continue;
      }
      // A persisted artifact is an authoritative MinerU result. Rehydrate it into
      // the import store so re-opening or regenerating a thin reading never submits
      // the same PDF to MinerU again.
      const jobId = importStoreRef.current.startImport({
        documentId: paper.id,
        sourcePath: paper.sourcePath
      });
      importStoreRef.current.markParsed(jobId, {
        chunks: material.textChunks,
        mineruFigures: material.figures,
        paperId: paper.id
      });
      const job = importStoreRef.current.getJob(jobId);
      if (job) {
        restored[paper.id] = job;
      }
    }
    if (Object.keys(restored).length > 0) {
      setImportJobsByDocumentId((current) => ({ ...current, ...restored }));
    }
  }, [artifactCatalog, savedMineruResourceSignature, workspacePaperIdentityKey]);

  function getArtifactRegion(artifactId: string): DockRegionId {
    return dock.findDynamicItemRegion(artifactId) ?? "main";
  }

  function activateArtifactSurface(artifactId: string) {
    const regionId = getArtifactRegion(artifactId);
    if (regionId === "main") {
      setActiveCenterArtifactId(artifactId);
      setActivePaperResourceId(null);
      setActiveReaderPaperId(null);
      setActiveVisualizationId(null);
      return;
    }
    setActiveSideArtifactIds((current) => ({
      ...current,
      [regionId]: artifactId
    }));
    revealDockRegion(regionId);
  }

  function selectFallbackArtifact(
    artifactId: string,
    remainingTabs: typeof artifactTabs
  ) {
    const regionId = getArtifactRegion(artifactId);
    const fallbackId = remainingTabs.find(
      (candidate) => getArtifactRegion(candidate.artifactId) === regionId
    )?.artifactId;
    if (regionId === "main") {
      if (activeCenterArtifactId === artifactId) {
        setActiveCenterArtifactId(fallbackId ?? null);
      }
      return;
    }
    setActiveSideArtifactIds((current) => {
      if (current[regionId] !== artifactId) {
        return current;
      }
      const next = { ...current };
      if (fallbackId) {
        next[regionId] = fallbackId;
      } else {
        delete next[regionId];
      }
      return next;
    });
  }

  async function deleteArtifact(artifactId: string) {
    const outcome = await artifactWorkflow.actions.deleteArtifact(artifactId);
    if (outcome.status === "error") {
      return outcome;
    }
    const remainingTabs = artifactTabs.filter(
      (candidate) => candidate.artifactId !== artifactId
    );
    selectFallbackArtifact(artifactId, remainingTabs);
    return outcome;
  }

  function moveArtifactSurface(artifactId: string, targetRegionId: DockRegionId) {
    if (!artifactTabs.some((tab) => tab.artifactId === artifactId)) {
      return;
    }
    const sourceRegionId = getArtifactRegion(artifactId);
    dock.moveDynamicItem(artifactId, targetRegionId);
    if (sourceRegionId === "main" && activeCenterArtifactId === artifactId) {
      setActiveCenterArtifactId(null);
    } else if (sourceRegionId !== "main") {
      setActiveSideArtifactIds((current) => {
        if (current[sourceRegionId] !== artifactId) {
          return current;
        }
        const next = { ...current };
        delete next[sourceRegionId];
        return next;
      });
    }
    if (targetRegionId === "main") {
      setActiveCenterArtifactId(artifactId);
    } else {
      setActiveSideArtifactIds((current) => ({
        ...current,
        [targetRegionId]: artifactId
      }));
      revealDockRegion(targetRegionId);
    }
  }

  useEffect(() => {
    const latestTask = artifactTasks[0];
    if (!latestTask || latestArtifactTaskIdRef.current === latestTask.id) {
      return;
    }
    latestArtifactTaskIdRef.current = latestTask.id;
    if (latestTask.type === "thin_reading" || latestTask.type === "paper_variables" || latestTask.recoveredAfterRestart || latestTask.status === "failed" || latestTask.status === "cancelled") return;
    const assistantRegionId = dock.findItemRegion("assistant") ?? dockItemRegistry.assistant.preferredRegion;
    dock.openItem("assistant");
    if (assistantRegionId !== "main") {
      revealDockRegion(assistantRegionId);
    }
  }, [artifactTasks]);

  useEffect(() => {
    const latestArtifactId = artifactTabs[0]?.artifactId ?? null;
    if (latestArtifactId && latestArtifactId !== latestArtifactIdRef.current) {
      latestArtifactIdRef.current = latestArtifactId;
      activateArtifactSurface(latestArtifactId);
      return;
    }

    if (
      activeCenterArtifactId &&
      !artifactTabs.some((tab) => tab.artifactId === activeCenterArtifactId)
    ) {
      setActiveCenterArtifactId(
        artifactTabs.find((tab) => getArtifactRegion(tab.artifactId) === "main")?.artifactId ?? null
      );
    }
  }, [activeCenterArtifactId, artifactTabs, dock.dynamicItemRegions]);

  const registeredWorkspaceActions = useRegisteredWorkspaceActions({
    importSelectedSet: workspaceActions.importSelectedSet,
    onAnalysisHint: setAnalysisHint,
    startArtifactAnalysis: artifactWorkflow.actions.startAnalysis
  });

  useEffect(() => {
    modelSettings.applyInjectedLocalDevCloudDefaults();
  }, []);

  const cloudAccount = useCloudAccountController({
    visualizationWorkspace: artifactLibraryKey,
    accountCapabilitiesTransport,
    accountTransport,
    getSettings: () => settingsStoreRef.current.getState(),
    isOnline,
    suppressAutomaticLoginPrompt: allowUnauthenticatedLocalDevModel || settingsState["models.connection_mode"] === "direct",
    onRegistered: () => {
      openDockedLeftRailView("profile");
      setRegistrationWelcomeMessageId((current) => current + 1);
    }
  });
  const {
    accountSession,
    loginDialogOpen
  } = cloudAccount.model;
  const inbox = useInboxController(accountSession, cloudAccount.model.controlPlaneEndpoint);
  multimodalVisualizationCapabilityRef.current = cloudAccount.model.multimodalVisualization;
  updateMultimodalVisualizationCapabilityRef.current =
    cloudAccount.actions.setMultimodalVisualizationCapability;
  cancelVisualizationGenerationRef.current = cloudAccount.actions.cancelVisualizationGeneration;
  generateVisualizationRef.current = async (request) => {
    const source = await prepareVisualizationSource(request, {
      list: artifactDisk.list,
      getPaper: (id) => workspaceStoreRef.current.getState().papers.find((paper) => paper.id === id),
      readPdf: loadPaperPdfBytes,
      getChunks: (id) => importStoreRef.current.getParsedChunksByDocumentId(id)
    });
    const result = await cloudAccount.actions.generateVisualization({ ...request, source });
    await persistRasterAssets(artifactLibraryKey, result, request.signal);
    return result;
  };
  acknowledgeVisualizationRef.current = cloudAccount.actions.acknowledgeVisualization;
  pendingVisualizationRequestsRef.current = cloudAccount.actions.pendingVisualizationRequests;
  resumeVisualizationGenerationRef.current = async (request, signal) => {
    const result = await cloudAccount.actions.resumeVisualizationGeneration(request, signal);
    await persistRasterAssets(artifactLibraryKey, result, signal);
    return result;
  };
  const assistantScopeId = localWorkspaceScope(accountSession?.userId);
  const externalPapers = useExternalPaperController({
    addExternalPdfToLibrary: workspaceActions.addExternalPdfToLibrary,
    endpoint: externalKnowledgeEndpoint,
    scopeId: assistantScopeId,
    refreshLocalLibrary,
    setActiveCenterArtifactId,
    setActiveReaderPaperId,
    setOpenReaderPaperIds,
    transport: effectiveModelTransport
  });
  readerSources.current = externalPapers;
  const { cachedReaderPapers, originalReaderPapers } = externalPapers;
  if (assistantHistoryScopeRef.current !== assistantScopeId) {
    assistantHistoryScopeRef.current = assistantScopeId;
    assistantHistoryRef.current = createScopedAssistantHistoryPersistence(
      assistantScopeId, () => assistantHistoryScopeRef.current ?? "local"
    );
  }
  cloudAccessTokenRef.current = accountSession?.sessionId;
  const deviceControl = useDeviceControlController({ session: accountSession, endpoint: cloudAccount.model.controlPlaneEndpoint,
    libraryRoot: localLibrarySnapshot?.rootPath ?? null,
    getPapers: () => workspaceStoreRef.current.getState().papers, getSettings: () => settingsStoreRef.current.getState(),
    getTransport: () => effectiveModelTransport, openPaper: openPaperInReader, refreshLibrary: refreshLocalLibrary });
  usePolicySync({
    applyModelPolicySnapshot: modelSettings.applyModelPolicySnapshot,
    controlPlaneTransport,
    getSettings: () => settingsStoreRef.current.getState(),
    sessionId: accountSession?.sessionId
  });
  const paperTranslation = usePaperTranslationController({
    modelTransport: effectiveModelTransport,
    settingsStore: settingsStoreRef.current
  });
  const selectionLookup = useSelectionLookupController({ getSettings: () => settingsStoreRef.current.getState(),
    getPaper: (id) => workspaceStoreRef.current.getState().papers.find((paper) => paper.id === id), modelTransport: effectiveModelTransport });
  const localLiteratureMode = settingsState["papers.local_mode"];
  const localProfileMode = localLiteratureMode || cloudAccount.model.cloudAvailabilityStatus !== "available";
  const profileSamplingEnabled = settingsState[localProfileMode ? "profile.local_enabled" : "profile.enabled"];
  const profileActions = useProfileActions({
    generateProfileMemory: createProfileMemoryGenerator(() => settingsStoreRef.current.getState(), effectiveModelTransport),
    localMode: localProfileMode,
    accountSession,
    controlPlaneEndpoint: settingsState["models.control_plane_endpoint"],
    onProfileSamplingChanged: (enabled) => {
      settingsStoreRef.current.apply({
        intent: "update_setting",
        target: localProfileMode ? "profile.local_enabled" : "profile.enabled",
        value: enabled
      });
      setSettingsState(cloneSettingsState(settingsStoreRef.current.getState()));
    },
    profileSamplingEnabled,
    transport: academicProfileTransport
  });
  function handleProfileExport() {
    downloadAcademicProfileExport(
      createAcademicProfileExport({ academicProfile: profileActions.academicProfile, memory: profileActions.memory.data })
    );
    profileActions.markProfileExported();
  }
  const organizationShell = useOrganizationShellController({
    accountSession,
    controlPlaneEndpoint: settingsState["models.control_plane_endpoint"],
    onAnalysisHint: setAnalysisHint,
    onLeftRailView: openDockedLeftRailView,
    onWorkspaceLabel: setWorkspaceLabel,
    onWorkspaceSync: workspaceActions.syncWorkspace,
    organizationListTransport,
    organizationSharedLibraryManifestTransport,
    organizationTransport,
    workspaceStoreRef
  });
  function logoutAndClearOrganizationState() {
    artifactWorkflow.actions.disposeThinReadingVisualizations();
    cloudAccount.actions.logoutFromCloudAccount();
    organizationShell.actions.resetOrganizationState();
  }
  const selectedPapers = workspaceActions.getSelectedPapers();
  const openReaderPapers = openReaderPaperIds.flatMap((paperId) => {
    const paper = resolveReaderPaper({
      cachedPapers: cachedReaderPapers, originalPapers: originalReaderPapers,
      libraryPapers: workspaceState.papers,
      paperId
    });
    return paper ? [paper] : [];
  });
  const activeReaderPaper =
    openReaderPapers.find((paper) => paper.id === activeReaderPaperId) ?? null;
  useEffect(() => {
    const availablePaperIds = new Set([
      ...workspaceState.papers.map((paper) => paper.id),
      ...cachedReaderPapers.map((paper) => paper.id),
      ...originalReaderPapers.map((paper) => paper.id)
    ]);
    // A passive cleanup can run after a native open has queued newer state.
    // Only prune IDs observed as missing in this render, never newly opened IDs.
    const missingPaperIds = new Set(openReaderPaperIds.filter((id) => !availablePaperIds.has(id)));
    if (missingPaperIds.size) setOpenReaderPaperIds((current) => {
      const next = current.filter((paperId) => !missingPaperIds.has(paperId));
      return next.length === current.length ? current : next;
    });
    if (activeReaderPaperId && !availablePaperIds.has(activeReaderPaperId)) {
      setActiveReaderPaperId((current) => current === activeReaderPaperId ? null : current);
    }
  }, [activeReaderPaperId, cachedReaderPapers, openReaderPaperIds, originalReaderPapers, workspaceState.papers]);
  const importedChunksByPaperId = Object.fromEntries(
    [...workspaceState.papers, ...cachedReaderPapers, ...originalReaderPapers].map((paper) => [
      paper.id,
      importStoreRef.current.getParsedChunksByDocumentId(paper.id)
    ])
  );
  const importedSelectedCount = workspaceActions.getImportedSelectedCount();
  const applyRuntimeLayoutPreset: ActionContext["applyLayoutPreset"] = (input) => {
    let message: string;
    if (input.preset === "two_column") {
      paneLayout.setCollapsed("left", true);
      message = "已切换为双栏布局。";
    } else {
      paneLayout.resetLayout();
      message = "已恢复默认布局。";
    }

    setWorkbenchOverlay(
      generateWorkbenchOverlayUIDslDocument({
        action: {
          actionId: input.preset === "two_column" ? "layout.split_two" : "layout.reset",
          input
        },
        message
      })
    );
    return message;
  };
  const applyRuntimeThemePreset: ActionContext["applyThemePreset"] = (input) => {
    let message: string;
    if (input.preset === "playful" || input.tone === "cartoon") {
      setRuntimeTheme({
        kind: "preset",
        preset: "playful"
      });
      message = "已应用卡通风格。";
    } else {
      setRuntimeTheme({
        kind: "default"
      });
      message = "已恢复默认风格。";
    }

    setWorkbenchOverlay(
      generateWorkbenchOverlayUIDslDocument({
        action: {
          actionId:
            input.preset === "playful" || input.tone === "cartoon"
              ? "theme.apply_preset"
              : "theme.reset",
          input
        },
        message
      })
    );
    return message;
  };
  const applyRuntimeGeneratedTheme: ActionContext["applyGeneratedTheme"] = (input) => {
    setRuntimeTheme({
      kind: "generated",
      theme: input
    });
    const scopeLabel = input.scope.join(" / ");
    const message = `已根据命令生成${input.name}主题。`;

    setWorkbenchOverlay(
      generateWorkbenchOverlayUIDslDocument({
        action: {
          actionId: "theme.apply_generated",
          input
        },
        message: input.rationale ? `${message}影响范围：${scopeLabel}。${input.rationale}` : message
      })
    );
    return message;
  };
  const applyRuntimePanelAction: ActionContext["applyPanelAction"] = (input) => {
    if (input.panel === "bottom") {
      if (input.operation === "close") dock.closeItem("workflow-runs");
      else workbenchNavigation.open("workflow-runs");
      return "运行记录已迁移到主内容区。";
    }
    const setPaneOpen = (pane: "left" | "right") => {
      if (input.operation === "toggle") {
        toggleDockPane(pane);
        return;
      }

      if (input.operation === "close") paneLayout.setCollapsed(pane, true);
      else revealDockRegion(pane);
    };

    if (input.panel === "left" || input.panel === "right") {
      setPaneOpen(input.panel);
      const paneLabel = input.panel === "left" ? "左栏" : "右栏";
      const actionLabel =
        input.operation === "close" ? "关闭" : input.operation === "toggle" ? "切换" : "打开";
      const message = `已${actionLabel}${paneLabel}。`;
      setWorkbenchOverlay(
        generateWorkbenchOverlayUIDslDocument({
          action: {
            actionId:
              input.operation === "close"
                ? "panel.close"
                : input.operation === "toggle"
                  ? "panel.toggle"
                  : "panel.open",
            input: {
              panel: input.panel
            }
          },
          message
        })
      );
      return message;
    }

    if (input.panel === "organization") openOrganizationPanel();
    else openDockedLeftRailView(input.panel);

    let message = "已打开文献库面板。";
    if (input.panel === "settings") {
      message = "已打开设置面板。";
    } else if (input.panel === "organization") {
      message = "已打开个人中心的我的组织。";
    } else if (input.panel === "profile") {
      message = "已打开个人中心。";
    }

    setWorkbenchOverlay(
      generateWorkbenchOverlayUIDslDocument({
        action: {
          actionId:
            input.operation === "close"
              ? "panel.close"
              : input.operation === "toggle"
                ? "panel.toggle"
                : "panel.open",
          input: {
            panel: input.panel
          }
        },
        message
      })
    );
    return message;
  };
  const dockMoveItemLabels: Record<DockMoveItemId, string> = {
    assistant: "Liteasy Chat",
    library: "文献库",
    organization: "组织",
    profile: "个人中心",
    settings: "设置"
  };
  const dockMoveRegionLabels: Record<DockMoveTargetRegion, string> = {
    bottom: "主内容区",
    left: "左栏",
    right: "右栏"
  };
  const moveRuntimeDockItem: ActionContext["moveDockItem"] = (input) => {
    moveDockItem(input.itemId, input.targetRegion === "bottom" ? "main" : input.targetRegion);
    const message = `已将 ${dockMoveItemLabels[input.itemId]} 移到${dockMoveRegionLabels[input.targetRegion]}。`;
    setWorkbenchOverlay(
      generateWorkbenchOverlayUIDslDocument({
        action: {
          actionId: "dock.move_item",
          input
        },
        message
      })
    );
    return message;
  };
  const runtimeActionContext: ActionContext = {
    applyGeneratedTheme: applyRuntimeGeneratedTheme,
    applyLayoutPreset: applyRuntimeLayoutPreset,
    applyPanelAction: applyRuntimePanelAction,
    applyThemePreset: applyRuntimeThemePreset,
    importSelectedSet: registeredWorkspaceActions.handleImportSelectedSet,
    moveDockItem: moveRuntimeDockItem,
    openAcademicArchive: () => {
      profileActions.openAcademicArchive();
      return "已打开学术档案。";
    },
    openArtifactTab: (input) => {
      if (input.artifactId) {
        activateArtifactSurface(input.artifactId);
      }
      const message = input.artifactType
        ? `已定位到中心产物：${input.artifactType}。`
        : "已定位到中心产物。";
      setAnalysisHint(message);
      return message;
    },
    openOrganizationSharedLibrary: organizationShell.actions.openOrganizationSharedLibrary,
    profileUnlocked: accountSession !== null,
    settingsStore: settingsStoreRef.current,
    startArtifactAnalysis: artifactWorkflow.actions.handleAssistantArtifact
  };
  const generatedAgentRecentState = [
    `用户正在“${workspaceLabel}”中工作。`,
    `当前打开 ${openReaderPaperIds.length} 篇 PDF。`,
    `当前选中 ${workspaceState.selectedPaperIds.length} 篇文献${workspaceState.selectionLocked ? "，且已锁定为任务上下文" : ""}。`,
    profileSamplingEnabled && profileActions.academicProfile.researchTopics
      ? `研究主题偏好：${profileActions.academicProfile.researchTopics}。`
      : ""
  ].filter(Boolean).join(" ");
  const agentRecentState = profileActions.agentRecentStateOverride.trim() || generatedAgentRecentState;
  const objectAgentApiRef = useRef<import("../features/agent-api/agentApi.types").AgentPublicApi>();
  const objectWorkbench = useObjectWorkbenchController({
    artifactScopeId: artifactResourceScope(artifactScopeKey).id,
    scopeId: localWorkspaceScope(accountSession?.userId),
    getApi: () => objectAgentApiRef.current!,
    readPaperBytes: loadPaperPdfBytes,
    ensurePaperImported: async (paper) => { await workspaceActions.ensurePapersImported([paper]); },
    getImportedChunksForPaperId: (paperId) => importStoreRef.current.getParsedChunksByDocumentId(paperId),
    listLegacyArtifacts: () => artifactResultClientRef.current!.list(),
    getArtifactTitles: () => artifactCatalog,
    openLegacyArtifact: (id) => artifactWorkflow.actions.openArtifact(id),
    getPapers: () => workspaceStoreRef.current.getState().papers,
    getSettings: () => settingsStoreRef.current.getState(),
    openEvidence: openEvidenceInReader
  });
  const artifactExports = useArtifactExportController({
    client: artifactExportClientRef.current!, sessionGeneration: getAccountSessionGeneration(), scopeId: objectWorkbench.repository.scopeId, assets: objectWorkbench.agentAssets
  });
  const communitySource = useCommunitySourceController({
    actorKey: JSON.stringify([accountSession?.issuer, accountSession?.userId, resolveIntuechoEndpoint()]), client: forum.client,
    repository: objectWorkbench.repository,
    collect: (ref) => notes.port.collect({ kind: "object", ref }),
    openNote: (ref) => objectWorkbench.openLink(objectLink(ref)),
  });
  const workbenchNavigation = useWorkbenchNavigationController({
    dock,
    collapsed: paneLayout.collapsed,
    setCollapsed: paneLayout.setCollapsed,
    boardVisible: objectWorkbench.visible,
    closeBoard: () => objectWorkbench.setVisible(false),
    activate: activateDockItem,
    activeDynamicItems: {
      ...activeSideArtifactIds,
      main: activeCenterArtifactId ?? activeReaderPaperId ?? activeVisualizationId ?? activePaperResourceId
    }
  });
  const [helpRequest, setHelpRequest] = useState(0);
  const [tourSettingsRequest, setTourSettingsRequest] = useState(0);
  useEffect(() => {
    if (!dock.findItemRegion("settings")) setHelpRequest(0);
  }, [dock.layout]);
  const help = useHelpController({
    providers: helpProviders,
    visible: workbenchNavigation.isVisible("settings") || workbenchNavigation.isVisible("help"),
    keyboardShortcutEnabled: false,
    onOpen: () => { setTourSettingsRequest(0); setHelpRequest(value => value + 1); workbenchNavigation.open("settings"); }
  });
  const onboarding = useOnboardingController({
    dock, resetPaneSizes: paneLayout.resetLayout, restoreVisibility: workbenchNavigation.restoreVisibility,
    activate: activateDockItem, open: workbenchNavigation.open,
    openSettings: () => { setTourSettingsRequest(value => value + 1); workbenchNavigation.open("settings"); },
    openManual: (articleId) => help.port.open({ providerId: "liteasy", articleId }),
    leaveFocus: immersive.exit, closeBoard: () => objectWorkbench.setVisible(false),
  });

  const externalNote = useExternalNoteController({ autosave: settingsState["view.markdown_mode"] !== "manual" && settingsState["view.markdown_autosave"] !== false,
    scopeId: objectWorkbench.repository.scopeId,
    visible: workbenchNavigation.isVisible("note-file-reader"),
    onOpen: () => { workbenchNavigation.open("note-file-reader"); workspaceShell.focusRegion(dock.findItemRegion("note-file-reader") ?? "main"); },
  });
  const workbenchStart = useWorkbenchStartController({
    scopeId: objectWorkbench.repository.scopeId,
    accountPending: cloudAccount.model.accountPending,
    visibility: { collapsed: paneLayout.collapsed, hiddenRegions: workbenchNavigation.hiddenRegions },
    regionIds: Object.keys(dock.layout.regions) as DockRegionId[],
    restoreVisibility: workbenchNavigation.restoreVisibility,
    open: workbenchNavigation.open,
    openNote: externalNote.open
  });
  const [noteEditorHost, setNoteEditorHost] = useState<HTMLDivElement | null>(null);
  const notes = useNotesController({
    scopeId: objectWorkbench.repository.scopeId,
    repository: objectWorkbench.repository,
    visible: workbenchNavigation.isVisible("notes"),
    getPapers: () => workspaceState.papers,
    onOpen: () => workbenchNavigation.open("notes"),
    boardRenamed: objectWorkbench.refresh,
    openObject: (ref) => objectWorkbench.openLink(objectLink(ref)),
    openAnnotation: (paper, annotation) => openEvidenceInReader({ evidenceId: annotation.id, paperId: paper.id, page: annotation.page, quote: annotation.excerpt }),
    dragAnnotation: (paper, annotation, data) => objectWorkbench.port.dragAnnotation?.({ paper, annotation }, data),
    receiveContextDrop: (data) => objectWorkbench.port.receiveContextDrop!(data),
    resolveBoardFile: objectWorkbench.port.resolveBoardFile,
    openExternalFile: (file) => /\.canvas$/i.test(file.path) ? objectWorkbench.port.openBoardFile!(file) : externalNote.open(file, true),
    exportBoardFile: (ref) => objectWorkbench.port.serializeBoardFile!(ref),
    boardTrash: objectWorkbench,
    fileOperationAllowed: externalNote.fileOperationAllowed,
    externalFileRenamed: externalNote.fileRenamed,
    externalFileRemoved: (file) => {
      externalNote.fileRemoved(file);
      if (externalNote.session?.snapshot.mountId === file.mountId && externalNote.session.snapshot.path === file.path)
        dock.closeItem("note-file-reader");
    },
    dragExternalFile: (file, data) => objectWorkbench.port.dragNoteFile?.(file, data),
    listArtifacts: () => artifactResultClientRef.current!.list(),
    openArtifact: (id) => { artifactWorkflow.actions.openArtifact(id); activateArtifactSurface(id); }
  });
  const [openedNote, setOpenedNote] = useState<{ scopeId: string; key: string }>();
  const openedNoteItem = openedNote && openedNote.scopeId === notes.model.scopeId
    ? notes.model.availableItems?.get(openedNote.key)
    : undefined;
  const workspaceTrash = useWorkspaceTrash(objectWorkbench.repository, objectWorkbench, notes);
  const projectExtractionVersion = useMemo(() => ({ imports: importJobsByDocumentId, saved: paperServices.resources }), [importJobsByDocumentId, paperServices.resources]);
  const paperProjects = usePaperProjectsController({
    scopeId: objectWorkbench.repository.scopeId, papers: workspaceState.papers, artifacts: artifactCatalog,
    extractionVersion: projectExtractionVersion, getResources: getPaperMineruResources,
  });
  const researchSkills = useResearchSkillsController({ repository: objectWorkbench.repository, projects: paperProjects.repository,
    destinations: paperProjects.catalog.filter(entry => workspaceState.papers.some(paper => paper.id === entry.project.paperId)).map(({ project }) => ({ kind: "entry-child", canonicalEntryId: project.projectId, paperId: project.paperId, scopeId: project.scopeId, title: project.title })),
    settings: settingsState, modelTransport: effectiveModelTransport, store: artifactStore,
    client: artifactResultClientRef.current!, sync: artifactWorkflow.actions.syncArtifacts, notice: setAnalysisHint });
  const paperAttachments = usePaperAttachmentController({ repository: objectWorkbench.repository, projects: paperProjects.repository,
    openEditor: () => { setLibraryExpanded(false); workbenchNavigation.open("paper-note"); },
    openBoard: async (object) => { await objectWorkbench.selectBoard(object); setLibraryExpanded(false); objectWorkbench.setVisible(true); workbenchNavigation.open("board"); },
  });
  const objectAgentScopeRef = useRef(objectWorkbench.repository.scopeId);
  objectAgentScopeRef.current = objectWorkbench.repository.scopeId;
  const openAgentAsset = createAgentAssetNavigator({
    resolveResource: path => objectWorkbench.agentAssets.resourceTypes.navigate(path),
    repository: objectWorkbench.repository,
    projects: paperProjects.repository,
    files: createNoteFileService(objectWorkbench.repository.scopeId, () => objectAgentScopeRef.current),
    active: () => objectWorkbench.repository.scopeId === objectAgentScopeRef.current,
    getPapers: () => workspaceStoreRef.current.getState().papers,
    openAttachment: paperAttachments.open,
    openObject: objectWorkbench.openLink,
    openFile: (file) => /\.canvas$/i.test(file.path) ? objectWorkbench.port.openBoardFile!(file) : externalNote.open(file, true),
    openPaper: (paper, page) => page ? openEvidenceInReader({ paperId: paper.id, page, quote: "", pageOnly: true, evidenceId: `source-preview:${paper.id}:${page}` }) : openPaperInReader(paper.id),
    openArtifact: (id) => { artifactWorkflow.actions.openArtifact(id); activateArtifactSurface(id); }
  });
  const extensionWorkflows = useExtensionWorkflowController({ scope: objectWorkbench.repository.scopeId, assets: objectWorkbench.agentAssets, packages: objectWorkbench.extensions, settings: settingsState, modelTransport: effectiveModelTransport, open: async (path) => { await openAgentAsset(path); }, showRuns: () => workbenchNavigation.open("workflow-runs") });
  const extensionStudio = useExtensionStudioController({ assets: objectWorkbench.agentAssets, model: objectWorkbench, runner: extensionWorkflows.runner, requestWorkflow: extensionWorkflows.request, settings: settingsState, modelTransport: effectiveModelTransport });
  const extensionWorkbench = useExtensionWorkbenchController({ model: objectWorkbench, openDock: workbenchNavigation.open, openAsset: async (path) => openAgentAsset(path), workflows: extensionWorkflows, studio: extensionStudio, runWorkflow: extensionWorkflows.request });
  const readingLibrary = useReadingLibraryController({
    localLibraryRootPath: localLibrarySnapshot?.rootPath,
    scopeId: objectWorkbench.repository.scopeId,
    papers: workspaceState.papers,
    enabled: true,
    importPdfs: (files, targetFolderPath) => workspaceActions.addDroppedPdfFiles(files, targetFolderPath),
    onOpenReader: () => { workbenchNavigation.open("document-reader"); workspaceShell.focusRegion(dock.findItemRegion("document-reader") ?? "main"); },
    openPaper: openPaperInReader
  });
  const recordPdfOpened = readingLibrary.recordPdfOpened;
  const recordPdfDocumentInfo = pdfFileStatus.onDocumentInfo;
  const onPdfDocumentInfo = useCallback((info: Parameters<typeof recordPdfDocumentInfo>[0]) => {
    recordPdfDocumentInfo(info);
    void recordPdfOpened(info);
  }, [recordPdfDocumentInfo, recordPdfOpened]);
  const assistantContextSuggestions = useAssistantContextCatalog({
    entries: readingLibrary.entries,
    artifacts: artifactCatalog,
    objects: objectWorkbench.objects,
    port: objectWorkbench.port,
    repository: objectWorkbench.repository,
    projects: paperProjects,
    papers: workspaceState.papers,
    settings: settingsState,
  });
  const originalFiles = useOriginalFileOpenController({
    scopeId: objectWorkbench.repository.scopeId,
    accountPending: cloudAccount.model.accountPending,
    onOpenPdf: async (file, bytes) => {
      const paper = await externalPapers.openOriginalPdfFile(file, bytes);
      const region = dock.findDynamicItemRegion(`pdf-${paper.id}`) ?? "main";
      setLibraryExpanded(false);
      setActivePaperResourceId(null);
      setActiveVisualizationId(null);
      if (region === "main") {
        setActiveCenterArtifactId(null);
        setActiveReaderPaperId(paper.id);
      } else {
        setActiveReaderPaperId(null);
        setActiveSideArtifactIds((current) => ({ ...current, [region]: `pdf-${paper.id}` }));
      }
      revealDockRegion(region);
      workspaceShell.focusRegion(region);
    },
    onOpenEpub: readingLibrary.openOriginalFile,
    onError: workbenchStart.reportError
  });
  const commandAvailability = {
    ...workbenchStart.availability,
    ...(originalFiles.disabledReason ? { "open-file": originalFiles.disabledReason } : {}),
    ...(workbenchStart.busy || originalFiles.busy ? {
      "open-file": "正在打开文件，请稍候。",
      "open-note": "正在打开文件，请稍候。",
      "open-folder": "正在打开文件，请稍候。"
    } : {})
  };
  const searchablePapers = useMemo(() => [...new Map([...workspaceState.papers, ...originalReaderPapers].map((paper) => [paper.id, paper])).values()], [workspaceState.papers, originalReaderPapers]);
  const globalSearch = useGlobalSearchController({ repository: objectWorkbench.repository, papers: searchablePapers,
    open: async (hit) => {
      if (hit.paperId && hit.page) { openEvidenceInReader({ paperId: hit.paperId, page: hit.page, evidenceId: hit.annotationId || hit.id, searchAnnotation: hit.annotationId && hit.matchedText ? { id: hit.annotationId, quote: hit.matchedText } : undefined, quote: hit.quote || hit.text.slice(0, 250) }); return; }
      if (hit.paperId) { openPaperInReader(hit.paperId); return; }
      if (hit.readingId) {
        const entry = readingLibrary.entries.find((entry) => entry.id === hit.readingId);
        if (!entry) throw new Error("文件已移出当前文献库。");
        readingLibrary.open(entry);
      } else await openAgentAsset(hit.path);
      revealResource({ path: hit.path, line: hit.line, quote: hit.quote });
    },
  });
  const workbenchCommands = useWorkbenchCommandsController({
    "global-search": globalSearch.show,
    "open-file": originalFiles.openFile,
    "open-note": workbenchStart.openNote,
    "open-folder": workbenchStart.openFolder,
    "preset-reading": () => workbenchStart.applyPreset("reading"),
    "preset-research": () => workbenchStart.applyPreset("research"),
    "preset-processing": () => workbenchStart.applyPreset("processing"),
    "preset-custom": () => workbenchStart.applyPreset("custom"),
    library: () => openDockedLeftRailView("library"),
    assistant: () => workbenchNavigation.open("assistant"),
    "research-workbench": () => workbenchNavigation.open("research"),
    settings: () => workbenchNavigation.open("settings"),
    help: () => help.port.open(),
    "page-history": () => workspaceShell.pageSwitcher.show("history"),
    "active-pages": () => workspaceShell.pageSwitcher.show("active")
  }, commandAvailability);
  const libraryPaperInventory = projectLibraryPaperInventory({ scopeId: objectWorkbench.repository.scopeId,
    papers: workspaceState.papers, artifacts: artifactCatalog, projects: paperProjects, artifactState: artifactCatalogLoadState,
    extractionState: paperServices.catalogState, importJobs: importJobsByDocumentId, getResources: getPaperMineruResources });
  const resourceLinks = useResourceLinksController({ repository: objectWorkbench.repository, assets: objectWorkbench.agentAssets,
    entries: readingLibrary.entries, suggestions: assistantContextSuggestions, papers: workspaceState.papers, pickerSources: { projects: paperProjects.catalog, objects: objectWorkbench.objects, artifacts: artifactCatalog, inventories: libraryPaperInventory, activePaperId: activeReaderPaper?.id }, loadPdfSource: loadPaperPdfBytes, capturePaperFulltext: objectWorkbench.port.capturePaperFulltextContext, open: openAgentAsset });
  const artifactSessionNavigation = useArtifactSessionNavigationController({
    tasks: artifactTasks, scopeId: assistantScopeId,
    openAssistant: () => workbenchNavigation.open("assistant")
  });
  const previousBoardVisibility = useRef<boolean>();
  useEffect(() => {
    const existing = dock.findItemRegion("board");
    if (previousBoardVisibility.current === undefined && existing && !objectWorkbench.visible) {
      objectWorkbench.setVisible(true);
      previousBoardVisibility.current = false;
      return;
    }
    if (objectWorkbench.visible && !existing) {
      workbenchNavigation.open("board");
    } else if (!objectWorkbench.visible && previousBoardVisibility.current) {
      dock.closeItem("board");
    }
    previousBoardVisibility.current = objectWorkbench.visible;
  }, [objectWorkbench.visible, dock.layout]);

  useEffect(() => {
    if (objectWorkbench.visible && dock.findItemRegion("board")) workbenchNavigation.open("board");
  }, [objectWorkbench.board?.objectId, objectWorkbench.placements.length]);

  const researchWorkbench = useResearchWorkbenchController({ repository: objectWorkbench.repository, assets: objectWorkbench.agentAssets, api: objectAgentApiRef });
  const assistantAgent = useAssistantAgentController({
    executeResearchTurn: researchWorkbench.executeResearchTurn,
    getConfirmationBinding: () => JSON.stringify(getPublicationActorBinding()),
    principalId: objectWorkbench.repository.scopeId,
    resolveObjectContext: objectWorkbench.resolveContext,
    agentAssets: objectWorkbench.agentAssets,
    extensionStudio: extensionStudio.service,
    academicProfile: profileActions.academicProfile,
    getAgentMemories: () => profileActions.agentMemories,
    profileEnabled: profileSamplingEnabled,
    responsePreferences: profileActions.responsePreferences,
    onConversationCompleted: (turn) => { void profileActions.memory.observeTurn(turn); },
    getAllPapers: () => [...cachedReaderPapers, ...workspaceStoreRef.current.getState().papers, ...originalReaderPapers],
    getArtifactTasks: () => artifactStore.getTasks(),
    getImportedChunksByPaperId: workspaceActions.getImportedChunksByPaperId,
    getImportedChunksForPaperId: (paperId) =>
      importStoreRef.current.getParsedChunksByDocumentId(paperId),
    getSelectedPapers: workspaceActions.getSelectedPapers,
    getUserStateSummary: () => agentRecentState,
    extensionRuntime: extensionRuntime.runtime,
    importedChunksByPaperId,
    importedSelectedCount,
    modelTransport: effectiveModelTransport,
    pluginSandboxTransport,
    thinReadingExternalKnowledgeTransport: effectiveModelTransport,
    thinReadingExternalPdfTransport: effectiveModelTransport,
    onApplyGeneratedTheme: runtimeActionContext.applyGeneratedTheme,
    onApplyLayoutPreset: runtimeActionContext.applyLayoutPreset,
    onApplyPanelAction: runtimeActionContext.applyPanelAction,
    onApplyThemePreset: runtimeActionContext.applyThemePreset,
    onGenerateArtifact: artifactWorkflow.actions.handleAssistantArtifact,
    onImportSelectedSet: runtimeActionContext.importSelectedSet,
    onMoveDockItem: runtimeActionContext.moveDockItem,
    onOpenAcademicArchive: runtimeActionContext.openAcademicArchive,
    onOpenOrganizationSharedLibrary: organizationShell.actions.openOrganizationSharedLibrary,
    onSettingsChanged: (nextSettings) =>
      setSettingsState(cloneSettingsState(nextSettings)),
    profilePersonalizationSummary: profileActions.assistantProfileSummary,
    profileUnlocked: accountSession !== null,
    runtimeOrganizationName: organizationShell.model.organizationSummary?.name,
    runtimeWorkspace: workspaceState.workspaceSource,
    selectedPaperCount: workspaceState.selectedPaperIds.length,
    selectedPapers,
    selectionLocked: workspaceState.selectionLocked,
    settingsStore: settingsStoreRef.current
  });
  objectAgentApiRef.current = assistantAgent.publicApi;
  const askPdfQuestion = usePdfQuickAskController({
    getSettings: () => settingsStoreRef.current.getState(),
    modelTransport: effectiveModelTransport,
    getScopeId: () => objectAgentScopeRef.current,
    getScopeGeneration: getAccountSessionGeneration
  });
  const generateLiteratureGuide = useLiteratureGuideController({
    scopeId: objectWorkbench.repository.scopeId, sessionGeneration: getAccountSessionGeneration(),
    getPapers: () => workspaceStoreRef.current.getState().papers,
    getSettings: () => settingsStoreRef.current.getState(), profile: profileActions.academicProfile,
    memory: profileActions.memory.data, samplingEnabled: profileActions.profileSamplingEnabled,
    transport: effectiveModelTransport
  });
  agentArtifactRunnerRef.current = async (artifactType, onProgress, options) => {
    return runAgentArtifactAnalysis(
      assistantAgent.agentClient,
      artifactType,
      onProgress,
      options
    );
  };
  agentCancelRunnerRef.current = async (runId, reason) => {
    const result = await assistantAgent.agentClient.cancel(runId, reason);
    if (!result.ok) {
      throw new Error(result.error.message);
    }
  };
  async function handleWorkbenchOverlayAction(action: UIDslActionRef) {
    await executeUIDslActionRef(action, runtimeActionContext, {
      traceId: workbenchOverlay?.audit.traceId
    });
  }
  async function handleArtifactCanvasAction(action: UIDslActionRef) {
    await executeUIDslActionRef(action, runtimeActionContext);
  }
  const recommendationProfile = profileActions.recommendationProfile;
  const knowledgeSync = useKnowledgeSyncController({
    activePaper: activeReaderPaper ?? openReaderPapers.find(paper => Object.values(activeSideArtifactIds).includes(`pdf-${paper.id}`)),
    openPapers: openReaderPapers,
    recommendationModelSettings: settingsState,
    localMode: localLiteratureMode,
    localService: settingsState["papers.metadata_provider"] === "cloud" ? undefined : {
      provider: settingsState["papers.metadata_provider"], endpoint: settingsState["papers.metadata_endpoint"],
    },
    accountSession,
    controlPlaneEndpoint: settingsState["models.control_plane_endpoint"],
    documentMetadataTransport,
    documents: workspaceState.papers,
    recommendationTransport,
    recommendationsEnabled: !getRecoveryRuntime() && settingsState["network.recommendation.enabled"],
    recommendationSortMode: settingsState["network.recommendation.sort_mode"],
    recommendationStyle: settingsState["network.recommendation.style"],
    personalizationEnabled: profileSamplingEnabled,
    personalizationVersion: profileActions.personalizationVersion,
    researchProfile: profileSamplingEnabled
      ? { ...recommendationProfile, topics: [...recommendationProfile.topics,
          ...(localLiteratureMode ? profileActions.profileTags.slice(0, 3).map((tag) => tag.label) : [])] }
      : undefined,
    selectedPapers,
    recommendationResources: { scope: objectWorkbench.repository.scopeId, repository: objectWorkbench.repository, assets: objectWorkbench.agentAssets, projects: paperProjects.repository,
      selected: readingLibrary.selected?.liteasyPath && readingLibrary.selected.format !== "pdf" ? [{ path: readingLibrary.selected.liteasyPath, title: readingLibrary.selected.title, abstract: readingLibrary.selected.abstract, revision: readingLibrary.selected.updatedAt }] : [] },
    workspaceRevision: workspaceState.workspaceRevision,
    prepareRecommendationPaper: async (paper) => {
      const message = await retrievePdfMetadata({ paper, firstPageText: "", manual: Boolean(paper.literature) });
      const updated = workspaceStoreRef.current.getState().papers.find((item) => item.id === paper.id);
      if (!updated?.literature && message) throw new Error(message);
      return updated;
    },
    workspaceSourceKey: `${workspaceState.workspaceSource.type}:${workspaceState.workspaceSource.rootPath}`
  });
  const {
    documentMetadataSyncMessage,
    documentMetadataSyncResult,
    documentMetadataSyncStatus,
    recommendationItems,
    recommendationMessage,
    recommendationPending,
    recommendationStatus
  } = knowledgeSync.model;
  const openRecommendationDiscovery = () => workbenchNavigation.open("recommendation-discovery");
  const changeRecommendationMode = (mode: RecommendationMode) => {
    if (mode === "daily") knowledgeSync.actions.showOrdinaryRecommendations();
    if (mode === "selection" && selectedPapers.length) knowledgeSync.actions.exploreSelectedPapers();
    if (mode === "paper") knowledgeSync.actions.exploreCurrentPaper();
  };
  const spaceOperations = useSpaceOperationsController({
    session: accountSession, endpoint: externalKnowledgeEndpoint, getActorBinding: getPublicationActorBinding,
    getPapers: () => workspaceStoreRef.current.getState().papers,
    listArtifacts: () => artifactResultClientRef.current!.list(),
    openAnnotation: (paper, annotation) => openEvidenceInReader({ evidenceId: annotation.id, paperId: paper.id, page: annotation.page, quote: annotation.excerpt }),
    openArtifact: (id) => { void artifactWorkflow.actions.openArtifact(id); },
    openLibrary: (scope) => { if (scope?.scopeType === "organization") openOrganizationPanel(); else workbenchNavigation.open("library"); }
  });
  const transferLibraryResource = useLibraryResourceTransferController({
    onOperation: spaceOperations.reportTransfer,
    endpoint: externalKnowledgeEndpoint,
    onRecommendationSaved: async (recommendation) => {
      const results = await Promise.allSettled([
        knowledgeSync.actions.recordRecommendationSaved(recommendation),
        profileActions.recordPersonalizationSignal({
          kind: "recommendation_saved",
          title: recommendation.title
        })
      ]);
      if (results.some((result) => result.status === "rejected")) {
        setAnalysisHint("文献已保存到收藏；偏好反馈暂未同步，可稍后继续使用。");
      }
    },
    refreshCloudTrees: (area) => setCloudTreeRevisions((current) => area
      ? { ...current, [area]: current[area] + 1 }
      : { collection: current.collection + 1, organization: current.organization + 1 }),
    refreshLocalLibrary,
    transport: modelTransport
  });
  const recommendationScopeKey = `${objectWorkbench.repository.scopeId}:${localLibrarySnapshot?.libraryId ?? ""}:${localLibrarySnapshot?.rootPath ?? ""}`;
  const recommendationLibrary = useRecommendationLibraryController({
    service: settingsState["papers.metadata_provider"] === "cloud" ? undefined : {
      provider: settingsState["papers.metadata_provider"], endpoint: settingsState["papers.metadata_endpoint"],
    },
    metadataClient: paperServices.literatureClient,
    scopeKey: recommendationScopeKey,
    collection: { root: localLibrarySnapshot?.rootPath, userId: accountSession?.userId, local: knowledgeSync.model.localRecommendations, transfer: transferLibraryResource },
    endpoint: externalKnowledgeEndpoint,
    transport: modelTransport,
    refreshLocalLibrary,
    onSaved: async (item) => { await knowledgeSync.actions.recordRecommendationSaved(item); },
    onImportedMetadata: (paperId, item) => readingLibrary.updateMetadata(paperId, {
      title: item.title, authors: item.authors, year: item.publishedYear,
      subjects: item.subjects?.slice(0, 20).map((subject) => subject.slice(0, 60)),
      abstract: item.abstract, publication: item.venue, publishedAt: item.publishedAt,
      doi: item.identityResolution?.doi ?? (item.canonicalId?.startsWith("doi:") ? item.canonicalId.slice(4) : undefined),
    }),
  });
  const metadataEditor = useBibliographicMetadataController({
    scope: objectWorkbench.repository.scopeId, entries: readingLibrary.entries, selected: readingLibrary.selected, save: readingLibrary.saveBibliography,
  });
  function openBibliographicEditor(entry: import("../features/library/readingCatalog.types").ReadingCatalogEntry) {
    if (!metadataEditor.open(entry)) return;
    setLibraryExpanded(false);
    recommendationLibrary.clear(); readingLibrary.inspect(entry);
    workbenchNavigation.open("metadata-editor");
  }
  const localMcp = useLocalAssetMcp(objectWorkbench.repository.scopeId, objectWorkbench.agentAssets,
    { scopeKey: recommendationScopeKey, importPaper: recommendationLibrary.importPaper }, extensionStudio.service);
  const {
    actionMessage: organizationActionMessage,
    actionPending: organizationActionPending,
    createOpen: createOrganizationOpen,
    inviteSummary,
    joinOpen: joinOrganizationOpen,
    leaveSummary,
    organizationDialogOpen,
    organizationList,
    organizationListMessage,
    organizationListStatus,
    organizationSummary,
    organizationSummaryMessage,
    organizationSummaryStatus,
    readNotificationIds
  } = organizationShell.model;
  const teamAnnotations = useTeamAnnotationController({
    accountSession,
    confirmShare: publicationPreview.confirm,
    endpoint: externalKnowledgeEndpoint,
    organizationSummary
  });
  const pdfPublicationCloudClient = useMemo(
    () => createCloudLibraryStorageClient({ endpoint: externalKnowledgeEndpoint }),
    [externalKnowledgeEndpoint]
  );
  const persistPdfPaperLiterature = useMemo(() => createPersistPaperLiterature({
    canManageLibraryReference: (reference) => reference.scopeType === "organization" &&
      organizationSummary?.organizationId === reference.scopeId &&
      canManageOrganizationLibrary(organizationSummary.myRole),
    cloudLibraryClient: pdfPublicationCloudClient,
    literatureMetadataRepository
  }), [organizationSummary?.myRole, organizationSummary?.organizationId, pdfPublicationCloudClient]);
  const literatureAuthorityClient = paperServices.literatureClient;
  const pdfAnnotationPublication = usePdfAnnotationPublicationController({
    confirmPublication: publicationPreview.confirm,
    getActorBinding: getPublicationActorBinding,
    forumClient: forum.client,
    literatureClient: literatureAuthorityClient,
    literatureMetadataRepository,
    onPaperUpdated: (paper) => {
      const current = cloneWorkspaceState(workspaceStoreRef.current.getState());
      setWorkspaceState({
        ...current,
        papers: current.papers.map((item) => item.id === paper.id ? paper : item)
      });
    },
    persistPaperLiterature: persistPdfPaperLiterature,
    workspaceStore: workspaceStoreRef.current
  });
  const retrievePdfMetadata = usePdfMetadataImportController({
    workspaceStore: workspaceStoreRef.current,
    importStore: importStoreRef.current,
    literatureClient: literatureAuthorityClient,
    readEvidence: async (paper) => extractPdfRecognitionEvidence(await loadPaperPdfBytes(paper.sourcePath!)),
    persistLiterature: persistPdfPaperLiterature,
    moveResource: moveLocalLibraryResource,
    onChanged: workspaceActions.syncWorkspace,
    onHint: setAnalysisHint,
    stageIdentity: (paper, request, result) => pdfAnnotationPublication.actions.stagePaperIdentity(paper, request.hints, request.query, result)
  });
  stageImportedPaperIdentityRef.current = async (input) => { await retrievePdfMetadata(input); };
  useEffect(() => {
    void pdfAnnotationPublication.actions.hydrateResolutionStates(workspaceStoreRef.current.getState().papers);
  }, [workspacePaperIdentityKey]);
  const [libraryExpanded, setLibraryExpanded] = useState(false);
  const emptyDockRegions = useEmptyDockRegionsController({
    counts: Object.fromEntries(Object.entries(dock.layout.regions).map(([id, region]) =>
      [id, region.itemIds.length + getDockRegionTabs(id as DockRegionId).length])),
    bottomOrder: dock.layout.bottomOrder,
    enabled: settingsState["view.close_empty_panels"] !== false,
    close: closeDockRegion,
  });
  const visibleHorizontalRegions = dock.layout.horizontalOrder.filter((region) => region === "main" ||
    (isBaseDockRegionId(region) && !workbenchNavigation.hiddenRegions.includes(region) &&
      !emptyDockRegions.hidden.includes(region) && !paneLayout.collapsed[region]));
  const dockPaneCollapsed = {
    left: !visibleHorizontalRegions.includes("left"),
    right: !visibleHorizontalRegions.includes("right"),
    bottom: true,
  };
  const freeSides = (["left", "right"] as const).filter(side =>
    dockPaneCollapsed[side] && !dock.layout.regions[side].itemIds.length && !getDockRegionTabs(side).length);
  const visibleKey = visibleHorizontalRegions.join(",");
  useEffect(() => { dock.resetWidths(); }, [visibleKey]);
  const columnsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = columnsRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (width && [...element.querySelectorAll<HTMLElement>(":scope > [data-region]")].some(child =>
        child.clientWidth < (child.dataset.region === "main" ? 360 : 220))) dock.resetWidths();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [visibleKey]);
  const leftPaneSize = dockPaneCollapsed.left ? "0px" : `minmax(220px, ${paneLayout.layout.left}fr)`;
  const leftPaneUtilitySize = dockPaneCollapsed.left ? "0px" : "4px";
  const rightPaneSize = dockPaneCollapsed.right ? "0px" : `minmax(0, ${paneLayout.layout.right}fr)`;
  const rightPaneUtilitySize = dockPaneCollapsed.right ? "0px" : "4px";
  // The main pane inherits each hidden side pane's share.
  const defaultRegionWeights = {
    left: defaultPaneLayout.left,
    right: defaultPaneLayout.right,
    main: defaultPaneLayout.center
      + (visibleHorizontalRegions.includes("left") ? 0 : defaultPaneLayout.left)
      + (visibleHorizontalRegions.includes("right") ? 0 : defaultPaneLayout.right)
  };
  function regionWeight(region: DockRegionId) {
    return dock.layout.regionWidths[region] ?? defaultRegionWeights[region as keyof typeof defaultRegionWeights] ?? 32;
  }
  const readerArtifactRowSize = "0px";

  function openPaperInReader(paperId: string) {
    setLibraryExpanded(false);
    const paper = resolveReaderPaper({
      cachedPapers: cachedReaderPapers, originalPapers: originalReaderPapers,
      libraryPapers: workspaceState.papers,
      paperId
    });
    if (!paper) {
      return;
    }

    const existingRegion = dock.findDynamicItemRegion(`pdf-${paperId}`) ?? "main";
    const existingTab = getDockRegionTabs(existingRegion).find(tab => tab.id === `pdf-${paperId}`);
    if (existingTab) {
      revealDockRegion(existingRegion);
      workspaceShell.focusRegion(existingRegion);
      existingTab.onActivate();
      return;
    }
    const organizationSource = paper.sourcePath?.match(/^org:\/\/([^/]+)\//);
    if (organizationSource) {
      void externalPapers.openCloudDocumentInReader({
        documentId: paper.id,
        scopeId: organizationSource[1],
        scopeType: "organization",
        title: paper.title
      }).then(() => {
        void profileActions.recordPersonalizationSignal({
          kind: "paper_opened",
          title: paper.title
        });
      }).catch((error) => {
        setAnalysisHint(error instanceof Error ? error.message : "组织文献打开失败。");
      });
      return;
    }

    webdavSync.openPaper(paper.sourcePath, () => {
      workspaceActions.prepareOpenedPaper(paper);
      void profileActions.recordPersonalizationSignal({
        kind: "paper_opened",
        title: paper.title
      });
      setOpenReaderPaperIds((current) =>
        current.includes(paperId) ? current : [...current, paperId]
      );
      setActiveReaderPaperId(paperId);
      setActivePaperResourceId(null);
      setActiveCenterArtifactId(null);
      setActiveVisualizationId(null);
    }, (error) => {
      setAnalysisHint(error instanceof Error ? error.message : String(error));
    }, setAnalysisHint);
  }

  function openLiteratureVersion(literature: LiteratureRecord, relation: LiteratureRelation) {
    const target = literatureVersionOpenTarget(literature, workspaceState.papers, relation.evidence);
    if (target.kind === "local") {
      openPaperInReader(target.paperId);
      return;
    }
    if (target.kind === "unavailable") {
      throw new Error("该关联版本尚无可打开的本地文件或来源链接。");
    }
    const sourceWindow = window.open("about:blank", "_blank");
    if (!sourceWindow) throw new Error("浏览器阻止了来源页面，请允许打开新窗口后重试。");
    sourceWindow.opener = null;
    sourceWindow.location.replace(target.url);
  }

  function openPaperResource(paperId: string, kind: PaperResourceKind) {
    const resources = getPaperMineruResources(paperId);
    if (!resources || (kind === "figures" ? resources.figures.length === 0 : kind === "multimodal" ? resources.textChunks.length === 0 && resources.figures.length === 0 : resources.textChunks.length === 0)) {
      setAnalysisHint("该论文尚未完成 MinerU 解析，完成后会在这里提供提取文本和论文插图。");
      return;
    }
    const resource = { kind, paperId } as const;
    const resourceId = paperResourceTabId(resource);
    if (activateMovedPage(resourceId)) return;
    setOpenPaperResources((current) => current.some((item) => paperResourceTabId(item) === resourceId)
      ? current
      : [...current, resource]);
    setActivePaperResourceId(resourceId);
    setActiveReaderPaperId(null);
    setActiveCenterArtifactId(null);
    setActiveVisualizationId(null);
  }

  function activateMovedPage(id: string) {
    const region = dock.findDynamicItemRegion(id);
    if (!region || region === "main") return false;
    const tab = getDockRegionTabs(region).find(tab => tab.id === id);
    if (!tab) return false;
    revealDockRegion(region);
    workspaceShell.focusRegion(region);
    tab.onActivate();
    return true;
  }

  function openVisualization(data: VisualizationTabData) {
    if (activateMovedPage(data.id)) return;
    setOpenVisualizations((current) => current.some((item) => item.id === data.id) ? current : [...current, data]);
    setActiveVisualizationId(data.id);
    setActiveReaderPaperId(null);
    setActivePaperResourceId(null);
    setActiveCenterArtifactId(null);
  }

  function closeVisualization(visualizationId: string) {
    setOpenVisualizations((current) => {
      const next = current.filter((item) => item.id !== visualizationId);
      setActiveVisualizationId((active) => active === visualizationId ? next[0]?.id ?? null : active);
      return next;
    });
  }

  function closePaperResource(resourceId: string) {
    setOpenPaperResources((current) => {
      const closingIndex = current.findIndex((resource) => paperResourceTabId(resource) === resourceId);
      const next = current.filter((resource) => paperResourceTabId(resource) !== resourceId);
      setActivePaperResourceId((active) => {
        if (active !== resourceId) return active;
        return next[Math.min(closingIndex, next.length - 1)]
          ? paperResourceTabId(next[Math.min(closingIndex, next.length - 1)])
          : null;
      });
      return next;
    });
  }

  function addPaperResourceToConversation(resource: OpenPaperResource) {
    const paper = workspaceState.papers.find((candidate) => candidate.id === resource.paperId);
    const materials = getPaperMineruResources(resource.paperId);
    if (!paper || !materials) return;
    const excerpt = resource.kind === "figures"
      ? materials.figures.map((figure) => (
        `第 ${figure.page} 页图表：${figure.analysis?.title ?? figure.alt}\n${figure.analysis?.description ?? "原文高清插图"}`
      )).join("\n\n")
      : resource.kind === "multimodal"
        ? materials.textChunks.slice(0, 12).map((chunk) => `第 ${chunk.page} 页：${chunk.snippet}`).join("\n\n")
      : materials.textChunks.slice(0, 12).map((chunk) => (
        `第 ${chunk.page} 页：${chunk.snippet}`
      )).join("\n\n");
    if (!excerpt) return;
    addReaderContextToConversation({
      excerpt: excerpt.slice(0, 12_000),
      page: resource.kind === "figures"
        ? materials.figures[0]?.page ?? 1
        : materials.textChunks[0]?.page ?? 1,
      paperId: paper.id,
      paperTitle: paper.title,
      source: resource.kind === "figures" ? "figures" : "extracted_text"
    });
    setAnalysisHint(`已将《${paper.title}》的${resource.kind === "figures" ? "插图说明" : resource.kind === "multimodal" ? "图文素材" : "提取文本"}加入对话。`);
  }

  function renderPaperResource(resource: OpenPaperResource) {
    const paper = workspaceState.papers.find((candidate) => candidate.id === resource.paperId);
    const materials = getPaperMineruResources(resource.paperId);
    if (!paper || !materials) return null;
    return (
      <PaperResourceTab
        figures={materials.figures}
        kind={resource.kind}
        onLoadTranslations={(markedSource) => paperTranslation.actions.loadPaperResourceTranslations(paper, markedSource)}
        onCreatePresentation={() => {
          artifactWorkflow.actions.startAnalysisForPapers("ppt", [paper]);
          setAnalysisHint(`正在使用《${paper.title}》的 MinerU 素材制作展示内容。`);
        }}
        onTranslate={(sourceLanguage, targetLanguage, markedSource, options) => paperTranslation.actions.translatePaperResource(paper, sourceLanguage, targetLanguage, markedSource, options)}
        onUseInConversation={() => addPaperResourceToConversation(resource)}
        paper={paper}
        textChunks={materials.textChunks}
      />
    );
  }

  function closeReaderPaper(paperId: string) {
    // An evidence jump belongs to this open tab, not its next reading session.
    setReaderEvidenceTarget((current) => current?.paperId === paperId ? null : current);
    externalPapers.closeOriginalPdfFile(paperId);
    setOpenReaderPaperIds((current) => {
      const closingIndex = current.indexOf(paperId);
      const next = current.filter((currentPaperId) => currentPaperId !== paperId);
      setActiveReaderPaperId((activePaperId) => {
        if (activePaperId !== paperId) {
          return activePaperId;
        }
        return next[Math.min(closingIndex, next.length - 1)] ?? null;
      });
      return next;
    });
  }

  function openEvidenceInReader(request: Omit<PdfEvidenceTarget, "requestId">) {
    const paper = resolveReaderPaper({ cachedPapers: cachedReaderPapers, originalPapers: originalReaderPapers, libraryPapers: workspaceState.papers, paperId: request.paperId });
    if (!paper) {
      setAnalysisHint("这条证据对应的论文当前不在文献库中，无法打开 PDF 原文。");
      return;
    }

    readerEvidenceRequestRef.current += 1;
    setReaderEvidenceTarget({
      ...request,
      requestId: readerEvidenceRequestRef.current
    });
    openPaperInReader(request.paperId);
    setAnalysisHint(`正在打开《${paper.title}》第 ${request.page} 页的引用证据。`);
  }

  const artifactBackupPanel = artifactBackup && <ArtifactBackupPanel
    key={artifactLibraryKey} backup={artifactBackup} status={artifactBackupStatus} flush={flushArtifactBackup}
    restore={async (entry) => {
      const message = await restoreArtifact(entry);
      await artifactWorkflow.actions.reloadArtifactCatalog();
      return message;
    }} />;
  const leftPaneProps: Omit<LeftPaneProps, "leftRailView"> = {
    artifactBackupPanel,
    organizationOpenRequest,
    organizationPanel: <OrganizationSidebarPanel
      accountSession={accountSession}
      actionMessage={organizationActionMessage}
      cloudEndpoint={externalKnowledgeEndpoint}
      list={organizationList}
      listMessage={organizationListMessage}
      listStatus={organizationListStatus}
      onCreateOrganization={organizationShell.actions.openCreateDialog}
      onInviteMember={organizationShell.actions.openInviteDialog}
      onJoinOrganization={organizationShell.actions.openJoinDialog}
      onLoginRequired={cloudAccount.actions.openLoginDialog}
      onLeaveOrganization={organizationShell.actions.openLeaveDialog}
      onMarkNotificationsRead={organizationShell.actions.markOrganizationNotificationsRead}
      onOrganizationChanged={organizationShell.actions.refreshOrganizationData}
      onOpenSharedLibrary={(summary) => { void organizationShell.actions.openOrganizationSharedLibrary(summary); }}
      onOpenWindow={organizationShell.actions.openOrganizationDialog}
      onSelectOrganization={organizationShell.actions.selectOrganization}
      readNotificationIds={readNotificationIds}
      summary={organizationSummary}
      summaryMessage={organizationSummaryMessage}
      summaryStatus={organizationSummaryStatus}
    />,
    contextScopeId: objectWorkbench.repository.scopeId,
    selectedRecommendationId: recommendationLibrary.selected?.id,
    onInspectRecommendation: (item) => { recommendationLibrary.select(item); workspaceShell.focusRegion(dock.findItemRegion("library") ?? "left"); },
    onOpenRecommendation: (item) => { if (item.resourcePath) { void openAgentAsset(item.resourcePath); return; } void recommendationLibrary.open(item); workbenchNavigation.open("recommendation-reader"); workspaceShell.focusRegion("main"); },
    fileLibrary: {
      entries: readingLibrary.entries, selectedId: readingLibrary.selected?.id,
      pending: readingLibrary.pending, message: readingLibrary.message,
      onMoveFile: readingLibrary.moveFile, onRelocateFolder: readingLibrary.relocateFolder,
      onImport: readingLibrary.importFiles,
      onInspect: (entry, open) => { recommendationLibrary.clear(); readingLibrary.inspect(entry, open); },
      onOpen: (entry) => { recommendationLibrary.clear(); return readingLibrary.open(entry); },
      onMetadataChange: readingLibrary.updateMetadata,
      onEditBibliography: openBibliographicEditor
    },
    accountScopeId: accountSession?.userId,
    activePaperId: activeReaderPaper?.id ?? null,
    academicProfile: profileActions.academicProfile,
    agentMemories: profileActions.agentMemories,
    profileMemory: profileActions.memory,
    spaceOperations,
    agentRecentState,
    artifactCatalog,
    artifactCatalogLoadState,
    accountSession,
    cloudEndpoint: externalKnowledgeEndpoint,
    cloudTreeRevisions,
    documentMetadataSyncMessage,
    documentMetadataSyncResult: documentMetadataSyncResult ?? null,
    documentMetadataSyncStatus,
    exportError: artifactExports.model.error,
    exportRecords: artifactExports.model.records,
    exportStatus: artifactExports.model.status,
    importJobs: importJobsByDocumentId,
    libraryPaperInventory,
    onRefreshPaperInventory: () => { paperProjects.refresh(); paperServices.refreshCatalog(); void artifactWorkflow.actions.reloadArtifactCatalog(); },
    localRecommendations: knowledgeSync.model.localRecommendations,
    localLibraryError,
    localLibrarySnapshot,
    literatureHydration: workspaceSelection.model.literatureHydration,
    libraryRootPath: localLibrarySnapshot?.rootPath ?? null,
    loadLegacyLibraryRoots: isPaperCacheAvailable()
      ? listLegacyLocalLibraryRoots
      : undefined,
    onBackupLibrary: isPaperCacheAvailable()
      ? backupLocalLibrary
      : undefined,
    onChangeLibraryRoot: isPaperCacheAvailable()
      ? async (nextRootPath: string) => {
          await setLocalLibraryRoot(nextRootPath);
          await refreshLocalLibrary();
        }
      : undefined,
    onOpenLibraryInFileManager: isPaperCacheAvailable()
      ? openLocalLibraryInFileManager
      : undefined,
    onSelectLegacyLibraryRoot: isPaperCacheAvailable()
      ? async (legacyRootPath: string) => {
          await selectLegacyLocalLibraryRoot(legacyRootPath);
          await refreshLocalLibrary();
        }
      : undefined,
    list: organizationList,
    listMessage: organizationListMessage,
    listStatus: organizationListStatus,
    onAddDroppedPdfFiles: async (files, targetFolderPath) => {
      const organizationId = workspaceState.workspaceSource.type === "organization_shared"
        ? workspaceState.workspaceSource.rootPath.match(/^org:([^:]+):/)?.[1]
        : undefined;
      if (!organizationId) {
        await workspaceActions.addDroppedPdfFiles(files, targetFolderPath);
        return;
      }
      const cloudLibrary = createCloudLibraryStorageClient({ endpoint: externalKnowledgeEndpoint });
      const organizationTree = await cloudLibrary.getTree({
        scopeId: organizationId,
        scopeType: "organization"
      });
      let expectedRevision = organizationTree.tree.revision;
      const organizationRoot = `org://${organizationId}/shared-library/`;
      const relativeTarget = targetFolderPath?.startsWith(organizationRoot)
        ? targetFolderPath.slice(organizationRoot.length)
        : "";
      const folderId = relativeTarget && !relativeTarget.includes("/")
        ? relativeTarget
        : undefined;
      for (const file of files) {
        const result = await cloudLibrary.uploadDocument({
          expectedRevision,
          file,
          folderId,
          onDuplicate: () => window.confirm(
            "当前内容已存在。选择“确定”另存副本，选择“取消”停止本次上传。"
          ),
          scope: { scopeId: organizationId, scopeType: "organization" }
        });
        expectedRevision = result.revision ?? expectedRevision;
        if (result.document) {
          workspaceStoreRef.current.addPaper({
            id: result.document.documentId,
            sourcePath: `org://${organizationId}/shared-library/${
              result.document.folderId ? `${result.document.folderId}/` : ""
            }${result.document.documentId}.pdf`,
            title: result.document.fileName.replace(/\.pdf$/i, "")
          });
        }
      }
      workspaceActions.syncWorkspace();
      setAnalysisHint("组织文献已上传并同步到共享文献库。");
    },
    onImportZoteroDirectory: async (files) => {
      if (!localLibrarySnapshot) {
        throw new Error("本地文献库尚未准备完成。");
      }
      const result = await persistZoteroPdfDirectory({
        files,
        snapshot: localLibrarySnapshot
      });
      await refreshLocalLibrary();
      return result.status === "cancelled"
        ? "已取消 Zotero PDF 导入，本地文献库未更改。"
        : `已从 Zotero 导出目录导入 ${result.importedCount} 个 PDF，保留原有目录层级。`;
    },
    onAddExternalPdf: externalPapers.promoteExternalPaperToLibrary,
    onClearProfile: profileActions.openClearProfileConfirm,
    onClearRecommendations: () => { recommendationLibrary.clear(); knowledgeSync.actions.clearRecommendationCache(); },
    onConfigureRecommendations: () => workbenchNavigation.open("settings", "recommendations"),
    settingsNavigationRequest: workbenchNavigation.settingsRequest,
    onCurateRecommendations: knowledgeSync.actions.curateRecommendations,
    onRestoreRecommendations: knowledgeSync.model.hasPreviousRecommendations ? knowledgeSync.actions.restoreRecommendations : undefined,
    onApplyRecommendationPreferences: knowledgeSync.actions.applyRecommendationPreferences,
    onRecommendationFeedback: knowledgeSync.actions.recordRecommendationSignal,
    onAdoptRecommendationBrief: knowledgeSync.actions.adoptRecommendationBrief,
    onRefreshRecommendations: knowledgeSync.actions.refreshRecommendations,
    onExploreSelectedRecommendations: selectedPapers.length ? () => changeRecommendationMode("selection") : undefined,
    onOpenRecommendationDiscovery: openRecommendationDiscovery,
    onShowOrdinaryRecommendations: () => changeRecommendationMode("daily"),
    onAcceptPendingRecommendations: knowledgeSync.actions.acceptPendingRecommendations,
    recommendationPendingSnapshot: knowledgeSync.model.recommendationPendingSnapshot,
    recommendationExploringSelection: knowledgeSync.model.recommendationExploringSelection,
    onDeleteArtifact: deleteArtifact,
    onDismissRecommendation: async (recommendation) => {
      if (recommendationLibrary.selected?.id === recommendation.id) recommendationLibrary.clear();
      await knowledgeSync.actions.dismissRecommendation(recommendation);
      await profileActions.recordPersonalizationSignal({
        kind: "recommendation_dismissed",
        recommendationId: recommendation.id
      });
    },
    onCreateOrganization: organizationShell.actions.openCreateDialog,
    onInviteMember: organizationShell.actions.openInviteDialog,
    onJoinOrganization: organizationShell.actions.openJoinDialog,
    onLeaveOrganization: organizationShell.actions.openLeaveDialog,
    onLoginRequired: cloudAccount.actions.openLoginDialog,
    onLogout: logoutAndClearOrganizationState,
    onMarkNotificationsRead: organizationShell.actions.markOrganizationNotificationsRead,
    onOrganizationChanged: organizationShell.actions.refreshOrganizationData,
    onOpenAcademicArchive: profileActions.openAcademicArchive,
    onOpenArtifact: (artifactId) => {
      artifactWorkflow.actions.openArtifact(artifactId);
      activateArtifactSurface(artifactId);
    },
    onOpenExport: artifactExports.actions.openExport,
    onOpenOrganizationDialog: organizationShell.actions.openOrganizationDialog,
    onOpenCloudEntry: async (scope, entry) => {
      if (entry.entryKind !== "pdf") return;
      await externalPapers.openCloudDocumentInReader({
        documentId: entry.documentId,
        scopeId: scope.scopeId,
        scopeType: scope.scopeType,
        title: entry.title
      });
      await profileActions.recordPersonalizationSignal({
        kind: "paper_opened",
        title: entry.title
      });
    },
    libraryExpanded,
    onCloseLibraryExpanded: () => setLibraryExpanded(false),
    onOpenPaper: (id) => { recommendationLibrary.clear(); openPaperInReader(id); },
    onRefreshLocalLibrary: async () => {
      await refreshLocalLibrary();
      setAnalysisHint("本地文献库已从磁盘重新扫描。");
    },
    onMoveLibraryFolder: workspaceActions.moveFolder,
    onMoveLibraryPaper: workspaceActions.movePaper,
    onRetrievePaperMetadata: async (paper: Paper) => await retrievePdfMetadata({ paper, firstPageText: "", manual: true })
      ?? "文献已发生变化，本次获取已取消，请重试。",
    onResolvePaperIdentity: (paper: Paper) => {
      void pdfAnnotationPublication.actions.resolvePaperIdentity(paper, createPdfLiteratureHints(paper, {}));
    },
    onCreatePaperChild: paperAttachments.create,
    onCancelPaperProcessing: workspaceActions.cancelPaperProcessing,
    onSetPaperProcessingPolicy: workspaceActions.setPaperProcessingPolicy,
    onPreparePaper: (paper) => { workspaceActions.queueImportForPapers([paper]); },
    onOpenPaperChild: (item, paper) => {
      setLibraryExpanded(false);
      if (item.objectId) { void paperAttachments.open(item, paper).catch((failure) => setAnalysisHint(String(failure))); return; }
      if (item.kind === "artifact") {
        artifactWorkflow.actions.openArtifact(item.id);
        activateArtifactSurface(item.id);
        return;
      }
      if (item.kind === "extracted_text" || item.kind === "figures" || item.kind === "multimodal") {
        openPaperResource(paper.id, item.kind);
      }
    },
    onRenamePaperChild: async (item, _paper, requestedName) => {
      if (item.kind !== "artifact") {
        return "仅支持重命名已保存的多模态产物。";
      }
      const outcome = await artifactWorkflow.actions.renameArtifact(item.id, requestedName);
      return outcome.message;
    },
    onOpenSharedLibrary: (summary) => {
      void organizationShell.actions.openOrganizationSharedLibrary(summary);
    },
    onOpenSkillDocument: (entry) => {
      artifactWorkflow.actions.openSkillDocument(entry);
      activateArtifactSurface(`skill-doc-${entry.id}`);
    },
    onReloadArtifactCatalog: artifactWorkflow.actions.reloadArtifactCatalog,
    onRemoveExport: artifactExports.actions.removeExport,
    onRenameArtifact: artifactWorkflow.actions.renameArtifact,
    onRefreshExports: artifactExports.actions.refresh,
    onRevealExport: artifactExports.actions.revealExport,
    onRenameLibraryFolder: workspaceActions.renameFolder,
    onRenameLibraryPaper: workspaceActions.renamePaper,
    onResourceTransfer: transferLibraryResource,
    onRetryDocumentMetadataSync: knowledgeSync.actions.retryDocumentMetadataSync,
    onReturnToLocalWorkspace: organizationShell.actions.openLocalLibraryWorkspace,
    onSelectOrganization: organizationShell.actions.selectOrganization,
    onToggleLock: workspaceActions.toggleSelectionLock,
    onToggleProfileSampling: profileActions.toggleProfileSampling,
    onToggleSelection: (id) => { recommendationLibrary.clear(); workspaceActions.toggleSelection(id); },
    onUpdateSetting: (command) => {
      settingsStoreRef.current.apply(command);
      setSettingsState(cloneSettingsState(settingsStoreRef.current.getState()));
    },
    onUpdateAcademicProfile: profileActions.updateAcademicProfile,
    onUpdateAgentMemories: profileActions.updateAgentMemories,
    onUpdateAgentRecentState: profileActions.updateAgentRecentStateOverride,
    organizationActionMessage,
    organizationSummary,
    organizationSummaryMessage,
    organizationSummaryStatus,
    organizationId: organizationSummary?.organizationId,
    papers: workspaceState.papers,
    profileClearMessage: profileActions.profileClearMessage,
    profileReadPaperCount: workspaceState.papers.length,
    profileSamplingEnabled,
    profileTags: profileActions.profileTags,
    recommendationService: settingsState["papers.metadata_provider"] === "cloud" ? undefined : {
      provider: settingsState["papers.metadata_provider"], endpoint: settingsState["papers.metadata_endpoint"],
    },
    recommendationItems,
    recommendationMessage,
    recommendationPending,
    recommendationStatus,
    readNotificationIds,
    recommendationStyle: settingsState["network.recommendation.style"],
    onRecommendationStyleChange: (style) => {
      settingsStoreRef.current.apply({ intent: "update_setting", target: "network.recommendation.style", value: style });
      setSettingsState(cloneSettingsState(settingsStoreRef.current.getState()));
    },
    selectedPaperIds: workspaceState.selectedPaperIds,
    selectionLocked: workspaceState.selectionLocked,
    settings: settingsState,
    summary: organizationSummary,
    workspaceLabel,
    workspaceSourceType: workspaceState.workspaceSource.type
  };

  function isLeftRailDockItem(itemId: DockItemId): itemId is LeftRailView {
    return (
      itemId === "artifact-library" ||
      itemId === "library" ||
      itemId === "profile" ||
      itemId === "settings"
    );
  }

  function activateDockItem(regionId: DockRegionId, itemId: DockItemId) {
    revealDockRegion(regionId);
    workspaceShell.focusRegion(regionId);
    if (regionId === "main") {
      setActiveCenterArtifactId(null);
      setActiveReaderPaperId(null);
      setActiveVisualizationId(null);
      setActivePaperResourceId(null);
    } else {
      setActiveSideArtifactIds((current) => {
        if (!current[regionId]) {
          return current;
        }
        const next = { ...current };
        delete next[regionId];
        return next;
      });
    }
    dock.activateItem(regionId, itemId);
  }

  function moveDockItem(itemId: DockItemId, targetRegionId: DockRegionId) {
    dock.moveItem(itemId, targetRegionId);
    workspaceShell.focusRegion(targetRegionId);
    if (itemId === "board") objectWorkbench.setVisible(true);
    if (targetRegionId === "main") {
      setActiveCenterArtifactId(null);
      setActiveReaderPaperId(null);
      setActiveVisualizationId(null);
      setActivePaperResourceId(null);
    } else {
      setActiveSideArtifactIds((current) => {
        if (!current[targetRegionId]) {
          return current;
        }
        const next = { ...current };
        delete next[targetRegionId];
        return next;
      });
      revealDockRegion(targetRegionId);
    }
  }

  function startReaderScopedAnalysis(artifactType: ArtifactType, papers?: typeof selectedPapers, options?: import("../features/artifacts/useArtifactActions").AgentArtifactGenerationOptions) {
    if (papers && papers.length > 0) {
      return artifactWorkflow.actions.startAnalysisForPapers(artifactType, papers, options);
    }
    void registeredWorkspaceActions.handleDirectAnalysis(artifactType);
  }

  function renderArtifactSurface(
    tabs = artifactTabs,
    activeArtifactId: string | null = activeCenterArtifactId
  ) {
    return (
      <section aria-label="多模态产物区域" className="dock-artifact-surface">
        <ArtifactTabs
          activeArtifactId={activeArtifactId}
          analysisHint={analysisHint}
          canStartAnalysis={
            workspaceState.selectedPaperIds.length > 0 && workspaceState.selectionLocked
          }
          developerDiagnostics={cloudAccount.model.developerDiagnostics}
          intuechoEndpoint={resolveIntuechoEndpoint()}
          onOpenTaskDetails={artifactSessionNavigation.openTaskDetails}
          canOpenTaskDetails={artifactSessionNavigation.canOpenTaskDetails}
          intuechoSessionId={accountSession?.sessionId}
          onLoadForumFeed={forum.loadFeed}
          onDynamicAction={(action) => {
            void handleArtifactCanvasAction(action);
          }}
          onOpenEvidence={openEvidenceInReader}
          onOpenVisualization={openVisualization}
          onDeleteArtifact={async (artifactId) => {
            const outcome = await deleteArtifact(artifactId);
            return outcome.message;
          }}
          onExportArtifact={artifactExports.actions.exportArtifact}
          onActivateArtifact={activateArtifactSurface}
          onRegenerateArtifact={(request) => {
            artifactWorkflow.actions.regenerateArtifact(request);
          }}
          onGenerateThinReadingBranch={artifactWorkflow.actions.generateThinReadingBranch}
          onRetryInterruptedThinReadingBranch={artifactWorkflow.actions.retryInterruptedThinReadingBranch}
          onSyncThinReadingAnnotations={artifactWorkflow.actions.syncThinReadingAnnotations}
          onToggleThinReadingVisualization={artifactWorkflow.actions.setThinReadingVisualizationEnabled}
          autoVisuals={autoVisuals}
          onPlanThinReadingVisualization={artifactWorkflow.actions.planThinReadingVisualization}
          onStartAnalysis={(artifactType) => {
            void registeredWorkspaceActions.handleDirectAnalysis(artifactType);
          }}
          onUpdateThinReadingDocument={artifactWorkflow.actions.updateThinReadingDocument}
          selectedCount={workspaceState.selectedPaperIds.length}
          selectionLocked={workspaceState.selectionLocked}
          tabs={tabs}
          tasks={artifactTasks}
          thinReadingVisualizationCapability={cloudAccount.model.multimodalVisualization}
          thinReadingVisualizationReadyArtifacts={thinReadingVisualizationReadyArtifacts}
          thinReadingVisualizationStatuses={thinReadingVisualizationStatuses}
        />
      </section>
    );
  }

  function addReaderContextToConversation(context: ReaderConversationContext) {
    setReaderConversationContext(context);
    const assistantRegionId = dock.findItemRegion("assistant") ?? dockItemRegistry.assistant.preferredRegion;
    dock.openItem("assistant");
    if (assistantRegionId !== "main") {
      revealDockRegion(assistantRegionId);
    }
  }

  function renderDockItem(itemId: DockItemId, regionId: DockRegionId) {
    if (itemId === "recommendation-discovery") return <RecommendationDiscoveryPage
      key={`${objectWorkbench.repository.scopeId}:${knowledgeSync.model.recommendationMode}`}
      scopeId={objectWorkbench.repository.scopeId}
      mode={knowledgeSync.model.recommendationMode}
      onModeChange={changeRecommendationMode}
      modeAvailable={{ daily: true, paper: knowledgeSync.model.currentPaperAvailable, selection: selectedPapers.length > 0 }}
      items={knowledgeSync.model.discoveryItems}
      message={recommendationLibrary.saveError || recommendationMessage}
      pending={recommendationPending}
      service={settingsState["papers.metadata_provider"] === "cloud" ? undefined : { provider: settingsState["papers.metadata_provider"], endpoint: settingsState["papers.metadata_endpoint"] }}
      style={settingsState["network.recommendation.style"]}
      onStyleChange={style => { settingsStoreRef.current.apply({ intent: "update_setting", target: "network.recommendation.style", value: style }); setSettingsState(cloneSettingsState(settingsStoreRef.current.getState())); }}
      onRefresh={knowledgeSync.actions.refreshRecommendations}
      onExploreSelection={() => changeRecommendationMode("selection")}
      onDaily={() => changeRecommendationMode("daily")}
      onInspect={recommendationLibrary.select}
      onOpen={item => { if (item.resourcePath) { void openAgentAsset(item.resourcePath); return; } void recommendationLibrary.open(item); workbenchNavigation.open("recommendation-reader"); }}
      onSave={item => void recommendationLibrary.save(item)}
      onDismiss={item => void knowledgeSync.actions.dismissRecommendation(item)}
      onFeedback={knowledgeSync.actions.recordRecommendationSignal}
      onCurate={knowledgeSync.actions.curateRecommendations}
      onRestore={knowledgeSync.model.hasPreviousRecommendations ? knowledgeSync.actions.restoreRecommendations : undefined}
      onApplyPreferences={knowledgeSync.actions.applyRecommendationPreferences}
      onAdoptBrief={knowledgeSync.actions.adoptRecommendationBrief}
      selectedId={recommendationLibrary.selected?.id}
      pendingIds={recommendationLibrary.savingIds}
      canSave={recommendationLibrary.canSave}
    />;
    if (itemId === "inbox") return <InboxPanel key={inbox.key} client={inbox.client}
      visible={workbenchNavigation.isVisible("inbox")} showNoticesRequest={inbox.showNoticesRequest} onLogin={cloudAccount.actions.openLoginDialog} onRead={inbox.refreshBadge} />;
    if (itemId === "metadata-editor") return <BibliographicMetadataEditor model={metadataEditor} />;
    if (itemId === "workflow-runs") return <WorkflowRuns />;
    if (itemId === "workflow-studio") return <WorkflowStudio />;
    if (isExtensionDockItemId(itemId)) return <ExtensionViewHost dockId={itemId} />;
    if (itemId === "recommendation-reader") return recommendationLibrary.preview ? <RecommendationDetails
      key={`${objectWorkbench.repository.scopeId}:${recommendationLibrary.preview.item.id}`} page
      onOpenAsset={openAgentAsset} item={recommendationLibrary.preview.item} loading={recommendationLibrary.preview.loading} message={recommendationLibrary.preview.message}
      onRefresh={() => { if (recommendationLibrary.preview) void recommendationLibrary.open(recommendationLibrary.preview.item, true); }}
      onDownload={recommendationLibrary.download} locations={localLibrarySnapshot} />
      : <div className="recommendation-page"><p>在关联推荐中双击论文，查看摘要、来源与全文获取方式。</p></div>;
    if (itemId === "note-editor") return <div className="note-editor-workspace" ref={setNoteEditorHost} />;
    if (itemId === "paper-note") return <PaperNoteEditor model={paperAttachments} />;
    if (itemId === "note-file-reader") return <ExternalNoteEditor model={externalNote} />;
    if (itemId === "document-reader") return <ReadingLibrarySurface
      key={objectWorkbench.repository.scopeId}
      entries={readingLibrary.entries} active={readingLibrary.active} pending={readingLibrary.pending}
      message={readingLibrary.message} scopeId={objectWorkbench.repository.scopeId}
      onCloseReader={() => { readingLibrary.closeReader(); openDockedLeftRailView("library"); dock.closeItem("document-reader"); }}
      onMetadataChange={readingLibrary.updateMetadata} onExport={readingLibrary.exportFile} onRemove={readingLibrary.remove}
      renderLocation={(entry) => <ResourceLocationButton target={readingLibrary.target(entry)} />} />;
    if (itemId === "settings" || itemId === "help" || itemId === "extension-library") {
      return <LeftPane {...leftPaneProps} leftRailView="settings" settingsExtras={{
        help: <HelpPanel model={help.model} onStartTour={onboarding.start} tourError={onboarding.error} />,
        helpRequest: itemId === "settings" ? helpRequest : undefined,
        settingsRequest: itemId === "settings" ? tourSettingsRequest : undefined,
        initialCategory: itemId === "extension-library" ? "extensions" : itemId === "help" ? "help" : undefined
      }} />;
    }
    if (itemId === "organization") return <LeftPane {...leftPaneProps} leftRailView="profile" organizationOpenRequest={organizationOpenRequest + 1} />;
    if (isLeftRailDockItem(itemId)) {
      return <LeftPane {...leftPaneProps} leftRailView={itemId} />;
    }

    if (itemId === "notes") return <NotesPanel key={notes.model.scopeId} model={notes.model} workspace={{
      openBoard: () => { objectWorkbench.setVisible(true); workbenchNavigation.open("board"); },
      createBoard: async (title, folderId) => {
        const board = await notes.createBoard(title, folderId);
        await objectWorkbench.selectBoard(board);
        objectWorkbench.setVisible(true);
        workbenchNavigation.open("board");
      },
      host: noteEditorHost,
      openedItem: openedNoteItem,
      setOpenedItem: (item) => setOpenedNote(item ? { scopeId: objectWorkbench.repository.scopeId, key: item.key } : undefined),
      openTrash: () => workspaceTrash.setOpen(true),
      open: () => { workbenchNavigation.open("note-editor"); }
    }} />;
    if (itemId === "research") return <ResearchWorkbench model={researchWorkbench} />;
    if (itemId === "board") return <ObjectWorkbench key={objectWorkbench.repository.scopeId} model={objectWorkbench} openTrash={() => workspaceTrash.setOpen(true)} />;
    if (itemId === "assistant") return <DockSurfaceSlot host={assistantSurfaceHost} />;

    return renderArtifactSurface();
  }

  function renderAssistantSurface(regionId: DockRegionId) {
      return (
        <AssistantSidebar
          key={assistantScopeId}
          historyPersistence={assistantHistoryRef.current}
          memoryNotice={profileActions.memory.notice}
          memoryNoticeKind={profileActions.memory.noticeKind}
          onDismissMemoryNotice={profileActions.memory.dismissNotice}
          profileEnabled={profileSamplingEnabled}
          onOpenCitation={(citation) => openEvidenceInReader(paperCitationOpenRequest(citation))}
          agentClient={assistantAgent.agentClient}
          academicProfile={profileActions.academicProfile}
          artifactTasks={artifactTasks}
          developerDiagnostics={cloudAccount.model.developerDiagnostics}
          artifactSessionOpenRequest={artifactSessionNavigation.request}
          executionJournal={assistantAgent.executionJournal}
          importedChunksByPaperId={importedChunksByPaperId}
          importedSelectedCount={importedSelectedCount}
          modelTransport={effectiveModelTransport}
          readerConversationContext={readerConversationContext}
          onApplyLayoutPreset={runtimeActionContext.applyLayoutPreset}
          onApplyGeneratedTheme={runtimeActionContext.applyGeneratedTheme}
          onApplyPanelAction={runtimeActionContext.applyPanelAction}
          onApplyThemePreset={runtimeActionContext.applyThemePreset}
          onResumeArtifactTask={taskId => artifactStore.getTask(taskId)?.type === "research_document" ? researchSkills.retry(taskId) : artifactWorkflow.actions.resumeArtifactTask(taskId)}
          onCancelArtifactTask={taskId => artifactStore.getTask(taskId)?.type === "research_document" ? researchSkills.cancel(taskId) : artifactWorkflow.actions.cancelArtifactTask(taskId)}
          onGenerateArtifact={(artifactType, paperIds, context, contextRefs, systemPrompt, origin) => {
            const ids = paperIds?.length ? paperIds : workspaceStoreRef.current.getSelectedDocumentSet().locked
              ? workspaceStoreRef.current.getSelectedDocumentSet().documentIds : [];
            const papers = ids.map((id) => workspaceStoreRef.current.getState().papers.find((paper) => paper.id === id));
            if ((!papers.length && !contextRefs?.length) || papers.some((paper) => !paper)) return "请指定论文或将笔记、白板等资源拖入对话后再生成。";
            const sources = papers.filter((paper): paper is Paper => Boolean(paper));
            const options = { supplementalContext: context, contextRefs, systemPrompt, origin: origin ? { ...origin, initiatedBy: { ...origin.initiatedBy, id: assistantScopeId } } : undefined };
            const receipts = artifactType === "thin_reading"
              ? sources.map((paper) => artifactWorkflow.actions.startAnalysisWithReceipt(artifactType, [paper], options))
              : [artifactWorkflow.actions.startAnalysisWithReceipt(artifactType, sources, options)];
            return { message: receipts.map((receipt) => receipt.message).join("\n"), taskIds: receipts.flatMap((receipt) => receipt.taskIds) };
          }}
          onImportSelectedSet={runtimeActionContext.importSelectedSet}
          lazyPaperContext
          onPreparePapersForContext={async (paperIds) => {
            const paperIdSet = new Set(paperIds);
            const papers = workspaceStoreRef.current.getState().papers.filter((paper) =>
              paperIdSet.has(paper.id)
            );
            if (papers.length !== paperIdSet.size) {
              throw new Error("@ 引用中包含当前文献库里不存在的文件。");
            }
            setAnalysisHint(`正在为本轮对话解析 ${papers.length} 篇 @ 文献…`);
            await workspaceActions.ensurePapersImported(papers);
            setAnalysisHint(`已将 ${papers.length} 篇 @ 文献加入本轮上下文，未改变锁定集合。`);
          }}
          onExpand={regionId !== "main" ? () => { revealDockRegion("main"); moveDockItem("assistant", "main"); } : undefined}
          onMoveDockItem={runtimeActionContext.moveDockItem}
          onOpenAcademicArchive={runtimeActionContext.openAcademicArchive}
          onOpenArtifact={(artifactId) => {
            artifactWorkflow.actions.openArtifact(artifactId);
            activateArtifactSurface(artifactId);
          }}
          onOpenOrganizationSharedLibrary={
            organizationShell.actions.openOrganizationSharedLibrary
          }
          onSettingsChanged={(nextSettings) =>
            setSettingsState(cloneSettingsState(nextSettings))
          }
          profilePersonalizationSummary={profileActions.assistantProfileSummary}
          profileUnlocked={accountSession !== null}
          registrationWelcomeMessage={
            registrationWelcomeMessageId > 0
              ? {
                  content: "欢迎来到 Liteasy，请完善学术档案。",
                  id: registrationWelcomeMessageId
                }
              : undefined
          }
          regionId={isBaseDockRegionId(regionId) && regionId !== "main" ? regionId : "right"}
          runtimeOrganizationName={organizationSummary?.name}
          runtimeWorkspace={workspaceState.workspaceSource}
          availablePapers={workspaceState.papers}
          onOpenAsset={openAgentAsset}
          searchEntries={readingLibrary.entries}
          contextSuggestions={assistantContextSuggestions}
          contextCatalogStatus={paperProjects.error || undefined}
          onRefreshContextCatalog={paperProjects.error ? paperProjects.refresh : undefined}
          selectedPaperCount={workspaceState.selectedPaperIds.length}
          selectedPapers={selectedPapers}
          selectionLocked={workspaceState.selectionLocked}
          settingsStore={settingsStoreRef.current}
        />
      );
  }

  function renderReaderPaper(paperId: string) {
    const paper = resolveReaderPaper({ cachedPapers: cachedReaderPapers, originalPapers: originalReaderPapers, libraryPapers: workspaceState.papers, paperId });
    if (!paper) {
      return null;
    }
    const paperSelection = [
      paper,
      ...selectedPapers.filter((selectedPaper) => selectedPaper.id !== paper.id)
    ];
    return (
      <ReaderPane
        pdfBackground={resolvePdfReadingBackground(settingsState)}
        pdfAppearance={{ background: settingsState["view.pdf_background"], customBackground: settingsState["view.pdf_custom_background"], preserveImages: settingsState["view.pdf_preserve_images"] }}
        onPdfAppearanceChange={(value) => {
          settingsStoreRef.current.apply({ intent: "update_setting", target: "view.pdf_background", value: value.background });
          settingsStoreRef.current.apply({ intent: "update_setting", target: "view.pdf_custom_background", value: value.customBackground });
          settingsStoreRef.current.apply({ intent: "update_setting", target: "view.pdf_preserve_images", value: value.preserveImages });
          setSettingsState(cloneSettingsState(settingsStoreRef.current.getState()));
        }}
        selectionLookup={selectionLookup}
        onDocumentInfo={onPdfDocumentInfo}
        variableAnalysis={{
          paper, chunks: importedChunksByPaperId[paper.id] ?? [], window: settingsState["assistant.context_window"],
          tasks: artifactTasks, catalog: artifactCatalog,
          prepare: () => workspaceActions.ensurePapersImported([paper]),
          start: (previous) => artifactWorkflow.actions.startAnalysisWithReceipt("paper_variables", [paper], { regeneratedFromArtifactId: previous }),
          resume: id => artifactWorkflow.actions.resumeArtifactTask(id),
          graph: (context) => artifactWorkflow.actions.startAnalysisWithReceipt("layered_graph", [paper], { supplementalContext: context })
        }}
        onQuickAsk={askPdfQuestion}
        onQuickAskTransfer={transferQuickAskToConversation}
        onGenerateGuide={generateLiteratureGuide}
        annotationStyle={generateLiteratureGuide.annotationStyle}
        {...teamAnnotations.readerBindings(paper)}
        allowServerPdfParsing={false}
        readingContent={getPaperMineruResources(paper.id)?.textChunks.some((chunk) => chunk.textExtraction === "mineru")
          ? (session) => <PaperReadingWorkspace session={session} chunks={getPaperMineruResources(paper.id)?.textChunks ?? []}>
              {renderPaperResource({ paperId: paper.id, kind: "multimodal" })}
            </PaperReadingWorkspace> : undefined}
        extractingPaper={paperServices.running.includes(paper.id)}
        onExtractPaper={async () => { await paperServices.extract(paper); }}
        analysisHint={analysisHint}
        artifactTabs={artifactTabs}
        artifactTasks={artifactTasks}
        developerDiagnostics={cloudAccount.model.developerDiagnostics}
        externalKnowledgeEndpoint={externalKnowledgeEndpoint}
        layoutCollapsed={dockPaneCollapsed}
        loadPdfSource={externalPapers.loadPdfSource}
        literatureResolution={pdfAnnotationPublication.model.resolutionsByPaperId[paper.id]}
        loadLiteratureRelations={literatureAuthorityClient.literatureRelations}
        onAddExternalPdfToLibrary={workspaceActions.addExternalPdfToLibrary}
        onAcquireLiteratureVersion={(literature, relation) =>
          externalPapers.acquireLiteratureVersion(literature, relation.evidence)}
        onOpenExternalFullText={externalPapers.openExternalFullTextInReader}
        onOpenLiteratureVersion={openLiteratureVersion}
        onResolveLiteratureIdentity={() => {
          void pdfAnnotationPublication.actions.resolvePaperIdentity(
            paper,
            createPdfLiteratureHints(paper, {})
          );
        }}
        onPaperAnnotated={
          isPaperCacheAvailable() ? externalPapers.promoteCachedPaperToLibrary : undefined
        }
        onPromoteExternalPaperToLibrary={externalPapers.promoteExternalPaperToLibrary}
        onArtifactDynamicAction={(action) => {
          void handleArtifactCanvasAction(action);
        }}
        onOpenEvidence={openEvidenceInReader}
        onOpenVisualization={openVisualization}
        onGenerateThinReadingBranch={artifactWorkflow.actions.generateThinReadingBranch}
        onSyncThinReadingAnnotations={artifactWorkflow.actions.syncThinReadingAnnotations}
        intuechoEndpoint={resolveIntuechoEndpoint()}
        intuechoSessionId={accountSession?.sessionId}
        paperRelationsTransport={effectiveModelTransport}
        onLoadForumFeed={forum.loadFeed}
        onChangeAnnotationPublication={pdfAnnotationPublication.actions.changePublication}
        publicationActor={accountSession ? getPublicationActorBinding() ?? null : null}
        onStartAnalysis={startReaderScopedAnalysis}
        onAddReaderContextToConversation={addReaderContextToConversation}
        onReaderSelectionChanged={extensionRuntime.actions.publishReaderSelection}
        onUpdateThinReadingDocument={artifactWorkflow.actions.updateThinReadingDocument}
        onToggleThinReadingVisualization={artifactWorkflow.actions.setThinReadingVisualizationEnabled}
        thinReadingVisualizationCapability={cloudAccount.model.multimodalVisualization}
        thinReadingVisualizationReadyArtifacts={thinReadingVisualizationReadyArtifacts}
        thinReadingVisualizationStatuses={thinReadingVisualizationStatuses}
        onToggleLeftPane={() => toggleDockPane("left")}
        onToggleRightPane={() => toggleDockPane("right")}
        selectedPapers={paperSelection}
        selectedPaperIds={workspaceState.selectedPaperIds}
        selectionLocked={workspaceState.selectionLocked}
        showArtifactRegion={false}
        targetEvidence={readerEvidenceTarget?.paperId === paper.id ? readerEvidenceTarget : null}
      />
    );
  }

  const [closeRequest, setCloseRequest] = useState<{ region: DockRegionId; item?: DockItemId }>();
  const [closeError, setCloseError] = useState("");
  const [savingClose, setSavingClose] = useState(false);
  function closeDockRegion(region: DockRegionId, item?: DockItemId, decision?: "save" | "discard") {
    const items = item ? [item] : dock.layout.regions[region].itemIds;
    const external = items.includes("note-file-reader") && externalNote.session;
    const attached = items.includes("paper-note") && paperAttachments.session;
    const dirtyBoard = items.includes("board") && objectWorkbench.board && objectWorkbench.boardFile &&
      objectWorkbench.boardFile.savedRevision !== objectWorkbench.board.revision;
    const dirtyExternal = external && external.draft !== external.snapshot.text;
    const dirtyAttached = attached && attached.draft !== attached.saved;
    if ((dirtyExternal || dirtyAttached || dirtyBoard) && !decision) {
      setCloseError("");
      setCloseRequest({ region, item });
      return;
    }
    function finish() {
      if (items.includes("note-editor")) setOpenedNote(undefined);
      if (items.includes("document-reader")) readingLibrary.closeReader();
      if (external) externalNote.close();
      if (attached) paperAttachments.close();
      for (const id of items) {
        dock.closeItem(id);
        if (id === "board") objectWorkbench.setVisible(false);
      }
      if (item) return;
      const ids = new Set(getDockRegionTabs(region).map(tab => tab.id));
      for (const id of openReaderPaperIds) if (ids.has(`pdf-${id}`)) externalPapers.closeOriginalPdfFile(id);
      setOpenReaderPaperIds(current => current.filter(id => !ids.has(`pdf-${id}`)));
      setOpenPaperResources(current => current.filter(resource => !ids.has(paperResourceTabId(resource))));
      setOpenVisualizations(current => current.filter(view => !ids.has(view.id)));
      for (const tab of artifactTabs) if (ids.has(tab.artifactId)) artifactWorkflow.actions.closeArtifactTab(tab.artifactId);
      setReaderEvidenceTarget(current => current && ids.has(`pdf-${current.paperId}`) ? null : current);
      if (ids.size) dock.forgetDynamicItems([...ids]);
      if (region === "main") {
        setActiveReaderPaperId(null);
        setActivePaperResourceId(null);
        setActiveVisualizationId(null);
        setActiveCenterArtifactId(null);
      } else {
        setActiveSideArtifactIds(current => { const next = { ...current }; delete next[region]; return next; });
        if (isBaseDockRegionId(region)) paneLayout.setCollapsed(region, true);
        workspaceShell.focusRegion("main");
      }
    }
    if (decision === "save") {
      setSavingClose(true);
      void (async () => {
        if (dirtyBoard) await objectWorkbench.saveBoardFile();
        if (dirtyExternal && !await externalNote.saveForClose()) throw new Error("无法保存 Markdown 文件。");
        if (dirtyAttached && !await paperAttachments.saveForClose()) throw new Error("无法保存论文笔记。");
        finish();
        setCloseRequest(undefined);
      })().catch(error => setCloseError(String(error))).finally(() => setSavingClose(false));
    } else {
      finish();
      if (decision) setCloseRequest(undefined);
    }
  }

  function moveDynamicTab(tabId: string, targetRegionId: DockRegionId) {
    if (artifactTabs.some((tab) => tab.artifactId === tabId)) { moveArtifactSurface(tabId, targetRegionId); return; }
    const paper = openReaderPapers.find((paper) => `pdf-${paper.id}` === tabId);
    const resource = openPaperResources.find((resource) => paperResourceTabId(resource) === tabId);
    const visualization = openVisualizations.find((item) => item.id === tabId);
    if (!paper && !resource && !visualization) return;
    dock.moveDynamicItem(tabId, targetRegionId);
    setActiveSideArtifactIds((current) => Object.fromEntries(Object.entries(current).filter(([, id]) => id !== tabId)));
    if (targetRegionId === "main") {
      setActiveReaderPaperId(paper?.id ?? null);
      setActivePaperResourceId(resource ? tabId : null);
      setActiveVisualizationId(visualization ? tabId : null);
      setActiveCenterArtifactId(null);
    } else {
      if (paper && activeReaderPaperId === paper.id) setActiveReaderPaperId(null);
      if (resource && activePaperResourceId === tabId) setActivePaperResourceId(null);
      if (visualization && activeVisualizationId === tabId) setActiveVisualizationId(null);
      setActiveSideArtifactIds((current) => ({ ...current, [targetRegionId]: tabId }));
      revealDockRegion(targetRegionId);
    }
  }

  function getDockRegionTabs(regionId: DockRegionId) {
    const dynamicReaderTabs = openReaderPapers.filter((paper) => (dock.findDynamicItemRegion(`pdf-${paper.id}`) ?? "main") === regionId).map((paper) => ({
          draggable: true,
          onDragStart: (event: React.DragEvent<HTMLButtonElement>) => { event.dataTransfer.effectAllowed = "copyMove"; event.dataTransfer.setData(PAPER_CONTEXT_MIME, paper.id); },
          icon: <DocumentPdfRegular />,
          id: `pdf-${paper.id}`,
          kind: "document" as const,
          onActivate: () => {
            if (regionId !== "main") { setActiveSideArtifactIds((current) => ({ ...current, [regionId]: `pdf-${paper.id}` })); return; }
            setActiveReaderPaperId(paper.id);
            setActivePaperResourceId(null);
            setActiveCenterArtifactId(null);
            setActiveVisualizationId(null);
          },
          onClose: () => closeReaderPaper(paper.id),
          render: () => renderReaderPaper(paper.id),
          selected: regionId === "main" ? activeVisualizationId === null && activeCenterArtifactId === null && activePaperResourceId === null && activeReaderPaperId === paper.id : activeSideArtifactIds[regionId] === `pdf-${paper.id}`,
          title: paper.title
        }));
    const dynamicPaperResourceTabs = openPaperResources.filter((resource) => (dock.findDynamicItemRegion(paperResourceTabId(resource)) ?? "main") === regionId).map((resource) => {
          const paper = workspaceState.papers.find((candidate) => candidate.id === resource.paperId);
          const id = paperResourceTabId(resource);
          return {
            icon: resource.kind === "figures" || resource.kind === "multimodal" ? <ImageMultipleRegular /> : <DocumentTextRegular />,
            id,
            draggable: true,
            kind: "document" as const,
            onActivate: () => {
              if (regionId !== "main") { setActiveSideArtifactIds((current) => ({ ...current, [regionId]: id })); return; }
              setActivePaperResourceId(id);
              setActiveReaderPaperId(null);
              setActiveCenterArtifactId(null);
              setActiveVisualizationId(null);
            },
            onClose: () => closePaperResource(id),
            render: () => renderPaperResource(resource),
            selected: regionId === "main" ? activeVisualizationId === null && activeCenterArtifactId === null && activePaperResourceId === id : activeSideArtifactIds[regionId] === id,
            title: `${paper?.title ?? "论文"} · ${resource.kind === "figures" ? "插图" : resource.kind === "multimodal" ? "图文版" : "提取文本"}`
          };
        });
    const dynamicVisualizationTabs = openVisualizations.filter((item) => (dock.findDynamicItemRegion(item.id) ?? "main") === regionId).map((visualization) => ({
          draggable: true,
          icon: <DocumentTextRegular />,
          id: visualization.id,
          kind: "document" as const,
          onActivate: () => {
            if (regionId !== "main") { setActiveSideArtifactIds((current) => ({ ...current, [regionId]: visualization.id })); return; }
            setActiveVisualizationId(visualization.id);
            setActiveReaderPaperId(null);
            setActivePaperResourceId(null);
            setActiveCenterArtifactId(null);
          },
          onClose: () => closeVisualization(visualization.id),
          render: () => <VisualizationTab data={visualization} />,
          selected: regionId === "main" ? activeCenterArtifactId === null && activePaperResourceId === null && activeReaderPaperId === null && activeVisualizationId === visualization.id : activeSideArtifactIds[regionId] === visualization.id,
          title: visualization.title
        }));
    const dynamicArtifactTabs = artifactTabs
      .filter((tab) => getArtifactRegion(tab.artifactId) === regionId)
      .map((tab) => {
        const selected =
          regionId === "main"
            ? activeCenterArtifactId === tab.artifactId
            : activeSideArtifactIds[regionId] === tab.artifactId;
        return {
          draggable: true,
          id: tab.artifactId,
          onActivate: () => activateArtifactSurface(tab.artifactId),
          onClose: () => {
            const remainingTabs = artifactTabs.filter(
              (candidate) => candidate.artifactId !== tab.artifactId
            );
            artifactWorkflow.actions.closeArtifactTab(tab.artifactId);
            selectFallbackArtifact(tab.artifactId, remainingTabs);
          },
          render: () => renderArtifactSurface([tab], tab.artifactId),
          selected,
          title: tab.title
        };
      });
    const tabs = [...dynamicReaderTabs, ...dynamicPaperResourceTabs, ...dynamicVisualizationTabs, ...dynamicArtifactTabs];
    // When the active tab moves or closes, a document-only column must still have a visible page.
    if (tabs.length && !dock.layout.regions[regionId].activeItemId && !tabs.some(tab => tab.selected)) {
      tabs[0].selected = true;
    }
    return tabs;
  }

  function renderDockRegion(regionId: DockRegionId) {
    const dynamicTabs = getDockRegionTabs(regionId);
    return (
      <DockRegion
        dynamicTabs={dynamicTabs.map(tab => ({ ...tab, onClose: () => {
          tab.onClose();
          dock.forgetDynamicItems([tab.id]);
          setActiveSideArtifactIds(current => {
            if (current[regionId] !== tab.id) return current;
            return { ...current, [regionId]: dynamicTabs.find(other => other.id !== tab.id)?.id };
          });
        } }))}
        readingFocusTarget={immersive.active && immersive.regionId === regionId}
        itemTitles={{ "note-file-reader": externalNote.session ? `${externalNote.session.snapshot.name} · 笔记` : undefined,
          "paper-note": paperAttachments.session ? `${paperAttachments.session.object.title} · 笔记` : undefined,
          "document-reader": readingLibrary.active?.document.title, "board": objectWorkbench.board?.title,
          "metadata-editor": metadataEditor.entry ? `${metadataEditor.entry.title} · 信息` : undefined }}
        layout={dock.layout.regions[regionId]}
        onActivateItem={(itemId) => activateDockItem(regionId, itemId)}
        onCloseItem={item => closeDockRegion(regionId, item)}
        onCloseRegion={() => closeDockRegion(regionId)}
        onSplitRegion={freeSides.length ? side => revealDockRegion(freeSides.includes(side) ? side : freeSides[0]) : undefined}
        onItemDragStart={(item, event) => {
          if (item === "board" && objectWorkbench.board) {
            event.dataTransfer.effectAllowed = "copyMove";
            writeObjectTransfer(event.dataTransfer, makeObjectTransfer([refOf(objectWorkbench.board)], objectWorkbench.board.title));
          }
        }}
        onMoveDynamicTab={moveDynamicTab}
        onMoveItem={moveDockItem}
        regionId={regionId}
        renderItem={renderDockItem}
      />
    );
  }

  function dockPageTarget(item: DockItemId): WorkspacePageTarget {
    const scope = objectWorkbench.repository.scopeId;
    if (item === "recommendation-reader" && recommendationLibrary.preview) return { kind: "recommendation", id: recommendationLibrary.preview.item.id };
    if (item === "notes" && notes.model.selected) return { kind: "note-selection", key: notes.model.selected.key };
    if (item === "note-file-reader" && externalNote.session) {
      const { mountId, path } = externalNote.session.snapshot;
      return { kind: "resource", path: liteasyPath(scope, { kind: "external-file", mountId, path }) };
    }
    if (item === "document-reader" && readingLibrary.active) return { kind: "reading", id: readingLibrary.active.id };
    const object = item === "paper-note" ? paperAttachments.session?.object : item === "board" ? objectWorkbench.board : undefined;
    if (object) return { kind: "resource", path: liteasyPath(scope, { kind: "object", ref: refOf(object), followLatest: true }) };
    return { kind: "dock", itemId: item };
  }
  const restoreWorkspacePage = createWorkspacePageRestorer({
    openAsset: openAgentAsset,
    recommendations: recommendationItems, openRecommendation: recommendationLibrary.open,
    notes: notes.model.items, selectNote: notes.model.selectItem,
    readingEntries: readingLibrary.entries, openReading: readingLibrary.open,
    hasPaper: (paperId) => Boolean(resolveReaderPaper({ cachedPapers: cachedReaderPapers, originalPapers: originalReaderPapers, libraryPapers: workspaceState.papers, paperId })),
    hasPaperResource: (paperId, kind) => {
      const resources = getPaperMineruResources(paperId);
      return Boolean(resources && (kind === "figures" ? resources.figures.length : kind === "extracted_text" ? resources.textChunks.length : resources.figures.length + resources.textChunks.length));
    },
    openPaper: openPaperInReader,
    openPaperResource,
    openDock: (item) => {
      dock.openItem(item);
      const region = dock.findItemRegion(item) ?? dockItemRegistry[item].preferredRegion;
      revealDockRegion(region); activateDockItem(region, item);
    }
  });
  const readingEntry = readingLibrary.entries.find((entry) => entry.id === readingLibrary.active?.id);
  const shellSurfaces = Object.keys(dock.layout.regions).flatMap((id): WorkspaceSurface[] => {
    const region = id as DockRegionId;
    const tabs = getDockRegionTabs(region);
    const visible = visibleHorizontalRegions.includes(region);
    const selected = tabs.find((tab) => tab.selected);
    return [
      ...tabs.map((tab): WorkspaceSurface => {
        const paper = openReaderPapers.find((paper) => tab.id === `pdf-${paper.id}`);
        const resource = openPaperResources.find((item) => paperResourceTabId(item) === tab.id);
        const artifact = artifactTabs.find((item) => item.artifactId === tab.id);
        const pageTarget: WorkspacePageTarget | undefined = paper ? { kind: "paper", id: paper.id }
          : resource ? { kind: "paper-resource", paperId: resource.paperId, resourceKind: resource.kind }
          : artifact ? { kind: "resource", path: liteasyPath(objectWorkbench.repository.scopeId, { kind: "artifact", artifactId: artifact.artifactId }) } : undefined;
        return {
          pageTarget, pageType: paper ? "PDF" : resource ? "论文附件" : artifact ? "产物" : "可视化",
          id: tab.id, region, dynamic: true, active: visible && tab === selected, title: tab.title,
          fileStatus: paper ? { ...paperFileStatus(paper, importJobsByDocumentId[paper.id], pdfFileStatus.forPaper(paper)), name: readingLibrary.entries.find((entry) => entry.id === paper.id)?.title ?? paper.title, entry: readingLibrary.entries.find((entry) => entry.id === paper.id) } : undefined,
          search: paper?.sourcePath ? "pdf" : undefined,
          onActivate: () => { revealDockRegion(region); tab.onActivate(); }
        };
      }),
      ...dock.layout.regions[region].itemIds.map((item): WorkspaceSurface => ({
        id: item, region,
        pageKey: JSON.stringify(dockPageTarget(item)), pageTarget: dockPageTarget(item),
        pageType: item === "document-reader" ? readingLibrary.active?.document.format.toUpperCase() ?? "阅读器"
          : item === "note-file-reader" ? "Markdown" : item === "paper-note" || item === "notes" || item === "note-editor" ? "笔记"
          : item === "board" ? "白板" : item === "recommendation-reader" ? "论文详情" : "工作区",
        active: visible && !selected && dock.layout.regions[region].activeItemId === item,
        title: item === "paper-note" && paperAttachments.session ? paperAttachments.session.object.title : item === "board" && objectWorkbench.board ? objectWorkbench.board.title : item === "recommendation-reader" ? recommendationLibrary.preview?.item.title ?? "论文详情" : item === "note-file-reader" ? externalNote.session?.snapshot.name ?? "Markdown" : item === "document-reader" ? readingLibrary.active?.document.title ?? dockItemRegistry[item].title
          : item === "notes" ? notes.model.selected?.title ?? dockItemRegistry[item].title
          : item === "note-editor" ? openedNoteItem?.title ?? dockItemRegistry[item].title : dockItemRegistry[item].title,
        fileStatus: item === "recommendation-reader" && recommendationLibrary.preview ? { name: recommendationLibrary.preview.item.title, type: "推荐文献", recommendation: recommendationLibrary.preview.item } : item === "library" ? recommendationLibrary.selected
          ? { name: recommendationLibrary.selected.title, type: "推荐文献", recommendation: recommendationLibrary.selected }
          : readingFileStatus(readingLibrary.selected)
          : item === "metadata-editor" ? readingFileStatus(metadataEditor.entry)
          : item === "document-reader" ? readingFileStatus(readingEntry)
          : item === "notes" ? noteFileStatus(notes.model.selected)
          : item === "note-editor" ? noteFileStatus(openedNoteItem) : undefined,
        search: item === "document-reader" ? readingLibrary.active ? "reading-document" : undefined
          : item === "library" ? "library" : item === "notes" ? "notes" : undefined,
        onActivate: () => { revealDockRegion(region); activateDockItem(region, item); }
      }))
    ];
  });
  const workspaceShell = useWorkspaceShellController({
    surfaces: shellSurfaces,
    scopeId: objectWorkbench.repository.scopeId,
    restorePage: restoreWorkspacePage,
    layoutActions: [...(["left", "right"] as const).map((region) => ({
      id: region,
      label: { left: "左侧栏", right: "右侧栏", bottom: "下栏" }[region],
      checked: !dockPaneCollapsed[region],
      onSelect: () => toggleDockPane(region)
    })),
      { id: "immersive-reading", label: immersive.active ? "退出沉浸阅读（Esc）" : "沉浸阅读（三击文件）", onSelect: immersive.active ? immersive.exit : immersive.enter },
      { id: "fullscreen-focus", label: "全屏专注（F11）", checked: immersive.mode === "fullscreen", onSelect: immersive.toggleFullscreen }
    ],
    openSettings: () => openDockedLeftRailView("settings")
  });

  function selectActivityView(view: ActivityView) {
    if (["library", "artifact-library", "notes", "assistant"].includes(view) && workbenchNavigation.isVisible(view)) {
      const region = dock.findItemRegion(view);
      if (region === "left" || region === "right") { paneLayout.setCollapsed(region, true); return; }
    }
    if (view === "assistant") { workbenchCommands.execute("assistant"); return; }
    if (view === "notes") { notes.port.open(); return; }
    if (view === "help") { help.port.open(); return; }
    if (view === "board") {
      const active = workspaceShell.activeSurfaceId === view;
      objectWorkbench.setVisible(!active);
      if (!active && dock.findItemRegion(view)) workbenchNavigation.open(view);
      return;
    }
    workbenchNavigation.open(view);
  }

  usePickerReaderActivity({ scope: objectWorkbench.repository.scopeId, activePaperId: activeReaderPaper?.id, title: activeReaderPaper?.title, visible: workspaceShell.activeSurfaceId === `pdf-${activeReaderPaper?.id}` });

  const aiWorkbench = useAiWorkbenchController({
    scopeId: objectWorkbench.repository.scopeId,
    papers: workspaceState.papers,
    openedPapers: openReaderPapers,
    activePaperId: openReaderPapers.find((paper) => `pdf-${paper.id}` === workspaceShell.activeSurfaceId)?.id ?? activeReaderPaper?.id,
    onTaskStarted: artifactSessionNavigation.requestTask,
    startAnalysis: artifactWorkflow.actions.startAnalysisWithReceipt
  });

  const typography = resolveTypography(settingsState);
  const appFrameStyle = {
    ...(runtimeTheme.kind === "generated"
      ? (createGeneratedThemeStyle(runtimeTheme.theme) as CSSProperties)
      : {}),
    fontFamily: typography.interfaceFamily,
    "--reader-font-family": typography.readerFamily,
    fontSize: `${settingsState["view.font_size"]}px`
  } as CSSProperties;
  const appFrameClassName = `app-frame workspace-frame${
    runtimeTheme.kind === "preset" && runtimeTheme.preset === "playful" ? " theme-playful" : ""
  }${runtimeTheme.kind === "generated" ? " theme-generated" : ""}${immersive.active ? " is-immersive" : ""}`;
  const appFrameScope =
    runtimeTheme.kind === "generated" ? runtimeTheme.theme.scope.join(" ") : undefined;

  return (
    <GenerationPromptContext.Provider value={settingsState}>
    <LocalMcpContext.Provider value={localMcp}>
    <DeviceControlContext.Provider value={deviceControl}>
    <WorkbenchCommandAvailabilityContext.Provider value={commandAvailability}>
    <WorkbenchCommandsContext.Provider value={workbenchCommands.execute}>
    <NotesContext.Provider value={notes.port}>
    <HelpContext.Provider value={help.port}>
    <OnboardingContext.Provider value={onboarding}>
    <ObjectWorkbenchContext.Provider value={objectWorkbench.port}>
    <ResearchSkillsContext.Provider value={researchSkills}>
    <ExtensionWorkbenchContext.Provider value={extensionWorkbench}>
    <DocumentExportContext.Provider value={artifactExports.actions}>
    <VisualAssetContext.Provider value={objectWorkbench.agentAssets}>
    <ResourceReferencesContext.Provider value={resourceLinks}>
    <MarkdownEditingContext.Provider value={{ mode: settingsState["view.markdown_mode"] ?? "live", autosave: settingsState["view.markdown_autosave"] !== false }}>
    <WorkflowInvocation model={extensionWorkflows} />
    <div ref={immersive.root} className={appFrameClassName} data-theme-scope={appFrameScope} style={appFrameStyle}
      onContextMenu={(event) => event.preventDefault()}
      data-list-density={settingsState["view.list_density"] ?? "comfortable"} data-reading-focus={immersive.mode} data-reading-focus-region={immersive.regionId} data-focus-edge={immersive.edge} onClickCapture={immersive.onClickCapture}>
      {workspaceTrash.open ? <WorkspaceTrashDialog key={`workspace-trash:${objectWorkbench.repository.scopeId}`} actions={workspaceTrash} close={() => workspaceTrash.setOpen(false)} /> : null}
      <ImmersiveReadingControls {...immersive} />
      <OnboardingTour model={onboarding} />
      {workspaceShell.pageSwitcher.mode ? <WorkspacePageSwitcher mode={workspaceShell.pageSwitcher.mode}
        options={workspaceShell.pageSwitcher.options} currentKey={workspaceShell.pageSwitcher.currentKey}
        onModeChange={workspaceShell.pageSwitcher.show} onSelect={workspaceShell.pageSwitcher.select}
        onClose={workspaceShell.pageSwitcher.close} pending={workspaceShell.pageSwitcher.pending} error={workspaceShell.pageSwitcher.error} /> : null}
      <WorkspaceCommandBar state={workspaceShell.toolbar} windowControls={windowControls} onOpenAi={aiWorkbench.show} onOpenSearch={globalSearch.show} />
      {workbenchStart.notice ? <div role="status" className="workbench-command-notice"><span>{workbenchStart.notice}</span><button type="button" onClick={workbenchStart.dismissNotice}>关闭提示</button></div> : null}
      {closeRequest && <Dialog open onOpenChange={(_, data) => { if (!data.open && !savingClose) setCloseRequest(undefined); }}>
        <DialogSurface><DialogBody>
          <DialogTitle>保存未保存的修改？</DialogTitle>
          <DialogContent>可以在关闭前保存笔记或同步白板文件。放弃后，未保存的笔记修改将丢失，白板仍保留本地记录。
            {closeError && <p role="alert">{closeError}</p>}
          </DialogContent>
          <DialogActions>
            <CloseButton disabled={savingClose} onClick={() => setCloseRequest(undefined)}>取消</CloseButton>
            <CloseButton disabled={savingClose} onClick={() => closeDockRegion(closeRequest.region, closeRequest.item, "discard")}>放弃</CloseButton>
            <CloseButton disabled={savingClose} appearance="primary" onClick={() => closeDockRegion(closeRequest.region, closeRequest.item, "save")}>保存</CloseButton>
          </DialogActions>
        </DialogBody></DialogSurface>
      </Dialog>}
      <GlobalSearchDialog model={globalSearch} />
      {workbenchCommands.open ? <WorkbenchCommandsDialog onClose={workbenchCommands.close} onExecute={workbenchCommands.execute} /> : null}
      <AiWorkbenchDialog open={aiWorkbench.open} papers={aiWorkbench.papers} openedPapers={openReaderPapers}
        searchEntries={readingLibrary.entries}
        activePaperId={openReaderPapers.find((paper) => `pdf-${paper.id}` === workspaceShell.activeSurfaceId)?.id ?? activeReaderPaper?.id}
        snapshot={localLibrarySnapshot} selectedIds={aiWorkbench.selectedIds} confirmed={aiWorkbench.confirmed}
        message={aiWorkbench.message} selectionValid={aiWorkbench.selectionValid}
        onClose={aiWorkbench.close} onToggle={aiWorkbench.toggle} onIncludeOpened={aiWorkbench.includeOpened}
        onClear={aiWorkbench.clear} onStart={aiWorkbench.start} />
      <div
        className={`app-shell${objectWorkbench.visible ? " object-workbench-open" : ""}`}
        data-testid="workbench-layout"
        style={
          {
            "--left-pane-size": leftPaneSize,
            "--left-pane-utility-size": leftPaneUtilitySize,
            "--reader-artifact-row-size": readerArtifactRowSize,
            "--right-pane-utility-size": rightPaneUtilitySize,
            "--right-pane-size": rightPaneSize,
          } as CSSProperties
        }
      >
        <ActivityBar
          layoutControls={<DockLayoutControls
            collapsed={dockPaneCollapsed}
            onToggleLeft={() => toggleDockPane("left")}
            onToggleRight={() => toggleDockPane("right")}
          />}
          activeView={workspaceShell.activeSurfaceId}
          accountSessionAvailable={accountSession !== null}
          inboxUnreadCount={inbox.unreadCount}
          onSelectView={selectActivityView}
        />
        {publicationPreview.dialog}
        {communitySource.dialog}
        {inbox.reminders.length > 0 && !loginDialogOpen && !globalSearch.visible && !workbenchCommands.open && !aiWorkbench.open &&
          <InboxStartupDialog reminders={inbox.reminders} onClose={inbox.closeReminders}
            onView={() => { inbox.viewNotices(); workbenchNavigation.open("inbox"); }} />}
        <AppDialogs
          academicProfile={profileActions.academicProfile}
          accountMessage={cloudAccount.model.accountMessage}
          accountPending={cloudAccount.model.accountPending}
          accountSession={accountSession}
          controlPlaneEndpoint={cloudAccount.model.controlPlaneEndpoint}
          academicArchiveOpen={profileActions.academicArchiveOpen}
          clearProfileConfirmOpen={profileActions.clearProfileConfirmOpen}
          createOrganizationOpen={createOrganizationOpen}
          inviteSummary={inviteSummary}
          joinOrganizationOpen={joinOrganizationOpen}
          leaveSummary={leaveSummary}
          list={organizationList}
          listMessage={organizationListMessage}
          literatureDialog={pdfAnnotationPublication.model.literatureDialog}
          organizationActionMessage={organizationActionMessage}
          organizationActionPending={organizationActionPending}
          onCancelClearProfile={profileActions.closeClearProfileConfirm}
          onCancelLiteratureResolution={pdfAnnotationPublication.actions.cancelResolution}
          onClearProfile={profileActions.clearUserProfile}
          onCloseAcademicArchive={profileActions.closeAcademicArchive}
          onCloseCreateOrganization={organizationShell.actions.closeCreateDialog}
          onCloseInviteMember={organizationShell.actions.closeInviteDialog}
          onCloseJoinOrganization={organizationShell.actions.closeJoinOrganizationDialog}
          onCloseLeaveOrganization={organizationShell.actions.closeLeaveDialog}
          onCloseOrganizationDialog={organizationShell.actions.closeOrganizationDialog}
          onCreateOrganization={(name) => {
            void organizationShell.actions.createOrganizationRequest(name);
          }}
          onInviteMember={(input) => {
            void organizationShell.actions.inviteOrganizationMember(input);
          }}
          onJoinOrganization={(invitationToken) => {
            void organizationShell.actions.joinOrganizationRequest(invitationToken);
          }}
          onLeaveOrganization={() => {
            void organizationShell.actions.leaveOrganizationRequest();
          }}
          onExportProfile={handleProfileExport}
          onSkipLogin={cloudAccount.actions.skipLogin}
          onSubmitAccountLogin={(login) => {
            void cloudAccount.actions.submitAccountLogin(login);
          }}
          onSubmitAccountRegistration={(registration) => {
            void cloudAccount.actions.submitAccountRegistration(registration);
          }}
          onSubmitSystemBrowserLogin={() => {
            void cloudAccount.actions.submitSystemBrowserLogin();
          }}
          onToggleSuppressLoginReminder={cloudAccount.actions.setSuppressLoginReminder}
          onOpenSharedLibrary={(summary) => {
            void organizationShell.actions.openOrganizationSharedLibrary(summary);
          }}
          onRetryLiteratureResolution={pdfAnnotationPublication.actions.retryResolution}
          onSearchLiterature={pdfAnnotationPublication.actions.searchLiterature}
          onSelectLiteratureCandidate={pdfAnnotationPublication.actions.selectCandidate}
          onSelectOrganization={organizationShell.actions.selectOrganization}
          organizationDialogOpen={organizationDialogOpen}
          loginDialogOpen={loginDialogOpen}
          summary={organizationSummary}
        />
        <div ref={columnsRef} className="dock-workspace-columns" style={{ gridTemplateColumns: visibleHorizontalRegions.map((region) => `minmax(0, ${regionWeight(region)}fr)`).join(" 4px ") }}>
          {visibleHorizontalRegions.map((region, index) => <Fragment key={region}>
            {index > 0 ? <PaneResizer ariaLabel={`调整${region === "right" ? "右栏" : region === "left" ? "左栏" : "分栏"}宽度`} onResize={(deltaPixels, containerPixels) => dock.resizeBoundary({
              before: visibleHorizontalRegions[index - 1], after: region,
              deltaPixels, containerPixels, visibleRegions: visibleHorizontalRegions, defaultWeights: defaultRegionWeights,
            })} /> : null}
            {renderDockRegion(region)}
          </Fragment>)}
        </div>
        {workbenchOverlay ? (
          <section aria-label="工作台状态投影" className="workbench-overlay">
            <DynamicCanvas
              document={workbenchOverlay}
              onAction={(action) => {
                void handleWorkbenchOverlayAction(action);
              }}
            />
          </section>
        ) : null}
      </div>
      <FileStatusBar onOpenAsset={openAgentAsset} key={objectWorkbench.repository.scopeId} status={workspaceShell.fileStatus} recommendationLocations={localLibrarySnapshot} onDownloadRecommendation={recommendationLibrary.download}
        actions={{ onOpen: readingLibrary.openInspected,
          onEditBibliography: workspaceShell.fileStatus?.entry && readingLibrary.entries.some((entry) => entry.id === workspaceShell.fileStatus?.entry?.id) ? openBibliographicEditor : undefined,
          onMetadataChange: readingLibrary.entries.some((entry) => entry.id === workspaceShell.fileStatus?.entry?.id) ? readingLibrary.updateMetadata : undefined,
          onExport: readingLibrary.exportFile, onDelete: readingLibrary.remove,
          renderLocation: (entry) => readingLibrary.entries.some((item) => item.id === entry.id) ? <ResourceLocationButton target={readingLibrary.target(entry)} /> : null }} />
    </div>
    {createPortal(<SurfaceErrorBoundary surface="assistant"><SurfaceRenderer render={() => renderAssistantSurface(dock.findItemRegion("assistant") ?? dockItemRegistry.assistant.preferredRegion)} /></SurfaceErrorBoundary>, assistantSurfaceHost)}
    </MarkdownEditingContext.Provider>
    </ResourceReferencesContext.Provider>
    </VisualAssetContext.Provider>
    </DocumentExportContext.Provider>
    </ExtensionWorkbenchContext.Provider>
    </ResearchSkillsContext.Provider>
    </ObjectWorkbenchContext.Provider>
    </OnboardingContext.Provider>
    </HelpContext.Provider>
    </NotesContext.Provider>
    </WorkbenchCommandsContext.Provider>
    </WorkbenchCommandAvailabilityContext.Provider>
    </DeviceControlContext.Provider>
    </LocalMcpContext.Provider>
    </GenerationPromptContext.Provider>
  );
}
