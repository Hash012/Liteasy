import "fake-indexeddb/auto";
import { webcrypto } from "node:crypto";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { createObjectStorage } from "../app/features/objects/objectStorage";
import { createObjectRepository } from "../app/features/objects/objectRepository";
import { createPaperProjectRepository } from "../app/features/paper-projects/paperProjectRepository";
import { usePaperAttachmentController } from "../app/controllers/usePaperAttachmentController";
import { objectText, refOf } from "../app/features/objects/object.types";
import { createAgentAssetNavigator } from "../app/controllers/agent/createAgentAssetNavigator";
import { liteasyPath } from "../app/features/resource-filesystem/liteasyPath";
import { createNoteFileService } from "../app/features/note-files/noteFileService";
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
test("external MCP edits refresh clean open notes but retain unsaved editor drafts", async () => {
  const scope = crypto.randomUUID(), storage = createObjectStorage(scope, () => scope);
  const repository = createObjectRepository(storage, scope), projects = createPaperProjectRepository(storage, scope);
  const { result } = renderHook(() => usePaperAttachmentController({ repository, projects, openEditor: vi.fn(), openBoard: vi.fn() }));
  await act(() => result.current.create({ id: "paper", title: "Paper" }, "note", "CicN"));
  let saved = result.current.session!.object;
  await act(async () => { saved = await repository.editNote(refOf(saved), "Saved from Codex"); });
  await waitFor(() => expect(result.current.session!.draft).toBe("Saved from Codex"));
  act(() => result.current.setDraft("Unsaved user thoughts"));
  await act(async () => { saved = await repository.editNote(refOf(saved), "Another Codex edit"); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });
  expect(result.current.session!.draft).toBe("Unsaved user thoughts");
  await act(() => result.current.save());
  expect(result.current.error).toContain("草稿仍保留");
  expect(objectText(await repository.resolveLatest(saved.objectId))).toBe("Another Codex edit");
});
test("attachment editor saves Markdown revisions and preserves the draft when another editor changes the note", async () => {
  const scope = crypto.randomUUID(), storage = createObjectStorage(scope, () => scope);
  const repository = createObjectRepository(storage, scope), projects = createPaperProjectRepository(storage, scope);
  const openEditor = vi.fn(), openBoard = vi.fn();
  const { result } = renderHook(() => usePaperAttachmentController({ repository, projects, openEditor, openBoard }));
  const paper = { id: "p", title: "Paper" };
  await act(async () => { await result.current.create(paper, "note", "实验笔记"); });
  expect(openEditor).toHaveBeenCalledOnce();
  act(() => result.current.setDraft("# 实验\n\n$$x^2$$"));
  await act(async () => { await result.current.save(); });
  const project = await projects.ensurePaperProject({ paperId: paper.id, title: paper.title });
  const asset = (await projects.listAssets(project.projectId))[0];
  expect(objectText(await repository.get(asset.ref!))).toContain("$$x^2$$");
  const original = result.current.session!.object;
  await repository.editNote(refOf(original), "另一个编辑器的内容");
  act(() => result.current.setDraft("当前窗口未保存的想法"));
  await act(async () => { await result.current.save(); });
  expect(result.current.error).toContain("草稿仍保留");
  expect(result.current.session!.draft).toBe("当前窗口未保存的想法");
  expect(objectText(await repository.resolveLatest(original.objectId))).toBe("另一个编辑器的内容");
  await act(async () => { await result.current.create(paper, "board", "实验画布"); });
  expect(openBoard).toHaveBeenCalledWith(expect.objectContaining({ kind: "workspace.board", title: "实验画布" }));
  expect(await projects.listAssets(project.projectId)).toHaveLength(2);
});

test("opening an Agent write receipt refreshes a clean paper note and preserves a local unsaved draft", async () => {
  const scope = crypto.randomUUID(), storage = createObjectStorage(scope, () => scope);
  const repository = createObjectRepository(storage, scope), projects = createPaperProjectRepository(storage, scope);
  const { result } = renderHook(() => usePaperAttachmentController({ repository, projects, openEditor: vi.fn(), openBoard: vi.fn() }));
  const paper = { id: "cicada", title: "Cicada" };
  await act(async () => { await result.current.create(paper, "note", "CicN"); });
  const original = result.current.session!.object;
  const saved = await repository.editNote(refOf(original), "# CicN\n\n已保存的论文要义");
  const navigate = createAgentAssetNavigator({ repository, projects, files: createNoteFileService(scope, () => scope),
    active: () => true, getPapers: () => [paper], openAttachment: (...args) => result.current.open(...args),
    openObject: vi.fn(), openFile: vi.fn(), openPaper: vi.fn(), openArtifact: vi.fn() });
  const path = liteasyPath(scope, { kind: "object", ref: refOf(saved), followLatest: true });
  await act(async () => { await navigate(path); });
  expect(result.current.session!.draft).toContain("已保存的论文要义");
  act(() => result.current.setDraft("我尚未保存的补充"));
  await repository.editNote(refOf(saved), "另一次已保存的更新");
  await act(async () => { await navigate(path); });
  expect(result.current.session!.draft).toBe("我尚未保存的补充");
  await expect(navigate(path.replace(`scope=${scope}`, "scope=another-user"))).rejects.toThrow("账户");
});

test("explicit save writes a new revision while preserving edits made during the write", async () => {
  const scope = crypto.randomUUID(), storage = createObjectStorage(scope, () => scope);
  const repository = createObjectRepository(storage, scope), projects = createPaperProjectRepository(storage, scope);
  const { result, unmount } = renderHook(() => usePaperAttachmentController({ repository, projects, openEditor: vi.fn(), openBoard: vi.fn() }));
  await act(() => result.current.create({ id: "p", title: "Paper" }, "note", "Auto"));
  const originalWrite = repository.editNote;
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const write = vi.spyOn(repository, "editNote").mockImplementationOnce(async (...args) => { await blocked; return originalWrite(...args); });
  act(() => result.current.setDraft("first edit"));
  let save!: Promise<void>;
  act(() => { save = result.current.save(); });
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1), { timeout: 2500 });
  act(() => result.current.setDraft("second edit"));
  await act(async () => { release(); await save; });
  await waitFor(() => expect(result.current.session?.saved).toBe("first edit"));
  expect(result.current.session?.draft).toBe("second edit");
  await act(() => result.current.save());
  await waitFor(() => expect(result.current.session?.saved).toBe("second edit"), { timeout: 2500 });
  const source = result.current.session!.object;
  act(() => result.current.setDraft("local conflict"));
  await act(() => repository.editNote(refOf(source), "AI changed the note"));
  await act(() => result.current.save());
  await waitFor(() => expect(result.current.error).toContain("草稿仍保留"), { timeout: 2500 });
  expect(objectText(await repository.resolveLatest(source.objectId))).toBe("AI changed the note");
  unmount();
}, 12000);

test("opening a pinned library revision does not silently substitute the latest body", async () => {
  const scope = crypto.randomUUID(), storage = createObjectStorage(scope, () => scope);
  const repository = createObjectRepository(storage, scope), projects = createPaperProjectRepository(storage, scope);
  const paper = { id: "pinned-paper", title: "Pinned paper" };
  const project = await projects.ensurePaperProject({ paperId: paper.id, title: paper.title });
  const asset = await projects.createNote(project.projectId, "Original revision", "Pinned note");
  await repository.editNote(asset.ref!, "Newer revision");
  const { result } = renderHook(() => usePaperAttachmentController({ repository, projects, openEditor: vi.fn(), openBoard: vi.fn() }));
  await act(() => result.current.open({ id: asset.assetId, kind: "note", label: asset.title, objectId: asset.ref!.objectId, ref: asset.ref }, paper));
  expect(result.current.session?.draft).toBe("Original revision");
  expect(refOf(result.current.session!.object)).toEqual(asset.ref);
});

test("opening a PDF preview page keeps its page target and verifies account scope", async () => {
  const scope = crypto.randomUUID(), storage = createObjectStorage(scope, () => scope);
  const repository = createObjectRepository(storage, scope), projects = createPaperProjectRepository(storage, scope);
  const paper = { id: "preview-paper", title: "Original PDF", sourcePath: "/library/original.pdf" };
  const openPaper = vi.fn();
  const navigate = createAgentAssetNavigator({ repository, projects, files: createNoteFileService(scope, () => scope), active: () => true,
    getPapers: () => [paper], openAttachment: vi.fn(), openObject: vi.fn(), openFile: vi.fn(), openPaper, openArtifact: vi.fn() });
  const path = liteasyPath(scope, { kind: "paper", paperId: paper.id });
  await navigate(`${path}#page=2`);
  expect(openPaper).toHaveBeenCalledWith(paper, 2);
  await expect(navigate(`${path}#page=0`)).rejects.toThrow("PDF 页码无效");
  await expect(navigate(`${path.replace(scope, "different-scope")}#page=2`)).rejects.toThrow("账户");
});
