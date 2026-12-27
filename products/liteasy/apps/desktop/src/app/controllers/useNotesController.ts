import { compileSearchQuery } from "../features/search/searchQuery";
import { noteSearchMetadata } from "../features/search/searchMetadata";
import { noteLabelKey, resolvedNoteLabels, type NoteLabelOverrides } from "../features/notes/noteLabels";
import { formatPaperAnchorText } from "../features/paper-anchors/paperAnchorEntity";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  createObjectStorage,
  subscribeObjectStorage,
} from "../features/objects/objectStorage";
import {
  objectLink,
  objectText,
  refOf,
  type ObjectEnvelope,
  type ObjectRef,
} from "../features/objects/object.types";
import type { ObjectRepository } from "../features/objects/objectRepository";
import { createPaperProjectRepository } from "../features/paper-projects/paperProjectRepository";
import { notesAncestors } from "../features/notes/notesHierarchy";
import {
  PENDING_CAPTURE_MIME,
  makeObjectTransfer,
  readObjectTransfer,
  writeObjectTransfer,
} from "../features/object-transfer/objectTransfer";
import type { Paper } from "../features/workspace/workspace.types";
import type { PdfAnnotationV2 } from "../features/pdf/pdfAnnotationStorage";
import type { AgentArtifactResult } from "../features/artifacts/artifact.types";
import { artifactAnnotationNotes } from "../features/notes/artifactNotesSource";
import {
  createNoteFileService,
  subscribeNoteFiles,
  type NoteFileSnapshot,
  type ImportedNoteFile,
} from "../features/note-files/noteFileService";
import type { ObjectWorkbenchPort } from "../features/objects/objectWorkbenchPort";
import {
  createNotesRepository,
  notesTargetSchema,
} from "../features/notes/notesRepository";
import { readNotesFileDrop } from "../features/notes/notesFileDrop";
import { loadPdfNotes } from "../features/notes/pdfNotesSource";
import {
  NOTES_REFERENCE_MIME,
  NOTES_SOURCES_CHANGED,
  notifyNotesSourcesChanged,
  type NotesPort,
} from "../features/notes/notesPort";
import {
  DEFAULT_NOTES_FOLDERS,
  NOTES_ROOT,
  NOTES_EXTERN,
  NOTES_EXTERN_LABEL,
  notesTargetKey,
  type NotesFolder,
  type NotesItem,
  type NotesReference,
  type NotesTarget,
  type NotesViewModel,
} from "../features/notes/notes.types";

function segmentsHaveDirectory(path: string) {
  const normalized = path.replace(/\\/g, "/");
  return !normalized.startsWith("/") && !/^[a-z]:/i.test(normalized) && normalized.includes("/");
}

export function useNotesController(input: {
  scopeId: string;
  repository: ObjectRepository;
  visible: boolean;
  getPapers(): Paper[];
  onOpen(): void;
  boardRenamed?(): Promise<void>;
  openObject(ref: ObjectRef): void;
  openAnnotation(paper: Paper, annotation: PdfAnnotationV2): void;
  dragAnnotation?(
    paper: Paper,
    annotation: PdfAnnotationV2,
    data: DataTransfer,
  ): void;
  listArtifacts?(): Promise<AgentArtifactResult[]>;
  openArtifact?(artifactId: string, nodeId?: string): void;
  receiveContextDrop?: ObjectWorkbenchPort["receiveContextDrop"];
  resolveBoardFile?(file: NoteFileSnapshot): Promise<ObjectRef>;
  openExternalFile?(file: NoteFileSnapshot): void | Promise<void>;
  externalFileRenamed?(from: { mountId: string; path: string }, next: NoteFileSnapshot): void;
  externalFileRemoved?(file: { mountId: string; path: string }): void;
  fileOperationAllowed?(file: { mountId: string; path: string }): boolean;
  dragExternalFile?(file: { mountId: string; path: string }, data: DataTransfer): void;
  exportBoardFile?(ref: ObjectRef): Promise<string>;
  boardTrash?: import("../features/boards/BoardTrashDialog").BoardTrashActions;
}) {
  const latest = useRef(input);
  latest.current = input;
  const repository = input.repository;
  const notes = useMemo(
    () =>
      createNotesRepository(
        createObjectStorage(input.scopeId, () => latest.current.scopeId),
      ),
    [input.scopeId],
  );
  const files = useMemo(
    () => createNoteFileService(input.scopeId, () => latest.current.scopeId),
    [input.scopeId],
  );
  const projects = useMemo(() => createPaperProjectRepository(
    createObjectStorage(input.scopeId, () => latest.current.scopeId), input.scopeId,
  ), [input.scopeId]);
  const externalCache = useRef<{ folders: NotesFolder[]; items: NotesItem[] }>({
    folders: [],
    items: [],
  });
  const externalFolderId = (mountId: string, path = "") =>
    `external:${mountId}:${path}`;
  const [folders, setFolders] = useState<NotesFolder[]>(DEFAULT_NOTES_FOLDERS);
  const folderIndex = useMemo(() => new Map(folders.map((folder) => [folder.folderId, folder])), [folders]);
  const [labelOverrides, setLabelOverrides] = useState(new Map<string, NoteLabelOverrides>());
  const [sources, setSources] = useState<NotesItem[]>([]);
  const [references, setReferences] = useState<NotesReference[]>([]);
  const [folderId, setFolderId] = useState(NOTES_ROOT);
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sourceWarning, setSourceWarning] = useState("");
  const [externalWarning, setExternalWarning] = useState("");
  const fileRefreshState = useRef<{ running?: Promise<void>; again: boolean }>({
    again: false,
  });
  const sourceCache = useRef<{ pdf: NotesItem[]; artifacts: NotesItem[] }>({
    pdf: [],
    artifacts: [],
  });
  const request = useRef(0);
  const externalOpenRequest = useRef(0);
  const mounted = useRef(true);
  const active = () =>
    mounted.current && latest.current.scopeId === repository.scopeId;
  const fromObject = (
    object: ObjectEnvelope,
    folder = "default/note",
    followLatest = true,
  ): NotesItem => {
    const target: NotesTarget = {
      kind: "object",
      ref: refOf(object),
      followLatest,
    };
    const editable =
      object.kind === "content.note" &&
      object.content.payload.origin !== "external";
    return {
      key: notesTargetKey(target),
      target,
      object,
      paperAnchors: object.paperAnchors,
      title: formatPaperAnchorText(object.title || "笔记", object.paperAnchors),
      text: objectText(object),
      source:
        folder === "default/board"
          ? "研究白板"
          : folder === "default/paper"
            ? "论文"
            : folder === "default/artifact"
              ? "生成内容"
              : "笔记",
      defaultFolderId: folder,
      updatedAt: object.updatedAt,
      editable,
      automaticallyListed: editable || object.kind === "workspace.board",
    };
  };
  async function fromFile(file: NoteFileSnapshot): Promise<NotesItem> {
    const target: NotesTarget = {
      kind: "external-file",
      mountId: file.mountId,
      path: file.path,
    };
    const markdown = /\.(md|markdown)$/i.test(file.path);
    const object = markdown
      ? await repository.projectLegacy(
          `note-file-${file.mountId}-${file.path}`,
          {
            kind: "content.note",
            title: file.name,
            content: {
              schema: "liteasy.note/v1",
              payload: { text: file.text, origin: "external" },
            },
          },
        )
      : undefined;
    if (object)
      await repository.setObjectFileBinding(object.objectId, {
        mountId: file.mountId,
        path: file.path,
        version: file.version,
        objectRevision: object.revision,
      });
    return {
      key: notesTargetKey(target),
      target,
      object,
      file,
      title: file.name,
      text: markdown ? file.text : "",
      source: file.path,
      defaultFolderId: externalFolderId(
        file.mountId,
        file.path.split("/").slice(0, -1).join("/"),
      ),
      updatedAt: object?.updatedAt ?? "",
      editable: markdown,
      automaticallyListed: true,
    };
  }
  function refreshFiles() {
    const state = fileRefreshState.current;
    if (state.running) {
      state.again = true;
      return state.running;
    }
    // Projecting files notifies the shared object store. Coalesce those events
    // into one subsequent scan instead of queueing a full Vault walk per file.
    state.running = (async () => {
      do {
        state.again = false;
        await readExternalFiles();
      } while (state.again && active());
    })().finally(() => {
      state.running = undefined;
    });
    return state.running;
  }
  async function readExternalFiles() {
    const mounts = await files.listMounts();
    const nextFolders: NotesFolder[] = [];
    const nextItems: NotesItem[] = [];
    let unavailable = false;
    for (const mount of mounts) {
      if (mount.managed) continue; // Already represented by the Liteasy board objects.
      if (mount.kind === "directory")
        nextFolders.push({
          folderId: externalFolderId(mount.id),
          parentId: NOTES_EXTERN,
          name: mount.name,
          system: true,
          external: { mountId: mount.id, path: "" },
        });
      try {
        const entries = await files.listEntries(mount.id);
        for (const entry of entries) {
          if (entry.kind === "directory") {
            nextFolders.push({
              folderId: externalFolderId(mount.id, entry.path),
              parentId: externalFolderId(
                mount.id,
                entry.path.split("/").slice(0, -1).join("/"),
              ),
              name: entry.name,
              system: true,
              external: { mountId: mount.id, path: entry.path },
            });
          } else if (/\.(md|markdown|canvas)$/i.test(entry.name)) {
            const target: NotesTarget = { kind: "external-file", mountId: mount.id, path: entry.path };
            nextItems.push({
              key: notesTargetKey(target), target, title: entry.name, text: "", source: `${NOTES_EXTERN_LABEL}/${mount.kind === "directory" ? `${mount.name}/` : ""}${entry.path}`,
              defaultFolderId: mount.kind === "file" ? NOTES_EXTERN : externalFolderId(mount.id, entry.path.split("/").slice(0, -1).join("/")),
              updatedAt: "", editable: /\.(md|markdown)$/i.test(entry.name), automaticallyListed: true,
            });
          }
        }
      } catch {
        unavailable = true;
        nextFolders.push(
          ...externalCache.current.folders.filter(
            (folder) =>
              folder.external?.mountId === mount.id && folder.external.path,
          ),
        );
        nextItems.push(
          ...externalCache.current.items.filter(
            (item) => item.target.kind === "external-file" && item.target.mountId === mount.id,
          ),
        );
      }
    }
    if (!active()) return;
    externalCache.current = { folders: nextFolders, items: nextItems };
    setExternalWarning(
      unavailable ? "外部文件夹暂时不可用；本机笔记仍已保存。" : "",
    );
  }
  const filename = (title: string, extension = "md") => {
    const stem =
      title
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
        .replace(/[. ]+$/, "")
        .slice(0, 100) || "笔记";
    return new RegExp(`\\.${extension}$`, "i").test(stem)
      ? stem
      : `${stem}.${extension}`;
  };
  async function writeExternal(
    item: Pick<NotesItem, "title" | "text"> & Partial<NotesItem>,
    destination: { mountId: string; path: string },
  ) {
    if (!item.file && item.target?.kind === "external-file") {
      item = { ...item, file: await files.readFile(item.target.mountId, item.target.path) };
    }
    const board = item.object?.kind === "workspace.board";
    let text = item.file?.text ?? `# ${item.title}\n\n${item.text}`;
    if (board) {
      if (!latest.current.exportBoardFile) throw new Error("无法导出此白板。");
      text = await latest.current.exportBoardFile!(refOf(item.object!));
    } else if (!item.file) {
      const quote =
        item.annotation?.excerpt ??
        (item.object?.kind === "content.fragment"
          ? item.object.content.payload.anchors
              .map((anchor) => ("quote" in anchor ? anchor.quote.exact : ""))
              .filter(Boolean)
              .join("\n")
          : "");
      if (quote && !item.text.includes(quote))
        text += `\n\n<details>\n<summary>原文</summary>\n\n${quote
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n")}\n\n</details>`;
      if (item.object)
        text += `\n\n[打开来源](${objectLink(refOf(item.object))})`;
      text += "\n";
    }
    const extension =
      board || /\.canvas$/i.test(item.file?.path ?? "")
        ? "canvas"
        : /\.markdown$/i.test(item.title)
          ? "markdown"
          : "md";
    const name = filename(item.title, extension);
    const entries = await files.listEntries(destination.mountId);
    const prefix = destination.path ? `${destination.path}/` : "";
    let path = `${prefix}${name}`;
    for (let suffix = 2; entries.some((entry) => entry.path === path); suffix++)
      path = `${prefix}${name.slice(0, -(extension.length + 1))} (${suffix}).${extension}`;
    // A create-only write protects existing Vault files, even if another
    // application creates the same filename after the directory was listed.
    return files.writeFile({
      mountId: destination.mountId,
      path,
      text,
      expectedVersion: null,
    });
  }
  async function importFiles(
    incoming?: File[],
    destination = folderId,
    dropped?: Promise<ImportedNoteFile[]>,
  ) {
    await perform(async () => {
      const picked = dropped
        ? await dropped
        : incoming
          ? await Promise.all(
              incoming.map(async (file) => ({
                name: file.name,
                path: file.webkitRelativePath || file.name,
                text: await file.text(),
              })),
            )
          : await files.pickFiles();
      if (picked.some((file) => !/\.(md|markdown)$/i.test(file.name)))
        throw new Error(
          "请选择 Markdown 文件（.md 或 .markdown）。白板文件请在白板中打开。",
        );
      const external = folders.find(
        (folder) => folder.folderId === destination,
      )?.external;
      const knownFolders = await notes.listFolders();
      for (const file of picked) {
        if (file.text.length > 8 * 1024 * 1024)
          throw new Error(`文件过大：${file.name}`);
        if (external) {
          let target = external;
          if (incoming || dropped) {
            const parents = file.path
              .replace(/\\/g, "/")
              .split("/")
              .slice(0, -1);
            if (parents.some((part) => !part || part === "." || part === ".."))
              throw new Error("导入文件路径无效。");
            if (parents.length) {
              const path = [external.path, ...parents]
                .filter(Boolean)
                .join("/");
              await files.createDirectory(external.mountId, path);
              target = { ...external, path };
            }
          }
          await writeExternal(
            {
              title: file.name,
              text: file.text,
              file: {
                mountId: external.mountId,
                path: file.name,
                name: file.name,
                kind: "file",
                text: file.text,
                version: null,
              },
            },
            target,
          );
          continue;
        }
        // Imported copies share the same external namespace as connected vaults.
        // A user's explicit custom destination remains available for individual files.
        let parent = ((incoming || dropped) && segmentsHaveDirectory(file.path)) ||
          destination === NOTES_ROOT || destination.startsWith("default") ? NOTES_EXTERN : destination;
        const segments = file.path.replace(/\\/g, "/").split("/");
        // Only browser directory drops supply a relative hierarchy; a native
        // picker may supply an absolute path, which is never an import target.
        if (
          (incoming || dropped) &&
          !file.path.startsWith("/") &&
          !segments.includes("..")
        ) {
          for (const name of segments.slice(0, -1).filter(Boolean)) {
            let folder = knownFolders.find(
              (candidate) =>
                candidate.parentId === parent && candidate.name === name,
            );
            if (!folder) {
              folder = await notes.createFolder(parent, name);
              knownFolders.push(folder);
            }
            parent = folder.folderId;
          }
        }
        const object = await repository.create({
          kind: "content.note",
          title: file.name,
          content: {
            schema: "liteasy.note/v1",
            payload: { text: file.text, origin: "user" },
          },
        });
        if (parent !== NOTES_ROOT && parent !== "default/note")
          await notes.collect(
            { kind: "object", ref: refOf(object), followLatest: true },
            parent,
            true, true,
          );
      }
      await refreshFiles();
    });
  }
  async function refresh() {
    const generation = ++request.current;
    if (!active()) return;
    setBusy(true);
    try {
      const all: ObjectEnvelope[] = [];
      const fileProjections = await repository.fileProjectionIds();
      let cursor: string | undefined;
      do {
        const page = await repository.search("", cursor, fileProjections);
        all.push(...page.objects);
        cursor = page.cursor;
      } while (cursor);
      const boardMembers = new Map<string, NonNullable<NotesItem["boardMemberships"]>>();
      const boardPlacements = new Map<string, Awaited<ReturnType<typeof repository.listPlacements>>>();
      for (const board of all.filter(
        (object) => object.kind === "workspace.board",
      )) {
        const placements = await repository.listPlacements(board.objectId);
        boardPlacements.set(board.objectId, placements);
        for (const placement of placements) {
          const members = boardMembers.get(placement.ref.objectId) ?? [];
          members.push({ boardRef: refOf(board), boardTitle: board.title, placementId: placement.placementId, placementRevision: placement.revision, memberRef: placement.ref });
          boardMembers.set(placement.ref.objectId, members);
        }
      }
      const objectMap = new Map(all.map((object) => [object.objectId, object]));
      const [nextFolders, nextReferences, paperProjects, importedObjects, nextLabels] = await Promise.all([
        notes.listFolders(), notes.listReferences(), projects.listProjects(), notes.importedObjectIds(), notes.listLabels(),
      ]);
      const paperMembership = new Map<string, { id: string; title: string }>();
      for (const project of paperProjects) {
        for (const asset of await projects.listAssets(project.projectId)) {
          if (asset.ref) paperMembership.set(asset.ref.objectId, { id: project.paperId, title: project.title });
        }
      }
      const noteHomes = new Map(nextReferences.flatMap((entry) =>
        entry.home && entry.target.kind === "object" ? [[entry.target.ref.objectId, entry.folderId] as const] : []));
      const sourceOf = (object: ObjectEnvelope) => {
        const pending = [...object.provenance.sourceRefs];
        const seen = new Set<string>();
        let paper = paperMembership.get(object.objectId);
        let artifact: string | undefined;
        while (pending.length && seen.size < 100) {
          const ref = pending.shift()!;
          if (seen.has(ref.objectId)) continue;
          seen.add(ref.objectId);
          const source = objectMap.get(ref.objectId);
          if (!source) continue;
          if (source.kind === "artifact.document") artifact ??= source.title;
          if (source.kind === "source.document" || (source.kind === "content.fragment" && source.content.payload.anchors.some((anchor) => anchor.type === "pdf"))) paper ??= { id: `object:${source.objectId}`, title: source.title };
          pending.push(...source.provenance.sourceRefs);
        }
        return { paper, artifact };
      };
      const byDefault = all
        .filter(
          (object) =>
            object.kind === "workspace.board" ||
            (object.kind === "content.note" &&
              object.content.payload.origin !== "external"),
        )
        .map((object) => {
          const source = sourceOf(object);
          const folder =
            object.kind === "workspace.board" ? "default/board"
              : source.artifact ? "default/artifact" : source.paper ? "default/paper"
                : boardMembers.has(object.objectId) ? "default/board" : "default/note";
          const item = fromObject(object, folder);
          if (source.artifact) item.source = `产物笔记 · ${source.artifact}`;
          else if (source.paper) item.source = `论文笔记 · ${source.paper.title}`;
          if (source.paper) item.paperIdentity = source.paper;
          const memberships = boardMembers.get(object.objectId);
          if (memberships) {
            item.boardMemberships = memberships;
            item.source = `研究白板 · ${[...new Map(memberships.map(member => [member.boardRef.objectId, member.boardTitle])).values()].join("、")}`;
            if (item.defaultFolderId === "default/board") item.automaticallyListed = false;
          }
          if (importedObjects.has(object.objectId)) {
            item.defaultFolderId = NOTES_EXTERN;
            item.automaticallyListed = !nextReferences.some((entry) => entry.target.kind === "object" && entry.target.ref.objectId === object.objectId);
            item.source = `${NOTES_EXTERN_LABEL} · 导入笔记`;
          }
          item.defaultFolderId = noteHomes.get(object.objectId) ?? item.defaultFolderId;
          return item;
        });
      // Board roots own the automatic projection. Pinned placement identities remain available for search and explicit folders.
      for (const item of byDefault.filter(item => item.object?.kind === "workspace.board")) {
        const board = item.object!;
        const members: NonNullable<NotesItem["boardMembers"]> = [];
        for (const placement of boardPlacements.get(board.objectId) ?? []) {
          const latest = objectMap.get(placement.ref.objectId);
          const member = latest?.revision === placement.ref.revision ? latest : await repository.get(placement.ref).catch(() => undefined);
          members.push({ placementId: placement.placementId, placementRevision: placement.revision, memberRef: placement.ref, title: member?.title ?? "卡片不可用", text: member ? objectText(member) : "" });
        }
        if ((await repository.resolveLatest(board.objectId)).revision !== board.revision) throw new Error("白板正在更新，请刷新笔记列表。");
        item.boardMembers = members;
      }
      const publish = async () => {
        const indexed = new Map(
          [
            ...byDefault,
            ...sourceCache.current.pdf,
            ...sourceCache.current.artifacts,
            ...externalCache.current.items,
          ].map((item) => [item.key, item]),
        );
        for (const entry of nextReferences) {
          const key = notesTargetKey(entry.target);
          if (indexed.has(key)) continue;
          try {
            if (entry.target.kind !== "object")
              throw new Error("原批注已不在文献库中。");
            const object = entry.target.followLatest
              ? await repository.resolveLatest(entry.target.ref.objectId)
              : await repository.get(entry.target.ref);
            if (object.lifecycle !== "active" ||
              ((object.kind === "workspace.board" || object.kind === "content.note") && (await repository.resolveLatest(object.objectId)).lifecycle !== "active"))
              throw new Error("原内容已删除。");
            const item = fromObject(
              object,
              object.kind === "artifact.document"
                ? "default/artifact"
                : "default/note",
              Boolean(entry.target.followLatest),
            );
            item.key = key;
            item.target = entry.target;
            item.automaticallyListed = false;
            indexed.set(key, item);
          } catch {
            indexed.set(key, {
              key,
              target: entry.target,
              title: "来源不可用",
              text: "原内容可能已移除或暂不在当前设备。",
              source: "失效引用",
              defaultFolderId: "",
              updatedAt: entry.createdAt,
              editable: false,
              unavailable: true,
            });
          }
        }
        if (!active() || generation !== request.current) return;
        setFolders([...nextFolders, ...externalCache.current.folders]);
        setReferences(nextReferences);
        setLabelOverrides(nextLabels);
        setSources([...indexed.values()]);
      };
      await publish();
      setError("");
      void refreshFiles()
        .then(async () => {
          if (active() && generation === request.current) await publish();
        })
        .catch(() => {
          if (active() && generation === request.current)
            setExternalWarning("外部文件夹暂时不可用；本机笔记仍已保存。");
        });
      // Optional remote/native sources must never hold up a local save or hide
      // durable notes. Publish the local store first, then enrich the view.
      void (async () => {
        const failedPapers = new Set<string>();
        const [pdfResult, artifactResult] = await Promise.allSettled([
          loadPdfNotes(latest.current.getPapers(), (id) =>
            failedPapers.add(id),
          ),
          latest.current.listArtifacts?.() ?? Promise.resolve([]),
        ]);
        if (!active() || generation !== request.current) return;
        if (pdfResult.status === "fulfilled")
          sourceCache.current.pdf = [
            ...pdfResult.value,
            ...sourceCache.current.pdf.filter(
              (item) => item.paper && failedPapers.has(item.paper.id),
            ),
          ];
        if (artifactResult.status === "fulfilled")
          sourceCache.current.artifacts = artifactAnnotationNotes(
            artifactResult.value,
          );
        setSourceWarning(
          failedPapers.size ||
            pdfResult.status === "rejected" ||
            artifactResult.status === "rejected"
            ? "部分来源暂时不可用；本机笔记仍已保存。"
            : "",
        );
        await publish();
      })().catch(() => {
        if (active() && generation === request.current)
          setSourceWarning("部分来源暂时不可用；本机笔记仍已保存。");
      });
    } catch (e) {
      if (active() && generation === request.current)
        setError((e as Error).message);
    } finally {
      if (active() && generation === request.current) setBusy(false);
    }
  }
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    mounted.current = true;
    sourceCache.current = { pdf: [], artifacts: [] };
    externalCache.current = { folders: [], items: [] };
    setSourceWarning("");
    setExternalWarning("");
    setSources([]);
    setReferences([]);
    setLabelOverrides(new Map());
    setFolders(DEFAULT_NOTES_FOLDERS);
    setFolderId(NOTES_ROOT);
    setQuery("");
    setSelectedKey("");
    setError("");
    return () => {
      mounted.current = false;
      request.current += 1;
    };
  }, [notes]);
  useEffect(() => {
    if (!input.visible) return;
    void refreshRef.current();
    let timer: ReturnType<typeof setTimeout>;
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void refreshRef.current(), 30);
    };
    const unsubscribe = subscribeObjectStorage(input.scopeId, changed);
    const unsubscribeFiles = subscribeNoteFiles(input.scopeId, changed);
    window.addEventListener(NOTES_SOURCES_CHANGED, changed);
    window.addEventListener("focus", changed);
    return () => {
      clearTimeout(timer);
      unsubscribe();
      unsubscribeFiles();
      window.removeEventListener(NOTES_SOURCES_CHANGED, changed);
      window.removeEventListener("focus", changed);
    };
  }, [input.visible, input.scopeId]);
  async function perform<T>(action: () => Promise<T>): Promise<T> {
    if (!active()) throw new Error("账号已切换。");
    setError("");
    try {
      const result = await action();
      await refresh();
      return result;
    } catch (e) {
      if (active()) setError((e as Error).message);
      throw e;
    }
  }
  async function collect(target: NotesTarget, destination?: string) {
    await perform(async () => {
      let folder = destination ?? "default/artifact";
      let normalized = target;
      if (target.kind === "object") {
        const object = await repository.get(target.ref);
        const userNote =
          object.kind === "content.note" &&
          object.content.payload.origin !== "external";
        normalized = {
          ...target,
          followLatest: userNote || object.kind === "workspace.board",
        };
        if (!destination) {
          if (object.kind === "workspace.board") folder = "default/board";
          else if (
            object.kind === "content.fragment" &&
            object.content.payload.anchors.some(
              (anchor) => anchor.type === "pdf",
            )
          )
            folder = "default/paper";
          else if (userNote) folder = "default/note";
        }
      } else if (target.kind === "pdf-annotation") {
        const match = (await loadPdfNotes(latest.current.getPapers())).find(
          (item) => item.key === notesTargetKey(target),
        );
        if (!match) throw new Error("原批注已不可用。");
        sourceCache.current.pdf = [
          ...sourceCache.current.pdf.filter((item) => item.key !== match.key),
          match,
        ];
        if (!destination) folder = "default/paper";
      } else if (target.kind === "external-file") {
        await files.readFile(target.mountId, target.path);
        if (!destination) folder = "default/note";
      } else {
        const match = artifactAnnotationNotes(
          (await latest.current.listArtifacts?.()) ?? [],
        ).find((item) => item.key === notesTargetKey(target));
        if (!match) throw new Error("原批注已不可用。");
        sourceCache.current.artifacts = [
          ...sourceCache.current.artifacts.filter(
            (item) => item.key !== match.key,
          ),
          match,
        ];
        if (!destination) folder = "default/artifact";
      }
      const external = folders.find(
        (item) => item.folderId === folder,
      )?.external;
      if (external) {
        const item =
          target.kind === "object"
            ? fromObject(await repository.get(target.ref))
            : target.kind === "external-file"
              ? await fromFile(
                  await files.readFile(target.mountId, target.path),
                )
              : [
                  ...sources,
                  ...(await loadPdfNotes(latest.current.getPapers())),
                ].find((candidate) => candidate.key === notesTargetKey(target));
        if (!item) throw new Error("来源暂时不可用，请稍后重试。");
        await writeExternal(item, external);
      } else await notes.collect(normalized, folder);
    });
  }
  const port: NotesPort = {
    collect,
    notifySourcesChanged: notifyNotesSourcesChanged,
    open: () => latest.current.onOpen(),
  };
  const folderMatches = (itemFolder: string) => {
    if (folderId === NOTES_ROOT) return true;
    if (!query.trim() && notesAncestors(folderId, folderIndex).some((folder) => folder.folderId === NOTES_EXTERN)) return itemFolder === folderId;
    return notesAncestors(itemFolder, folderIndex).some((folder) => folder.folderId === folderId);
  };
  const visibleItems = new Map<string, NotesItem>();
  for (const item of sources)
    if (item.automaticallyListed && folderMatches(item.defaultFolderId))
      visibleItems.set(item.key, item);
  for (const entry of references) {
    if (!folderMatches(entry.folderId)) continue;
    const item = sources.find(
      (source) => source.key === notesTargetKey(entry.target),
    );
    if (item)
      visibleItems.set(item.key, {
        ...item,
        // Parent views aggregate descendants. Only the current directory's own
        // entry may be removed here; never choose a descendant reference by order.
        entryId:
          entry.folderId === folderId
            ? entry.entryId
            : visibleItems.get(item.key)?.entryId,
      });
  }
  const searchQuery = compileSearchQuery(query);
  const items = [...visibleItems.values()]
    .map((item) => ({ ...item, labels: resolvedNoteLabels(item, labelOverrides.get(noteLabelKey(item.target))) }))
    .map(item => ({ ...item, memberHits: query.trim() ? item.boardMembers?.filter(member => searchQuery.matches(`${member.title}\n${member.text}`, noteSearchMetadata(item))).map(member => ({ placementId: member.placementId, title: member.title })) : undefined }))
    .filter(item => searchQuery.matches(`${item.title}\n${item.text}\n${item.source}`, noteSearchMetadata(item)) || Boolean(item.memberHits?.length))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const availableItems = useMemo(() => new Map(sources.map((item) => [item.key, item])), [sources]);
  const treeItems = useMemo(() => {
    const entries = sources.filter((item) => item.automaticallyListed)
      .map((item) => ({ folderId: item.defaultFolderId, item }));
    for (const reference of references) {
      const item = availableItems.get(notesTargetKey(reference.target));
      if (item && (!item.automaticallyListed || item.defaultFolderId !== reference.folderId)) {
        entries.push({ folderId: reference.folderId, item: { ...item, entryId: reference.entryId } });
      }
    }
    const search = compileSearchQuery(query);
    return entries.filter(({ item }) => search.matches(`${item.title}\n${item.text}\n${item.source}`, noteSearchMetadata(item)));
  }, [sources, references, query, availableItems]);
  const model: NotesViewModel = {
    getCitationPapers: input.getPapers,
    scopeId: input.scopeId,
    boardTrash: input.boardTrash,
    folders,
    folderId,
    items,
    treeItems,
    availableItems,
    fileTrash: Boolean(files.setCanvasTrashed),
    resolveBoardFile: input.resolveBoardFile ? async (item) => {
      if (item.object?.kind === "workspace.board") return item.object;
      if (item.target.kind !== "external-file" || !/\.canvas$/i.test(item.target.path)) throw new Error("白板文件不可用。");
      const file = await files.readFile(item.target.mountId, item.target.path);
      const ref = await latest.current.resolveBoardFile!(file);
      if (!active()) throw new Error("账号已切换。");
      return repository.get(ref);
    } : undefined,
    renameNote: (item, title) => perform(async () => {
      if (item.object?.kind === "workspace.board") {
        await repository.renameBoard(refOf(item.object), validateNoteTitle(title, "白板名称"));
        if (active()) await latest.current.boardRenamed?.();
        return;
      }
      if (item.editable && item.target.kind === "external-file") {
        const { mountId, path } = item.target;
        if (latest.current.fileOperationAllowed?.(item.target) === false) throw new Error("请先保存或放弃已打开文件中的修改。");
        if (!files.renameNoteFile) throw new Error("请在桌面端连接文件所在目录后重命名。");
        const snapshot = await files.readFile(mountId, path);
        if (!snapshot.version) throw new Error("文件已变化，请重新打开。");
        const name = validateNoteTitle(title.trim().replace(/\.(md|markdown)$/i, ""));
        if (/[\\/]/.test(name)) throw new Error("文件名不能包含斜线。");
        const next = path.slice(0, path.lastIndexOf("/") + 1) + name + path.match(/\.(md|markdown)$/i)?.[0];
        if (path === next) return;
        const renamed = await files.renameNoteFile(mountId, path, next, snapshot.version);
        await repository.renameNoteFileProjection(mountId, path, next);
        await notes.renameFileReferences(mountId, path, next);
        latest.current.externalFileRenamed?.({ mountId, path }, renamed);
        await refreshFiles();
        return;
      }
      if (!item.editable || item.target.kind !== "object" || item.object?.kind !== "content.note")
        throw new Error("请在来源页面重命名此内容。");
      const current = await repository.resolveLatest(item.object.objectId);
      if (current.revision !== item.object.revision || current.kind !== "content.note")
        throw new Error("笔记已变化，请刷新后重试。");
      await repository.editNote(refOf(current), current.content.payload.text, validateNoteTitle(title));
    }),
    query,
    busy,
    error,
    sourceWarning: externalWarning || sourceWarning,
    selected: items.find((item) => item.key === selectedKey),
    setLabel: (item, label, enabled) => perform(async () => {
      await notes.setLabel(item.target, label, enabled);
    }),
    selectFolder: (id) => {
      setFolderId(id);
      setSelectedKey("");
    },
    selectItem: (item) => setSelectedKey(item.key),
    search: setQuery,
    refresh,
    connectFolder: () =>
      perform(async () => {
        const mount = await files.chooseFolder();
        if (mount) {
          await refreshFiles();
          setFolderId(externalFolderId(mount.id));
        }
      }),
    importFiles,
    createFolder: (name, parentId = folderId) =>
      perform(async () => {
        const external = folders.find(
          (folder) => folder.folderId === parentId,
        )?.external;
        if (external) {
          if (
            !name.trim() ||
            /[\\/]/.test(name) ||
            [".", ".."].includes(name.trim())
          )
            throw new Error("请输入有效的目录名。");
          const path = external.path
            ? `${external.path}/${name.trim()}`
            : name.trim();
          await files.createDirectory(external.mountId, path);
          await refreshFiles();
          setFolderId(externalFolderId(external.mountId, path));
        } else {
          const folder = await notes.createFolder(parentId, name);
          setFolderId(folder.folderId);
        }
      }),
    removeFolder: () =>
      perform(async () => {
        const parent =
          folders.find((folder) => folder.folderId === folderId)?.parentId ??
          NOTES_ROOT;
        await notes.removeFolder(folderId);
        setFolderId(parent);
      }),
    trashFolder: (id, checkOpenNote) => perform(async () => {
      const result = await notes.trashFolder(id, repository.archiveFolderNotes, checkOpenNote);
      setFolderId((current) => result.folderIds.has(current) ? result.parentId : current);
      setSelectedKey("");
      return result;
    }),
    updateFolder: (id, parentId, name) => perform(() => notes.updateFolder(id, parentId, name)),
    createNote: (text, title = text.trim().split("\n")[0].slice(0, 100), destination = folderId) =>
      perform(async () => {
        title = validateNoteTitle(title);
        const external = folders.find(
          (folder) => folder.folderId === destination,
        )?.external;
        if (external) {
          const file = await writeExternal(
            { title, text },
            external,
          );
          await refreshFiles();
          return fromFile(file);
        }
        const object = await repository.create({
          kind: "content.note",
          title,
          content: {
            schema: "liteasy.note/v1",
            payload: { text, origin: "user" },
          },
        }, undefined, destination === NOTES_ROOT || destination === "default/note" ? undefined : (created) =>
          notes.newHomeChanges({ kind: "object", ref: refOf(created), followLatest: true }, destination));
        setSelectedKey(
          notesTargetKey({
            kind: "object",
            ref: refOf(object),
            followLatest: true,
          }),
        );
        return fromObject(object);
      }),
    editNote: (item, text, title = item.title) =>
      perform(async () => {
        if (!item.editable) throw new Error("请在来源页面编辑此内容。");
        if (item.file) {
          const file = await files.writeFile({
            mountId: item.file.mountId,
            path: item.file.path,
            text,
            expectedVersion: item.file.version,
          });
          if (text !== item.file.text) await notes.setLabel(item.target, "user-edited", true);
          await refreshFiles();
          return fromFile(file);
        }
        if (!item.object) throw new Error("请在来源页面编辑此内容。");
        const object = await repository.editNote(
          refOf(item.object),
          text,
          title === item.title ? item.object.title : validateNoteTitle(title),
        );
        return { ...item, ...fromObject(object, item.defaultFolderId) };
      }),
    async readSavedNote(item) {
      if (!active()) throw new Error("账号已切换。");
      if (item.object?.kind === "content.note") {
        const object = await repository.resolveLatest(item.object.objectId);
        if (object.kind !== "content.note" || object.lifecycle !== "active") throw new Error("笔记已不可用。");
        return { ...item, ...fromObject(object, item.defaultFolderId) };
      }
      if (item.target.kind === "external-file")
        return fromFile(await files.readFile(item.target.mountId, item.target.path));
      return item;
    },
    pasteNote: (item) => perform(async () => {
      if (item.object?.kind !== "content.note" || item.file || item.target.kind !== "object")
        throw new Error("请选择 Liteasy 笔记。");
      const source = await repository.resolveLatest(item.object.objectId);
      if (source.lifecycle !== "active" || source.kind !== "content.note")
        throw new Error("原笔记已不可用。");
      const destination = folders.find((folder) => folder.folderId === folderId);
      if (destination?.external) {
        await writeExternal({ title: item.title, text: objectText(source) }, destination.external);
        await refreshFiles();
        return;
      }
      const object = await repository.copy(refOf(source));
      const target = { kind: "object" as const, ref: refOf(object), followLatest: true };
      if (folderId !== NOTES_ROOT && folderId !== "default/note") await notes.collect(target, folderId, false, true);
      setSelectedKey(notesTargetKey(target));
    }),
    async listTrash() {
      if (!active()) throw new Error("账号已切换。");
      const items: NotesItem[] = [];
      let cursor: string | undefined;
      do {
        const page = await repository.search("", cursor, undefined, "archived");
        for (const object of page.objects) {
          if (object.kind === "content.note") items.push(fromObject(object));
        }
        cursor = page.cursor;
      } while (cursor);
      if (!active()) throw new Error("账号已切换。");
      return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    setTrashed: (item, trashed, destination) =>
      perform(async () => {
        let object = item.object;
        if (item.target.kind === "external-file") {
          const { mountId, path } = item.target;
          if (latest.current.fileOperationAllowed?.(item.target) === false) throw new Error("请先保存或放弃已打开文件中的修改。");
          if (!files.setCanvasTrashed || !/\.(md|markdown)$/i.test(path) ||
            !(await files.listMounts()).some((mount) => mount.id === mountId && mount.kind === "directory"))
            throw new Error("请先连接文件所在目录并取得写入授权。");
          const snapshot = await files.readFile(mountId, path);
          if (!snapshot.version) throw new Error("文件已变化，请重新打开。");
          object = (await fromFile(snapshot)).object;
        }
        if (object?.kind !== "content.note") throw new Error("此条目由来源管理。");
        const current = await repository.resolveLatest(object.objectId);
        if (current.revision !== object.revision || current.lifecycle !== (trashed ? "active" : "archived"))
          throw new Error("笔记已变化，请刷新后重试。");
        const restore = !trashed ? await repository.planTrashFileRestore(current, destination) : undefined;
        const archivedFile = restore?.file;
        if (!trashed && archivedFile) {
          if (!files.setCanvasTrashed) throw new Error("请在拥有目录授权的桌面端恢复笔记。");
          await files.setCanvasTrashed(archivedFile, false, restore.restorePath);
          if (restore.restorePath && restore.restorePath !== archivedFile.path) {
            await repository.renameNoteFileProjection(archivedFile.mountId, archivedFile.path, restore.restorePath);
            await notes.renameFileReferences(archivedFile.mountId, archivedFile.path, restore.restorePath);
            await repository.setObjectFileBinding(current.objectId,
              { ...archivedFile, path: restore.restorePath, version: archivedFile.expectedVersion, objectRevision: current.revision });
          }
        }
        const externalTarget = item.target.kind === "external-file" ? item.target : undefined;
        const file = trashed && externalTarget ? await (async () => {
          const { mountId, path } = externalTarget;
          const binding = await repository.getObjectFileBinding(current.objectId);
          if (!binding?.version || binding.mountId !== mountId || binding.path !== path)
            throw new Error("文件已变化，请重新打开。");
          return { mountId, path, expectedVersion: binding.version, operation: `${current.objectId}/${current.revision}` };
        })() : undefined;
        await repository.setLifecycle(refOf(current), trashed ? "archived" : "active", file);
        if (file) {
          await files.setCanvasTrashed!(file, true);
          latest.current.externalFileRemoved?.(file);
          await refreshFiles();
        }
        setSelectedKey("");
      }),
    collect: (item, destination) => collect(item.target, destination),
    removeReference: (item) =>
      perform(async () => {
        if (!item.entryId)
          throw new Error("默认目录映射到原内容；请在来源页面管理。");
        await notes.removeReference(item.entryId);
        setSelectedKey("");
      }),
    openBoardMember(item, placementId) {
      if (item.object?.kind !== "workspace.board" || !item.boardMembers?.some(member => member.placementId === placementId)) return;
      latest.current.openObject({ ...refOf(item.object), selectorId: `placement:${placementId}` });
    },
    openSource(item) {
      const operation = ++externalOpenRequest.current;
      if (item.target.kind === "external-file") {
        const target = item.target;
        void perform(async () => {
          if (!latest.current.openExternalFile) throw new Error("无法打开此文件。");
          const file = await files.readFile(target.mountId, target.path);
          if (active() && operation === externalOpenRequest.current) await latest.current.openExternalFile(file);
        }).catch(() => undefined);
      } else if (item.paper && item.annotation)
        latest.current.openAnnotation(item.paper, item.annotation);
      else if (item.artifactId)
        latest.current.openArtifact?.(item.artifactId, item.nodeId);
      else if (
        item.object?.kind === "artifact.document" &&
        item.object.content.payload.legacyArtifactId &&
        latest.current.openArtifact
      )
        latest.current.openArtifact(
          item.object.content.payload.legacyArtifactId,
          item.target.kind === "object"
            ? item.target.ref.selectorId
            : undefined,
        );
      else if (item.object) latest.current.openObject(refOf(item.object));
    },
    drag(item, data) {
      data.setData(NOTES_REFERENCE_MIME, JSON.stringify(item.target));
      if (item.target.kind === "external-file")
        latest.current.dragExternalFile?.({ mountId: item.target.mountId, path: item.target.path }, data);
      else if (item.paper && item.annotation)
        latest.current.dragAnnotation?.(item.paper, item.annotation, data);
      else if (item.object)
        writeObjectTransfer(
          data,
          makeObjectTransfer([refOf(item.object)], item.text),
        );
      data.effectAllowed = "copy";
    },
    drop: (data, destination) =>
      perform(async () => {
        const droppedFiles = readNotesFileDrop(data);
        if (droppedFiles) {
          await importFiles(undefined, destination, droppedFiles);
          return;
        }
        const note = data.getData(NOTES_REFERENCE_MIME);
        if (note) {
          await collect(notesTargetSchema.parse(JSON.parse(note)), destination);
          return;
        }
        // Consume a trusted ticket while the drag payload is still readable. It
        // materializes the annotation without opening or placing it on a board.
        if (data.getData(PENDING_CAPTURE_MIME)) {
          if (!latest.current.receiveContextDrop)
            throw new Error("无法接收此内容，请重新拖动。");
          const captured = await latest.current.receiveContextDrop(data);
          if (!captured?.length)
            throw new Error("拖动内容已失效，请重新拖动。");
          for (const ref of captured.flatMap((item) => item.refs))
            await collect({ kind: "object", ref }, destination);
          return;
        }
        const transfer = readObjectTransfer(data);
        if (transfer)
          for (const ref of transfer.refs)
            await collect({ kind: "object", ref }, destination);
      }),
  };
  const createBoard = (title: string, destination: string) => perform(async () => {
    if (!notesAncestors(destination, folderIndex).some(folder => folder.folderId === "default/board"))
      throw new Error("请选择白板目录。");
    const board = await repository.create({
      kind: "workspace.board", title: validateNoteTitle(title, "白板名称"),
      content: { schema: "liteasy.board/v1", payload: { description: "" } },
    }, undefined, destination === "default/board" ? undefined : created =>
      notes.newHomeChanges({ kind: "object", ref: refOf(created), followLatest: true }, destination));
    if (!active()) throw new Error("账号已切换。");
    setFolderId(destination);
    setSelectedKey(notesTargetKey({ kind: "object", ref: refOf(board), followLatest: true }));
    return board;
  });
  return { model, port, refresh, createBoard, restore: (object: ObjectEnvelope, destination?: string) => model.setTrashed!(fromObject(object), false, destination) };
}

function validateNoteTitle(title: string, label = "笔记标题") {
  const value = title.trim();
  if (!value || value.length > 100 || /[\r\n]/.test(value)) {
    throw new Error(`请输入 1–100 个字符的单行${label}。`);
  }
  return value;
}
