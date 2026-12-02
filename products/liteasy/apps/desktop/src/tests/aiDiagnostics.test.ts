import "fake-indexeddb/auto";
import { clearStoredAccountSession, storeAccountSession } from "../app/features/account/accountSessionStorage";
import { accountActorStorageKey } from "../app/features/account/accountSessionBinding";
import type { AccountSession } from "../app/features/account/account.types";
import {
  AiDiagnosticError, beginAiOperation, discardAiDiagnostics, flushAiDiagnostics, setAiDiagnosticsEnabled
} from "../app/features/ai-diagnostics/aiDiagnostics";
import { readAiDiagnostics, removeAiDiagnostics } from "../app/features/ai-diagnostics/aiDiagnosticQueue";
import { getActiveModelProvider, getModelForSettings } from "../app/features/models/modelPolicy";
import { createModelGatewayFromSettings } from "../app/features/models/modelRuntime";
import { createSettingsStore } from "../app/features/settings/settings.store";

const endpoint = "https://api.liteasy.test";
const issuer = "https://identity.liteasy.test/realms/liteasy";
const account = (userId: string) => ({
  endpoint, issuer, email: `${userId}@test.invalid`, expiresAt: new Date(Date.now() + 60_000).toISOString(),
  name: userId, sessionId: `${userId}-session`, userId
} satisfies AccountSession);
const actor = (session: AccountSession) => accountActorStorageKey(session, session.endpoint!)!;

afterEach(async () => {
  clearStoredAccountSession();
  localStorage.clear();
  await Promise.all(["reader-a", "reader-b"].map((name) => removeAiDiagnostics(actor(account(name)))));
  vi.unstubAllGlobals();
});

test("queues classified direct errors and sends only acknowledged structured fields when online", async () => {
  const session = account("reader-a");
  storeAccountSession(session);
  const operation = beginAiOperation("quick_ask", "direct");
  const retry = crypto.randomUUID();
  const failed = operation.start(retry);
  operation.failure(failed, new AiDiagnosticError("api-key http://private.test full-prompt", "direct_limit", 429));
  operation.failure(operation.start(), new DOMException("Cancelled", "AbortError"));
  expect((await readAiDiagnostics(actor(session))).map(({ code }) => code)).toEqual(["direct_limit"]);
  const success = operation.start(retry);
  operation.recovered(success);
  const request = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const posted = JSON.parse(String(init?.body));
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer reader-a-session");
    expect(JSON.stringify(posted)).not.toMatch(/api-key|private\.test|full-prompt|reader-a/);
    expect(posted.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ attemptId: failed.attemptId, code: "direct_limit", httpStatus: 429, phase: "provider", outcome: "failed" }),
      expect.objectContaining({ attemptId: success.attemptId, retryId: retry, outcome: "recovered" })
    ]));
    return Response.json({ acknowledged: [posted.events.find((item: { outcome: string }) => item.outcome === "failed").id] });
  });
  vi.stubGlobal("fetch", request);
  await flushAiDiagnostics(endpoint, new AbortController().signal);
  expect(request).toHaveBeenCalledWith(`${endpoint}/v1/account/diagnostics/ai`, expect.any(Object));
  expect(await readAiDiagnostics(actor(session))).toMatchObject([{ outcome: "recovered" }]);
});

test("isolates account switches, preserves unacknowledged work, and clears on opt-out or logout", async () => {
  const a = account("reader-a");
  const b = account("reader-b");
  storeAccountSession(a);
  const operation = beginAiOperation("assistant", "direct");
  operation.failure(operation.start(), new AiDiagnosticError("secret", "direct_auth", 401));
  expect(await readAiDiagnostics(actor(a))).toHaveLength(1);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
  await flushAiDiagnostics(endpoint, new AbortController().signal);
  expect(await readAiDiagnostics(actor(a))).toHaveLength(1);
  storeAccountSession(b);
  operation.failure(operation.start(), new Error("previous owner's callback"));
  expect(await readAiDiagnostics(actor(b))).toEqual([]);
  expect(await readAiDiagnostics(actor(a))).toHaveLength(1);
  const bOperation = beginAiOperation("assistant", "direct");
  bOperation.failure(bOperation.start(), new AiDiagnosticError("network", "desktop_network"));
  expect(await readAiDiagnostics(actor(b))).toHaveLength(1);
  expect(setAiDiagnosticsEnabled(b, false)).toBe(false);
  bOperation.failure(bOperation.start(), new Error("late callback"));
  expect(await readAiDiagnostics(actor(b))).toEqual([]);
  storeAccountSession(a);
  discardAiDiagnostics(a);
  operation.failure(operation.start(), new Error("late callback"));
  expect(await readAiDiagnostics(actor(a))).toEqual([]);
});

test("public model gateway preserves cloud traces and confirms only explicit retries", async () => {
  const session = account("reader-a");
  storeAccountSession(session);
  const settings = { ...createSettingsStore().getState(), "models.cloud_proxy_endpoint": endpoint, "models.connection_mode": "cloud" as const };
  const traceId = `trace_${crypto.randomUUID()}`;
  const cloudTransport = vi.fn<import("../app/features/models/modelHttpClient").ModelTransport>()
    .mockResolvedValueOnce(Response.json({ code: "model_platform_quota_exhausted", traceId }, { status: 429 }))
    .mockImplementation(async () => Response.json({ answer: "ok" }));
  const gateway = createModelGatewayFromSettings(settings, { cloudTransport, feature: "thin_reading" });
  const model = { provider: getActiveModelProvider(settings), model: getModelForSettings(settings), prompt: "private question" };
  const retry = crypto.randomUUID();
  await expect(gateway.generateAnswer({ ...model, diagnosticRetryId: retry })).rejects.toMatchObject({
    code: "model_platform_quota_exhausted", traceId
  });
  await gateway.generateAnswer(model);
  await gateway.generateAnswer({ ...model, diagnosticRetryId: retry });
  const calls = cloudTransport.mock.calls.map(([request]) => request.headers);
  expect(calls[2]["X-Liteasy-AI-Context"].endsWith(`;${retry};1`)).toBe(true);
  expect(calls[1]["X-Liteasy-AI-Context"].endsWith(";;0")).toBe(true);
  expect(await readAiDiagnostics(actor(session))).toEqual(expect.arrayContaining([
    expect.objectContaining({ attemptId: calls[0]["X-Idempotency-Key"], feature: "thin_reading", traceId, outcome: "failed" }),
    expect.objectContaining({ attemptId: calls[2]["X-Idempotency-Key"], outcome: "recovered" })
  ]));
  expect(setAiDiagnosticsEnabled(session, false)).toBe(false);
  await gateway.generateAnswer(model);
  expect(cloudTransport.mock.calls.at(-1)?.[0].headers).not.toHaveProperty("X-Liteasy-AI-Context");
});
