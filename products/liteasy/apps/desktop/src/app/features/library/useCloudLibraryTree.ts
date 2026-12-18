import { useCallback, useEffect, useRef, useState } from "react";
import { getAccountSessionGeneration } from "../account/accountSessionStorage";
import {
  createCloudLibraryStorageClient,
  type CloudLibraryQuota,
  type CloudLibraryTree
} from "./cloudLibraryStorageClient";

type CloudLibraryTreeStatus = "idle" | "loading" | "ready" | "error";
type TreeState = {
  key: string;
  tree: CloudLibraryTree | null;
  trashTree: CloudLibraryTree | null;
  quota: CloudLibraryQuota | null;
  message: string;
  status: CloudLibraryTreeStatus;
};
type InFlightRefresh = { key: string; rerun: boolean; promise: Promise<void> };
const emptyState: TreeState = { key: "", tree: null, trashTree: null, quota: null, message: "", status: "idle" };

function sameTree(current: CloudLibraryTree | null, next: CloudLibraryTree) {
  return current !== null &&
    current.revision === next.revision &&
    current.scopeId === next.scopeId &&
    current.scopeType === next.scopeType &&
    JSON.stringify(current.entries) === JSON.stringify(next.entries) &&
    JSON.stringify(current.folders) === JSON.stringify(next.folders);
}

function sameQuota(current: CloudLibraryQuota | null, next: CloudLibraryQuota) {
  return current !== null &&
    current.scopeId === next.scopeId &&
    current.scopeType === next.scopeType &&
    current.availableBytes === next.availableBytes &&
    current.limitBytes === next.limitBytes &&
    current.usedBytes === next.usedBytes;
}

export function useCloudLibraryTree(input: {
  enabled: boolean;
  endpoint: string;
  refreshKey?: number;
  scopeId?: string;
  scopeType: "organization" | "user";
}) {
  const generation = getAccountSessionGeneration();
  const key = JSON.stringify([input.enabled, input.endpoint, input.scopeType, input.scopeId, generation]);
  const currentKey = useRef(key);
  currentKey.current = key;
  const requestRevision = useRef(0);
  const inFlight = useRef<InFlightRefresh | null>(null);
  const [state, setState] = useState<TreeState>(emptyState);
  const stateRef = useRef(state);
  stateRef.current = state;

  const refresh = useCallback(async () => {
    const commit = (next: TreeState) => {
      stateRef.current = next;
      setState(next);
    };
    if (!input.enabled || !input.scopeId) {
      requestRevision.current += 1;
      inFlight.current = null;
      const previous = stateRef.current;
      if (previous.key !== key || previous.status !== "idle" || previous.tree || previous.trashTree || previous.message) {
        commit({ ...emptyState, key });
      }
      return;
    }

    const pending = inFlight.current;
    if (pending?.key === key) {
      // A newer write needs a fresh response even if an older request is still in flight.
      pending.rerun = true;
      requestRevision.current += 1;
      return pending.promise;
    }

    const entry: InFlightRefresh = { key, rerun: false, promise: Promise.resolve() };
    inFlight.current = entry;
    entry.promise = (async () => {
      const scope = { scopeId: input.scopeId!, scopeType: input.scopeType } as const;
      do {
        entry.rerun = false;
        const revision = ++requestRevision.current;
        const isCurrent = () => currentKey.current === key &&
          requestRevision.current === revision &&
          generation === getAccountSessionGeneration();
        const previous = stateRef.current;
        if (previous.key !== key) {
          commit({ ...emptyState, key, status: "loading" });
        } else if (!previous.tree && !previous.trashTree && previous.status !== "loading") {
          commit({ ...previous, message: "", status: "loading" });
        }

        try {
          const client = createCloudLibraryStorageClient({ endpoint: input.endpoint });
          const [active, trash] = await Promise.all([
            client.getTree(scope, "active"),
            client.getTree(scope, "trashed")
          ]);
          if (!isCurrent()) continue;
          const current = stateRef.current;
          if (current.key !== key ||
            !sameTree(current.tree, active.tree) ||
            !sameTree(current.trashTree, trash.tree) ||
            !sameQuota(current.quota, active.quota)) {
            commit({ key, tree: active.tree, trashTree: trash.tree, quota: active.quota, message: "", status: "ready" });
          }
        } catch (error) {
          if (!isCurrent()) continue;
          const message = error instanceof Error ? error.message : "云端文献树加载失败。";
          commit({ ...emptyState, key, message, status: "error" });
        }
      } while (entry.rerun && inFlight.current === entry && currentKey.current === key && generation === getAccountSessionGeneration());
    })().finally(() => {
      if (inFlight.current === entry) inFlight.current = null;
    });
    return entry.promise;
  }, [key, generation, input.enabled, input.endpoint, input.scopeId, input.scopeType]);

  useEffect(() => {
    void refresh();
    return () => {
      ++requestRevision.current;
      if (inFlight.current) inFlight.current.rerun = false;
    };
  }, [refresh, input.refreshKey]);

  const visible = state.key === key ? state : emptyState;
  return { message: visible.message, quota: visible.quota, refresh, status: visible.status, trashTree: visible.trashTree, tree: visible.tree };
}
