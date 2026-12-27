import { createPortal } from "react-dom";
import { NoteDocumentEditor } from "./PaperWritingBar";
import { paperTemplate } from "./paperDraft";
import { BoardTrashDialog } from "../boards/BoardTrashDialog";
import type { ObjectEnvelope } from "../objects/object.types";
import { useUiTranslation } from "../../shared/i18n/useUiTranslation";
import { DisclosureSection } from "../../shared/ui/productPrimitives";
import { OptionPicker, ControlToolbar } from "../../shared/ui/productPrimitives";
import { ActionButton as Button, IconAction, ContextualActions } from "../../shared/ui/productPrimitives";
import { DocumentExportDialog } from "../document-export/DocumentExportDialog";
import { useDocumentExportPort } from "../document-export/documentExportPort";
import { SearchHighlight } from "../search/SearchOptions";
import { NoteLabelFilter, emptyNoteFilter, matchesNoteFilter } from "./NoteLabelFilter";
import { noteLabelEntries, noteLabels, resolvedNoteLabels, type NoteLabel } from "./noteLabels";
import { useMarkdownEditing } from "../markdown/MarkdownEditingContext";
import { NotesInlineEditor, type OpenNoteActions } from "./NotesInlineEditor";
import { PaperAnchorReferences } from "../paper-anchors/PaperAnchorReferences";
import { ResourceLocationButton } from "../resource-filesystem/ResourceLocationButton";
import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, MenuItemCheckbox, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip,  } from "@fluentui/react-components";
import {
  AddRegular,
  ArrowClockwiseRegular,
  ArrowImportRegular,
  ClipboardPasteRegular,
  FolderOpenRegular,
  ArrowUpRightRegular,
  CopyRegular,
  DeleteRegular,
  DismissRegular,
  EditRegular,
  FolderAddRegular,
  MoreHorizontalRegular,
  NoteRegular,
  SaveRegular,
  SearchRegular,
} from "@fluentui/react-icons";
import {
  OBJECT_TRANSFER_MIME,
  PENDING_CAPTURE_MIME,
} from "../object-transfer/objectTransfer";
import { NOTES_REFERENCE_MIME } from "./notesPort";
import {
  noteIconKey,
  NOTES_ROOT,
  type NotesFolder,
  type NotesItem,
  type NotesViewModel,
} from "./notes.types";
import { MarkdownEditor } from "../markdown/MarkdownEditor";
import { ReferenceSourceContext } from "../resource-links/ResourceReferencesContext";
import { liteasyPath } from "../resource-filesystem/liteasyPath";
import { ContentView } from "../markdown/ContentView";
import { ContentExcerpt } from "../markdown/ContentExcerpt";
import { ResourceLink, ResourceReferenceView } from "../resource-links/ResourceReferenceView";
import { groupNotes, sortNotes, type NotesSort } from "./notesPresentation";
import { legacyContent } from "../markdown/contentFragment";
import { PdfAnnotationMarkdown } from "../pdf/PdfAnnotationMarkdown";
import { LibraryIconProvider, LibraryIconMenuItem, LibraryItemIcon } from "../library/LibraryItemIcon";
import { NotesFolderTree } from "./NotesFolderTree";
import { notesAncestors, notesFolderChildren, notesFolderPath } from "./notesHierarchy";
import "./notes.css";

function IconButton({
  label,
  icon,
  onClick,
  disabled,
}: {
  label: string;
  icon: React.ReactElement;
  onClick(): void;
  disabled?: boolean;
}) {
  return (
    <Tooltip content={label} relationship="label">
      <Button
        size="small"
        appearance="subtle"
        aria-label={label}
        icon={icon}
        onClick={onClick}
        disabled={disabled}
      />
    </Tooltip>
  );
}
type NoteWorkspace = {
  openBoard?(): void;
  createBoard?(title: string, folderId: string): Promise<void>;
  host: HTMLDivElement | null;
  openedItem?: NotesItem;
  setOpenedItem(item?: NotesItem): void;
  open(): void;
  openTrash(): void;
};
export function NotesPanel({ model, workspace }: { model: NotesViewModel; workspace?: NoteWorkspace }) {
  const scope = model.scopeId ?? "local";
  return <LibraryIconProvider key={scope} scope={scope}><NotesPanelContent model={model} workspace={workspace} /></LibraryIconProvider>;
}
function NotesPanelContent({ model, workspace }: { model: NotesViewModel; workspace?: NoteWorkspace }) {
  const { tChinese } = useUiTranslation();
  const groupTitle = (group: { title: string; label?: string }) => {
    switch (group.label) {
      case "多篇论文": return tChinese("notes.group.multiple", "多篇论文");
      case "论文笔记": return tChinese("notes.group.paper", "论文笔记");
      case "产物笔记": return tChinese("notes.group.artifact", "产物笔记");
      case "白板": return tChinese("notes.group.board", "白板");
      case "外部笔记": return tChinese("notes.group.external", "外部笔记");
      case "个人笔记": return tChinese("notes.group.personal", "个人笔记");
      default: return group.title;
    }
  };
  const preference = useMarkdownEditing();
  const exportPort = useDocumentExportPort();
  const [exportMessage, setExportMessage] = useState("");
  const [exportItem, setExportItem] = useState<NotesItem>();
  const [boardTitle, setBoardTitle] = useState<string>();
  const [boardBusy, setBoardBusy] = useState(false);
  const [boardError, setBoardError] = useState("");
  const boards = notesAncestors(model.folderId, model.folders).some(folder => folder.folderId === "default/board");
  const [boardDestination, setBoardDestination] = useState("default/board");
  function startBoard(destination: string) {
    setBoardDestination(destination);
    setBoardTitle("");
    setBoardError("");
  }
  const [filter, setFilter] = useState(emptyNoteFilter);
  const labeledItems = useMemo(() => model.items.map((item) => ({ ...item, labels: item.labels ?? resolvedNoteLabels(item) })), [model.items]);
  const [sort, setSort] = useState<NotesSort>("updated");
  const filteredItems = sortNotes(labeledItems.filter((item) => matchesNoteFilter(item.labels, filter)), sort);
  const groups = groupNotes(filteredItems);
  const [itemMenu, setItemMenu] = useState<string>();
  const [locationMenu, setLocationMenu] = useState<string>();
  const [toolbarMenu, setToolbarMenu] = useState(false);
  const [copiedNote, setCopiedNote] = useState<NotesItem>();
  const filterCount = Number(Boolean(filter.label)) + Number(filter.hideTranslations) + Number(filter.hideLookup) + Number(filter.hideAiOnly);
  const selected = filteredItems.find((item) => item.key === model.selected?.key);
  const [visibleCount, setVisibleCount] = useState(100);
  useEffect(() => setVisibleCount(100), [model.folderId, model.query, filter]);
  const [boardTrash, setBoardTrash] = useState<ObjectEnvelope | "trash">();
  const [trash, setTrash] = useState<NotesItem[]>();
  const [trashTarget, setTrashTarget] = useState<NotesItem>();
  const [folderTrashTarget, setFolderTrashTarget] = useState<NotesFolder>();
  const [trashError, setTrashError] = useState("");
  const [trashBusy, setTrashBusy] = useState(false);
  const openNoteActions = useRef<OpenNoteActions>();
  const openTrash = workspace?.openTrash ?? (model.listTrash ? () => void manageTrash()
    : model.boardTrash ? () => setBoardTrash("trash") : undefined);
  async function manageTrash(item?: NotesItem, trashed = false, save = false) {
    if (trashBusy) return;
    setTrashBusy(true);
    setTrashError("");
    try {
      const actions = trashed && item?.key === opened?.key ? openNoteActions.current : undefined;
      if (actions?.busy) throw new Error("笔记正在保存，请稍后重试。");
      if (item) {
        const target = save && actions?.dirty ? await actions.save() ?? item : item;
        await model.setTrashed?.(target, trashed);
        actions?.discard();
      }
      if (trashed) { setTrashTarget(undefined); if (item?.key === opened?.key) workspace?.setOpenedItem(undefined); }
      else setTrash(await model.listTrash?.());
    } catch (error) {
      setTrashError(String(error));
    } finally {
      setTrashBusy(false);
    }
  }
  const [newFolder, setNewFolder] = useState<{ name: string; parentId: string }>();
  const [drafts, setDrafts] = useState<Record<string, { id: number; revision: number; text: string; title: string; item?: NotesItem } | undefined>>({});
  const nextDraftId = useRef(0);
  const savePending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [confirmDraft, setConfirmDraft] = useState<number>();
  const draftForm = useRef<HTMLFormElement>(null);
  const confirmedDraft = useRef<number>();
  const [draftFolder, setDraftFolder] = useState<string>();
  const draftFolderId = workspace ? draftFolder ?? model.folderId : model.folderId;
  const currentDraft = drafts[draftFolderId];
  const draft = currentDraft?.text;
  const editingItem = currentDraft?.item;
  const opened = workspace?.openedItem;
  const [toolbarTarget, setToolbarTarget] = useState<{ getBoundingClientRect(): DOMRect }>();
  const [rename, setRename] = useState<{ item: NotesItem; title: string }>();
  const beginDraft = (text: string, item?: NotesItem, targetFolder = model.folderId) => {
    if (workspace) { workspace.setOpenedItem(undefined); setDraftFolder(targetFolder); workspace.open(); }
    const next = { id: ++nextDraftId.current, revision: 0, text, title: item?.title ?? "", item };
    setDrafts(previous => previous[targetFolder] && !item ? previous : { ...previous, [targetFolder]: next });
  };
  const startFolder = (parentId = model.folderId) => setNewFolder({ name: "", parentId });
  async function trashFolder() {
    if (!folderTrashTarget || !model.trashFolder || trashBusy) return;
    setTrashBusy(true);
    setTrashError("");
    try {
      const inFolder = (id: string) => notesAncestors(id, model.folders).some((folder) => folder.folderId === folderTrashTarget.folderId);
      if (Object.entries(drafts).some(([id, draft]) => draft && inFolder(id)))
        throw new Error("该目录有未保存的草稿，请先保存或关闭草稿。");
      const openedObjectId = opened?.object?.objectId;
      const result = await model.trashFolder(folderTrashTarget.folderId, (ids) => {
        if (openedObjectId && ids.includes(openedObjectId) && (openNoteActions.current?.dirty || openNoteActions.current?.busy))
          throw new Error("该目录有未保存的笔记，请先保存或放弃修改。");
      });
      if (openedObjectId && result.archivedIds.includes(openedObjectId)) {
        openNoteActions.current?.discard();
        workspace?.setOpenedItem(undefined);
      }
      if (draftFolder && result.folderIds.has(draftFolder)) setDraftFolder(undefined);
      setFolderTrashTarget(undefined);
    } catch (error) {
      setTrashError(error instanceof Error ? error.message : String(error));
    } finally {
      setTrashBusy(false);
    }
  }
  const setDraft = (text: string | undefined) => setDrafts(previous => {
    const current = previous[draftFolderId];
    return { ...previous, [draftFolderId]: current && text !== undefined ? { ...current, revision: current.revision + 1, text } : undefined };
  });
  const [destination, setDestination] = useState(NOTES_ROOT);
  const [collecting, setCollecting] = useState<NotesItem>();
  const [inlineEditing, setInlineEditing] = useState<string>();
  const startEditing = (item: NotesItem) => {
    if (workspace && item.editable && item.target.kind === "object" && item.object?.kind === "content.note") {
      setDraftFolder(undefined);
      workspace.setOpenedItem(item);
      workspace.open();
    } else if (item.target.kind === "external-file") model.openSource(item);
    else if (preference.mode === "live" && item.object?.kind === "content.note") { model.selectItem(item); setInlineEditing(item.key); }
    else beginDraft(item.text, item);
  };
  useEffect(() => {
    setCollecting(undefined);
    setExportItem(undefined);
  }, [model.folderId]);
  const run = (action: Promise<void>) => {
    void action.catch(() => undefined);
  };
  const paths = useMemo(() => {
    const byId = new Map(model.folders.map((folder) => [folder.folderId, folder]));
    return new Map(model.folders.map((folder) => [folder.folderId, notesFolderPath(folder.folderId, byId)]));
  }, [model.folders]);
  const path = (folder: NotesFolder) => paths.get(folder.folderId) ?? folder.name;
  const folders = [...model.folders].sort((a, b) =>
    path(a).localeCompare(path(b)),
  );
  const folder = model.folders.find((item) => item.folderId === model.folderId);
  const manuscriptFolder = boards || folder?.external || model.folderId === NOTES_ROOT ? "default/note" : model.folderId;
  const filename = (item: NotesItem) =>
    /\.(md|markdown|canvas)$/i.test(item.title)
      ? item.title
      : `${item.title}.${item.object?.kind === "workspace.board" ? "canvas" : "md"}`;
  const onDragOver = (event: React.DragEvent) => {
    if (
      [
        NOTES_REFERENCE_MIME,
        OBJECT_TRANSFER_MIME,
        PENDING_CAPTURE_MIME,
        "Files",
      ].some((type) => event.dataTransfer.types.includes(type))
    ) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    }
  };
  const renderDetail = (item: NotesItem) => {
    const quote =
      item.annotation?.excerpt ||
      (item.object?.kind === "content.fragment"
        ? item.object.content.payload.anchors
            .map((anchor) =>
              "quote" in anchor ? anchor.quote.exact : "",
            )
            .filter(Boolean)
            .join("\n")
        : "");
    return (
      <section className="notes-item-detail" aria-label="打开的笔记">
        <header>
          {item.titleOrigin !== "derived-body" ? <strong>{filename(item)}</strong> : null}
          <span><ResourceLink locator={liteasyPath(model.scopeId ?? "local", item.target)} previewOnClick intent={item.annotation ? "origin" : "asset"}>{item.source}</ResourceLink></span>
          {exportPort && item.object?.kind !== "workspace.board" ? <Button size="small" appearance="subtle" disabled={item.unavailable} onClick={() => setExportItem(item)}>导出阅读文档</Button> : null}
        </header>
        {item.object?.kind === "workspace.board" ? <ResourceReferenceView locator={liteasyPath(model.scopeId ?? "local", item.target)} /> : item.target.kind === "external-file" ? <Button appearance="subtle" icon={<ArrowUpRightRegular />} onClick={() => model.openSource(item)}>在阅读区打开</Button> : item.annotation ? <PdfAnnotationMarkdown value={item.text} images={item.annotation.images} />
          : <ReferenceSourceContext.Provider value={liteasyPath(model.scopeId ?? "local", item.target)}>{inlineEditing === item.key && preference.mode === "live" && item.editable && item.object?.kind === "content.note" ? <NotesInlineEditor key={item.key} item={item} model={model} path={liteasyPath(model.scopeId ?? "local", item.target)} /> : <ContentView content={legacyContent(item.text)} paperAnchors={item.paperAnchors ?? item.object?.paperAnchors} />}</ReferenceSourceContext.Provider>}
        <PaperAnchorReferences anchors={item.paperAnchors ?? item.object?.paperAnchors ?? []} />
        {quote && (item.annotation?.note?.trim() || !item.text.includes(quote)) && (
          <DisclosureSection  title={<>原文</>}>

            <blockquote><ContentView content={legacyContent(quote)} /></blockquote>
          </DisclosureSection>
        )}
        <div className="notes-item-actions">
          <IconButton
            label="打开来源"
            icon={<ArrowUpRightRegular />}
            disabled={item.unavailable}
            onClick={() => model.openSource(item)}
          />
          <IconButton
            label="复制引用到目录"
            icon={<CopyRegular />}
            onClick={() => {
              setCollecting(item);
              setDestination(model.folderId);
            }}
          />
          {item.editable && (
            <IconButton
              label="编辑笔记"
              icon={<EditRegular />}
              onClick={() => {
                startEditing(item);
              }}
            />
          )}
        </div>
      </section>
    );

  };
  return (
    <section className={workspace ? "notes-panel is-tree-only" : "notes-panel"} aria-label="笔记" aria-busy={model.busy}>
      {exportPort && exportItem ? <DocumentExportDialog open jobScope={exportPort.jobScope} sourceIdentity={JSON.stringify([model.scopeId, exportItem.key, exportItem.updatedAt, exportItem.target, exportItem.title, exportItem.text])} title={exportItem.title} initialFormat="markdown"
        compile={async (options, signal, format) => {
          const item = format === "docx" && model.readSavedNote ? await model.readSavedNote(exportItem) : exportItem;
          signal?.throwIfAborted();
          return exportPort.compileNote(item, options, signal);
        }} publish={exportPort.publish}
        onClose={() => setExportItem(undefined)} onOutcome={outcome => { if (outcome.status !== "cancelled") setExportMessage(outcome.record.location === "desktop" ? `已导出到 ${outcome.record.path}` : "已交给浏览器下载，保存位置由浏览器管理。"); }} /> : null}
      {exportMessage ? <p aria-live="polite">{exportMessage}</p> : null}
      {boardTrash && model.boardTrash ? <BoardTrashDialog target={boardTrash} actions={model.boardTrash} close={() => setBoardTrash(undefined)} /> : null}
      {trashError && !trash && !trashTarget && !folderTrashTarget ? <p role="alert">{trashError}</p> : null}
      <Dialog open={Boolean(folderTrashTarget)} onOpenChange={(_, data) => {
        if (!data.open && !trashBusy) { setFolderTrashTarget(undefined); setTrashError(""); }
      }}>
        <DialogSurface><DialogBody>
          <DialogTitle>删除目录「{folderTrashTarget?.name}」</DialogTitle>
          <DialogContent>
            <p>是否确认删除该目录下所有文件，确认后将移入回收站，保存期限为30天</p>
            <p>同时删除子目录。白板会保留在白板根目录。目录中的引用会移除，原件仍保存在来源位置。</p>
            {trashError ? <p role="alert">{trashError}</p> : null}
          </DialogContent>
          <DialogActions>
            <Button disabled={trashBusy} onClick={() => { setFolderTrashTarget(undefined); setTrashError(""); }}>取消</Button>
            <Button appearance="primary" disabled={trashBusy} onClick={() => void trashFolder()}>确认删除</Button>
          </DialogActions>
        </DialogBody></DialogSurface>
      </Dialog>
      <Dialog open={Boolean(trash || trashTarget)} onOpenChange={(_, data) => {
        if (!data.open && !trashBusy) {
          setTrash(undefined);
          setTrashTarget(undefined);
          setTrashError("");
        }
      }}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{trashTarget ? "删除笔记" : "笔记回收站"}</DialogTitle>
            <DialogContent>
              {trashError ? <p role="alert">{trashError}</p> : null}
              {trashTarget ? <p>将「{trashTarget.title}」移入回收站？
                {trashTarget.key === opened?.key && openNoteActions.current?.dirty ? " 笔记有未保存的修改。" : ""}</p>
                : trash?.length ? <ul>{trash.map((item) => <li key={item.key}>
                  {item.title} <Button size="small" disabled={trashBusy} onClick={() => void manageTrash(item)}>恢复</Button>
                </li>)}</ul> : <p>回收站为空</p>}
            </DialogContent>
            <DialogActions>
              <Button disabled={trashBusy} onClick={() => {
                setTrash(undefined);
                setTrashTarget(undefined);
                setTrashError("");
              }}>{trashTarget ? "取消" : "关闭"}</Button>
              {trashTarget ? (trashTarget.key === opened?.key && openNoteActions.current?.dirty ? <>
                <Button disabled={trashBusy} onClick={() => void manageTrash(trashTarget, true)}>放弃并移入回收站</Button>
                <Button appearance="primary" disabled={trashBusy} onClick={() => void manageTrash(trashTarget, true, true)}>保存后移入回收站</Button>
              </> : <Button appearance="primary" disabled={trashBusy} onClick={() => void manageTrash(trashTarget, true)}>
                移入回收站
              </Button>) : null}
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      <Dialog open={Boolean(rename)} onOpenChange={(_, data) => { if (!data.open) setRename(undefined); }}>
        <DialogSurface><form onSubmit={(event) => {
          event.preventDefault();
          if (rename && model.renameNote) void model.renameNote(rename.item, rename.title).then(() => setRename(undefined)).catch(() => undefined);
        }}><DialogBody><DialogTitle>{rename?.item.object?.kind === "workspace.board" ? "重命名白板" : "重命名笔记"}</DialogTitle>
          <DialogContent><Input aria-label={rename?.item.object?.kind === "workspace.board" ? "白板名称" : "笔记标题"} required maxLength={100} value={rename?.title ?? ""}
            onChange={(_, data) => setRename((current) => current && { ...current, title: data.value })} />
            {model.error ? <p role="alert">{model.error}</p> : null}</DialogContent>
          <DialogActions><Button onClick={() => setRename(undefined)}>取消</Button><Button type="submit" appearance="primary">确认</Button></DialogActions>
        </DialogBody></form></DialogSurface>
      </Dialog>
      <header className="notes-toolbar">
        <NoteRegular aria-hidden="true" />
        <strong>{workspace ? "笔记与白板" : "笔记"}</strong>
        <Menu positioning="below-end">
          <MenuTrigger disableButtonEnhancement>
            <IconAction density="compact" label="新建" icon={<AddRegular />} appearance="subtle" />
          </MenuTrigger>
          <MenuPopover><MenuList>
            {workspace?.createBoard && <MenuItem icon={<AddRegular />} onClick={() => startBoard(boards ? model.folderId : "default/board")}>新建白板</MenuItem>}
            <MenuItem icon={<AddRegular />} onClick={() => beginDraft("")}>新建笔记</MenuItem>
            <MenuItem icon={<NoteRegular />} disabled={Boolean(drafts[manuscriptFolder])} onClick={() => beginDraft(paperTemplate, undefined, manuscriptFolder)}>新建论文草稿</MenuItem>
            <MenuItem icon={<FolderAddRegular />} onClick={() => startFolder()}>新建目录</MenuItem>
          </MenuList></MenuPopover>
        </Menu>
        <Menu open={toolbarMenu} positioning={toolbarTarget && { target: toolbarTarget }} onOpenChange={(_, data) => { setToolbarMenu(data.open); if (!data.open) setToolbarTarget(undefined); }}><MenuTrigger disableButtonEnhancement><IconAction density="compact" label="更多笔记操作" icon={<MoreHorizontalRegular />} /></MenuTrigger><MenuPopover><MenuList>
          {boards && workspace?.createBoard
            ? <MenuItem icon={<AddRegular />} onClick={() => startBoard(model.folderId)}>新建白板</MenuItem>
            : <MenuItem icon={<AddRegular />} onClick={() => beginDraft("")}>新建笔记</MenuItem>}
          {model.pasteNote ? <MenuItem icon={<ClipboardPasteRegular />} disabled={!copiedNote} onClick={() => {
            if (copiedNote) run(model.pasteNote!(copiedNote));
          }}>粘贴笔记</MenuItem> : null}
          <MenuItem icon={<FolderAddRegular />} onClick={() => startFolder()}>新建目录</MenuItem>
          <MenuItem icon={<ArrowImportRegular />} onClick={() => run(model.importFiles())}>导入 Markdown 文件</MenuItem>
          <MenuItem icon={<FolderOpenRegular />} onClick={() => run(model.connectFolder())}>连接文件夹 / Obsidian Vault</MenuItem>
          {workspace ? <MenuItem icon={<DeleteRegular />} onClick={workspace.openTrash}>回收站</MenuItem> : model.boardTrash ? <MenuItem icon={<DeleteRegular />} onClick={() => setBoardTrash("trash")}>白板回收站</MenuItem> : null}
          {!workspace && model.listTrash ? <MenuItem icon={<DeleteRegular />} onClick={() => void manageTrash()}>笔记回收站</MenuItem> : null}
          <MenuItem icon={<ArrowClockwiseRegular />} onClick={() => run(model.refresh())}>刷新笔记</MenuItem>
          {folder && !folder.system && !folder.external ? <MenuItem icon={<DeleteRegular />} onClick={() => {
            if (model.trashFolder) setFolderTrashTarget(folder);
            else run(model.removeFolder());
          }}>删除目录</MenuItem> : null}
        </MenuList></MenuPopover></Menu>
      </header>
      {boards && workspace?.openBoard && <Button size="small" appearance="subtle" onClick={workspace.openBoard}>打开白板工作区</Button>}
      {boardTitle !== undefined && <Dialog open onOpenChange={(_, data) => { if (!data.open && !boardBusy) setBoardTitle(undefined); }}>
        <DialogSurface><form onSubmit={async event => {
          event.preventDefault();
          if (!boardTitle.trim() || boardBusy || !workspace?.createBoard) return;
          setBoardBusy(true);
          try {
            await workspace.createBoard(boardTitle.trim(), boardDestination);
            setBoardTitle(undefined);
          } catch (error) { setBoardError(String(error)); }
          finally { setBoardBusy(false); }
        }}><DialogBody>
          <DialogTitle>新建白板</DialogTitle>
          <DialogContent><Input aria-label="白板名称" maxLength={100} required placeholder="白板名称" value={boardTitle}
            onChange={(_, data) => setBoardTitle(data.value)} />{boardError && <p role="alert">{boardError}</p>}</DialogContent>
          <DialogActions><Button disabled={boardBusy} onClick={() => setBoardTitle(undefined)}>取消</Button>
            <Button appearance="primary" type="submit" disabled={boardBusy || !boardTitle.trim()}>创建白板</Button></DialogActions>
        </DialogBody></form></DialogSurface>
      </Dialog>}
      <ControlToolbar className="notes-filter-toolbar" label="笔记筛选与排序"><Input size="small"
        className="notes-search"
        aria-label={boards ? "搜索白板" : "搜索笔记"}
        placeholder={boards ? "搜索白板" : "搜索笔记"}
        contentBefore={<SearchRegular />}
        value={model.query}
        onChange={(_, data) => model.search(data.value)}
      />
      <OptionPicker aria-label={tChinese("notes.sort.label", "笔记排序")} value={sort} onValueChange={value => setSort(value as NotesSort)} options={[{ value: "updated", label: tChinese("notes.sort.updated", "最近修改") }, { value: "page", label: tChinese("notes.sort.page", "页码") }, { value: "title", label: tChinese("notes.sort.title", "标题") }]} />
      <NoteLabelFilter compact value={filter} onChange={setFilter} query={model.query} onQueryChange={model.search} /></ControlToolbar>
      {model.error && (
        <p role="alert" className="notes-error">
          {model.error}
        </p>
      )}
      {model.sourceWarning && (
        <p role="status" className="notes-source-warning">
          {model.sourceWarning}
        </p>
      )}
      {newFolder && (
        <form
          className="notes-create-folder"
          onSubmit={(event) => {
            event.preventDefault();
            void model
              .createFolder(newFolder.name, newFolder.parentId)
              .then(() => setNewFolder((current) => current === newFolder ? undefined : current))
              .catch(() => undefined);
          }}
        >
          <Input
            autoFocus
            aria-label="目录名称"
            value={newFolder.name}
            onChange={(_, data) => setNewFolder({ ...newFolder, name: data.value })}
          />
          <Button
            size="small"
            type="submit"
            icon={<SaveRegular />}
            aria-label="创建目录"
          />
          <IconButton
            label="取消创建目录"
            icon={<DismissRegular />}
            onClick={() => setNewFolder(undefined)}
          />
        </form>
      )}
      <div className="notes-body" onDragOver={workspace ? onDragOver : undefined} onDrop={workspace ? (event) => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        run(model.drop(event.dataTransfer, model.folderId));
      } : undefined} onContextMenu={(event) => {
        if (!workspace || event.defaultPrevented || (event.target as Element).closest('[role="treeitem"]')) return;
        event.preventDefault();
        const point = new DOMRect(event.clientX, event.clientY, 0, 0);
        setToolbarTarget({ getBoundingClientRect: () => point });
        setToolbarMenu(true);
      }}>
        <NotesFolderTree model={model} onDragOver={onDragOver} entries={workspace ? model.treeItems?.filter(({ item }) =>
            matchesNoteFilter(item.labels ?? resolvedNoteLabels(item), filter))
            .sort((a, b) => sort === "title" ? a.item.title.localeCompare(b.item.title) : b.item.updatedAt.localeCompare(a.item.updatedAt)) : undefined}
          createBoard={workspace?.createBoard ? startBoard : undefined}
          createFolder={startFolder}
          createNote={(id) => beginDraft("", undefined, id)}
          deleteFolder={model.trashFolder ? setFolderTrashTarget : undefined}
          openTrash={openTrash}
          openItem={(item) => item.editable && item.target.kind === "object" ? startEditing(item) : model.openSource(item)}
          itemActions={(item) => <>
            <MenuItem disabled={item.unavailable} onClick={() => item.editable && item.target.kind === "object" ? startEditing(item) : model.openSource(item)}>打开</MenuItem>
            {(item.object?.kind === "workspace.board" || item.editable && (item.object?.kind === "content.note" || item.target.kind === "external-file" && model.fileTrash)) && model.renameNote ? <MenuItem onClick={() => setRename({ item, title: item.title })}>重命名</MenuItem> : null}
            {item.editable && (item.object?.kind === "content.note" || item.target.kind === "external-file" && model.fileTrash) && model.setTrashed ? <MenuItem onClick={() => setTrashTarget(item)}>{item.entryId ? "删除原笔记…" : "移入回收站"}</MenuItem> : null}
            {model.boardTrash && (item.object?.kind === "workspace.board" || item.target.kind === "external-file" && /\.canvas$/i.test(item.target.path)) ?
              <MenuItem onClick={() => {
                setTrashError("");
                if (item.object?.kind === "workspace.board") setBoardTrash(item.object);
                else void model.resolveBoardFile?.(item).then(setBoardTrash).catch((failure) => setTrashError(String(failure)));
              }}>删除白板…</MenuItem> : null}
            <MenuItem onClick={() => { setCollecting(item); setDestination(model.folderId); }}>复制引用到…</MenuItem>
            {model.pasteNote && item.editable && item.target.kind === "object" ? <MenuItem onClick={() => setCopiedNote(item)}>复制笔记</MenuItem> : null}
            {item.entryId ? <MenuItem onClick={() => run(model.removeReference(item))}>移除目录引用</MenuItem> : null}
            {exportPort && item.editable ? <MenuItem onClick={() => setExportItem(item)}>导出笔记</MenuItem> : null}
          </>} />
        {workspace?.host && opened && createPortal(
          <ReferenceSourceContext.Provider value={liteasyPath(model.scopeId ?? "local", opened.target)}>
            <NotesInlineEditor key={opened.key} item={opened}
              model={model} onActions={(actions) => { openNoteActions.current = actions; }} path={liteasyPath(model.scopeId ?? "local", opened.target)} />
          </ReferenceSourceContext.Provider>, workspace.host)}
        <div
          className="notes-content"
          tabIndex={0}
          role="region"
          aria-label="当前笔记目录"
          onContextMenu={(event) => {
            if (event.target === event.currentTarget ||
              (event.target instanceof Element && event.target.matches(".notes-list, .notes-empty"))) {
              event.preventDefault();
              setToolbarMenu(true);
            }
          }}
          onKeyDown={(event) => {
            if (event.target === event.currentTarget && event.shiftKey && event.key === "F10") {
              event.preventDefault();
              setToolbarMenu(true);
            }
          }}
          onDragOver={onDragOver}
          onDrop={(event) => {
            event.preventDefault();
            run(model.drop(event.dataTransfer, model.folderId));
          }}
        >
          <div className="notes-breadcrumb">
            {folder ? path(folder) : "所有笔记"}
            <span>{filterCount ? `${filteredItems.length} / ${model.items.length}` : model.items.length}</span>
          </div>
          {notesFolderChildren(model.folderId, model.folders).length > 0 && (
            <div className="notes-child-folders" aria-label="子目录">
              {notesFolderChildren(model.folderId, model.folders).map((child) => <Button key={child.folderId} appearance="subtle"
                icon={<LibraryItemIcon itemKey={`notes-folder:${child.folderId}`} kind="folder" />}
                onClick={() => model.selectFolder(child.folderId)}>{child.name}</Button>)}
            </div>
          )}
          {collecting && ((form => workspace ? <Dialog open onOpenChange={(_, data) => { if (!data.open) setCollecting(undefined); }}><DialogSurface><DialogBody><DialogTitle>复制引用到目录</DialogTitle><DialogContent>{form}</DialogContent></DialogBody></DialogSurface></Dialog> : form)(
            <form
              className="notes-collect"
              onSubmit={(event) => {
                event.preventDefault();
                void model
                  .collect(collecting, destination)
                  .then(() => setCollecting(undefined))
                  .catch(() => undefined);
              }}
            >
              <OptionPicker aria-label="复制引用到目录" value={String(destination ?? "")} onValueChange={nextValue => setDestination(nextValue)} options={[{ value: String(NOTES_ROOT), label: String("Note") }, ...(folders.map((item) => ({ value: String(item.folderId), label: String(["Note/", path(item)].join(" ")) })))]} />
              <Button size="small" type="submit" icon={<CopyRegular />}>
                复制引用
              </Button>
              <IconButton
                label="取消复制引用"
                icon={<DismissRegular />}
                onClick={() => setCollecting(undefined)}
              />
            </form>
          ))}
          {draft !== undefined && (!workspace || (workspace.host && !opened)) && ((form => workspace?.host ? createPortal(form, workspace.host) : form)(
            <form
              className="notes-editor"
              ref={draftForm}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
                  event.preventDefault();
                  event.currentTarget.requestSubmit();
                }
              }}
              onSubmit={(event) => {
                event.preventDefault();
                if (savePending.current || !currentDraft) return;
                if (!currentDraft.item && confirmedDraft.current !== currentDraft.id) {
                  setConfirmDraft(currentDraft.id);
                  return;
                }
                savePending.current = true;
                setSaving(true);
                const folderId = draftFolderId;
                const snapshot = currentDraft;
                const save = snapshot.item
                  ? model.editNote(snapshot.item, snapshot.text, snapshot.title)
                  : model.createNote(snapshot.text, snapshot.title, folderId === NOTES_ROOT ? "default/note" : folderId);
                void save
                  .then((saved) => {
                    setDrafts(previous => {
                    const current = previous[folderId];
                    if (current?.id !== snapshot.id) return previous;
                    // A completed save owns only its snapshot. Keep later typing,
                    // and use the saved identity for its next revision.
                    return { ...previous, [folderId]: current.revision === snapshot.revision
                      ? undefined
                      : { ...current, item: saved ?? current.item } };
                    });
                  })
                  .catch(() => undefined)
                  .finally(() => { savePending.current = false; setSaving(false); });
              }}
            >
              <label>
                笔记标题
                <Input required maxLength={Math.max(100, editingItem?.title.length ?? 0)} value={currentDraft?.title ?? ""}
                  onChange={(_, data) => {
                    setDrafts(previous => {
                      const current = previous[draftFolderId];
                      return current ? { ...previous, [draftFolderId]: { ...current, title: data.value, revision: current.revision + 1 } } : previous;
                    });
                  }} />
              </label>
              <ReferenceSourceContext.Provider value={editingItem ? liteasyPath(model.scopeId ?? "local", editingItem.target) : undefined}>
                {workspace ? <NoteDocumentEditor getCitationPapers={model.getCitationPapers} documentKey={`draft:${draftFolderId}:${currentDraft?.id}`} label="笔记正文" value={draft} onChange={setDraft} />
                  : <MarkdownEditor documentKey={`draft:${draftFolderId}:${currentDraft?.id}`} label="笔记正文" value={draft} onChange={setDraft} />}
              </ReferenceSourceContext.Provider>
              <div>
                <Button size="small" type="submit" icon={<SaveRegular />} disabled={saving}>
                  {saving ? "保存中…" : "保存"}
                </Button>
                <IconButton
                  label="取消编辑笔记"
                  icon={<DismissRegular />}
                  onClick={() => setDraft(undefined)}
                />
              </div>
            </form>
          ))}
          <Dialog open={confirmDraft !== undefined && confirmDraft === currentDraft?.id}
            onOpenChange={(_, data) => { if (!data.open) setConfirmDraft(undefined); }}>
            <DialogSurface>
              <DialogBody>
                <DialogTitle>保存笔记</DialogTitle>
                <DialogContent>笔记将以 Markdown 格式保存，之后可导出为 Word（.docx）。</DialogContent>
                <DialogActions>
                  <Button onClick={() => setConfirmDraft(undefined)}>取消</Button>
                  <Button appearance="primary" onClick={() => {
                    confirmedDraft.current = confirmDraft;
                    draftForm.current?.requestSubmit();
                    confirmedDraft.current = undefined;
                    setConfirmDraft(undefined);
                  }}>确认保存</Button>
                </DialogActions>
              </DialogBody>
            </DialogSurface>
          </Dialog>
          {!workspace && !model.busy && !filteredItems.length && draft === undefined && (
            <p className="notes-empty">
              {filterCount ? tChinese("notes.empty.filtered", "没有符合筛选条件的笔记") : tChinese("notes.empty.folder", "暂无笔记")}
            </p>
          )}
          {!workspace && <div className="notes-list" role="list" aria-label="笔记条目">
            {groups.filter(group => group.items.some(item => filteredItems.indexOf(item) < visibleCount)).map((group) => <section key={group.id} className="notes-paper-group" aria-label={groupTitle(group)} data-paper-group={group.id}>
              <h3>{groupTitle(group)}<span>{group.items.length}</span></h3>
              {group.items.filter(item => filteredItems.indexOf(item) < visibleCount).map((item) => (
              <article
                key={item.key}
                role="listitem"
                className={`notes-item product-contextual-owner${model.selected?.key === item.key ? " is-selected" : ""}`}
                draggable={!item.unavailable}
                onDragStart={(event) => model.drag(item, event.dataTransfer)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setItemMenu(item.key);
                }}
                onKeyDown={(event) => {
                  if (event.shiftKey && event.key === "F10") {
                    event.preventDefault();
                    setItemMenu(item.key);
                  }
                }}
              >
                <button
                  className="notes-item-content"
                  onClick={() => {
                    model.selectItem(item);
                  }}
                  onDoubleClick={() => model.openSource(item)}
                  data-reading-entry={!item.unavailable ? "true" : undefined}
                  aria-label={`查看笔记 ${item.title}`}
                  aria-expanded={model.selected?.key === item.key}
                >
                  <span className={`notes-item-title${item.titleOrigin === "derived-body" ? " is-derived" : ""}`}>
                    <LibraryItemIcon itemKey={noteIconKey(item)} kind={item.object?.kind === "workspace.board" || /\.canvas$/i.test(item.title) ? "board" : item.target.kind === "pdf-annotation" ? "pdf" : "note"} />
                    <strong title={item.title}>{item.titleOrigin === "derived-body" ? "批注" : <SearchHighlight text={item.title} query={model.query} />}</strong>
                  </span>

                  {model.selected?.key === item.key && (item.labels ?? []).length > 0 && <span className="notes-item-labels" aria-label="笔记标签">
                    {(item.labels ?? []).map((label) => <span key={label} className={`notes-label notes-label-${label}`}>{noteLabels[label]}</span>)}
                  </span>}
                </button>
                {item.boardMembers ? <span className="notes-item-source">{item.boardMembers.length} 个元素{item.memberHits?.length ? ` · 命中 ${item.memberHits.length} 个元素` : ""}</span> : <div className="notes-item-source" title={item.source}>{item.unavailable ? "来源不可用" : <ResourceLink locator={liteasyPath(model.scopeId ?? "local", item.target)} previewOnClick intent={item.annotation ? "origin" : "asset"}>{item.source || "来源不明"}</ResourceLink>}</div>}
                {model.selected?.key !== item.key && item.text.trim() ? <div className="notes-item-excerpt"><ContentExcerpt content={legacyContent(item.text)} paperAnchors={item.paperAnchors ?? item.object?.paperAnchors} /></div> : null}
                {item.memberHits?.length ? <DisclosureSection title="查看命中元素">{item.memberHits.map(hit => <Button key={hit.placementId} size="small" appearance="subtle" onClick={() => model.openBoardMember?.(item, hit.placementId)}>{hit.title}</Button>)}</DisclosureSection> : null}
                <ContextualActions selected={model.selected?.key === item.key} menuOpen={itemMenu === item.key || locationMenu === item.key}><Menu open={itemMenu === item.key} onOpenChange={(_, data) => setItemMenu(data.open ? item.key : undefined)}>
                  <MenuTrigger disableButtonEnhancement>
                    <Button
                      className="notes-item-menu"
                      size="small"
                      appearance="subtle"
                      icon={<MoreHorizontalRegular />}
                      aria-label={`笔记操作 ${item.title}`}
                      title="笔记操作"
                    />
                  </MenuTrigger>
                  <MenuPopover>
                    <MenuList>
                      {model.setLabel && <Menu>
                        <MenuTrigger disableButtonEnhancement><MenuItem>笔记标签</MenuItem></MenuTrigger>
                        <MenuPopover><MenuList checkedValues={{ labels: item.labels ?? [] }} onCheckedValueChange={(_, data) => {
                          const label = noteLabelEntries.find(([id]) => data.checkedItems.includes(id) !== (item.labels ?? []).includes(id))?.[0];
                          if (label) run(model.setLabel!(item, label, data.checkedItems.includes(label)));
                        }}>
                          {noteLabelEntries.map(([id, title]) => <MenuItemCheckbox key={id} name="labels" value={id}>{title}</MenuItemCheckbox>)}
                        </MenuList></MenuPopover>
                      </Menu>}
                      <LibraryIconMenuItem itemKey={noteIconKey(item)} title={item.title} />
                      <MenuItem
                        icon={<ArrowUpRightRegular />}
                        disabled={item.unavailable}
                        onClick={() => model.openSource(item)}
                      >
                        打开来源
                      </MenuItem>
                      <MenuItem
                        icon={<CopyRegular />}
                        onClick={() => {
                          setCollecting(item);
                          setDestination(model.folderId);
                        }}
                      >
                        复制引用到…
                      </MenuItem>
                      {model.pasteNote && item.object?.kind === "content.note" && item.target.kind === "object" && !item.file ? (
                        <MenuItem icon={<CopyRegular />} onClick={() => setCopiedNote(item)}>复制笔记</MenuItem>
                      ) : null}
                      {item.editable && (
                        <MenuItem
                          icon={<EditRegular />}
                          onClick={() => {
                            startEditing(item);
                          }}
                        >
                          编辑笔记
                        </MenuItem>
                      )}
                      {model.boardTrash && item.object?.kind === "workspace.board" ? (
                        <MenuItem icon={<DeleteRegular />} onClick={() => setBoardTrash(item.object)}>删除白板…</MenuItem>
                      ) : null}
                      {model.setTrashed && item.editable && item.object?.kind === "content.note" && inlineEditing !== item.key && editingItem?.key !== item.key ? (
                        <MenuItem icon={<DeleteRegular />} onClick={() => setTrashTarget(item)}>删除笔记</MenuItem>
                      ) : null}
                      {item.entryId && (
                        <MenuItem
                          icon={<DeleteRegular />}
                          onClick={() => run(model.removeReference(item))}
                        >
                          移除目录引用
                        </MenuItem>
                      )}
                    </MenuList>
                  </MenuPopover>
                </Menu>
                <ResourceLocationButton className="notes-item-location" target={item.target} onOpenChange={open => setLocationMenu(open ? item.key : undefined)} /></ContextualActions>
                {selected?.key === item.key && draft === undefined ? renderDetail(item) : null}
              </article>
            ))}</section>)}
          </div>}
          {!workspace && visibleCount < filteredItems.length ? <Button onClick={() => setVisibleCount((count) => count + 100)}>显示更多（已显示 {visibleCount} / {filteredItems.length}）</Button> : null}

        </div>
      </div>
    </section>
  );
}
