import {
  getAccountSessionGeneration,
  isCurrentAccountSessionToken,
  loadStoredAccountSession
} from "./accountSessionStorage";

type SessionRefresher = {
  refresh: (force?: boolean) => Promise<void>;
  invalidate: () => void;
};

let sessionRefresher: SessionRefresher | undefined;

export function registerAccountSessionRefresher(refresher: SessionRefresher) {
  sessionRefresher = refresher;
  return () => { if (sessionRefresher === refresher) sessionRefresher = undefined; };
}

export class AccountRequestNotDispatchedError extends Error {
  constructor(readonly code: "account_session_changed" | "account_session_renewal_failed") {
    super(code);
  }
}

function isSessionAuthority(input: RequestInfo | URL, endpoint?: string) {
  if (!endpoint) return false;
  try {
    const url = new URL(input instanceof Request ? input.url : input, globalThis.location?.href);
    return url.origin === new URL(endpoint).origin;
  } catch {
    return false;
  }
}

/** First-party API requests share renewal, including the first request after sleep. */
export const accountAuthenticatedFetch: typeof fetch = async (input, init) => {
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const token = headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  const refresher = sessionRefresher;
  if (!token || !refresher) return fetch(input, init);
  const generation = getAccountSessionGeneration();
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  function assertCurrent(beforeDispatch = false) {
    signal?.throwIfAborted();
    if (refresher !== sessionRefresher || generation !== getAccountSessionGeneration() ||
      !isCurrentAccountSessionToken(token!)) {
      throw beforeDispatch
        ? new AccountRequestNotDispatchedError("account_session_changed")
        : new Error("account_session_changed");
    }
  }
  async function send(beforeDispatch = false) {
    assertCurrent(beforeDispatch);
    const session = loadStoredAccountSession();
    if (!session) throw new Error("account_session_invalid");
    headers.set("Authorization", `Bearer ${session.sessionId}`);
    const response = await fetch(input, { ...init, headers });
    assertCurrent();
    return response;
  }
  assertCurrent(true);
  try {
    await refresher.refresh();
  } catch (error) {
    assertCurrent(true);
    if (String(error).includes("oauth_session_changed")) {
      throw new AccountRequestNotDispatchedError("account_session_changed");
    }
    const session = loadStoredAccountSession();
    if (!session || !(Date.parse(session.expiresAt) > Date.now())) {
      throw new AccountRequestNotDispatchedError("account_session_renewal_failed");
    }
  }
  let response = await send(true);
  if (response.status === 401) {
    try {
      await refresher.refresh(true);
    } catch (error) {
      assertCurrent();
      if (String(error).includes("oauth_session_changed")) throw new Error("account_session_changed");
      return response;
    }
    await response.body?.cancel();
    response = await send();
    if (response.status === 401 && isSessionAuthority(input, loadStoredAccountSession()?.endpoint)) refresher.invalidate();
  }
  return response;
};
