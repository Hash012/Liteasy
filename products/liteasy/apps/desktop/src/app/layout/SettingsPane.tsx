import { AiDiagnosticsPreference } from "../features/ai-diagnostics/AiDiagnosticsPreference";
import { InfoPopover } from "../shared/ui/productPrimitives";
import { message } from "../shared/i18n/i18n";
import { useUiTranslation } from "../shared/i18n/useUiTranslation";
import { WorkbenchPageHeader } from "../features/workbench/WorkbenchPage";
import { ProfileRecoveryPanel } from "../features/local-recovery/ProfileRecoveryPanel";
import { LocalArchivePanel } from "../features/local-archive/LocalArchivePanel";
import { LocalFileOperationsTool } from "../controllers/LocalFileOperationsTool";
import { ExtensionLibrary } from "../features/extensions/ExtensionViews";
import { ExtensionSettings, extensionSettingsMatch } from "../features/extensions/ExtensionSettings";
import { useExtensionWorkbench } from "../features/extensions/extensionWorkbenchContext";
import { useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Button, Input, Tooltip } from "@fluentui/react-components";
import { QuestionCircleRegular, AppsListRegular, BotRegular, CloudSyncRegular, DismissRegular, DocumentSearchRegular, FolderRegular, PaintBrushRegular, SearchRegular, SettingsRegular } from "@fluentui/react-icons";
import { PaperServicesSettingsPanel } from "../features/paper-services/PaperServicesSettingsPanel";
import { WebDavSettingsPanel } from "../features/webdav/WebDavSettingsPanel";
import { DeviceControlPanel } from "../features/device-control/DeviceControlPanel";
import { DataLocationSettings } from "../features/settings/DataLocationSettings";
import { RecommendationSettingsPanel } from "../features/settings/RecommendationSettingsPanel";
import { AnnotationSyncSettingsPanel } from "../features/settings/AnnotationSyncSettingsPanel";
import { AgentSettingsPanel } from "../features/agent-core/AgentSettingsPanel";
import { GenerationPromptSettingsPanel } from "../features/settings/GenerationPromptSettingsPanel";
import { ViewSettingsPanel } from "../features/settings/ViewSettingsPanel";
import { ModelConnectionPanel } from "../features/models/ModelConnectionPanel";
import { CloudModelUsagePanel } from "../features/models/CloudModelUsagePanel";
import type { AccountSession } from "../features/account/account.types";
import type { AgentCoreCatalogEntry } from "../features/agent-core/agentCoreConfig";
import { LibraryLocationPanel } from "../features/library/LibraryLocationPanel";
import { DocumentMetadataSyncPanel } from "../features/metadata/DocumentMetadataSyncPanel";
import type { DocumentMetadataSyncResult, DocumentMetadataSyncStatus } from "../features/metadata/metadata.types";
import type { SettingsState, UpdateSettingCommand } from "../features/settings/settings.types";
import { matchesSettingsSearch, settingsCategories, settingsSections, type SettingsCategory, type SettingsSectionId, type SettingsNavigationRequest } from "../features/settings/settingsNavigation";
import "../features/settings/settingsPage.css";
import { LocalMcpSettingsPanel } from "../features/local-mcp/LocalMcpSettingsPanel";
import { SelectionLookupSettingsPanel } from "../features/selection-lookup/SelectionLookupSettingsPanel";

export type SettingsExtras = {
  help?: ReactNode;
  helpRequest?: number;
  settingsRequest?: number;
  initialCategory?: "extensions" | "help";
};
type SettingsPaneProps = SettingsExtras & {
  accountSession?: AccountSession | null;
  navigationRequest?: SettingsNavigationRequest;
  localScope?: string;
  documentMetadataSyncMessage?: string;
  libraryRootPath?: string | null;
  loadLegacyLibraryRoots?: () => Promise<string[]>;
  onBackupLibrary?: (destinationDirectory: string) => Promise<string>;
  onChangeLibraryRoot?: (nextRootPath: string) => Promise<void>;
  onOpenLibraryInFileManager?: () => Promise<void>;
  onSelectLegacyLibraryRoot?: (legacyRootPath: string) => Promise<void>;
  documentMetadataSyncResult: DocumentMetadataSyncResult | null;
  artifactBackupPanel?: import("react").ReactNode;
  documentMetadataSyncStatus: DocumentMetadataSyncStatus;
  onOpenSkillDocument?: (entry: AgentCoreCatalogEntry) => void;
  onRetryDocumentMetadataSync?: () => void;
  onUpdateSetting?: (command: UpdateSettingCommand) => void;
  settings?: Partial<SettingsState>;
};


const categoryIcons: Record<SettingsCategory, ReactElement> = {
  extensions: <AppsListRegular />,
  all: <AppsListRegular />, appearance: <PaintBrushRegular />, ai: <BotRegular />,
  papers: <DocumentSearchRegular />, storage: <FolderRegular />, sync: <CloudSyncRegular />
};

export function SettingsPane(props: SettingsPaneProps) {
  useUiTranslation();
  const extensions = useExtensionWorkbench();
  const scope = props.localScope ?? "local";
  const currentScope = useRef(scope); currentScope.current = scope;
  const [category, setCategory] = useState<SettingsCategory | "help">(props.initialCategory ?? (props.helpRequest ? "help" : "all"));
  const [query, setQuery] = useState("");
  useEffect(() => {
    const detail = extensions?.settingsRequest;
    if (!detail) return;
    const pkg = extensions?.packages.snapshot.packages.find((item) => item.manifest.id === detail.owner);
    const group = pkg?.manifest.contributes.settings.find((item) => item.id === detail.group);
    if (group) { setCategory("extensions"); setQuery(group.title); }
  }, [extensions?.settingsRequest, extensions?.packages.snapshot]);
  const contentRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => {
    const request = props.navigationRequest;
    const section = settingsSections.find(item => item.id === request?.section);
    if (!section) return;
    setCategory(section.category); setQuery("");
    const frame = requestAnimationFrame(() => {
      const heading = document.getElementById(`${id}-${section.id}`);
      heading?.scrollIntoView?.({ block: "start" }); heading?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [props.navigationRequest, id]);
  useEffect(() => {
    if (props.helpRequest) { setCategory("help"); setQuery(""); }
  }, [props.helpRequest]);
  useEffect(() => {
    if (props.settingsRequest) { setCategory("all"); setQuery(""); }
  }, [props.settingsRequest]);
  const searching = query.trim().length > 0;
  const visibleSections = settingsSections.filter((section) => searching
    ? matchesSettingsSearch(section, query)
    : category === "all" || section.category === category);
  const visibleExtensionCount = extensions?.packages.snapshot.packages.flatMap((pkg) => pkg.manifest.contributes.settings.filter((group) => extensionSettingsMatch(pkg, group.id, query))).length ?? 0;
  const visibleIds = new Set<SettingsSectionId>(visibleSections.map((section) => section.id));
  const shared = { settings: props.settings, onUpdateSetting: props.onUpdateSetting };
  const panels: Record<SettingsSectionId, ReactNode> = {
    appearance: <ViewSettingsPanel {...shared} />,
    "selection-lookup": <SelectionLookupSettingsPanel {...shared} expandSecurity={searching} />,
    models: <><ModelConnectionPanel {...shared} expandAdvanced={searching} /><CloudModelUsagePanel session={props.accountSession} />{props.accountSession?.issuer && props.accountSession.endpoint && <AiDiagnosticsPreference key={JSON.stringify([props.accountSession.endpoint, props.accountSession.issuer, props.accountSession.userId])} session={props.accountSession} />}</>,
    assistant: <AgentSettingsPanel {...shared} expandCapabilities={searching} onOpenSkillDocument={props.onOpenSkillDocument} />,
    "generation-prompts": <GenerationPromptSettingsPanel {...shared} />,
    "local-mcp": <LocalMcpSettingsPanel />,
    papers: <PaperServicesSettingsPanel {...shared} />,
    recommendations: <RecommendationSettingsPanel {...shared} />,
    data: <DataLocationSettings embedded />,
    "local-files": <LocalFileOperationsTool key={scope} scope={scope} currentScope={() => currentScope.current} />,
    "local-recovery": <ProfileRecoveryPanel key={scope} scopeId={scope} />,
    "local-archive": <LocalArchivePanel key={scope} scopeId={scope} />,
    library: <LibraryLocationPanel
      loadLegacyRoots={props.loadLegacyLibraryRoots} onBackup={props.onBackupLibrary}
      onChangeRoot={props.onChangeLibraryRoot} onOpenInFileManager={props.onOpenLibraryInFileManager}
      onSelectLegacyRoot={props.onSelectLegacyLibraryRoot} rootPath={props.libraryRootPath} />,
    "artifact-backup": props.artifactBackupPanel ?? <p>登录 Liteasy 并打开本地文献库后，可管理和恢复产物备份。</p>,
    webdav: <WebDavSettingsPanel key={props.libraryRootPath ?? "default"} embedded />,
    devices: <DeviceControlPanel />,
    metadata: <DocumentMetadataSyncPanel lastResult={props.documentMetadataSyncResult}
      message={props.documentMetadataSyncMessage ?? ""} onRetrySync={props.onRetryDocumentMetadataSync}
      status={props.documentMetadataSyncStatus} />,
    annotations: <AnnotationSyncSettingsPanel {...shared} />
  };
  function resetScroll() {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }
  function clearSearch() {
    setQuery("");
    resetScroll();
    searchRef.current?.focus();
  }
  return <section aria-label={message("settings.page.aria")} className="settings-page">
    <WorkbenchPageHeader title={message("settings.page.title")} actions={
      <Input ref={searchRef} className="settings-search" aria-label={message("settings.search.label")}
        placeholder={message("settings.search.placeholder")} value={query}
        contentBefore={<SearchRegular aria-hidden="true" />}
        contentAfter={query ? <Tooltip content={message("settings.search.clear")} relationship="description">
          <Button appearance="subtle" size="small" aria-label={message("settings.search.clearAria")} icon={<DismissRegular />} onClick={clearSearch} />
        </Tooltip> : undefined}
        onChange={(_, data) => { setQuery(data.value); resetScroll(); }}
        onKeyDown={(event) => { if (event.key === "Escape" && query) { event.stopPropagation(); clearSearch(); } }} />
    } />
    <div className="settings-page-body" data-help={!searching && category === "help"}>
      {<nav aria-label={message("settings.categories.aria")} className="settings-categories">
        <Button appearance="subtle" icon={<SettingsRegular />} aria-pressed={!searching && category !== "help"} onClick={() => { setCategory("all"); setQuery(""); resetScroll(); }}><span className="settings-category-label">{message("settings.primary.settings")}</span></Button>
        {settingsCategories.filter((item) => item.id !== "all").map((item) => <Button key={item.id} className="settings-subcategory" appearance="subtle"
          aria-pressed={!searching && category === item.id} icon={categoryIcons[item.id]}
          onClick={() => { setCategory(item.id); setQuery(""); resetScroll(); }}>
          <span className="settings-category-label">{item.label}</span>
        </Button>)}
        {props.help && <Button appearance="subtle" aria-pressed={!searching && category === "help"} icon={<QuestionCircleRegular />} onClick={() => { setCategory("help"); setQuery(""); resetScroll(); }}><span className="settings-category-label">{message("shell.help")}</span></Button>}
      </nav>}
      <div className="settings-content" ref={contentRef}>
        {searching ? <p className="settings-search-summary" role="status">{message("settings.search.results", { count: visibleSections.length + visibleExtensionCount })}</p> : null}
        {searching && visibleSections.length + visibleExtensionCount === 0 ? <div className="settings-empty">
          <SearchRegular aria-hidden="true" /><h2>{message("settings.search.none")}</h2>
          <p>{message("settings.search.hint")}</p>
          <Button onClick={clearSearch}>{message("settings.search.clear")}</Button>
        </div> : null}
        {!searching && category === "help" && props.help}
        {!searching && category === "extensions" && <ExtensionLibrary />}
        {(searching || category !== "help") && <ExtensionSettings query={query} category={category === "help" ? "all" : category} />}
        {/* Keep forms mounted so switching categories or searching never discards unsaved input. */}
        {settingsSections.map((section) => <section key={section.id}
          aria-label={section.id === "recommendations" ? message("settings.recommendations.aria") : section.title}
          className="settings-card" hidden={!visibleIds.has(section.id)}>
          <header className="settings-card-header">
            <h2 id={`${id}-${section.id}`} tabIndex={-1}>{section.title}</h2>
            {["appearance", "generation-prompts"].includes(section.id) ? <InfoPopover label={`${section.title}说明`}><p>{section.description}</p></InfoPopover> : <p>{section.description}</p>}
          </header>
          <div className="settings-card-content">{panels[section.id]}</div>
        </section>)}
      </div>
    </div>
  </section>;
}
