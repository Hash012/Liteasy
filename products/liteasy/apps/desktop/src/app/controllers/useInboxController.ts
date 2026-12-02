import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AccountSession } from "../features/account/account.types";
import { getAccountSessionGeneration } from "../features/account/accountSessionStorage";
import { createInboxClient, inboxActorKey, type InboxStartupReminder } from "../features/inbox/inboxClient";

const noReminders: InboxStartupReminder[] = [];

export function useInboxController(session: AccountSession | null, endpoint: string) {
  const actor = inboxActorKey(session, endpoint);
  const generation = getAccountSessionGeneration();
  const key = actor ? `${actor}:${generation}` : undefined;
  const client = useMemo(() => actor ? createInboxClient(endpoint, actor, generation) : undefined, [actor, endpoint, generation]);
  const [badge, setBadge] = useState<{ key?: string; count: number }>({ count: 0 });
  const [startup, setStartup] = useState<{ key?: string; reminders: InboxStartupReminder[] }>({ reminders: noReminders });
  const [viewRequest, setViewRequest] = useState<{ key?: string; count: number }>({ count: 0 });
  const reminders = key && startup.key === key ? startup.reminders : noReminders;
  const dismiss = useRef<(ids: string[]) => void>(() => {});
  const refresh = useRef<() => void>(() => {});
  const refreshBadge = useCallback(() => refresh.current(), []);

  useEffect(() => {
    if (!client) return;
    const inbox = client;
    let request: AbortController | undefined;
    let lastAttempt = 0;
    let startupChecked = false;
    const lifetime = new AbortController();
    let dismissal: string[] | undefined;
    let sendingDismissal = false;

    async function syncDismissal() {
      if (!dismissal || sendingDismissal) return;
      sendingDismissal = true;
      try {
        await inbox.dismissReminders(dismissal, lifetime.signal);
        dismissal = undefined;
      } catch {
        // Keep the receipt pending until the next network or foreground check.
      } finally {
        sendingDismissal = false;
      }
    }

    dismiss.current = (ids) => {
      dismissal = ids;
      void syncDismissal();
    };
    async function reload(force = false) {
      if (!force && (request || Date.now() - lastAttempt < 15_000)) return;
      request?.abort();
      const pending = new AbortController();
      request = pending;
      lastAttempt = Date.now();
      try {
        const { unreadCount, startupReminders } = await inbox.summary(pending.signal, !startupChecked);
        if (pending.signal.aborted) return;
        if (!startupChecked) {
          startupChecked = true;
          setStartup({ key, reminders: startupReminders ?? noReminders });
        }
        if (!pending.signal.aborted && Number.isSafeInteger(unreadCount) && unreadCount >= 0) {
          setBadge((current) => current.key === key && current.count === unreadCount ? current : { key, count: unreadCount });
        }
      } catch {
        return;
      } finally {
        if (request === pending) request = undefined;
      }
    }
    const onWake = () => {
      if (document.visibilityState === "hidden") return;
      void syncDismissal();
      void reload();
    };
    refresh.current = () => { void reload(true); };
    void reload(true);
    const interval = setInterval(() => { if (document.hasFocus()) onWake(); }, 120_000);
    window.addEventListener("focus", onWake);
    const onOnline = () => { void syncDismissal(); void reload(true); };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      request?.abort();
      lifetime.abort();
      dismiss.current = () => {};
      refresh.current = () => {};
      clearInterval(interval);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, [client, key]);

  useEffect(() => {
    if (!reminders.some((notice) => notice.expiresAt)) return;
    const nextExpiry = Math.min(...reminders.map((notice) => notice.expiresAt ? Date.parse(notice.expiresAt) : Infinity));
    const timer = setTimeout(() => {
      setStartup((current) => current.key === key ? {
        key, reminders: current.reminders.filter((notice) => !notice.expiresAt || Date.parse(notice.expiresAt) > Date.now())
      } : current);
    }, Math.max(0, Math.min(nextExpiry - Date.now(), 2_147_483_647)));
    return () => clearTimeout(timer);
  }, [key, reminders]);

  function closeReminders() {
    if (!reminders.length) return;
    setStartup({ key, reminders: noReminders });
    dismiss.current(reminders.map((notice) => notice.id));
  }

  function viewNotices() {
    closeReminders();
    setViewRequest((current) => ({ key, count: current.key === key ? current.count + 1 : 1 }));
  }

  return {
    key, client, unreadCount: client && badge.key === key ? badge.count : 0, refreshBadge,
    reminders, closeReminders, viewNotices, showNoticesRequest: viewRequest.key === key ? viewRequest.count : 0
  };
}
