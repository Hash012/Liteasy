import "fake-indexeddb/auto";
import { expect, test, vi } from "vitest";
import { createObjectRepository } from "../app/features/objects/objectRepository";
import { createObjectStorage, RETENTION_GENERATION } from "../app/features/objects/objectStorage";
import { createNotesRepository } from "../app/features/notes/notesRepository";
import { refOf } from "../app/features/objects/object.types";

function fixture() {
  const scope = crypto.randomUUID();
  const storage = createObjectStorage(scope, () => scope);
  const repository = createObjectRepository(storage, scope);
  const createNote = () => repository.create({ kind: "content.note", title: "Note", content: {
    schema: "liteasy.note/v1", payload: { text: "original", origin: "user" },
  } });
  return { storage, repository, createNote };
}

test("retention starts at archive time and permanent deletion removes all saved versions", async () => {
  const { repository, storage, createNote } = fixture();
  const note = await createNote();
  const edited = await repository.editNote(refOf(note), "latest");
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-04T00:00:00Z"));
  try {
    const archived = await repository.setLifecycle(refOf(edited), "archived");
    expect(await repository.trashDates(archived)).toEqual({
      deletedAt: "2026-12-04T00:00:00.000Z", expiresAt: "2027-01-03T00:00:00.000Z",
    });
    await repository.purgeTrash(archived);
    expect(await storage.list(`revision/${note.objectId}/`)).toEqual([]);
    expect(await storage.get(`head/${note.objectId}`)).toBeNull();
    expect(await repository.boardTrashRecord(note.objectId)).toBeUndefined();
  } finally { clock.mockRestore(); }
});

test("existing directory references and concurrent commits prevent permanent deletion", async () => {
  const { storage, repository, createNote } = fixture();
  const notes = createNotesRepository(storage);
  const note = await createNote();
  const reference = await notes.collect({ kind: "object", ref: refOf(note), followLatest: true }, "default/paper");
  const archived = await repository.setLifecycle(refOf(note), "archived");
  await expect(repository.purgeTrash(archived)).rejects.toThrow("仍有内容引用");
  expect(await repository.get(refOf(note))).toEqual(note);
  await notes.removeReference(reference.entryId);
  const generation = (await storage.get(RETENTION_GENERATION))!.version;
  await storage.commit([{ key: "test/concurrent", expected: null, row: { key: "test/concurrent", version: "v1", value: true } }]);
  await expect(storage.commit([], { objectId: archived.objectId, generation })).rejects.toThrow();
  await repository.purgeTrash(archived);
  expect(await storage.list(`revision/${note.objectId}/`)).toEqual([]);
});

test("deleting a folder archives its owned notes and removes nested references atomically", async () => {
  const { repository, storage, createNote } = fixture();
  const notes = createNotesRepository(storage);
  const folder = await notes.createFolder("root", "Research");
  const child = await notes.createFolder(folder.folderId, "Drafts");
  const owned = await createNote();
  const referenceOnly = await createNote();
  await notes.collect({ kind: "object", ref: refOf(owned), followLatest: true }, child.folderId, false, true);
  await notes.collect({ kind: "object", ref: refOf(referenceOnly), followLatest: true }, folder.folderId);
  await expect(notes.trashFolder(folder.folderId, repository.archiveFolderNotes, () => {
    throw new Error("Unsaved");
  })).rejects.toThrow("Unsaved");
  expect(await notes.listReferences()).toHaveLength(2);
  expect((await repository.resolveLatest(owned.objectId)).lifecycle).toBe("active");

  const removed = await notes.trashFolder(folder.folderId, repository.archiveFolderNotes, () => {});
  expect(removed.archivedIds).toEqual([owned.objectId]);
  expect(await notes.listReferences()).toEqual([]);
  expect((await notes.listFolders()).some(({ folderId }) => removed.folderIds.has(folderId))).toBe(false);
  const archived = await repository.resolveLatest(owned.objectId);
  expect(archived.lifecycle).toBe("archived");
  const { deletedAt, expiresAt } = await repository.trashDates(archived);
  expect(Date.parse(expiresAt) - Date.parse(deletedAt)).toBe(30 * 24 * 60 * 60 * 1000);
  expect((await repository.resolveLatest(referenceOnly.objectId)).lifecycle).toBe("active");
  await repository.setLifecycle(refOf(archived), "active");
  expect((await repository.resolveLatest(owned.objectId)).lifecycle).toBe("active");
});
