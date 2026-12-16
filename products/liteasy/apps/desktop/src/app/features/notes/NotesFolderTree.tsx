import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Select } from "@fluentui/react-components";
import { AddRegular, ArrowMoveRegular, ChevronDownRegular, ChevronRightRegular, DeleteRegular, EditRegular, FolderAddRegular, MoreHorizontalRegular, NoteRegular } from "@fluentui/react-icons";
import { LibraryIconMenuItem, LibraryItemIcon } from "../library/LibraryItemIcon";
import { notesAncestors, notesFolderPath, notesTreeIndex } from "./notesHierarchy";
import { noteIconKey, NOTES_EXTERN, NOTES_ROOT, type NotesFolder, type NotesItem, type NotesViewModel } from "./notes.types";

function openKeyboardMenu(event: KeyboardEvent<HTMLElement>) {
  if (!(event.key === "ContextMenu" || event.shiftKey && event.key === "F10")) return false;
  event.preventDefault();
  const bounds = event.currentTarget.getBoundingClientRect();
  event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", {
    bubbles: true, cancelable: true, clientX: bounds.left + 12, clientY: bounds.bottom,
  }));
  return true;
}

export function NotesFolderTree({ model, onDragOver, entries, openItem, itemActions, createNote, createBoard, createFolder, deleteFolder, openTrash }: {
  model: NotesViewModel;
  entries?: NotesViewModel["treeItems"];
  openItem?(item: NotesItem): void;
  itemActions?(item: NotesItem): React.ReactNode;
  createBoard?(folderId: string): void;
  createNote?(folderId: string): void;
  createFolder?(parentId: string): void;
  deleteFolder?(folder: NotesFolder): void;
  openTrash?(): void;
  onDragOver(event: DragEvent): void;
}) {
  const [expanded, setExpanded] = useState(() => new Set(["default", NOTES_EXTERN]));
  const [hover, setHover] = useState("");
  const draggingFolder = useRef<NotesFolder>();
  const [change, setChange] = useState<{ folder: NotesFolder; mode: "rename" | "move"; name: string; parentId: string }>();
  const [pending, setPending] = useState(false);
  const canMove = (folder: NotesFolder) => Boolean(model.updateFolder && !folder.system && !folder.external);
  const canDropFolder = (destination: string) => {
    const folder = draggingFolder.current;
    return folder && !index.byId.get(destination)?.external && destination !== folder.folderId &&
      !notesAncestors(destination, model.folders).some((ancestor) => ancestor.folderId === folder.folderId);
  };
  function dropFolder(event: DragEvent, destination: string) {
    const folder = draggingFolder.current;
    draggingFolder.current = undefined;
    setHover("");
    if (!folder || !model.updateFolder) return;
    event.preventDefault();
    event.stopPropagation();
    void model.updateFolder(folder.folderId, destination, folder.name).catch(() => undefined);
  }
  const actions = (folder: NotesFolder) => <>
    {createBoard && notesAncestors(folder.folderId, index.byId).some(parent => parent.folderId === "default/board")
      ? <MenuItem icon={<AddRegular />} onClick={() => {
        model.selectFolder(folder.folderId);
        toggle(folder.folderId, true);
        createBoard(folder.folderId);
      }}>新建白板</MenuItem>
      : createNote ? <MenuItem icon={<AddRegular />} onClick={() => {
      model.selectFolder(folder.folderId);
      toggle(folder.folderId, true);
      createNote(folder.folderId);
    }}>新建笔记</MenuItem> : null}
    {createFolder ? <MenuItem icon={<FolderAddRegular />} onClick={() => createFolder(folder.folderId)}>新建目录</MenuItem> : null}
    {canMove(folder) ? <>
      <MenuItem icon={<EditRegular />} onClick={() => setChange({ folder, mode: "rename", name: folder.name, parentId: folder.parentId })}>重命名</MenuItem>
      <MenuItem icon={<ArrowMoveRegular />} onClick={() => setChange({ folder, mode: "move", name: folder.name, parentId: folder.parentId })}>移动到…</MenuItem>
    </> : null}
    {deleteFolder && !folder.system && !folder.external ? <MenuItem icon={<DeleteRegular />} onClick={() => deleteFolder(folder)}>删除</MenuItem> : null}
  </>;
  const index = useMemo(() => notesTreeIndex(model.folders), [model.folders]);
  useEffect(() => {
    setExpanded((current) => new Set([...current, ...notesAncestors(model.folderId, model.folders).map((folder) => folder.folderId)]));
  }, [model.folderId, model.folders]);
  const toggle = (id: string, open = !expanded.has(id)) => setExpanded((current) => {
    const next = new Set(current);
    if (open) next.add(id); else next.delete(id);
    return next;
  });
  const itemsByFolder = useMemo(() => {
    const index = new Map<string, NotesItem[]>();
    for (const { folderId, item } of entries ?? []) {
      const items = index.get(folderId) ?? [];
      items.push(item);
      index.set(folderId, items);
    }
    return index;
  }, [entries]);
  const files = (parent: string, depth: number) => itemsByFolder.get(parent)?.map((item) =>
    <Menu key={item.entryId ?? item.key} openOnContext>
      <MenuTrigger disableButtonEnhancement>
        <div role="treeitem" aria-level={depth + 1} aria-label={item.title}
          aria-selected={model.selected?.key === item.key} tabIndex={0}
          className={`notes-tree-row${model.selected?.key === item.key ? " is-selected" : ""}`} style={{ paddingLeft: 20 + depth * 14 }}
          draggable={!item.unavailable} onDragStart={(event) => model.drag(item, event.dataTransfer)}
          onClick={() => model.selectItem(item)} onDoubleClick={() => openItem?.(item)}
          onKeyDown={(event) => {
            if (openKeyboardMenu(event)) return;
            if (event.key === "Enter") { event.preventDefault(); openItem?.(item); }
            if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              const nodes = Array.from(event.currentTarget.closest('[role="tree"]')?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []);
              nodes[nodes.indexOf(event.currentTarget) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
            }
          }}>
          <LibraryItemIcon itemKey={noteIconKey(item)} kind={item.object?.kind === "workspace.board" || /\.canvas$/i.test(item.title) ? "board" : item.target.kind === "pdf-annotation" ? "pdf" : "note"} />
          <span className="notes-tree-name" title={item.title}>{item.title}</span>
        </div>
      </MenuTrigger>
      <MenuPopover><MenuList><LibraryIconMenuItem itemKey={noteIconKey(item)} title={item.title} />{itemActions?.(item)}</MenuList></MenuPopover>
    </Menu>);
  const rows = (parent: string, depth = 0, ancestors = new Set<string>()): React.ReactNode =>
    (index.children.get(parent) ?? []).filter((folder) => !ancestors.has(folder.folderId)).map((folder) => {
      const id = folder.folderId;
      const hasChildren = Boolean(index.children.get(id)?.length || itemsByFolder.get(id)?.length);
      const open = expanded.has(id);
      const itemKey = `notes-folder:${id}`;
      return <div key={id} role="none">
        <Menu openOnContext>
          <MenuTrigger disableButtonEnhancement>
            <div className={`notes-tree-row${model.folderId === id ? " is-selected" : ""}${hover === id ? " is-drop-target" : ""}`}
              role="treeitem" aria-level={depth + 1} aria-selected={model.folderId === id}
              aria-expanded={hasChildren ? open : undefined} aria-label={notesFolderPath(id, index.byId)}
              title={notesFolderPath(id, index.byId)} tabIndex={0} style={{ paddingLeft: 6 + depth * 14 }}
              onClick={() => { model.selectFolder(id); if (hasChildren) toggle(id, true); }}
              onKeyDown={(event) => {
                if (openKeyboardMenu(event)) return;
                if (event.key === "ArrowRight") { event.preventDefault(); if (hasChildren) toggle(id, true); }
                else if (event.key === "ArrowLeft") { event.preventDefault(); if (open && hasChildren) toggle(id, false); else model.selectFolder(folder.parentId); }
                else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); model.selectFolder(id); }
                else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  const items = Array.from(event.currentTarget.closest('[role="tree"]')?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []);
                  items[items.indexOf(event.currentTarget) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
                }
              }}
              draggable={canMove(folder)}
              onDragStart={(event) => {
                if (!canMove(folder)) return;
                draggingFolder.current = folder;
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("application/x-liteasy-notes-folder", id);
              }}
              onDragEnd={() => { draggingFolder.current = undefined; setHover(""); }}
              onDragOver={(event) => {
                if (draggingFolder.current) {
                  if (canDropFolder(id)) {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setHover(id);
                  }
                } else {
                  onDragOver(event);
                  if (event.defaultPrevented) setHover(id);
                }
              }}
              onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHover(""); }}
              onDrop={(event) => {
                if (draggingFolder.current) {
                  if (canDropFolder(id)) dropFolder(event, id);
                  return;
                }
                event.preventDefault();
                setHover("");
                void model.drop(event.dataTransfer, id).catch(() => undefined);
              }}>
              {hasChildren ? <button className="notes-tree-toggle" aria-label={`${open ? "折叠" : "展开"} ${folder.name}`}
                onClick={(event) => { event.stopPropagation(); toggle(id); }} onKeyDown={(event) => event.stopPropagation()}>
                {open ? <ChevronDownRegular /> : <ChevronRightRegular />}
              </button> : <span className="notes-tree-toggle" />}
              <LibraryItemIcon itemKey={itemKey} kind="folder" />
              <span className="notes-tree-name">{folder.name}</span>
              <Menu>
                <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" className="notes-folder-menu"
                  aria-label={`目录操作 ${folder.name}`} title="目录操作" icon={<MoreHorizontalRegular />}
                  onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} /></MenuTrigger>
                <MenuPopover><MenuList><LibraryIconMenuItem itemKey={itemKey} title={folder.name} />{actions(folder)}</MenuList></MenuPopover>
              </Menu>
            </div>
          </MenuTrigger>
          <MenuPopover><MenuList><LibraryIconMenuItem itemKey={itemKey} title={folder.name} />{actions(folder)}</MenuList></MenuPopover>
        </Menu>
        {open && hasChildren ? <div role="group">{rows(id, depth + 1, new Set([...ancestors, id]))}{files(id, depth + 1)}</div> : null}
      </div>;
    });
  return <nav className="notes-folders" aria-label="笔记目录">
    <Button appearance={model.folderId === NOTES_ROOT ? "secondary" : "subtle"} icon={<NoteRegular />}
      aria-pressed={model.folderId === NOTES_ROOT} onClick={() => model.selectFolder(NOTES_ROOT)}
      onDragOver={(event) => {
        if (canDropFolder(NOTES_ROOT)) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
        }
      }}
      onDrop={(event) => { if (canDropFolder(NOTES_ROOT)) dropFolder(event, NOTES_ROOT); }}>所有笔记</Button>
    <div role="tree" aria-label="笔记文件夹">{rows(NOTES_ROOT)}{files(NOTES_ROOT, 0)}</div>
    {openTrash ? <Button appearance="subtle" icon={<DeleteRegular />} onClick={openTrash}>回收站</Button> : null}
    <Dialog open={Boolean(change)} onOpenChange={(_, data) => { if (!data.open && !pending) setChange(undefined); }}>
      <DialogSurface>
        {change ? <form onSubmit={(event) => {
          event.preventDefault();
          if (pending || !model.updateFolder) return;
          setPending(true);
          void model.updateFolder(change.folder.folderId, change.parentId, change.name)
            .then(() => setChange(undefined)).catch(() => undefined).finally(() => setPending(false));
        }}>
          <DialogBody>
            <DialogTitle>{change.mode === "rename" ? "重命名目录" : "移动目录"}</DialogTitle>
            <DialogContent>
              {change.mode === "rename" ? <Field label="目录名称">
                <Input required maxLength={120} value={change.name} onChange={(_, data) => setChange({ ...change, name: data.value })} />
              </Field> : <Field label="目标目录">
                <Select value={change.parentId} onChange={(_, data) => setChange({ ...change, parentId: data.value })}>
                  <option value={NOTES_ROOT}>所有笔记</option>
                  {model.folders.filter((folder) => !folder.external && folder.folderId !== change.folder.folderId &&
                    !notesAncestors(folder.folderId, model.folders).some((ancestor) => ancestor.folderId === change.folder.folderId))
                    .map((folder) => <option key={folder.folderId} value={folder.folderId}>{notesFolderPath(folder.folderId, index.byId)}</option>)}
                </Select>
              </Field>}
              {model.error ? <p role="alert">{model.error}</p> : null}
            </DialogContent>
            <DialogActions>
              <Button disabled={pending} onClick={() => setChange(undefined)}>取消</Button>
              <Button disabled={pending} type="submit" appearance="primary">确认</Button>
            </DialogActions>
          </DialogBody>
        </form> : null}
      </DialogSurface>
    </Dialog>
  </nav>;
}
