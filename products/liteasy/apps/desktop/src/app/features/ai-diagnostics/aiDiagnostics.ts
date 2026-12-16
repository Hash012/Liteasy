import { version as appVersion } from "../../../../package.json";
import {
  classifyAiError, diagnosticCode, isAiCancellation, tracePattern,
  type AiFeature, type AiMode, type AiPhase
} from "../../../../../../packages/shared/aiDiagnostics.mjs";
import { accountAuthenticatedFetch, AccountRequestNotDispatchedError } from "../account/accountAuthenticatedFetch";
import { accountActorStorageKey, captureAccountSessionRequest } from "../account/accountSessionBinding";
import { getAccountSessionGeneration, loadStoredAccountSession } from "../account/accountSessionStorage";
import type { AccountSession } from "../account/account.types";
import { enqueueAiDiagnostic, readAiDiagnostics, removeAiDiagnostics } from "./aiDiagnosticQueue";

export class AiDiagnosticError extends Error {
  constructor(message: string, readonly code: string, readonly status?: number, readonly traceId?: string, readonly phase?: AiPhase) {
    super(message);
  }
}

export function directStatusCode(status: number) {
  if (status === 401 || status === 403) return "direct_auth";
  if (status === 429) return "direct_limit";
  return status >= 500 ? "model_provider_unavailable" : "direct_rejected";
}

export type AiDiagnosticEvent = {
  id: string;
  attemptId: string;
  operationId: string;
  retryId?: string;
  outcome: "failed" | "recovered" | "created" | "started" | "succeeded" | "cancelled";
  capability?: string;
  durationMs?: number;
  taskStage?: string;
  feature: AiFeature;
  mode: AiMode;
  phase: AiPhase;
  code: string;
  traceId?: string;
  httpStatus?: number;
  occurredAt: string;
  version: string;
};

export const aiDiagnosticVersion = appVersion;
export const aiDiagnosticReady = "liteasy.ai-diagnostics-ready";
const preferencePrefix = "liteasy.ai-diagnostics.disabled.";
const preferenceRevisions = new Map<string, number>();
const uploads = new Map<string, AbortController>();
const preferencesUnavailable = new Set<string>();

function currentAccount() {
  try { return loadStoredAccountSession(); }
  catch { return null; }
}

function captureBinding(endpoint: string) {
  try { return captureAccountSessionRequest(endpoint); }
  catch { return undefined; }
}

function actorFor(session: AccountSession | null | undefined) {
  return session?.endpoint ? accountActorStorageKey(session, session.endpoint) : undefined;
}

export function aiDiagnosticsEnabled(session: AccountSession | null | undefined) {
  const actor = actorFor(session);
  if (!actor || preferencesUnavailable.has(actor)) return false;
  try { return localStorage.getItem(preferencePrefix + actor) !== "yes"; }
  catch { return false; }
}

export function discardAiDiagnostics(session: AccountSession | null | undefined) {
  const actor = actorFor(session);
  if (!actor) return;
  preferenceRevisions.set(actor, (preferenceRevisions.get(actor) ?? 0) + 1);
  uploads.get(actor)?.abort();
  void removeAiDiagnostics(actor).catch(() => undefined);
}

export function setAiDiagnosticsEnabled(session: AccountSession, enabled: boolean) {
  const actor = actorFor(session);
  if (!actor) return false;
  try {
    if (enabled) localStorage.removeItem(preferencePrefix + actor);
    else localStorage.setItem(preferencePrefix + actor, "yes");
    preferencesUnavailable.delete(actor);
  } catch { preferencesUnavailable.add(actor); }
  if (!enabled) discardAiDiagnostics(session);
  const active = aiDiagnosticsEnabled(session);
  if (active) globalThis.dispatchEvent?.(new Event(aiDiagnosticReady));
  return active;
}

export type AiDiagnosticAttempt = {
  attemptId: string;
  operationId: string;
  feature: AiFeature;
  retryId?: string;
  includeContext: boolean;
  trackRecovery: boolean;
};

export type AiOperation = ReturnType<typeof beginAiOperation>;

export function beginAiOperation(feature: AiFeature, mode: AiMode, options: { sameAuthority?: boolean; capability?: string; operationId?: string } = {}) {
  const session = currentAccount();
  const binding = session?.endpoint && aiDiagnosticsEnabled(session) ? captureBinding(session.endpoint) : undefined;
  const actor = binding?.actorKey;
  const revision = actor ? preferenceRevisions.get(actor) ?? 0 : 0;
  const operationId = options.operationId ?? crypto.randomUUID();
  const createdAt = Date.now();
  const failed = new Set<string>();
  const started = (retryId?: string): AiDiagnosticAttempt => ({
    attemptId: crypto.randomUUID(), operationId, feature, retryId,
    includeContext: Boolean(options.sameAuthority && current()),
    trackRecovery: Boolean(retryId && failed.has(retryId) && options.sameAuthority && current())
  });
  function current() {
    return Boolean(actor && binding?.generation === getAccountSessionGeneration() &&
      (preferenceRevisions.get(actor) ?? 0) === revision && aiDiagnosticsEnabled(session));
  }
  function record(attempt: AiDiagnosticAttempt, outcome: AiDiagnosticEvent["outcome"], error?: AiDiagnosticError, phase?: AiPhase, taskStage?: string) {
    if (!actor || !current()) return;
    const code = diagnosticCode(error?.code);
    const status = error?.status;
    const traceId = error?.traceId;
    const event: AiDiagnosticEvent = {
      ...(taskStage ? { taskStage } : {}),
      ...(options.capability ? { capability: options.capability, durationMs: Math.max(0, Date.now() - createdAt) } : {}),
      id: crypto.randomUUID(), attemptId: attempt.attemptId, operationId, ...(attempt.retryId ? { retryId: attempt.retryId } : {}), outcome, feature, mode, phase: phase ?? error?.phase ?? classifyAiError(code).phase,
      code, occurredAt: new Date().toISOString(), version: aiDiagnosticVersion,
      ...(typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? { httpStatus: status } : {}),
      ...((mode === "cloud" && options.sameAuthority || mode === "visualization") && traceId && tracePattern.test(traceId) ? { traceId } : {})
    };
    void enqueueAiDiagnostic(actor, event, current)
      .then(() => { if (current()) globalThis.dispatchEvent?.(new Event(aiDiagnosticReady)); }).catch(() => undefined);
  }
  return {
    start: started,
    lifecycle(attempt: AiDiagnosticAttempt, outcome: AiDiagnosticEvent["outcome"], error?: AiDiagnosticError, taskStage?: string) {
      if (options.capability) record(attempt, outcome, error, "execution", taskStage);
    },
    failure(attempt: AiDiagnosticAttempt, error: unknown, signal?: AbortSignal, phase?: AiPhase, fallback = "unknown") {
      if (isAiCancellation(error, signal) || error instanceof AccountRequestNotDispatchedError && error.code === "account_session_changed") return;
      if (attempt.retryId) failed.add(attempt.retryId);
      record(attempt, "failed", error instanceof AiDiagnosticError ? error :
        new AiDiagnosticError("", error instanceof AccountRequestNotDispatchedError ? "desktop_auth" : fallback), phase);
    },
    recovered(attempt: AiDiagnosticAttempt) {
      if (!attempt.retryId || !failed.delete(attempt.retryId)) return;
      record(attempt, "recovered");
    }
  };
}

export function aiDiagnosticsOwnsEndpoint(endpoint: string) {
  const sessionEndpoint = currentAccount()?.endpoint;
  return Boolean(sessionEndpoint && endpoint.replace(/\/+$/, "") === sessionEndpoint.replace(/\/+$/, ""));
}

export async function flushAiDiagnostics(endpoint: string, externalSignal: AbortSignal): Promise<boolean> {
  const session = currentAccount();
  const binding = captureBinding(endpoint);
  const actor = binding?.actorKey;
  if (!actor || !binding || !session || !aiDiagnosticsEnabled(session) || externalSignal.aborted || uploads.has(actor)) return false;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  externalSignal.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(cancel, 15_000);
  uploads.set(actor, controller);
  try {
    const events = await readAiDiagnostics(actor);
    if (!events.length || controller.signal.aborted) return false;
    binding.assertCurrent();
    if (!aiDiagnosticsEnabled(session)) return false;
    const response = await accountAuthenticatedFetch(`${binding.endpoint}/v1/account/diagnostics/ai`, {
      body: JSON.stringify({ schemaVersion: events.some(event => event.capability) ? 2 : 1, events }), method: "POST", signal: controller.signal,
      headers: { Authorization: `Bearer ${session.sessionId}`, "Content-Type": "application/json" }, redirect: "error"
    });
    if (!response.ok || controller.signal.aborted) return false;
    const payload = await response.json() as { acknowledged?: unknown };
    binding.assertCurrent();
    if (controller.signal.aborted || !Array.isArray(payload.acknowledged)) return false;
    const sent = new Set(events.map(({ id }) => id));
    const acknowledged = new Set<string>(payload.acknowledged.filter((id): id is string => typeof id === "string" && sent.has(id)));
    if (acknowledged.size) await removeAiDiagnostics(actor, acknowledged);
    return acknowledged.size === 25;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
    externalSignal.removeEventListener("abort", cancel);
    if (uploads.get(actor) === controller) uploads.delete(actor);
  }
}
