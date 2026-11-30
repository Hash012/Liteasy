import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AccountSession } from "../features/account/account.types";
import { getAccountSessionGeneration } from "../features/account/accountSessionStorage";
import { createInboxClient, inboxActorKey } from "../features/inbox/inboxClient";

export function useInboxController(session: AccountSession | null, endpoint: string) {
  const actor = inboxActorKey(session, endpoint);
  const generation = getAccountSessionGeneration();
  const key = actor ? `${actor}:${generation}` : undefined;
  const client = useMemo(() => actor ? createInboxClient(endpoint, actor, generation) : undefined, [actor, endpoint, generation]);
  const [badge, setBadge] = useState<{ key?: string; count: number }>({ count: 0 });
  const refresh = useRef<() => void>(() => {});
  const refreshBadge = useCallback(() => refresh.current(), []);

  useEffect(() => {
    if (!client) return;
    const inbox = client;
    let request: AbortController | undefined;
    let lastAttempt = 0;
    async function reload(force = false) {
      if (!force && (request || Date.now() - lastAttempt < 15_000)) return;
      request?.abort();
      const pending = new AbortController();
      request = pending;
      lastAttempt = Date.now();
      try {
        const { unreadCount } = await inbox.summary(pending.signal);
        if (!pending.signal.aborted && Number.isSafeInteger(unreadCount) && unreadCount >= 0) {
          setBadge((current) => current.key === key && current.count === unreadCount ? current : { key, count: unreadCount });
        }
      } catch {
        return;
      } finally {
        if (request === pending) request = undefined;
      }
    }
    const onWake = () => { if (document.visibilityState !== "hidden") void reload(); };
    refresh.current = () => { void reload(true); };
    void reload(true);
    const interval = setInterval(() => { if (document.hasFocus()) onWake(); }, 120_000);
    window.addEventListener("focus", onWake);
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      request?.abort();
      refresh.current = () => {};
      clearInterval(interval);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, [client, key]);

  return { key, client, unreadCount: client && badge.key === key ? badge.count : 0, refreshBadge };
}
