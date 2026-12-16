import { DisclosureSection } from "../../shared/ui/productPrimitives";
import { GenerationPromptEditor } from "../ai-prompts/GenerationPromptEditor";
import { artifactPromptTask } from "../ai-prompts/generationPrompts";
import { useEffect, useMemo, useState } from "react";
import { Button, Checkbox, Dialog, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Tab, TabList } from "@fluentui/react-components";
import { ChevronRightRegular, DismissRegular, DocumentBulletListRegular, DocumentSearchRegular, FolderRegular, OrganizationRegular, SearchRegular, SlideTextRegular, TableRegular, ShareRegular } from "@fluentui/react-icons";
import type { ArtifactType } from "../artifacts/artifact.types";
import type { LocalLibrarySnapshot } from "../library/localLibrary.types";
import type { Paper } from "../workspace/workspace.types";
import type { ReadingCatalogEntry } from "../library/readingCatalog.types";
import { catalogSearchMetadata } from "../search/searchMetadata";
import { SearchOptions, SearchHighlight } from "../search/SearchOptions";
import { aiPaperMatches, buildAiPaperFolders, type AiPaperFolder } from "./aiPaperSelection";
import { generationCapabilities } from "./generationCapabilities";
import "./aiWorkbench.css";

// Keep the feature independent of controllers; the shell supplies these callbacks.
export type AiWorkbenchDialogProps = {
  open: boolean; papers: Paper[]; openedPapers: Paper[]; activePaperId?: string;
  searchEntries?: ReadingCatalogEntry[];
  snapshot: LocalLibrarySnapshot | null; selectedIds: string[]; confirmed: Paper[] | null;
  message: string; selectionValid: boolean;

  onClose(): void; onToggle(id: string): void; onIncludeOpened(): void; onClear(): void;
  onStart(type: ArtifactType, systemPrompt?: string, requirements?: string): void;
};
const capabilityIcons: Record<ArtifactType, JSX.Element> = {
  thin_reading: <DocumentSearchRegular />, tree: <DocumentBulletListRegular />, ppt: <SlideTextRegular />,
  mindmap: <OrganizationRegular />, layered_graph: <ShareRegular />, comparison_table: <TableRegular />,
  paper_variables: <TableRegular />,
  research_document: <DocumentBulletListRegular />, skill_doc: <DocumentBulletListRegular />
};
export const aiWorkbenchCapabilities = generationCapabilities.map((item) => ({ ...item, icon: capabilityIcons[item.type] }));

export function AiWorkbenchDialog(props: AiWorkbenchDialogProps) {
  const [task, setTask] = useState<ArtifactType>();
  const [prompt, setPrompt] = useState<string>();
  const [requirements, setRequirements] = useState("");
  const [query, setQuery] = useState("");
  const [view, setView] = useState("recent");
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>({});
  const [limits, setLimits] = useState<Record<string, number>>({});
  useEffect(() => { if (props.open) { setRequirements(""); setQuery(""); setView("recent"); setLimits({}); setTask(undefined); setPrompt(undefined); } }, [props.open]);
  const selected = new Set(props.selectedIds);
  const metadata = useMemo(() => new Map(props.searchEntries?.map((entry) => [entry.id, catalogSearchMetadata(entry)])), [props.searchEntries]);
  const folders = useMemo(() => buildAiPaperFolders(props.papers, props.snapshot, query, metadata), [props.papers, props.snapshot, query, metadata]);
  const openedIds = new Set(props.openedPapers.map((paper) => paper.id));
  const recent = props.papers.filter((paper) => openedIds.has(paper.id) && aiPaperMatches(paper, query, metadata.get(paper.id)));
  function paperRows(papers: Paper[], key: string) {
    const limit = limits[key] ?? 50;
    return <>
      {papers.slice(0, limit).map((paper) => <div className={`ai-paper-row${selected.has(paper.id) ? " selected" : ""}`} key={paper.id}>
        <Checkbox checked={selected.has(paper.id)} disabled={!paper.sourcePath} onChange={() => props.onToggle(paper.id)}
          label={<span className="ai-paper-label"><strong><SearchHighlight text={paper.title} query={query} /></strong><small>{paper.id === props.activePaperId ? "当前阅读" : openedIds.has(paper.id) ? "已打开" : paper.sourcePath?.split(/[\\/]/).at(-1)}{!paper.sourcePath ? "全文不可用" : ""}</small></span>} />
      </div>)}
      {papers.length > limit ? <Button appearance="subtle" onClick={() => setLimits((previous) => ({ ...previous, [key]: limit + 50 }))}>显示更多论文（{papers.length - limit}）</Button> : null}
    </>;
  }
  function folderRows(folder: AiPaperFolder) {
    return <div className="ai-paper-folder" key={folder.id}>
      <Button appearance="subtle" className="ai-folder-toggle" aria-expanded={Boolean(query) || Boolean(openFolders[folder.id])} onClick={() => setOpenFolders(current => ({ ...current, [folder.id]: !current[folder.id] }))}><ChevronRightRegular className="ai-folder-chevron" aria-hidden="true" /><FolderRegular aria-hidden="true" />{folder.name}</Button>
      <div hidden={!query && !openFolders[folder.id]}>{folder.children.map(folderRows)}{paperRows(folder.papers, folder.id)}</div>
    </div>;
  }
  return <Dialog open={props.open} onOpenChange={(_, data) => { if (!data.open) props.onClose(); }}>
    <DialogSurface className="ai-workbench-dialog" style={{ width: "min(940px, calc(100vw - 32px))", maxWidth: "none" }}>
      <DialogBody>
        <DialogTitle action={<Button appearance="subtle" aria-label="关闭 AI 工作台" title="关闭" icon={<DismissRegular />} onClick={props.onClose} />}>
          <span className="ai-workbench-brand">AI</span> 论文工作台
        </DialogTitle>
        <DialogContent className="ai-workbench-content">
          <section className="ai-workbench-papers" aria-label="选择研究资料">
            <h3>1. 研究资料</h3>
            <Input aria-label="搜索任务论文" contentBefore={<SearchRegular />} value={query} onChange={(_, data) => setQuery(data.value)} placeholder="搜索标题、作者或文件名" />
            <SearchOptions query={query} onChange={setQuery} tags={[...metadata.values()].flatMap((item) => item.tags ?? [])} />
            <TabList selectedValue={view} onTabSelect={(_, data) => setView(String(data.value))}>
              <Tab value="recent">近期论文（{props.openedPapers.length}）</Tab><Tab value="library">文献目录</Tab>
            </TabList>
            <div className="ai-paper-picker-scroll">
              {view === "recent" ? <>
                <Button appearance="subtle" disabled={!props.openedPapers.some((paper) => paper.sourcePath)} onClick={props.onIncludeOpened}>纳入已打开论文</Button>
                {paperRows(recent, "recent")}
                {!recent.length ? <p className="ai-workbench-muted">{query ? "没有匹配的近期论文。" : "暂无打开的论文，可从文献目录选择。"}</p> : null}
              </> : <>
                {folders.children.map(folderRows)}{paperRows(folders.papers, "root")}
                {!folders.children.length && !folders.papers.length ? <p className="ai-workbench-muted">没有找到论文，请先在文献库导入 PDF。</p> : null}
              </>}
            </div>
            <div className="ai-paper-confirm">
              <span>已选 {props.selectedIds.length} 篇</span>
              <Button appearance="subtle" disabled={!props.selectedIds.length} onClick={props.onClear}>清空</Button>
            </div>
          </section>
          <section className="ai-workbench-capabilities" aria-label="选择 AI 能力">
            <h3>2. 研究任务</h3>
            {props.confirmed ? <DisclosureSection title={`已选 ${props.confirmed.length} 篇 · 查看清单`}><ul className="ai-confirmed-papers" aria-label="已选的任务论文">{props.confirmed.map((paper) => <li key={paper.id}>{paper.title}</li>)}</ul></DisclosureSection> : null}
            <div className="ai-capability-list">{aiWorkbenchCapabilities.map((capability) => <Button key={capability.type} className="ai-capability" appearance="outline"
              aria-label={capability.label}  icon={capability.icon} aria-pressed={task === capability.type} onClick={() => { setTask(capability.type); setPrompt(undefined); }}>
              <span><strong>{capability.label}</strong><small>{capability.detail}</small></span>
            </Button>)}</div>
            {task ? <div className="ai-generation-options">
              <Input placeholder="补充要求（可选）" aria-label="补充要求" value={requirements} onChange={(_, data) => setRequirements(data.value)} />
              {props.selectedIds.length < (generationCapabilities.find((item) => item.type === task)?.minimumSources ?? 1) ? <small>{task === "comparison_table" ? "对比表至少需要两篇论文。" : "请至少选择一篇可读取全文的论文。"} <Button appearance="subtle" size="small" onClick={() => { setView("library"); setQuery(""); }}>选择文献</Button></small> : null}
              {task === "thin_reading" ? <small>将逐篇生成 {props.selectedIds.length} 份薄读。</small> : null}
              <details><summary>高级设置</summary><GenerationPromptEditor key={task} task={artifactPromptTask(task)} value={prompt} onChange={setPrompt} disabled={!props.confirmed} /></details>
              <Button appearance="primary" disabled={!props.confirmed || props.confirmed.length < (generationCapabilities.find((item) => item.type === task)?.minimumSources ?? 1)} onClick={() => props.onStart(task, prompt, requirements.trim() || undefined)}>开始生成{task === "thin_reading" ? "薄读" : aiWorkbenchCapabilities.find(item => item.type === task)?.label.replace(/^生成/, "")}</Button>
            </div> : null}
            {props.message ? <p role="status" className="ai-workbench-result">{props.message}</p> : null}
          </section>
        </DialogContent>
      </DialogBody>
    </DialogSurface>
  </Dialog>;
}
