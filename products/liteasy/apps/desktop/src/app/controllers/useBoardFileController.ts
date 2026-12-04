import { boardFileDisplayName, boardFileFailure } from "../features/boards/boardFilePresentation";
import { useEffect, useMemo, useRef, useState } from "react";
import { createNoteFileService, subscribeNoteFiles } from "../features/note-files/noteFileService";
import type { ObjectRepository } from "../features/objects/objectRepository";
import {
  refOf,
  type ObjectEnvelope,
  type ObjectRef,
} from "../features/objects/object.types";
import {
  parseCanvasFile,
  prepareCanvasImport,
  serializeCanvasFile,
  canvasExtension,
  type BoardFileBinding,
  type BoardFileSnapshot,
} from "../features/boards/boardFileFormat";

class BoardSnapshotChanged extends Error {}

export function useBoardFileController(input: {
  repository: ObjectRepository;
  board?: ObjectEnvelope;
  active(): boolean;
  select(board: ObjectEnvelope): Promise<void>;
  setStatus(message: string): void;
  close?(boardId: string): void;
  restored?(board: ObjectEnvelope): void;
}) {
  const latest = useRef(input);
  latest.current = input;
  const service = useMemo(
    () =>
      createNoteFileService(
        input.repository.scopeId,
        () => latest.current.repository.scopeId,
      ),
    [input.repository],
  );
  const [binding, setBinding] = useState<BoardFileBinding>();
  const [loadedBoardId, setLoadedBoardId] = useState("");
  const [fileBusy, setFileBusy] = useState(false);
  const [fileError, setFileError] = useState<{ summary: string; details: string }>();
  async function locationKind(file: Pick<BoardFileSnapshot, "mountId">): Promise<NonNullable<BoardFileBinding["locationKind"]>> {
    const mount = (await service.listMounts()).find((item) => item.id === file.mountId);
    return mount ? mount.managed ? "managed" : "external" : "unresolved";
  }
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const changingBoard = useRef(new Set<string>());
  useEffect(() => {
    queue.current = Promise.resolve();
    setFileBusy(false);
  }, [input.repository]);
  useEffect(() => { setFileError(undefined); }, [input.repository, input.board?.objectId]);
  const report = (error: unknown) => {
    if (input.active()) {
      const failure = boardFileFailure(error);
      setFileError(failure);
      input.setStatus(failure.summary);
    }
  };
  useEffect(() => {
    let alive = true;
    setBinding(undefined);
    setLoadedBoardId("");
    if (input.board)
      void input.repository
        .getBoardFileBinding<BoardFileBinding>(input.board.objectId)
        .then(async (value) => {
          const resolved = value ? { ...value, locationKind: await locationKind(value) } : undefined;
          if (alive) { setBinding(resolved); setLoadedBoardId(input.board!.objectId); }
        })
        .catch(report);
    return () => {
      alive = false;
    };
  }, [input.repository, input.board?.objectId]);

  async function serializeBoardFile(
    ref: ObjectRef,
    target?: BoardFileSnapshot,
  ) {
    const board = await input.repository.get(ref);
    if (board.kind !== "workspace.board")
      throw new Error("请选择一个白板文件。");
    const head = await input.repository.resolveLatest(board.objectId);
    if (head.revision !== ref.revision)
      throw new BoardSnapshotChanged("白板已变化，请重新选择后导出。");
    const current =
      await input.repository.getBoardFileBinding<BoardFileBinding>(
        board.objectId,
      );
    const [placements, edges] = await Promise.all([
      input.repository.listPlacements(board.objectId),
      input.repository.listEdges(board.objectId),
    ]);
    const text = await serializeCanvasFile({
      board,
      placements,
      edges,
      repository: input.repository,
      binding: current,
      destinationMountId: target?.mountId,
    });
    if (
      (await input.repository.resolveLatest(board.objectId)).revision !==
      ref.revision
    )
      throw new BoardSnapshotChanged("白板在导出时发生变化，请重试。");
    return text;
  }
  async function resolveBoardFile(file: BoardFileSnapshot): Promise<ObjectRef> {
    const document = parseCanvasFile(file.text);
    const origin = await locationKind(file);
    // Reopening an unchanged file selects its existing board, including local
    // edits pending a failed save. External conflicts require explicit save-as.
    let cursor: string | undefined;
    let replaceRef: ObjectRef | undefined;
    let existingTitle: string | undefined;
    do {
      const page = await input.repository.search("", cursor);
      for (const object of page.objects.filter(
        (item) => item.kind === "workspace.board",
      )) {
        const saved =
          await input.repository.getBoardFileBinding<BoardFileBinding>(
            object.objectId,
          );
        if (saved?.mountId !== file.mountId || saved.path !== file.path)
          continue;
        if (saved.version === file.version) return refOf(object);
        if (saved.savedRevision !== object.revision)
          throw new Error(
            "白板和外部文件都有修改。请先将当前白板另存为文件，再打开外部版本。",
          );
        replaceRef = refOf(object);
        existingTitle = object.title;
      }
      cursor = page.cursor;
    } while (cursor);
    const prepared = await prepareCanvasImport({
      document,
      repository: input.repository,
      file,
      readFile: (mountId, path) => service.readFile(mountId, path),
    });
    const board = await input.repository.importBoardFile({
      ...prepared,
      replaceRef,
      title: origin === "external" ? file.name.replace(/\.canvas$/i, "")
        : existingTitle ?? (typeof canvasExtension(document.liteasy).title === "string" && String(canvasExtension(document.liteasy).title).trim()
          ? String(canvasExtension(document.liteasy).title) : "白板（名称待恢复）"),
      operationId: crypto.randomUUID(),
    });
    // Mark imported references in the preserved document so editing one in
    // Liteasy can become a text card without rewriting its source file.
    const placements = await input.repository.listPlacements(board.objectId);
    document.nodes = document.nodes.map((node) => ({
      ...node,
      liteasy: { ...canvasExtension(node.liteasy), ref: placements.find((item) => item.placementId === node.id)?.ref },
    }));
    const next: BoardFileBinding = {
      locationKind: origin,
      mountId: file.mountId,
      path: file.path,
      name: file.name,
      version: file.version,
      savedRevision: board.revision,
      document,
    };
    await input.repository.setBoardFileBinding(board.objectId, next);
    if (!input.active()) throw new Error("账号已切换。");
    return refOf(board);
  }
  async function openBoardFile(file: BoardFileSnapshot) {
    const ref = await resolveBoardFile(file);
    const board = await input.repository.get(ref);
    if (!input.active()) return;
    await input.select(board);
    const saved = await input.repository.getBoardFileBinding<BoardFileBinding>(board.objectId);
    const resolved = saved ? { ...saved, locationKind: await locationKind(file) } : undefined;
    if (!input.active()) return;
    setBinding(resolved);
    setFileError(undefined);
    input.setStatus(`已打开 ${boardFileDisplayName(board, resolved)}`);
  }
  async function chooseBoardFile() {
    setFileBusy(true);
    try {
      const file = await service.chooseFile({
        mode: "open",
        extension: "canvas",
      });
      if (file) await openBoardFile(file);
    } catch (error) {
      report(error);
    } finally {
      if (input.active()) setFileBusy(false);
    }
  }
  async function saveBoardFile(choose = false, allowTrashSave = false) {
    const object = latest.current.board;
    if (!object) throw new Error("请先创建白板。");
    if (!allowTrashSave && changingBoard.current.has(object.objectId)) return;
    setFileBusy(true);
    const operation = queue.current
      .catch(() => undefined)
      .then(async () => {
        const current =
          await input.repository.getBoardFileBinding<BoardFileBinding>(
            object.objectId,
          );
        const target =
          choose || (!current && !service.managedCanvas)
            ? await service.chooseFile({
                mode: "save",
                extension: "canvas",
                suggestedName: `${object.title.replace(/\.canvas$/i, "")}.canvas`,
              })
            : current ?? await service.managedCanvas!(object.objectId);
        if (!target || !input.active()) return;
        if (!current && !choose && service.managedCanvas && target.version !== null) {
          throw new Error("已有同名白板文件尚未关联，请通过打开白板恢复，或另存为新文件；原文件未覆盖。");
        }
        const board = await input.repository.resolveLatest(object.objectId);
        if (board.lifecycle !== "active") return;
        const text = await serializeBoardFile(refOf(board), {
          ...target,
          text: "",
        });
        const saved = await service.writeFile({
          mountId: target.mountId,
          path: target.path,
          text,
          expectedVersion: target.version,
        });
        const origin = !current && !choose && service.managedCanvas ? "managed" : await locationKind(saved);
        const next: BoardFileBinding = {
          locationKind: origin,
          mountId: saved.mountId,
          path: saved.path,
          name: saved.name,
          version: saved.version,
          savedRevision: board.revision,
          document: parseCanvasFile(text),
        };
        await input.repository.setBoardFileBinding(board.objectId, next);
        if (
          input.active() &&
          latest.current.board?.objectId === board.objectId
        ) {
          setBinding(next);
          setFileError(undefined);
          input.setStatus(`已保存 ${boardFileDisplayName(board, next)}`);
        }
      });
    queue.current = operation;
    try {
      await operation;
    } catch (error) {
      if (error instanceof BoardSnapshotChanged) throw error;
      report(error);
      throw new Error(boardFileFailure(error).summary, { cause: error });
    } finally {
      if (input.active()) setFileBusy(false);
    }
  }
  async function describeBoardTrash(object: ObjectEnvelope) {
    const board = await input.repository.resolveLatest(object.objectId);
    if (board.kind !== "workspace.board" || board.lifecycle !== "active") throw new Error("白板已移除，请刷新。");
    const file = await input.repository.getBoardFileBinding<BoardFileBinding>(board.objectId);
    const mount = file ? (await service.listMounts()).find((item) => item.id === file.mountId) : undefined;
    const external = Boolean(file && !mount?.managed);
    const canDeleteFile = Boolean(file && mount?.kind === "directory" && service.setCanvasTrashed);
    return {
      board, external, canDeleteFile,
      path: mount?.kind === "directory" && file ? `${mount.location}/${file.path}` : mount?.location ?? file?.path,
      dirty: Boolean(file && file.savedRevision !== board.revision),
      canSave: latest.current.board?.objectId === board.objectId,
    };
  }
  async function trashBoard(object: ObjectEnvelope, deleteFile: boolean, save: boolean) {
    if (changingBoard.current.has(object.objectId)) throw new Error("白板正在移入回收站。");
    changingBoard.current.add(object.objectId);
    try {
      await queue.current.catch(() => undefined);
      const status = await describeBoardTrash(object);
      if (status.board.revision !== object.revision) throw new Error("白板已变化，请重新确认。");
      if (save) {
        if (!status.canSave) throw new Error("请先打开此白板再保存。");
        await saveBoardFile(false, true);
      }
      const binding = await input.repository.getBoardFileBinding<BoardFileBinding>(object.objectId);
      const removeFile = !!binding && (!status.external || deleteFile);
      if (removeFile && (!status.canDeleteFile || !binding.version))
        throw new Error("只有已授权目录内的 Canvas 文件可移入回收站。");
      const file = removeFile ? {
        mountId: binding.mountId, path: binding.path,
        operation: `${object.objectId}/${object.revision}`, expectedVersion: binding.version!,
      } : undefined;
      if (file) {
        const snapshot = await service.readFile(file.mountId, file.path);
        if (snapshot.version !== file.expectedVersion) throw new Error("Canvas 文件已在其他应用中修改，请重新打开。");
      }
      await input.repository.setBoardTrashed(refOf(object), true, file);
      input.close?.(object.objectId);
      if (file) {
        try {
          await service.setCanvasTrashed!(file, true);
        } catch (error) {
          throw new Error(`白板已进入回收站。Canvas 文件操作失败，可在回收站恢复白板。 ${String(error)}`);
        }
      }
      if (input.active()) input.setStatus("白板已移入回收站。");
    } finally {
      changingBoard.current.delete(object.objectId);
    }
  }
  async function restoreBoard(object: ObjectEnvelope, destination?: string) {
    if (changingBoard.current.has(object.objectId)) throw new Error("白板正在更新，请稍后重试。");
    changingBoard.current.add(object.objectId);
    try {
      const board = await input.repository.resolveLatest(object.objectId);
      if (board.revision !== object.revision || board.lifecycle !== "archived") throw new Error("白板已变化，请刷新。");
      const record = await input.repository.planTrashFileRestore(board, destination);
      const file = record?.file;
      if (file) {
        if (!service.setCanvasTrashed) throw new Error("请在拥有该目录授权的桌面端恢复白板。");
        if (record.restorePath) await service.setCanvasTrashed(file, false, record.restorePath);
        else await service.setCanvasTrashed(file, false);
      }
      await input.repository.setBoardTrashed(refOf(board), false);
      if (input.active()) input.restored?.(await input.repository.resolveLatest(board.objectId));
    } finally {
      changingBoard.current.delete(object.objectId);
    }
  }
  const saveRef = useRef(saveBoardFile);
  saveRef.current = saveBoardFile;
  useEffect(() => {
    if (!input.board || binding?.savedRevision === input.board.revision) return;
    if (!binding && (!service.managedCanvas || loadedBoardId !== input.board.objectId)) return;
    let alive = true;
    let timer: number;
    const schedule = () => {
      timer = window.setTimeout(() => void saveRef.current().catch((error) => {
        if (!alive) return;
        // Editing while a snapshot is being serialized is normal. Retry after
        // the next quiet interval; file CAS conflicts still require user action.
        if (error instanceof BoardSnapshotChanged) schedule();
        else report(error);
      }), 500);
    };
    schedule();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [input.repository, input.board?.objectId, input.board?.revision, binding, service, loadedBoardId]);
  const syncRef = useRef(async () => {});
  syncRef.current = async () => {
    if (!binding || !input.board || !input.active()) return;
    await queue.current.catch(() => undefined);
    const boardId = input.board.objectId;
    if (changingBoard.current.has(boardId)) return;
    if ((await input.repository.resolveLatest(boardId)).lifecycle !== "active") return;
    const saved = await input.repository.getBoardFileBinding<BoardFileBinding>(boardId);
    if (!saved) return;
    const file = await service.readFile(saved.mountId, saved.path);
    if (!file || file.version === saved.version || !input.active() || latest.current.board?.objectId !== boardId ||
      changingBoard.current.has(boardId)) return;
    const ref = await resolveBoardFile(file);
    if (input.active() && latest.current.board?.objectId === boardId) {
      const updated = await input.repository.get(ref);
      await input.select(updated);
      const next = await input.repository.getBoardFileBinding<BoardFileBinding>(boardId);
      setBinding(next);
      setFileError(undefined);
      input.setStatus(`已更新 ${boardFileDisplayName(updated, next)}`);
    }
  };
  useEffect(() => {
    if (!binding) return;
    let running = false;
    const sync = () => {
      if (running) return;
      running = true;
      void syncRef.current().catch(report).finally(() => { running = false; });
    };
    sync();
    window.addEventListener("focus", sync);
    const unsubscribe = subscribeNoteFiles(input.repository.scopeId, (change) => {
      if (change.kind === "file" && change.entry.mountId === binding.mountId && change.entry.path === binding.path) sync();
    });
    return () => { window.removeEventListener("focus", sync); unsubscribe(); };
  }, [input.repository, input.board?.objectId, binding?.mountId, binding?.path]);
  return {
    describeBoardTrash,
    trashBoard,
    restoreBoard,
    boardFile: binding,
    fileError,
    fileBusy,
    openBoardFile,
    resolveBoardFile,
    chooseBoardFile,
    saveBoardFile,
    serializeBoardFile,
  };
}
