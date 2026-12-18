import type { RecommendationFeedbackHandler } from "../features/recommendations/recommendationFeedbackProjection";
import type { RecommendationFeedbackMeaning } from "../features/recommendations/recommendationCoordinator";
import type { LibraryInventory } from "../features/library/libraryInventory";
import type { SpaceOperationsView } from "../features/spaces/SpaceOperationsPanel";
import type { PaperServiceConfig } from "../features/paper-services/paperServiceTransport";
import type { ProfileMemoryController } from "../features/profile/useProfileMemory";
import { type LibraryFileAccess } from "../features/library/LibraryFileList";
import {
  LibraryPane,
  type LibraryPaperChildItem
} from "../features/library/LibraryPane";
import { OrganizationSidebarPanel } from "../features/organization/OrganizationSidebarPanel";
import type { ReactNode } from "react";
import { PersonalCenterPanel } from "../features/profile/PersonalCenterPanel";
import { SettingsPane } from "./SettingsPane";
import type { SettingsNavigationRequest } from "../features/settings/settingsNavigation";
import { ArtifactLibraryPane } from "../features/artifacts/ArtifactLibraryPane";
import type { AcademicProfile } from "../features/profile/profile.types";
import type { AgentCoreCatalogEntry, AgentMemoryEntry } from "../features/agent-core/agentCoreConfig";
import type { AccountSession } from "../features/account/account.types";
import type { ImportJob } from "../features/import/import.types";
import type { DocumentMetadataSyncResult, DocumentMetadataSyncStatus } from "../features/metadata/metadata.types";
import type { OrganizationList, OrganizationListStatus, OrganizationSummary, OrganizationSummaryStatus } from "../features/organization/organization.types";
import type {
  CloudLibraryEntry,
  CloudLibraryScope
} from "../features/library/cloudLibraryStorageClient";
import type { ExternalPdfDragPayload } from "../features/library/externalPdfDownload";
import type {
  LibraryResourceTransferSource,
  LibraryResourceTransferTarget
} from "../features/library/libraryResourceTransfer.types";
import type { LocalLibrarySnapshot } from "../features/library/localLibrary.types";
import type { RecommendationItem, RecommendationStatus, RecommendationStyle } from "../features/recommendations/recommendation.types";
import type { UserTag } from "../features/profile/academicProfileClient";
import type { Paper, WorkspaceSourceType } from "../features/workspace/workspace.types";
import type { LiteratureHydrationState } from "../features/paper-identity/literature.types";
import type { SettingsState, UpdateSettingCommand } from "../features/settings/settings.types";
import type {
  ArtifactCatalogLoadState,
  ArtifactMutationOutcome,
  ArtifactTab
} from "../features/artifacts/artifact.types";
import type {
  ArtifactExportHistoryStatus,
  ArtifactExportRecord
} from "../features/artifacts/artifactExport.types";

export type LeftRailView = "artifact-library" | "library" | "organization" | "profile" | "settings";

export type LeftPaneProps = {
  spaceOperations?: SpaceOperationsView;
  contextScopeId?: string;
  selectedRecommendationId?: string;
  onInspectRecommendation?: (item: RecommendationItem) => void;
  onOpenRecommendation?: (item: RecommendationItem) => void;
  fileLibrary?: LibraryFileAccess;
  accountScopeId?: string;
  activePaperId?: string | null;
  academicProfile: AcademicProfile;
  profileMemory?: ProfileMemoryController;
  agentMemories: AgentMemoryEntry[];
  agentRecentState: string;
  artifactCatalog: ArtifactTab[];
  artifactCatalogLoadState: ArtifactCatalogLoadState;
  accountSession: AccountSession | null;
  cloudEndpoint: string;
  cloudTreeRevisions?: { collection: number; organization: number };
  documentMetadataSyncMessage?: string;
  documentMetadataSyncResult: DocumentMetadataSyncResult | null;
  artifactBackupPanel?: import("react").ReactNode;
  documentMetadataSyncStatus: DocumentMetadataSyncStatus;
  exportError?: string;
  exportRecords: ArtifactExportRecord[];
  exportStatus: ArtifactExportHistoryStatus;
  libraryRootPath?: string | null;
  loadLegacyLibraryRoots?: () => Promise<string[]>;
  localLibraryError?: string | null;
  localLibrarySnapshot: LocalLibrarySnapshot | null;
  literatureHydration?: LiteratureHydrationState;
  onBackupLibrary?: (destinationDirectory: string) => Promise<string>;
  onChangeLibraryRoot?: (nextRootPath: string) => Promise<void>;
  onOpenLibraryInFileManager?: () => Promise<void>;
  onSelectLegacyLibraryRoot?: (legacyRootPath: string) => Promise<void>;
  importJobs: Record<string, ImportJob>;
  localRecommendations?: boolean;
  libraryPaperChildren?: Record<string, LibraryPaperChildItem[]>;
  libraryPaperInventory?: Record<string, LibraryInventory>;
  onRefreshPaperInventory?: () => void;
  leftRailView: LeftRailView;
  list: OrganizationList | null;
  listMessage: string;
  organizationActionMessage?: string;
  listStatus: OrganizationListStatus;
  onAddExternalPdf?: (item: ExternalPdfDragPayload) => void | Promise<void>;
  onAddDroppedPdfFiles?: (files: File[], targetFolderPath?: string) => void | Promise<void>;
  onClearProfile: () => void;
  onClearRecommendations: () => void;
  onConfigureRecommendations?: () => void;
  settingsExtras?: import("./SettingsPane").SettingsExtras;
  settingsNavigationRequest?: SettingsNavigationRequest;
  onCurateRecommendations?: (item?: RecommendationItem) => Promise<void>;
  onRestoreRecommendations?: () => Promise<void>;
  onApplyRecommendationPreferences?: () => Promise<void>;
  onRecommendationFeedback?: RecommendationFeedbackHandler;
  onAdoptRecommendationBrief?: (item: RecommendationItem) => Promise<unknown>;
  onRefreshRecommendations?: () => void;
  onExploreSelectedRecommendations?: () => void;
  onOpenRecommendationDiscovery?: () => void;
  onShowOrdinaryRecommendations?: () => void;
  onAcceptPendingRecommendations?: () => void;
  recommendationPendingSnapshot?: boolean;
  recommendationExploringSelection?: boolean;
  onDeleteArtifact: (
    artifactId: string
  ) => ArtifactMutationOutcome | Promise<ArtifactMutationOutcome>;
  onDismissRecommendation: (item: RecommendationItem) => void;
  onCreateOrganization?: () => void;
  onImportZoteroDirectory?: (files: File[]) => string | Promise<string>;
  onInviteMember?: (summary: OrganizationSummary) => void;
  onJoinOrganization?: () => void;
  onLoginRequired?: () => void;
  onLeaveOrganization?: (summary: OrganizationSummary) => void;
  onLogout: () => void;
  onMarkNotificationsRead?: (summary: OrganizationSummary) => void;
  onOrganizationChanged?: () => void | Promise<void>;
  onOpenAcademicArchive: () => void;
  onOpenArtifact: (artifactId: string) => unknown;
  onOpenExport: (recordId: string) => unknown | Promise<unknown>;
  onOpenOrganizationDialog: () => void;
  onOpenCloudEntry?: (scope: CloudLibraryScope, entry: CloudLibraryEntry) => void | Promise<void>;
  onOpenPaper?: (paperId: string) => void;
  onResolvePaperIdentity?: (paper: Paper) => void;
  onRetrievePaperMetadata?: (paper: Paper) => Promise<string>;
  libraryExpanded?: boolean;
  onCloseLibraryExpanded?: () => void;
  onCreatePaperChild?: (paper: Paper, kind: "note" | "board", title: string) => Promise<void>;
  onCancelPaperProcessing?: (paper: Paper) => void;
  onSetPaperProcessingPolicy?: (paper: Paper, policy: Paper["processingPolicy"]) => void;
  onPreparePaper?: (paper: Paper) => void;
  onOpenPaperChild?: (item: LibraryPaperChildItem, paper: Paper) => void;
  onRenamePaperChild?: (item: LibraryPaperChildItem, paper: Paper, requestedName: string) => Promise<string>;
  onRefreshLocalLibrary?: () => Promise<void>;
  onMoveLibraryFolder?: (folderPath: string, targetFolderPath: string) => Promise<string>;
  onMoveLibraryPaper?: (paperId: string, targetFolderPath: string) => Promise<string>;
  onOpenSharedLibrary?: (summary: OrganizationSummary) => void;
  onOpenSkillDocument?: (entry: AgentCoreCatalogEntry) => void;
  onReturnToLocalWorkspace: () => void;
  onReloadArtifactCatalog: () => unknown | Promise<unknown>;
  onRemoveExport: (recordId: string) => unknown | Promise<unknown>;
  onRenameArtifact: (
    artifactId: string,
    name: string
  ) => ArtifactMutationOutcome | Promise<ArtifactMutationOutcome>;
  onRefreshExports: () => unknown | Promise<unknown>;
  onRevealExport: (recordId: string) => unknown | Promise<unknown>;
  onRenameLibraryFolder?: (folderPath: string, requestedName: string) => Promise<string>;
  onRenameLibraryPaper?: (paperId: string, requestedName: string) => Promise<string>;
  onResourceTransfer?: (
    source: LibraryResourceTransferSource,
    target: LibraryResourceTransferTarget
  ) => void | Promise<void>;
  onRetryDocumentMetadataSync?: () => void;
  onSelectOrganization?: (organizationId: string) => void;
  onToggleProfileSampling: () => void;
  onUpdateAcademicProfile: (profile: AcademicProfile) => void;
  onUpdateAgentMemories: (memories: AgentMemoryEntry[]) => void;
  onUpdateAgentRecentState: (summary: string) => void;
  onToggleSelection: (paperId: string) => void;
  onToggleLock: () => void;
  onUpdateSetting?: (command: UpdateSettingCommand) => void;
  organizationSummary: OrganizationSummary | null;
  organizationPanel?: ReactNode;
  organizationOpenRequest?: number;
  organizationSummaryMessage: string;
  organizationSummaryStatus: OrganizationSummaryStatus;
  organizationId?: string;
  papers: Paper[];
  profileClearMessage?: string;
  profileReadPaperCount: number;
  profileSamplingEnabled: boolean;
  profileTags: UserTag[];
  recommendationService?: PaperServiceConfig;
  recommendationItems: RecommendationItem[];
  recommendationMessage: string;
  recommendationPending: boolean;
  recommendationStatus: RecommendationStatus;
  recommendationStyle?: RecommendationStyle;
  onRecommendationStyleChange?: (style: RecommendationStyle) => void;
  readNotificationIds: string[];
  selectedPaperIds: string[];
  selectionLocked: boolean;
  settings: SettingsState;
  summary: OrganizationSummary | null;
  workspaceLabel: string;
  workspaceSourceType: WorkspaceSourceType;
};

function getPaneHeader(leftRailView: LeftRailView) {
  if (leftRailView === "artifact-library") {
    return "产物库";
  }

  if (leftRailView === "organization") {
    return "组织";
  }

  if (leftRailView === "profile") {
    return "个人中心";
  }

  if (leftRailView === "settings") {
    return "设置";
  }

  return "文献库";
}

export function LeftPane({
  spaceOperations,
  fileLibrary,
  accountScopeId,
  activePaperId,
  academicProfile,
  profileMemory,
  agentMemories,
  agentRecentState,
  artifactCatalog,
  artifactCatalogLoadState,
  accountSession,
  cloudEndpoint,
  cloudTreeRevisions,
  documentMetadataSyncMessage,
  documentMetadataSyncResult,
  artifactBackupPanel,
  documentMetadataSyncStatus,
  exportError,
  exportRecords,
  exportStatus,
  libraryRootPath,
  loadLegacyLibraryRoots,
  localLibraryError,
  localLibrarySnapshot,
  literatureHydration,
  onBackupLibrary,
  onChangeLibraryRoot,
  onOpenLibraryInFileManager,
  onSelectLegacyLibraryRoot,
  importJobs,
  libraryPaperChildren,
  libraryPaperInventory,
  onRefreshPaperInventory,
  localRecommendations,
  leftRailView,
  list,
  listMessage,
  listStatus,
  onAddExternalPdf,
  onAddDroppedPdfFiles,
  onClearProfile,
  onClearRecommendations,
  onConfigureRecommendations, settingsNavigationRequest, settingsExtras,
  onCurateRecommendations, onRestoreRecommendations, onApplyRecommendationPreferences,
  onRecommendationFeedback,
  onAdoptRecommendationBrief,
  onRefreshRecommendations,
  onExploreSelectedRecommendations, onOpenRecommendationDiscovery, onShowOrdinaryRecommendations, onAcceptPendingRecommendations,
  recommendationPendingSnapshot, recommendationExploringSelection,
  onDeleteArtifact,
  onDismissRecommendation,
  onCreateOrganization,
  onImportZoteroDirectory,
  onInviteMember,
  onJoinOrganization,
  onLoginRequired,
  onLeaveOrganization,
  onLogout,
  onMarkNotificationsRead,
  onOrganizationChanged,
  onOpenAcademicArchive,
  onOpenArtifact,
  onOpenExport,
  onOpenCloudEntry,
  onOpenOrganizationDialog,
  onOpenPaper,
  onResolvePaperIdentity,
  onRetrievePaperMetadata,
  libraryExpanded,
  onCloseLibraryExpanded,
  onPreparePaper, onCancelPaperProcessing, onSetPaperProcessingPolicy,
  onOpenPaperChild,
  onCreatePaperChild,
  onRenamePaperChild,
  onRefreshLocalLibrary,
  onMoveLibraryFolder,
  onMoveLibraryPaper,
  onOpenSharedLibrary,
  onOpenSkillDocument,
  onReturnToLocalWorkspace,
  onReloadArtifactCatalog,
  onRemoveExport,
  onRenameArtifact,
  onRefreshExports,
  onRevealExport,
  onRenameLibraryFolder,
  onRenameLibraryPaper,
  onResourceTransfer,
  onRetryDocumentMetadataSync,
  onSelectOrganization,
  onToggleProfileSampling,
  onUpdateAcademicProfile,
  onUpdateAgentMemories,
  onUpdateAgentRecentState,
  onToggleSelection,
  onToggleLock,
  onUpdateSetting,
  organizationActionMessage,
  organizationSummary,
  organizationPanel,
  organizationOpenRequest,
  organizationSummaryMessage,
  organizationSummaryStatus,
  organizationId,
  papers,
  profileClearMessage,
  profileReadPaperCount,
  profileSamplingEnabled,
  profileTags,
  recommendationService,
  recommendationItems,
  contextScopeId,
  selectedRecommendationId,
  onInspectRecommendation,
  onOpenRecommendation,
  recommendationMessage,
  recommendationPending,
  recommendationStatus,
  recommendationStyle,
  onRecommendationStyleChange,
  readNotificationIds,
  selectedPaperIds,
  selectionLocked,
  settings,
  summary,
  workspaceLabel,
  workspaceSourceType
}: LeftPaneProps) {
  const canOpenOrganizationWorkspace =
    organizationSummary !== null &&
    organizationSummary.sharedLibrary.status === "available" &&
    organizationSummary.sharedLibrary.documentCount > 0 &&
    typeof onOpenSharedLibrary === "function";
  const organizationWorkspaceLabel = organizationSummary
    ? `${organizationSummary.sharedLibrary.name}（${organizationSummary.name}）`
    : "组织共享文献库";

  return (
    <aside className={leftRailView === "settings" ? "pane settings-host" : "pane left"}>
      {leftRailView !== "settings" ? <div className="pane-header">{getPaneHeader(leftRailView)}</div> : null}
      <div className={leftRailView === "settings" ? "settings-host-body" : "pane-body"}>
        {leftRailView === "artifact-library" ? (
          <ArtifactLibraryPane
            activePaperId={activePaperId}
            availablePaperIds={papers.map((paper) => paper.id)}
            onOpenPaper={onOpenPaper}
            accountAvailable={accountSession !== null}
            artifactCatalog={artifactCatalog}
            artifactCatalogLoadState={artifactCatalogLoadState}
            exportError={exportError}
            exportRecords={exportRecords}
            exportStatus={exportStatus}
            onDeleteArtifact={onDeleteArtifact}
            onOpenArtifact={onOpenArtifact}
            onOpenExport={onOpenExport}
            onReloadArtifactCatalog={onReloadArtifactCatalog}
            onRemoveExport={onRemoveExport}
            onRenameArtifact={onRenameArtifact}
            onRefreshExports={onRefreshExports}
            onRevealExport={onRevealExport}
          />
        ) : leftRailView === "organization" ? (
          <OrganizationSidebarPanel
            accountSession={accountSession}
            actionMessage={organizationActionMessage}
            cloudEndpoint={cloudEndpoint}
            list={list}
            listMessage={listMessage}
            listStatus={listStatus}
            onCreateOrganization={onCreateOrganization}
            onInviteMember={onInviteMember}
            onJoinOrganization={onJoinOrganization}
            onLoginRequired={onLoginRequired}
            onLeaveOrganization={onLeaveOrganization}
            onMarkNotificationsRead={onMarkNotificationsRead}
            onOrganizationChanged={onOrganizationChanged}
            onOpenSharedLibrary={onOpenSharedLibrary}
            onOpenWindow={onOpenOrganizationDialog}
            onSelectOrganization={onSelectOrganization}
            readNotificationIds={readNotificationIds}
            summary={summary}
            summaryMessage={organizationSummaryMessage}
            summaryStatus={organizationSummaryStatus}
          />
        ) : leftRailView === "profile" ? (
            <PersonalCenterPanel
              spaceOperations={spaceOperations}
              workspaceSourceType={workspaceSourceType}
              readNotificationIds={readNotificationIds}
              onOpenLocal={onReturnToLocalWorkspace}
              onOpenOrganization={onOpenOrganizationDialog}
              academicProfile={academicProfile}
              profileMemory={profileMemory}
              onLoginRequired={onLoginRequired}
              agentMemories={agentMemories}
              agentRecentState={agentRecentState}
              accountSession={accountSession}
              onClearProfile={onClearProfile}
              onLogout={onLogout}
              onOpenAcademicArchive={onOpenAcademicArchive}
              onToggleProfileSampling={onToggleProfileSampling}
              onUpdateAcademicProfile={onUpdateAcademicProfile}
              onUpdateAgentMemories={onUpdateAgentMemories}
              onUpdateAgentRecentState={onUpdateAgentRecentState}
              organizationSummary={organizationSummary}
              organizationPanel={organizationPanel}
              organizationOpenRequest={organizationOpenRequest}
              profileClearMessage={profileClearMessage}
              profileSamplingEnabled={profileSamplingEnabled}
              profileTags={profileTags}
              readPaperCount={profileReadPaperCount}
            />
        ) : leftRailView === "settings" ? (
          <SettingsPane
            {...settingsExtras}
            accountSession={accountSession}
            artifactBackupPanel={artifactBackupPanel}
            navigationRequest={settingsNavigationRequest}
            localScope={contextScopeId ?? (accountScopeId ? `user:${accountScopeId}` : "local")}
            documentMetadataSyncMessage={documentMetadataSyncMessage}
            documentMetadataSyncResult={documentMetadataSyncResult}
            documentMetadataSyncStatus={documentMetadataSyncStatus}
            libraryRootPath={libraryRootPath}
            loadLegacyLibraryRoots={loadLegacyLibraryRoots}
            onBackupLibrary={onBackupLibrary}
            onChangeLibraryRoot={onChangeLibraryRoot}
            onOpenLibraryInFileManager={onOpenLibraryInFileManager}
            onSelectLegacyLibraryRoot={onSelectLegacyLibraryRoot}
            onOpenSkillDocument={onOpenSkillDocument}
            onRetryDocumentMetadataSync={onRetryDocumentMetadataSync}
            onUpdateSetting={onUpdateSetting}
            settings={settings}
          />
        ) : (
          <LibraryPane
            expanded={libraryExpanded}
            onCloseExpanded={onCloseLibraryExpanded}
            fileLibrary={fileLibrary}
            accountScopeId={accountScopeId}
            accountSessionAvailable={accountSession !== null}
            activePaperId={activePaperId}
            canOpenOrganizationWorkspace={canOpenOrganizationWorkspace}
            cloudEndpoint={cloudEndpoint}
            cloudTreeRevisions={cloudTreeRevisions}
            importJobs={importJobs}
            loadLegacyLibraryRoots={loadLegacyLibraryRoots}
            localLibraryError={localLibraryError}
            localLibrarySnapshot={localLibrarySnapshot}
            literatureHydration={literatureHydration}
            localRecommendations={localRecommendations}
            paperChildren={libraryPaperChildren}
            paperInventory={libraryPaperInventory}
            onRefreshPaperInventory={onRefreshPaperInventory}
            onAddExternalPdf={onAddExternalPdf}
            onAddDroppedPdfFiles={onAddDroppedPdfFiles}
            onClearRecommendations={onClearRecommendations}
            onConfigureRecommendations={onConfigureRecommendations}
            onCurateRecommendations={onCurateRecommendations} onRestoreRecommendations={onRestoreRecommendations} onApplyRecommendationPreferences={onApplyRecommendationPreferences}
            onRecommendationFeedback={onRecommendationFeedback}
            onAdoptRecommendationBrief={onAdoptRecommendationBrief}
            onRefreshRecommendations={onRefreshRecommendations}
            onExploreSelectedRecommendations={onExploreSelectedRecommendations}
            onOpenRecommendationDiscovery={onOpenRecommendationDiscovery}
            onShowOrdinaryRecommendations={onShowOrdinaryRecommendations}
            onAcceptPendingRecommendations={onAcceptPendingRecommendations}
            recommendationPendingSnapshot={recommendationPendingSnapshot}
            recommendationExploringSelection={recommendationExploringSelection}
            onDismissRecommendation={onDismissRecommendation}
            onImportZoteroDirectory={onImportZoteroDirectory}
            onLoginRequired={onLoginRequired}
            onOpenOrganizationWorkspace={() => {
              if (organizationSummary) {
                onOpenSharedLibrary?.(organizationSummary);
              }
            }}
            onOpenCloudEntry={onOpenCloudEntry}
            onOpenPaper={onOpenPaper}
            onResolvePaperIdentity={onResolvePaperIdentity}
            onRetrievePaperMetadata={onRetrievePaperMetadata}
            onCancelPaperProcessing={onCancelPaperProcessing} onSetPaperProcessingPolicy={onSetPaperProcessingPolicy}
            onPreparePaper={onPreparePaper}
            onOpenPaperChild={onOpenPaperChild}
            onCreatePaperChild={onCreatePaperChild}
            onRefreshLocalLibrary={onRefreshLocalLibrary}
            onSelectLegacyLibraryRoot={onSelectLegacyLibraryRoot}
            onMoveFolder={onMoveLibraryFolder}
            onMovePaper={onMoveLibraryPaper}
            onReturnToLocalWorkspace={onReturnToLocalWorkspace}
            onRenameFolder={onRenameLibraryFolder}
            onRenamePaper={onRenameLibraryPaper}
            onResourceTransfer={onResourceTransfer}
            onToggleLock={onToggleLock}
            onToggleSelection={onToggleSelection}
            organizationWorkspaceLabel={organizationWorkspaceLabel}
            organizationId={organizationId}
            organizationStorageAccess={organizationSummary?.policy ? {
              ...organizationSummary.policy,
              role: organizationSummary.myRole
            } : undefined}
            papers={papers}
            recommendationService={recommendationService}
            recommendationItems={recommendationItems}
            contextScopeId={contextScopeId}
            selectedRecommendationId={selectedRecommendationId}
            onInspectRecommendation={onInspectRecommendation}
            onOpenRecommendation={onOpenRecommendation}
            recommendationMessage={recommendationMessage}
            recommendationPending={recommendationPending}
            recommendationStatus={recommendationStatus}
            recommendationStyle={recommendationStyle}
            onRecommendationStyleChange={onRecommendationStyleChange}
            selectedPaperIds={selectedPaperIds}
            selectionLocked={selectionLocked}
            workspaceLabel={workspaceLabel}
            workspaceSourceType={workspaceSourceType}
          />
        )}
      </div>
    </aside>
  );
}
