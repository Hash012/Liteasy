import { useEffect, useState } from "react";
import type { AdminPageResult } from "./types";

export function useAdminPage<T>(request: (cursor: string | undefined, signal: AbortSignal) => Promise<AdminPageResult<T>>, enabled = true) {
  const [page, setPage] = useState<{ request: typeof request; result: AdminPageResult<T>; updatedAt: number }>();
  const [cursor, setCursor] = useState<{ request: typeof request; value: string }>();
  const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(enabled);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const next = cursor?.request === request ? cursor.value : undefined;
    setLoading(true);
    setError(undefined);
    void Promise.resolve().then(() => request(next, controller.signal)).then((result) => {
      if (controller.signal.aborted) return;
      setPage({ request, result, updatedAt: Date.now() });
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [enabled, cursor, request, revision]);
  const current = page?.request === request ? page : undefined;
  return {
    items: current?.result.items ?? [],
    next: current?.result.nextCursor,
    updatedAt: current?.updatedAt,
    error, loading,
    nextPage: () => { if (current?.result.nextCursor) setCursor({ request, value: current.result.nextCursor }); },
    refresh: () => setRevision((current) => current + 1)
  };
}
