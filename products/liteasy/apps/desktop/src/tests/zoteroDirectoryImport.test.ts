import { beforeEach, expect, test, vi } from "vitest";
import type { LocalLibrarySnapshot } from "../app/features/library/localLibrary.types";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock
}));

import {
  createLocalLibraryPdfFile,
  persistPdfByteStream,
  persistZoteroPdfDirectory
} from "../app/features/library/libraryFileSystemClient";

const emptySnapshot: LocalLibrarySnapshot = {
  entries: [],
  folders: [],
  libraryId: "library-1",
  revision: 1,
  rootPath: "/library",
  trashEntries: []
};

function directoryFile(relativePath: string, body: string) {
  const file = new File([`%PDF-1.7\n${body}\n%%EOF`], relativePath.split("/").at(-1)!, {
    type: "application/pdf"
  });
  Object.defineProperty(file, "webkitRelativePath", { value: relativePath });
  return file;
}

beforeEach(() => {
  invokeMock.mockReset();
});

test("imports Zotero PDFs sequentially while preserving relative hierarchy", async () => {
  const snapshots = [
    { ...emptySnapshot, revision: 3 },
    { ...emptySnapshot, revision: 5 }
  ];
  invokeMock.mockImplementation(async (command: string, input: Record<string, unknown>) => {
    if (command === "ensure_local_library_relative_folder") {
      return `/library/${input.relativePath}`;
    }
    if (command === "finish_local_library_pdf_import") {
      return {
        duplicates: [],
        snapshot: snapshots.shift(),
        status: "imported"
      };
    }
    return undefined;
  });

  const result = await persistZoteroPdfDirectory({
    files: [
      directoryFile("Zotero Export/Collection A/Paper A.pdf", "paper-a"),
      directoryFile("Zotero Export/Collection B/Subgroup/Paper B.pdf", "paper-b")
    ],
    snapshot: emptySnapshot
  });

  expect(result).toEqual(expect.objectContaining({ importedCount: 2, status: "imported" }));
  const folderCalls = invokeMock.mock.calls.filter(([command]) => command === "ensure_local_library_relative_folder");
  expect(folderCalls.map(([, input]) => input.relativePath)).toEqual([
    "Collection A",
    "Collection B/Subgroup"
  ]);
  const beginCalls = invokeMock.mock.calls.filter(([command]) => command === "begin_local_library_pdf_import");
  expect(beginCalls.map(([, input]) => input.targetFolderPath)).toEqual([
    "/library/Collection A",
    "/library/Collection B/Subgroup"
  ]);
  expect(beginCalls[0][1].name).toBe("Paper A.pdf");
  expect(beginCalls[1][1].name).toBe("Paper B.pdf");
  expect(invokeMock.mock.calls.filter(([command]) => command === "append_local_library_pdf_import"))
    .toHaveLength(2);
});

test("cancels a staged duplicate without publishing it", async () => {
  const file = directoryFile("Zotero Export/Paper.pdf", "same-paper");
  const onDuplicate = vi.fn(async () => false);
  invokeMock.mockImplementation(async (command: string, input: Record<string, unknown>) => {
    if (command !== "finish_local_library_pdf_import") return undefined;
    if (input.duplicateAction === "cancel") {
      return { duplicates: [], snapshot: emptySnapshot, status: "cancelled" };
    }
    return {
      duplicates: [{
        contentHash: "hash",
        existingDocumentIds: ["existing-paper"],
        name: "Paper.pdf"
      }],
      snapshot: emptySnapshot,
      status: "duplicate"
    };
  });
  const result = await persistZoteroPdfDirectory({
    files: [file],
    onDuplicate,
    snapshot: emptySnapshot
  });

  expect(result.status).toBe("cancelled");
  expect(result.importedCount).toBe(0);
  expect(onDuplicate).toHaveBeenCalledWith(expect.objectContaining({
    duplicates: [expect.objectContaining({ existingDocumentIds: ["existing-paper"] })]
  }));
  expect(invokeMock.mock.calls.filter(([command]) => command === "cancel_local_library_pdf_import"))
    .toHaveLength(0);
  expect(invokeMock.mock.calls.filter(([command, input]) => (
    command === "finish_local_library_pdf_import" && input.duplicateAction === "cancel"
  ))).toHaveLength(1);
});

test("writes response streams in bounded chunks without constructing a File", async () => {
  invokeMock.mockImplementation(async (command: string) => {
    if (command === "finish_local_library_pdf_import") {
      return { duplicates: [], snapshot: emptySnapshot, status: "imported" };
    }
    return undefined;
  });
  const body = new Uint8Array(512 * 1024 + 17);
  body.set([37, 80, 68, 70, 45]);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(body);
      controller.close();
    }
  });

  await expect(persistPdfByteStream({
    fileName: "Streamed.pdf",
    stream,
    targetFolderPath: "/library/Papers"
  })).resolves.toBe(emptySnapshot);

  const appendCalls = invokeMock.mock.calls.filter(([command]) => (
    command === "append_local_library_pdf_import"
  ));
  expect(appendCalls.map(([, input]) => (input.bytes as number[]).length)).toEqual([
    512 * 1024,
    17
  ]);
});

test("assembles a portable PDF from bounded Tauri binary chunks and closes the handle", async () => {
  const first = new Uint8Array(512 * 1024);
  first.set([37, 80, 68, 70, 45]);
  invokeMock.mockResolvedValue(undefined);
  invokeMock.mockResolvedValueOnce({ id: "read-1", byteLength: first.length + 2 });
  invokeMock.mockResolvedValueOnce(first.buffer);
  invokeMock.mockResolvedValueOnce(new Uint8Array([1, 2]).buffer);
  const assertCurrent = vi.fn();
  const file = await createLocalLibraryPdfFile("/library/Paper.pdf", "Paper.pdf", assertCurrent);
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
  expect(file).toMatchObject({ name: "Paper.pdf", type: "application/pdf", size: first.length + 2 });
  expect(new Uint8Array(bytes.slice(0, first.length))).toEqual(first);
  expect(Array.from(new Uint8Array(bytes.slice(first.length)))).toEqual([1, 2]);
  expect(assertCurrent).toHaveBeenCalledTimes(3);
  expect(invokeMock.mock.calls).toEqual([
    ["begin_library_pdf_upload_read", { sourcePath: "/library/Paper.pdf" }],
    ["read_library_pdf_upload_chunk", { id: "read-1" }],
    ["read_library_pdf_upload_chunk", { id: "read-1" }],
    ["close_library_pdf_upload_read", { id: "read-1" }]
  ]);
});

test("closes a local PDF upload handle if a binary response is truncated", async () => {
  invokeMock.mockResolvedValue(undefined);
  invokeMock.mockResolvedValueOnce({ id: "read-2", byteLength: 7 });
  invokeMock.mockResolvedValueOnce(new Uint8Array([37, 80, 68, 70, 45]).buffer);
  await expect(createLocalLibraryPdfFile("/library/Paper.pdf", "Paper.pdf", vi.fn())).rejects.toThrow("PDF 数据不完整");
  expect(invokeMock).toHaveBeenLastCalledWith("close_library_pdf_upload_read", { id: "read-2" });
});

test("cancels a streaming import when the response body fails", async () => {
  invokeMock.mockResolvedValue(undefined);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([37, 80, 68, 70, 45]));
      controller.error(new Error("connection reset"));
    }
  });

  await expect(persistPdfByteStream({ fileName: "Interrupted.pdf", stream }))
    .rejects.toThrow("connection reset");
  expect(invokeMock.mock.calls.some(([command]) => (
    command === "cancel_local_library_pdf_import"
  ))).toBe(true);
});

test("rejects unsupported or unsafe directory selections", async () => {
  await expect(persistZoteroPdfDirectory({
    files: [new File(["{}"], "library.json", { type: "application/json" })],
    snapshot: emptySnapshot
  })).rejects.toThrow("没有 PDF");

  const unsafe = directoryFile("Zotero Export/../Paper.pdf", "unsafe");
  await expect(persistZoteroPdfDirectory({
    files: [unsafe],
    snapshot: emptySnapshot
  })).rejects.toThrow("无效路径");
  expect(invokeMock).not.toHaveBeenCalled();
});

test("cancels staged PDF bytes before committing when an MCP import is revoked", async () => {
  const abort = new AbortController();
  invokeMock.mockImplementation(async (command: string) => {
    if (command === "append_local_library_pdf_import") abort.abort();
    return undefined;
  });
  const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode("%PDF-1.7")); controller.close(); } });
  await expect(persistPdfByteStream({ fileName: "Cancelled.pdf", stream, signal: abort.signal })).rejects.toThrow();
  expect(invokeMock.mock.calls.some(([command]) => command === "cancel_local_library_pdf_import")).toBe(true);
  expect(invokeMock.mock.calls.some(([command]) => command === "finish_local_library_pdf_import")).toBe(false);
});
