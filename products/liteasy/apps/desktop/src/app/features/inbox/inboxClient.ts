import { accountAuthenticatedFetch } from "../account/accountAuthenticatedFetch";
import type { AccountSession } from "../account/account.types";
import { accountActorStorageKey } from "../account/accountSessionBinding";
import { getAccountSessionGeneration, loadStoredAccountSession } from "../account/accountSessionStorage";
import { isLoopbackAccountEndpoint } from "../account/desktopIdentityClient";

export type InboxNotice = { body: string; id: string; publishedAt: string; readAt: string | null; tag: string; title: string };
export type InboxStartupReminder = InboxNotice & { expiresAt: string | null };
export type InboxFeedback = { body: string; createdAt: string; id: string; resolutionAt: string | null; status: "pending" | "resolved"; title: string };
export type InboxPage<T> = { items: T[]; next: string | null };

export function inboxActorKey(session: AccountSession | null, endpoint: string) {
  if (isLoopbackAccountEndpoint(endpoint)) {
    if (!import.meta.env.DEV || !session?.sessionId.startsWith("ltsy_") || !session.developmentEndpoint) return undefined;
    return accountActorStorageKey({ ...session, endpoint: session.developmentEndpoint, issuer: session.developmentEndpoint }, endpoint);
  }
  if (session?.sessionId.startsWith("ltsy_")) return undefined;
  return accountActorStorageKey(session, endpoint);
}

export function createInboxClient(endpoint: string, actor: string, generation: string) {
  const base = new URL(endpoint);
  if (base.protocol !== "https:" && !(import.meta.env.DEV && isLoopbackAccountEndpoint(endpoint))) throw new Error("inbox_endpoint_invalid");

  function currentSession() {
    const session = loadStoredAccountSession();
    if (!session || getAccountSessionGeneration() !== generation || inboxActorKey(session, endpoint) !== actor) {
      throw new Error("inbox_session_changed");
    }
    return session;
  }

  async function request<Result>(path: string, signal: AbortSignal, body?: Record<string, string | string[]>) {
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
    const response = await accountAuthenticatedFetch(`${endpoint.replace(/\/+$/, "")}/v1/inbox/${path}`, {
      cache: "no-store", keepalive: path === "notices/dismiss", redirect: "error", signal: requestSignal,
      headers: {
        Accept: "application/json", Authorization: `Bearer ${currentSession().sessionId}`,
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      ...(body ? { body: JSON.stringify(body), method: "POST" } : {})
    });
    const value = await response.json();
    requestSignal.throwIfAborted();
    currentSession();
    if (!response.ok) throw new Error(typeof value?.code === "string" ? value.code : "inbox_request_failed");
    return value as Result;
  }

  const pagePath = (path: string, after: string | null) => after ? `${path}?after=${encodeURIComponent(after)}` : path;
  return {
    summary: (signal: AbortSignal, startup = false) => request<{ unreadCount: number; startupReminders?: InboxStartupReminder[] }>(
      startup ? "summary?startup=1" : "summary", signal
    ),
    dismissReminders: (ids: string[], signal: AbortSignal) => request<{ dismissed: true }>("notices/dismiss", signal, { ids }),
    notices: (after: string | null, signal: AbortSignal) => request<InboxPage<InboxNotice>>(pagePath("notices", after), signal),
    markRead: (id: string, signal: AbortSignal) => request<{ read: true }>("notices/read", signal, { id }),
    feedback: (after: string | null, signal: AbortSignal) => request<InboxPage<InboxFeedback>>(pagePath("feedback", after), signal),
    submit: (input: { title: string; body: string; idempotencyKey: string }, signal: AbortSignal) =>
      request<{ feedback: InboxFeedback }>("feedback", signal, input)
  };
}

export type InboxClient = ReturnType<typeof createInboxClient>;
