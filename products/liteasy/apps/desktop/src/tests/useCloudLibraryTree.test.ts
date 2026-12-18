import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { useCloudLibraryTree } from "../app/features/library/useCloudLibraryTree";
const client = vi.hoisted(() => ({ getTree: vi.fn() }));
vi.mock("../app/features/library/cloudLibraryStorageClient", () => ({ createCloudLibraryStorageClient: () => client }));

function tree(scopeId: string, revision = 1, title = `${scopeId} private title`) {
  return { tree: { entries: [{ documentId: "same-id", title }], folders: [], revision, scopeId, scopeType: "organization" }, quota: { scopeId, scopeType: "organization", availableBytes: 1, limitBytes: 1, usedBytes: 0 } };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => { client.getTree.mockReset(); });

test("changing scopes hides the prior tree and refuses its late response", async () => {
  let finish!: (value: ReturnType<typeof tree>) => void;
  const a = new Promise((resolve) => { finish = resolve; });
  client.getTree.mockImplementation((scope) => scope.scopeId === "A" ? a : Promise.resolve(tree("B")));
  const { result, rerender } = renderHook(({ scopeId }) => useCloudLibraryTree({ enabled: true, endpoint: "https://api.example.test", scopeType: "organization", scopeId }), { initialProps: { scopeId: "A" } });
  rerender({ scopeId: "B" });
  await waitFor(() => expect(result.current.tree?.scopeId).toBe("B"));
  await act(async () => { finish(tree("A")); });
  expect(result.current.tree?.scopeId).toBe("B");
  expect(result.current.tree?.entries[0].title).toBe("B private title");
});

test("keeps the current tree visible and skips renders when a refresh returns unchanged data", async () => {
  client.getTree.mockImplementation((scope) => Promise.resolve(tree(scope.scopeId)));
  let renders = 0;
  const statuses: string[] = [];
  const { result } = renderHook(() => {
    const value = useCloudLibraryTree({ enabled: true, endpoint: "https://api.example.test", scopeType: "organization", scopeId: "A" });
    renders += 1;
    statuses.push(value.status);
    return value;
  });
  await waitFor(() => expect(result.current.status).toBe("ready"));
  const readyRenders = renders;
  await act(async () => { await result.current.refresh(); });
  expect(result.current.tree?.entries[0].title).toBe("A private title");
  expect(statuses.slice(statuses.indexOf("ready"))).not.toContain("loading");
  expect(renders).toBe(readyRenders);
});

test("runs a fresh request when a newer write overlaps an in-flight refresh", async () => {
  client.getTree.mockImplementation((scope) => Promise.resolve(tree(scope.scopeId)));
  const { result } = renderHook(() => useCloudLibraryTree({ enabled: true, endpoint: "https://api.example.test", scopeType: "organization", scopeId: "A" }));
  await waitFor(() => expect(result.current.status).toBe("ready"));
  const stale = deferred<ReturnType<typeof tree>>();
  let calls = 0;
  client.getTree.mockImplementation((scope, status) => {
    calls += 1;
    if (status === "trashed") return Promise.resolve(tree(scope.scopeId));
    return calls === 1 ? stale.promise : Promise.resolve(tree(scope.scopeId, 2, "newer write"));
  });
  let first!: Promise<void>;
  await act(async () => { first = result.current.refresh(); });
  let second!: Promise<void>;
  await act(async () => { second = result.current.refresh(); });
  expect(calls).toBe(2);
  await act(async () => { stale.resolve(tree("A", 3, "stale snapshot")); await Promise.all([first, second]); });
  expect(calls).toBe(4);
  await waitFor(() => expect(result.current.tree?.entries[0].title).toBe("newer write"));
  expect(result.current.tree?.revision).toBe(2);
});

test("clears visible data immediately when disabled and ignores an in-flight response", async () => {
  client.getTree.mockImplementation((scope) => Promise.resolve(tree(scope.scopeId)));
  const { result, rerender } = renderHook(({ enabled }) => useCloudLibraryTree({ enabled, endpoint: "https://api.example.test", scopeType: "organization", scopeId: "A" }), { initialProps: { enabled: true } });
  await waitFor(() => expect(result.current.tree?.scopeId).toBe("A"));
  const late = deferred<ReturnType<typeof tree>>();
  client.getTree.mockImplementation(() => late.promise);
  let pending!: Promise<void>;
  await act(async () => { pending = result.current.refresh(); });
  rerender({ enabled: false });
  expect(result.current.tree).toBeNull();
  expect(result.current.status).toBe("idle");
  await act(async () => { late.resolve(tree("A", 4, "late response")); await pending; });
  expect(result.current.tree).toBeNull();
  expect(result.current.status).toBe("idle");
});

test("clears the cached tree when a refresh fails so revoked access is not shown", async () => {
  client.getTree.mockImplementation((scope) => Promise.resolve(tree(scope.scopeId)));
  const { result } = renderHook(() => useCloudLibraryTree({ enabled: true, endpoint: "https://api.example.test", scopeType: "organization", scopeId: "A" }));
  await waitFor(() => expect(result.current.tree?.scopeId).toBe("A"));
  client.getTree.mockRejectedValue(new Error("权限已撤销"));
  await act(async () => { await result.current.refresh(); });
  expect(result.current.status).toBe("error");
  expect(result.current.tree).toBeNull();
  expect(result.current.trashTree).toBeNull();
  expect(result.current.message).toBe("权限已撤销");
});
