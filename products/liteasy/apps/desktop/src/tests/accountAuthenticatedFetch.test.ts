import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { accountAuthenticatedFetch, AccountRequestNotDispatchedError, registerAccountSessionRefresher } from "../app/features/account/accountAuthenticatedFetch";
import { clearStoredAccountSession, getAccountSessionGeneration, replaceRefreshedAccountSession, storeAccountSession } from "../app/features/account/accountSessionStorage";

const session = { email: "a@example.test", name: "A", userId: "a", issuer: "https://id.example.test", endpoint: "https://api.example.test", sessionId: "token-a", expiresAt: "2099-01-01T00:00:00Z" };
let unregister: (() => void) | undefined;
beforeEach(() => { clearStoredAccountSession(); storeAccountSession(session); });
afterEach(() => { unregister?.(); unregister = undefined; vi.unstubAllGlobals(); clearStoredAccountSession(); });

test("uses the renewed token for a request captured before renewal", async () => {
  const generation = getAccountSessionGeneration();
  const refresh = vi.fn(async () => { replaceRefreshedAccountSession({ ...session, sessionId: "renewed-a" }, generation); });
  unregister = registerAccountSessionRefresher({ refresh, invalidate: vi.fn() });
  const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("ok"));
  vi.stubGlobal("fetch", fetchImpl);
  await accountAuthenticatedFetch(`${session.endpoint}/v1/model/generate`, { headers: { Authorization: "Bearer token-a" } });
  expect(refresh).toHaveBeenCalledOnce();
  expect(new Headers(fetchImpl.mock.calls[0][1]?.headers).get("Authorization")).toBe("Bearer renewed-a");
});

test("a failed proactive renewal does not block publishing with a still-valid session", async () => {
  const refresh = vi.fn().mockRejectedValue(new Error("oauth_session_refresh_failed"));
  const invalidate = vi.fn();
  unregister = registerAccountSessionRefresher({ refresh, invalidate });
  const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response("ok"));
  vi.stubGlobal("fetch", fetchImpl);
  const endpoint = "https://forum.example.test/v1/pdf-annotations:sync";
  const body = JSON.stringify({ operations: [{ annotationId: "test-annotation" }] });

  const response = await accountAuthenticatedFetch(endpoint, { body, headers: { Authorization: "Bearer token-a" }, method: "POST" });

  expect(response.ok).toBe(true);
  expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(endpoint, expect.objectContaining({ body, method: "POST" }));
  expect(new Headers(fetchImpl.mock.calls[0][1]?.headers).get("Authorization")).toBe("Bearer token-a");
  expect(refresh).toHaveBeenCalledOnce();
  expect(invalidate).not.toHaveBeenCalled();
});

test("a failed renewal with an expired token reports that no request was dispatched", async () => {
  storeAccountSession({ ...session, expiresAt: "2000-01-01T00:00:00Z" });
  unregister = registerAccountSessionRefresher({ refresh: vi.fn().mockRejectedValue(new Error("offline")), invalidate: vi.fn() });
  const fetchImpl = vi.fn();
  vi.stubGlobal("fetch", fetchImpl);

  await expect(accountAuthenticatedFetch(session.endpoint, { headers: { Authorization: "Bearer token-a" } }))
    .rejects.toBeInstanceOf(AccountRequestNotDispatchedError);
  expect(fetchImpl).not.toHaveBeenCalled();
});

test("preserves the original 401 diagnostics if forced renewal fails", async () => {
  const refresh = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("offline"));
  unregister = registerAccountSessionRefresher({ refresh, invalidate: vi.fn() });
  const details = { code: "access_token_invalid", traceId: "req-123" };
  const fetchImpl = vi.fn(async () => Response.json(details, { status: 401 }));
  vi.stubGlobal("fetch", fetchImpl);

  const response = await accountAuthenticatedFetch(session.endpoint, { headers: { Authorization: "Bearer token-a" } });

  expect(response.status).toBe(401);
  await expect(response.json()).resolves.toEqual(details);
  expect(fetchImpl).toHaveBeenCalledOnce();
  expect(refresh.mock.calls).toEqual([[], [true]]);
});

test("refreshes once on 401 and retries the exact publication body with the new token", async () => {
  const generation = getAccountSessionGeneration(), invalidate = vi.fn();
  const refresh = vi.fn(async (force?: boolean) => {
    if (force) replaceRefreshedAccountSession({ ...session, sessionId: "renewed-a" }, generation);
  });
  unregister = registerAccountSessionRefresher({ refresh, invalidate });
  const sent: { body: unknown; token: string | null }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
    sent.push({ body: init.body, token: new Headers(init.headers).get("Authorization") });
    return new Response("{}", { status: sent.length === 1 ? 401 : 200 });
  }));
  const body = JSON.stringify({ operationId: "same-operation", annotations: [{ id: "local-a" }] });
  const response = await accountAuthenticatedFetch("https://forum.example.test/v1/annotations:apply", { method: "POST", body, headers: { Authorization: "Bearer token-a" } });
  expect(response.status).toBe(200);
  expect(sent).toEqual([{ body, token: "Bearer token-a" }, { body, token: "Bearer renewed-a" }]);
  expect(refresh.mock.calls).toEqual([[], [true]]);
  expect(invalidate).not.toHaveBeenCalled();
});

test("does not send an old account request after logout or account switching during renewal", async () => {
  const fetchImpl = vi.fn();
  vi.stubGlobal("fetch", fetchImpl);
  unregister = registerAccountSessionRefresher({ refresh: async () => {
    clearStoredAccountSession();
    storeAccountSession({ ...session, userId: "b", sessionId: "token-b" });
  }, invalidate: vi.fn() });
  await expect(accountAuthenticatedFetch(session.endpoint, { headers: { Authorization: "Bearer token-a" } })).rejects.toThrow("account_session_changed");
  expect(fetchImpl).not.toHaveBeenCalled();
});

test("does not fall back to a still-valid token while authentication is changing", async () => {
  unregister = registerAccountSessionRefresher({ refresh: vi.fn().mockRejectedValue(new Error("oauth_session_changed")), invalidate: vi.fn() });
  const fetchImpl = vi.fn();
  vi.stubGlobal("fetch", fetchImpl);

  await expect(accountAuthenticatedFetch(session.endpoint, { headers: { Authorization: "Bearer token-a" } })).rejects.toThrow("account_session_changed");
  expect(fetchImpl).not.toHaveBeenCalled();
});

test("a repeated Intuecho 401 does not invalidate the Liteasy login", async () => {
  const invalidate = vi.fn();
  unregister = registerAccountSessionRefresher({ refresh: vi.fn(), invalidate });
  const fetchImpl = vi.fn(async () => Response.json({ code: "access_token_invalid", traceId: "req-123" }, { status: 401 }));
  vi.stubGlobal("fetch", fetchImpl);

  const response = await accountAuthenticatedFetch("https://forum.example.test/v1/pdf-annotations:sync", { headers: { Authorization: "Bearer token-a" } });

  expect(response.status).toBe(401);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(invalidate).not.toHaveBeenCalled();
});

test("an aborted request waiting for renewal is never dispatched", async () => {
  const controller = new AbortController(), fetchImpl = vi.fn();
  vi.stubGlobal("fetch", fetchImpl);
  unregister = registerAccountSessionRefresher({ refresh: async () => { controller.abort(); }, invalidate: vi.fn() });
  await expect(accountAuthenticatedFetch(session.endpoint, { signal: controller.signal, headers: { Authorization: "Bearer token-a" } })).rejects.toThrow();
  expect(fetchImpl).not.toHaveBeenCalled();
});

test.each([401, 403, 503])("handles a persistent %s without unbounded retry", async (status) => {
  const refresh = vi.fn(async () => {}), invalidate = vi.fn();
  unregister = registerAccountSessionRefresher({ refresh, invalidate });
  const fetchImpl = vi.fn(async () => new Response("{}", { status }));
  vi.stubGlobal("fetch", fetchImpl);
  expect((await accountAuthenticatedFetch(session.endpoint, { headers: { Authorization: "Bearer token-a" } })).status).toBe(status);
  expect(fetchImpl).toHaveBeenCalledTimes(status === 401 ? 2 : 1);
  expect(invalidate).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
});
