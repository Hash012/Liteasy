import { useEffect, useMemo, useRef, useState } from "react";
import { createNoteFileService, validateNotePath, type CanvasTrashFile } from "../features/note-files/noteFileService";
import type { ObjectRepository } from "../features/objects/objectRepository";
import { objectText, type ObjectEnvelope } from "../features/objects/object.types";
import { readBoardViewSnapshot } from "../features/boards/boardViewSnapshot";
import type { BoardTrashActions } from "../features/boards/BoardTrashDialog";
import type { TrashEntry, WorkspaceTrashActions } from "../features/notes/WorkspaceTrashDialog";

export function useWorkspaceTrash(repository: ObjectRepository, boards: BoardTrashActions, notes: {
  restore(object: ObjectEnvelope, destination?: string): Promise<void>;
}): WorkspaceTrashActions & { open: boolean; setOpen(value: boolean): void } {
  const scope = repository.scopeId;
  const [open, setOpen] = useState(false);
  const operations = useRef(new Set<string>());
  async function withEntry<T>(id: string, operation: () => Promise<T>) {
    const key = `${scope}/${id}`;
    if (operations.current.has(key)) throw new Error("此条目正在处理，请稍后重试。");
    operations.current.add(key);
    try { return await operation(); }
    finally { operations.current.delete(key); }
  }
  const latest = useRef({ repository, boards, notes });
  latest.current = { repository, boards, notes };
  const files = useMemo(() => createNoteFileService(scope, () => latest.current.repository.scopeId), [scope]);

  async function finish(id: string) {
    const row = await repository.pendingTrashFile(id);
    if (!row) return;
    if (!files.purgeTrashFile) throw new Error("请在拥有文件授权的桌面端完成永久删除。");
    await files.purgeTrashFile((row.value as { file: CanvasTrashFile }).file);
    await repository.finishTrashFile(row);
  }
  const list: WorkspaceTrashActions["list"] = async () => {
    const current = latest.current;
    const items: ObjectEnvelope[] = [];
    let cursor: string | undefined;
    do {
      const page = await repository.search("", cursor, undefined, "archived");
      items.push(...page.objects.filter((object) => object.kind === "content.note" || object.kind === "workspace.board"));
      cursor = page.cursor;
    } while (cursor);
    const result: TrashEntry[] = [];
    for (const object of items) {
      if (latest.current.repository !== current.repository) throw new Error("账号已切换。");
      const dates = await repository.trashDates(object);
      const file = (await repository.boardTrashRecord(object.objectId))?.file;
      const mount = file ? (await files.listMounts().catch(() => [])).find((entry) => entry.id === file.mountId) : undefined;
      result.push({ id: object.objectId, title: object.title, kind: object.kind === "workspace.board" ? "board" as const : "note" as const,
        object, ...dates, ...(file && mount?.kind === "directory" && !mount.managed ? { originalPath: file.path } : {}) });
    }
    let pendingCursor = "";
    do {
      const page = await repository.listPendingTrashFiles(pendingCursor);
      for (const row of page) {
        const { title, file } = row.value as { title: string; file: CanvasTrashFile };
        result.push({ id: row.key.slice("trash-file-purge/".length), title,
          kind: /\.canvas$/i.test(file.path) ? "board" : "note", pending: true });
      }
      pendingCursor = page.length === 200 ? page.at(-1)!.key : "";
    } while (pendingCursor);
    return result;
  };

  const purge: WorkspaceTrashActions["purge"] = (entry) => withEntry(entry.id, async () => {
    if (entry.object) {
      const file = (await repository.boardTrashRecord(entry.id))?.file;
      if (file) {
        if (!files.readTrashFile) throw new Error("请在拥有文件授权的桌面端永久删除。");
        await files.readTrashFile(file);
      }
      await repository.purgeTrash(entry.object);
    }
    await finish(entry.id);
  });

  useEffect(() => {
    setOpen(false);
    let stopped = false, running = false;
    async function sweep() {
      if (stopped || running) return;
      running = true;
      try {
        const entries = await list();
        for (const entry of entries) {
          if (stopped) return;
          if (entry.pending || (entry.expiresAt && Date.parse(entry.expiresAt) <= Date.now())) {
            await purge(entry).catch(() => undefined);
          }
        }
      } catch {
        // Retry on focus or on the next interval.
      } finally {
        running = false;
      }
    }
    void sweep();
    const timer = window.setInterval(() => void sweep(), 60 * 60 * 1000);
    window.addEventListener("focus", sweep);
    return () => { stopped = true; window.clearInterval(timer); window.removeEventListener("focus", sweep); };
  }, [repository]);

  return { open, setOpen, list, purge,
    async preview(entry) {
      if (!entry.object) throw new Error("此条目正在清理。");
      const current = await repository.resolveLatest(entry.id);
      if (current.revision !== entry.object.revision || current.lifecycle !== "archived") throw new Error("此条目已变化，请刷新。");
      if (entry.kind === "board") return { board: await readBoardViewSnapshot(repository, current) };
      const file = (await repository.boardTrashRecord(entry.id))?.file;
      if (file && !files.readTrashFile) throw new Error("请在拥有文件授权的桌面端预览。");
      return { text: file ? await files.readTrashFile!(file) : objectText(current) };
    },
    restore: (entry, destination) => withEntry(entry.id, async () => {
      if (!entry.object) throw new Error("此条目正在清理。");
      if (destination) {
        if (!entry.originalPath) throw new Error("此条目需恢复到原位置。");
        validateNotePath(destination);
        if (destination.split(".").at(-1)?.toLowerCase() !== entry.originalPath.split(".").at(-1)?.toLowerCase())
          throw new Error("恢复位置必须保留原文件扩展名。");
        const record = await repository.boardTrashRecord(entry.id);
        if (record?.restorePath && record.restorePath !== destination && record.file) {
          if (!files.readTrashFile) throw new Error("当前环境不能确认回收副本。");
          await files.readTrashFile(record.file);
        }
      }
      if (entry.kind === "board") await latest.current.boards.restoreBoard(entry.object, destination);
      else await latest.current.notes.restore(entry.object, destination);
    }),
  };
}
