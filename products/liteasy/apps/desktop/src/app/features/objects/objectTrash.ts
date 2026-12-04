import type { CanvasTrashFile } from "../note-files/noteFileService";
import { ObjectStoreError } from "./object.types";
import { RETENTION_GENERATION, type ObjectStorage, type StorageChange, type StorageRow } from "./objectStorage";

export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const trashKey = (id: string) => `board-trash/${id}`;

async function* rows(storage: ObjectStorage, prefix: string) {
  let cursor = "";
  for (;;) {
    const page = await storage.list(prefix, cursor, 200);
    yield* page;
    if (page.length < 200) return;
    cursor = page.at(-1)!.key;
  }
}

function pointsTo(value: unknown, id: string, file?: CanvasTrashFile): boolean {
  if (typeof value === "string") {
    return value.includes(`liteasy://objects/${id}`) ||
      value.includes(`/objects/${encodeURIComponent(id)}`) ||
      Boolean(file && value.includes(`liteasy://files/${encodeURIComponent(file.mountId)}/${file.path.split("/").map(encodeURIComponent).join("/")}`));
  }
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return record.objectId === id ||
    Boolean(file && record.mountId === file.mountId && record.path === file.path) ||
    Object.values(record).some((item) => pointsTo(item, id, file));
}

export async function purgeObjectTrash(storage: ObjectStorage, id: string, revision: string) {
  const generation = (await storage.get(RETENTION_GENERATION))?.version ?? null;
  const head = await storage.get(`head/${id}`);
  const object = head?.value as { revision?: string; lifecycle?: string; title?: string } | undefined;
  if (!head || object?.revision !== revision || object.lifecycle !== "archived")
    throw new ObjectStoreError("revision_conflict", "回收站条目已变化，请刷新后重试。");

  const trash = await storage.get(trashKey(id));
  const file = (trash?.value as { file?: CanvasTrashFile } | undefined)?.file;
  const owned = new Map<string, StorageRow>();
  const exact = new Set([`head/${id}`, `title/${id}`, trashKey(id), `board-file/${id}`, `object-file/${id}`,
    `source-lineage/${id}`, `board-layout-history/${id}`, `notes/imported/${id}`]);
  const prefixes = ["revision", "visual-block", "placement", "edge", "block-presentation", "note-version-name",
    "relation/member_of", "relation/board-link"].map((prefix) => `${prefix}/${id}/`);
  const scans = ["head/", "title/", "revision/", "visual-block/", "placement/", "edge/", "block-presentation/",
    "note-version-name/", "relation/", "notes/", "paper-project/", "snapshot/", "board-layout-history/",
    "object-file/", "board-file/", "source-lineage/", "board-trash/", "legacy/", "operation/"];

  for (const prefix of scans) {
    for await (const row of rows(storage, prefix)) {
      const target = row.value as { ref?: { objectId?: string }; kind?: string; assetId?: string; title?: string } | null;
      const ownProjectEntry = row.key.startsWith("paper-project/asset/") && target?.assetId === `object:${id}` &&
        target.ref?.objectId === id && (target.kind === "note" || target.kind === "board");
      const ownLabel = row.key.startsWith(`notes/labels/${encodeURIComponent(`object:${id}:`)}`);
      const ownHome = row.key.startsWith("notes/reference/") &&
        (row.value as { home?: boolean; target?: { ref?: { objectId?: string } } } | null)?.home &&
        (row.value as { target?: { ref?: { objectId?: string } } }).target?.ref?.objectId === id;
      const ownLegacy = row.key.startsWith("legacy/") && (row.value as { objectId?: string } | null)?.objectId === id;
      const ownOperation = row.key.startsWith("operation/") &&
        (() => {
          const result = (row.value as { result?: { objectId: string }[] } | null)?.result;
          return Boolean(result?.length && result.every((ref) => ref.objectId === id));
        })();
      const ownRelation = row.key.startsWith(`relation/derived_from/${id}/`);
      if (exact.has(row.key) || prefixes.some((prefix) => row.key.startsWith(prefix)) || ownProjectEntry || ownLabel || ownHome || ownLegacy || ownOperation || ownRelation) {
        owned.set(row.key, row);
      } else if (!row.key.startsWith("operation/") && pointsTo(row.value, id, file)) {
        throw new ObjectStoreError("capability_denied", `仍有内容引用此条目（${target?.title || row.key}）。请解除引用后重试。`);
      }
    }
  }
  const changes: StorageChange[] = [...owned.values()].map((row) => ({ key: row.key, expected: row.version, row: null }));
  if (file) {
    const key = `trash-file-purge/${id}`;
    changes.push({ key, expected: null, row: { key, version: crypto.randomUUID(), value: { title: object.title, file } } });
  }
  await storage.commit(changes, { objectId: id, generation });
}
