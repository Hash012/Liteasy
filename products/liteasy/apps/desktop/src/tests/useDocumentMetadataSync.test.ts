import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useDocumentMetadataSync } from "../app/features/metadata/useDocumentMetadataSync";
import type { AccountSession } from "../app/features/account/account.types";
import type { Paper } from "../app/features/workspace/workspace.types";

const accountSession: AccountSession = {
  email: "researcher@liteasy.dev",
  expiresAt: "2026-05-15T09:30:00Z",
  membershipTier: "pro",
  name: "Liteasy Researcher",
  sessionId: "session-1",
  userId: "user-1"
};

const paper: Paper = {
  id: "paper-1",
  sourcePath: "/library/paper.pdf",
  title: "Attention Is All You Need"
};

function response(acceptedCount = 1) {
  return {
    json: async () => ({
      result: {
        acceptedCount,
        rejectedCount: 0,
        syncId: "sync-1",
        syncedAt: "2026-05-15T09:30:00.000Z"
      }
    }),
    ok: true,
    status: 200
  };
}

afterEach(() => { vi.restoreAllMocks(); });

test("keeps the last result and skips an unchanged manifest when only the workspace revision changes", async () => {
  const transport = vi.fn(async () => response());
  const { result, rerender } = renderHook(
    ({ workspaceRevision }) => useDocumentMetadataSync({
      accountSession,
      controlPlaneEndpoint: "https://api.example.test",
      documents: [paper],
      enabled: true,
      transport,
      workspaceRevision
    }),
    { initialProps: { workspaceRevision: 1 } }
  );
  await waitFor(() => expect(result.current.status).toBe("success"));
  expect(transport).toHaveBeenCalledTimes(1);
  const lastResult = result.current.lastResult;
  rerender({ workspaceRevision: 2 });
  await act(async () => {});
  expect(transport).toHaveBeenCalledTimes(1);
  expect(result.current.lastResult).toBe(lastResult);
  expect(result.current.status).toBe("success");
  expect(result.current.message).toBe("已同步 1 篇文献元数据。");
});

test("drops a stale hash before sending when the manifest changes while hashing", async () => {
  const pendingHashes: Array<(value: ArrayBuffer) => void> = [];
  vi.spyOn(globalThis.crypto.subtle, "digest").mockImplementation(() => new Promise<ArrayBuffer>((resolve) => {
    pendingHashes.push(resolve);
  }));
  const transport = vi.fn(async () => response());
  const secondPaper: Paper = { id: "paper-2", sourcePath: "/library/second.pdf", title: "Second paper" };
  const { rerender } = renderHook(
    ({ documents, workspaceRevision }) => useDocumentMetadataSync({
      accountSession,
      controlPlaneEndpoint: "https://api.example.test",
      documents,
      enabled: true,
      transport,
      workspaceRevision
    }),
    { initialProps: { documents: [paper], workspaceRevision: 1 } }
  );
  await waitFor(() => expect(pendingHashes).toHaveLength(1));
  rerender({ documents: [secondPaper], workspaceRevision: 2 });
  await waitFor(() => expect(pendingHashes).toHaveLength(2));
  await act(async () => { pendingHashes[0](new Uint8Array(32).buffer); });
  expect(transport).not.toHaveBeenCalled();
  await act(async () => { pendingHashes[1](new Uint8Array(32).buffer); });
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
  expect(JSON.parse(transport.mock.calls[0][0].body).documents[0].title).toBe("Second paper");
});

test("ignores workspace revision changes while a sync is in flight and allows explicit retry", async () => {
  const finishes: Array<(value: ReturnType<typeof response>) => void> = [];
  const transport = vi.fn(() => new Promise<ReturnType<typeof response>>((resolve) => { finishes.push(resolve); }));
  const { result, rerender } = renderHook(
    ({ workspaceRevision }) => useDocumentMetadataSync({
      accountSession,
      controlPlaneEndpoint: "https://api.example.test",
      documents: [paper],
      enabled: true,
      transport,
      workspaceRevision
    }),
    { initialProps: { workspaceRevision: 1 } }
  );
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
  rerender({ workspaceRevision: 2 });
  await act(async () => {});
  expect(transport).toHaveBeenCalledTimes(1);
  await act(async () => { finishes[0](response()); });
  await waitFor(() => expect(result.current.status).toBe("success"));
  expect(transport).toHaveBeenCalledTimes(1);
  act(() => { result.current.retrySync(); });
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
  await act(async () => { finishes[1](response()); });
  await waitFor(() => expect(result.current.status).toBe("success"));
});

test("surfaces hash failures instead of staying in syncing", async () => {
  vi.spyOn(globalThis.crypto.subtle, "digest").mockRejectedValue(new Error("digest unavailable"));
  const transport = vi.fn(async () => response());
  const { result } = renderHook(() => useDocumentMetadataSync({
    accountSession,
    controlPlaneEndpoint: "https://api.example.test",
    documents: [paper],
    enabled: true,
    transport,
    workspaceRevision: 1
  }));
  await waitFor(() => expect(result.current.status).toBe("error"));
  expect(transport).not.toHaveBeenCalled();
  expect(result.current.message).toContain("文献元数据同步失败");
});
