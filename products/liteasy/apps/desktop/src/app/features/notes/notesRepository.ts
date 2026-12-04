import { noteLabelKey, noteLabelEntries, type NoteLabel, type NoteLabelOverrides } from "./noteLabels";
import { z } from "zod";
import type { ObjectRepository } from "../objects/objectRepository";
import { objectRefSchema } from "../objects/object.types";
import type {
  ObjectStorage,
  StorageChange,
  StorageRow,
} from "../objects/objectStorage";
import {
  DEFAULT_NOTES_FOLDERS,
  NOTES_ROOT,
  notesTargetKey,
  type NotesFolder,
  type NotesReference,
  type NotesTarget,
} from "./notes.types";

export const notesTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("object"),
    ref: objectRefSchema,
    followLatest: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal("pdf-annotation"),
    paperId: z.string().min(1),
    annotationId: z.string().min(1),
  }),
  z.strictObject({
    kind: z.literal("artifact-annotation"),
    artifactId: z.string().min(1),
    annotationId: z.string().min(1),
  }),
  z.strictObject({
    kind: z.literal("external-file"),
    mountId: z.string().min(1),
    path: z.string().min(1),
  }),
]);
const folderSchema = z.strictObject({
  folderId: z.string().min(1),
  parentId: z.string().min(1),
  name: z.string().min(1),
});
const entrySchema = z.strictObject({
  entryId: z.string().min(1),
  folderId: z.string().min(1),
  target: notesTargetSchema,
  createdAt: z.iso.datetime(),
  home: z.boolean().optional(),
});
export function createNotesRepository(storage: ObjectStorage) {
  const change = (
    key: string,
    value: unknown,
    old?: StorageRow | null,
  ): StorageChange => ({
    key,
    expected: old?.version ?? null,
    row: { key, version: crypto.randomUUID(), value },
  });
  const rows = async (prefix: string) => {
    const result: StorageRow[] = [];
    let cursor = "";
    do {
      const batch = await storage.list(prefix, cursor, 1000);
      result.push(...batch);
      cursor = batch.length === 1000 ? batch.at(-1)!.key : "";
    } while (cursor);
    return result;
  };
  const listFolders = async (): Promise<NotesFolder[]> => [
    ...DEFAULT_NOTES_FOLDERS,
    ...(await rows("notes/folder/")).map((row) =>
      folderSchema.parse(row.value),
    ),
  ];
  const listReferences = async (): Promise<NotesReference[]> =>
    (await rows("notes/reference/")).map((row) => entrySchema.parse(row.value));
  const requireFolder = async (folderId: string) => {
    if (
      folderId === NOTES_ROOT ||
      (await listFolders()).some((folder) => folder.folderId === folderId)
    )
      return;
    throw new Error("目录已不存在，请刷新后重试。");
  };
  const protectFolder = async (folderId: string): Promise<StorageChange[]> => {
    if (
      folderId === NOTES_ROOT ||
      DEFAULT_NOTES_FOLDERS.some((folder) => folder.folderId === folderId)
    )
      return [];
    const key = `notes/folder/${folderId}`;
    const row = await storage.get(key);
    if (!row) throw new Error("目录已不存在，请刷新后重试。");
    return [change(key, row.value, row)];
  };
  function newReference(target: NotesTarget, folderId: string, home = false) {
    return {
      entryId: `notes/reference/${encodeURIComponent(folderId)}/${encodeURIComponent(notesTargetKey(target))}`,
      folderId,
      target,
      createdAt: new Date().toISOString(),
      ...(home ? { home: true } : {}),
    };
  }
  const nameKey = (parentId: string, name: string) =>
    `notes/folder-name/${encodeURIComponent(parentId)}/${encodeURIComponent(name)}`;
  const folderName = (rawName: string) => {
    const name = rawName.trim();
    if (
      !name ||
      name.length > 120 ||
      /[\\/\u0000-\u001f]/.test(name) ||
      name === "." ||
      name === ".."
    )
      throw new Error("请输入不含斜线的目录名（最多 120 字）。");
    return name;
  };
  return {
    listFolders,
    listReferences,
    async listLabels(): Promise<Map<string, NoteLabelOverrides>> {
      return new Map((await rows("notes/labels/")).map((row) => {
        const value = row.value as Record<string, unknown> | null;
        const labels = Object.fromEntries(noteLabelEntries.flatMap(([id]) =>
          typeof value?.[id] === "boolean" ? [[id, value[id]]] : [])) as NoteLabelOverrides;
        return [decodeURIComponent(row.key.slice("notes/labels/".length)), labels];
      }));
    },
    async setLabel(target: NotesTarget, label: NoteLabel, enabled: boolean) {
      notesTargetSchema.parse(target);
      if (!noteLabelEntries.some(([id]) => id === label)) throw new Error("未知笔记标签。");
      const key = `notes/labels/${encodeURIComponent(noteLabelKey(target))}`;
      const old = await storage.get(key);
      await storage.commit([change(key, { ...(old?.value as NoteLabelOverrides ?? {}), [label]: enabled }, old)]);
    },
    async importedObjectIds(): Promise<Set<string>> {
      return new Set((await rows("notes/imported/")).flatMap((row) => {
        const value = row.value as { objectId?: unknown } | null;
        return typeof value?.objectId === "string" ? [value.objectId] : [];
      }));
    },
    async createFolder(parentId: string, rawName: string) {
      await requireFolder(parentId);
      const name = folderName(rawName);
      if (
        (await listFolders()).some(
          (folder) => folder.parentId === parentId && folder.name === name,
        )
      )
        throw new Error("此位置已有同名目录。");
      const folder = { folderId: crypto.randomUUID(), parentId, name };
      const claim = nameKey(parentId, name);
      try {
        await storage.commit([
          change(`notes/folder/${folder.folderId}`, folder),
          change(claim, { folderId: folder.folderId }),
          ...(await protectFolder(parentId)),
        ]);
      } catch (error) {
        if (await storage.get(claim)) throw new Error("此位置已有同名目录。");
        throw error;
      }
      return folder;
    },
    async updateFolder(folderId: string, parentId: string, rawName: string) {
      const key = `notes/folder/${folderId}`;
      const old = await storage.get(key);
      if (!old) throw new Error("默认目录和连接目录不能在此移动或重命名。");
      const previous = folderSchema.parse(old.value);
      const name = folderName(rawName);
      if (parentId === previous.parentId && name === previous.name) return;
      const visited = new Set([folderId]);
      const guards: StorageChange[] = [];
      let ancestor = parentId;
      while (ancestor !== NOTES_ROOT) {
        if (visited.has(ancestor)) throw new Error("不能把目录移入自身或子目录。");
        visited.add(ancestor);
        const system = DEFAULT_NOTES_FOLDERS.find((item) => item.folderId === ancestor);
        if (system) {
          ancestor = system.parentId;
        } else {
          const row = await storage.get(`notes/folder/${ancestor}`);
          if (!row) throw new Error("目标目录已不存在，请刷新后重试。");
          guards.push(change(row.key, row.value, row));
          ancestor = folderSchema.parse(row.value).parentId;
        }
      }
      if ((await listFolders()).some((item) => item.parentId === parentId && item.name === name && item.folderId !== folderId))
        throw new Error("此位置已有同名目录。");
      const previousClaimKey = nameKey(previous.parentId, previous.name);
      const previousClaim = await storage.get(previousClaimKey);
      await storage.commit([
        change(key, { folderId, parentId, name }, old),
        change(nameKey(parentId, name), { folderId }),
        ...(previousClaim ? [{ key: previousClaimKey, expected: previousClaim.version, row: null }] : []),
        ...guards,
      ]);
    },
    async removeFolder(folderId: string) {
      const folder = (await listFolders()).find(
        (item) => item.folderId === folderId,
      );
      if (!folder || folder.system) throw new Error("默认目录不能删除。");
      const key = `notes/folder/${folderId}`;
      const old = await storage.get(key);
      if (
        (await listFolders()).some((item) => item.parentId === folderId) ||
        (await listReferences()).some((item) => item.folderId === folderId)
      )
        throw new Error("请先移除该目录中的引用和子目录。");
      const claimKey = nameKey(folder.parentId, folder.name);
      const claim = await storage.get(claimKey);
      if (old)
        await storage.commit([
          { key, expected: old.version, row: null },
          ...(claim
            ? [{ key: claimKey, expected: claim.version, row: null }]
            : []),
        ]);
    },
    async trashFolder(folderId: string, archive: ObjectRepository["archiveFolderNotes"], checkOpenNote: (ids: string[]) => void) {
      const folderRows = (await rows("notes/folder/")).map((row) => ({ row, folder: folderSchema.parse(row.value) }));
      const root = folderRows.find(({ folder }) => folder.folderId === folderId);
      if (!root) throw new Error("仅可删除 Liteasy 中创建的目录。");
      const children = new Map<string, typeof folderRows>();
      for (const entry of folderRows) {
        const siblings = children.get(entry.folder.parentId) ?? [];
        siblings.push(entry);
        children.set(entry.folder.parentId, siblings);
      }
      const subtree = [root];
      const ids = new Set([folderId]);
      for (const { folder } of subtree) {
        for (const entry of children.get(folder.folderId) ?? []) {
          if (ids.has(entry.folder.folderId)) continue;
          ids.add(entry.folder.folderId);
          subtree.push(entry);
        }
      }

      const changes: StorageChange[] = [];
      const notes = new Set<string>();
      for (const row of await rows("notes/reference/")) {
        const entry = entrySchema.parse(row.value);
        if (!ids.has(entry.folderId)) continue;
        if (entry.home && entry.target.kind === "object") notes.add(entry.target.ref.objectId);
        changes.push({ key: row.key, expected: row.version, row: null });
      }
      for (const { row, folder } of subtree) {
        changes.push({ key: row.key, expected: row.version, row: null });
        const claim = await storage.get(nameKey(folder.parentId, folder.name));
        if (claim && (claim.value as { folderId: string }).folderId === folder.folderId)
          changes.push({ key: claim.key, expected: claim.version, row: null });
      }
      const archivedIds = await archive([...notes], changes, checkOpenNote);
      return { archivedIds, folderIds: ids, parentId: root.folder.parentId };
    },
    async newHomeChanges(target: NotesTarget, folderId: string) {
      const entry = newReference(target, folderId, true);
      return [change(entry.entryId, entry), ...(await protectFolder(folderId))];
    },
    async collect(target: NotesTarget, folderId: string, imported = false, home = false) {
      notesTargetSchema.parse(target);
      await requireFolder(folderId);
      const entry = newReference(target, folderId, home);
      const key = entry.entryId;
      const old = await storage.get(key);
      if (old) return entrySchema.parse(old.value);
      try {
        await storage.commit([
          change(key, entry),
          ...(imported && target.kind === "object" ? [change(`notes/imported/${encodeURIComponent(target.ref.objectId)}`, { objectId: target.ref.objectId })] : []),
          ...(await protectFolder(folderId)),
        ]);
      } catch (error) {
        // Two concurrent drops of the same reference are one directory entry.
        const raced = await storage.get(key);
        if (raced) return entrySchema.parse(raced.value);
        throw error;
      }
      return entry;
    },
    async renameFileReferences(mountId: string, path: string, next: string) {
      const from = { kind: "external-file" as const, mountId, path };
      const to = { ...from, path: next };
      const changes: StorageChange[] = [];
      for (const row of await rows("notes/reference/")) {
        const entry = entrySchema.parse(row.value);
        if (notesTargetKey(entry.target) !== notesTargetKey(from)) continue;
        const key = `notes/reference/${encodeURIComponent(entry.folderId)}/${encodeURIComponent(notesTargetKey(to))}`;
        if (!await storage.get(key)) changes.push(change(key, { ...entry, entryId: key, target: to }));
        changes.push({ key: row.key, expected: row.version, row: null });
      }
      const label = (target: NotesTarget) => `notes/labels/${encodeURIComponent(noteLabelKey(target))}`;
      const previous = await storage.get(label(from));
      if (previous) {
        const existing = await storage.get(label(to));
        if (!existing) changes.push(change(label(to), previous.value));
        changes.push({ key: previous.key, expected: previous.version, row: null });
      }
      if (changes.length) await storage.commit(changes);
    },
    async removeReference(entryId: string) {
      if (!entryId.startsWith("notes/reference/"))
        throw new Error("引用标识无效。");
      const old = await storage.get(entryId);
      if (old)
        await storage.commit([
          { key: entryId, expected: old.version, row: null },
        ]);
    },
  };
}
