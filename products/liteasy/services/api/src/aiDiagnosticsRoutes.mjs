import { randomUUID } from "node:crypto";
import {
  aiFeatures, aiModes, aiPhases, aiQueueMaxAge, classifyAiError, diagnosticCode,
  isAiCancellation, tracePattern, uuidPattern, versionPattern
} from "../../../packages/shared/aiDiagnostics.mjs";
import { PlatformAdminError } from "./platformAdminRepository.mjs";

const reportFields = new Set(["id", "attemptId", "operationId", "retryId", "outcome", "feature", "mode", "phase", "code", "traceId", "httpStatus", "version", "occurredAt"]);
const taskFields = new Set([...reportFields, "capability", "durationMs", "taskStage"]);
const taskCapabilities = new Set(["paper_variables", "tree", "ppt", "thin_reading", "mindmap", "layered_graph", "comparison_table"]);
const queryFields = new Set(["view", "from", "to", "feature", "capability", "mode", "version", "subjectId", "traceId", "phase", "code", "cursor", "operationId", "attemptId", "origin"]);
const day = 86_400_000;
const isoTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const permittedReportModes = {
  cloud: aiFeatures.filter((feature) => feature !== "visualization"),
  direct: aiFeatures.filter((feature) => feature !== "visualization"),
  visualization: ["visualization"], chatgpt_plan: ["research"], codex: ["research"]
};

function fields(value, allowed) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every((key) => allowed.has(key));
}

function matches(value, pattern) {
  return typeof value === "string" && pattern.test(value);
}

function date(value) {
  if (!matches(value, isoTime)) return NaN;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return NaN;
  const [seconds, fraction = ""] = value.slice(0, -1).split(".");
  return new Date(parsed).toISOString() === `${seconds}.${fraction.padEnd(3, "0")}Z` ? parsed : NaN;
}

function eventRow(input) {
  return {
    ...(input.capability ? { capability: input.capability, duration_ms: input.durationMs, task_stage: input.taskStage } : {}),
    event_id: input.id, attempt_id: input.attemptId, operation_id: input.operationId, retry_id: input.retryId ?? null,
    outcome: input.outcome, feature: input.feature, mode: input.mode, phase: input.phase,
    code: input.code, trace_id: input.traceId ?? null, http_status: input.httpStatus ?? null,
    client_version: input.version ?? null, route: input.route ?? null, occurred_at: input.occurredAt
  };
}

export function desktopDiagnosticBatch(input, now = Date.now()) {
  if (!fields(input, new Set(["schemaVersion", "events"])) || ![1, 2].includes(input.schemaVersion) ||
    !Array.isArray(input.events) || input.events.length < 1 || input.events.length > 25) {
    throw new PlatformAdminError("ai_diagnostics_batch_invalid");
  }
  const acknowledged = new Set();
  const events = [];
  for (const item of input.events) {
    if (!matches(item?.id, uuidPattern)) throw new PlatformAdminError("ai_diagnostics_batch_invalid");
    if (acknowledged.has(item.id)) continue;
    acknowledged.add(item.id);
    const occurredAt = date(item.occurredAt);
    const task = input.schemaVersion === 2 && item.capability !== undefined;
    const valid = fields(item, task ? taskFields : reportFields) && matches(item.attemptId, uuidPattern) && matches(item.operationId, uuidPattern) &&
      (item.retryId === undefined || matches(item.retryId, uuidPattern)) &&
      (task ? (item.taskStage === undefined || ["sources", "generate", "validate", "save", "complete", "authoring", "repair"].includes(item.taskStage)) && taskCapabilities.has(item.capability) && Number.isInteger(item.durationMs) &&
        item.durationMs >= 0 && item.durationMs <= 2147483647 &&
        ["created", "started", "succeeded", "failed", "cancelled", "recovered"].includes(item.outcome)
        : ["failed", "recovered"].includes(item.outcome)) && aiModes.includes(item.mode) &&
      permittedReportModes[item.mode].includes(item.feature) && aiPhases.includes(item.phase) &&
      typeof item.code === "string" && diagnosticCode(item.code) === item.code &&
      (item.traceId === undefined || (["cloud", "visualization"].includes(item.mode) && matches(item.traceId, tracePattern))) &&
      (item.httpStatus === undefined || httpStatus(item.httpStatus)) && matches(item.version, versionPattern) &&
      (item.outcome === "failed" || ((task || item.retryId !== undefined) && item.code === "unknown" && item.traceId === undefined && item.httpStatus === undefined)) &&
      occurredAt >= now - aiQueueMaxAge && occurredAt <= now + 300_000;
    // Acknowledge invalid/expired events so an outdated client cannot block its whole queue.
    if (valid) events.push(eventRow({ ...item, occurredAt: new Date(Math.min(occurredAt, now)).toISOString() }));
  }
  return { acknowledged: [...acknowledged], events };
}

function httpStatus(value) {
  return Number.isInteger(value) && value >= 100 && value <= 599;
}

export function diagnosticQuery(input, now = Date.now()) {
  const invalid = () => new PlatformAdminError("ai_diagnostics_query_invalid");
  if (!fields(input, queryFields) || !["summary", "details"].includes(input.view)) throw invalid();
  const from = input.from === undefined ? now - day : date(input.from);
  const to = input.to === undefined ? now : date(input.to);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to > now + 300_000 || from >= to || to - from > 30 * day) throw invalid();
  const allowed = {
    feature: (value) => aiFeatures.includes(value),
    capability: (value) => taskCapabilities.has(value),
    mode: (value) => aiModes.includes(value),
    version: (value) => matches(value, versionPattern),
    subjectId: (value) => matches(value, /^[^\s\x00-\x1f\x7f]{1,300}$/u),
    traceId: (value) => matches(value, tracePattern),
    phase: (value) => aiPhases.includes(value),
    code: (value) => typeof value === "string" && diagnosticCode(value) === value,
    origin: (value) => ["server", "desktop"].includes(value),
    operationId: (value) => matches(value, /^[A-Za-z0-9._:-]{1,200}$/),
    attemptId: (value) => matches(value, /^[A-Za-z0-9._:-]{1,200}$/)
  };
  for (const [key, check] of Object.entries(allowed)) if (input[key] !== undefined && !check(input[key])) throw invalid();
  if ((input.operationId || input.attemptId) && (!input.subjectId || !input.mode || !input.origin || input.view !== "details")) throw invalid();
  let cursor;
  if (input.cursor !== undefined) {
    if (input.view !== "details" || !matches(input.cursor, /^[A-Za-z0-9_-]{1,4096}$/)) throw invalid();
    try { cursor = JSON.parse(Buffer.from(input.cursor, "base64url").toString()); } catch { throw invalid(); }
    if (!matches(cursor?.time, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/) || !Number.isFinite(Date.parse(cursor.time)) || !matches(cursor?.id, /^[^\x00-\x1f\x7f]{1,1024}$/u)) throw invalid();
  }
  return { ...input, from: new Date(Math.max(from, now - 30 * day)).toISOString(), to: new Date(to).toISOString(), cursor };
}

export async function handleAiDiagnostics({ request, url, runtime, config, readBody, send, traceId }) {
  if (request.method !== "POST") return false;
  const upload = url.pathname === "/v1/account/diagnostics/ai";
  const query = url.pathname === "/v1/admin/diagnostics/ai/query";
  if (!upload && !query) return false;
  const identity = await runtime.identityVerifier.verifyAuthorizationHeader(request.headers.authorization,
    upload ? "liteasy-desktop" : "liteasy-admin",
    upload ? config.identity?.desktopClientId : config.identity?.adminClientId);
  if (upload) {
    const { acknowledged, events } = desktopDiagnosticBatch(await readBody(32 * 1024));
    await runtime.aiDiagnosticsRepository.record(identity.subject, "desktop", events);
    send({ acknowledged });
  } else {
    const principal = await runtime.platformAdminRepository.principal(identity);
    if (!principal.roles.includes("platform_admin")) throw new PlatformAdminError("platform_admin_required", 403);
    const input = diagnosticQuery(await readBody(12 * 1024));
    send(await runtime.aiDiagnosticsRepository.query({ ...input, auditTraceId: traceId }, principal));
  }
  return true;
}

export function createServerAiReporter(repository, logger = console) {
  let pending = 0;
  return function report(context, error) {
    if (!repository || pending >= 64 || (error && isAiCancellation(error, context.signal))) return;
    if (!error && !context.trackRecovery) return;
    const code = diagnosticCode(error?.diagnosticCode ?? error?.code ?? (error ? "internal_error" : "unknown"));
    const classified = classifyAiError(code);
    const id = randomUUID();
    const event = eventRow({
      ...context, id, attemptId: context.attemptId ?? id, operationId: context.operationId ?? context.attemptId ?? id,
      outcome: error ? "failed" : "recovered", code, phase: error?.diagnosticPhase ?? classified.phase,
      httpStatus: context.httpStatus ?? (httpStatus(error?.status) ? error.status : error ? 500 : null), occurredAt: new Date().toISOString()
    });
    pending++;
    void Promise.resolve().then(() => repository.record(context.subjectId, "server", [event])).catch((failure) => {
      if (failure?.code !== "account_deletion_started") logger.warn?.("[ai-diagnostics] write_failed", { traceId: context.traceId });
    }).finally(() => { pending--; });
  };
}

export function modelDiagnosticContext(request, subjectId, attemptId, traceId) {
  const raw = request.headers["x-liteasy-ai-context"];
  const [feature, operationId, version, retryId, recovery, extra] = typeof raw === "string" && raw.length < 150 ? raw.split(";") : [];
  const valid = extra === undefined && aiFeatures.includes(feature) && feature !== "visualization" &&
    matches(operationId, uuidPattern) && matches(version, versionPattern) && (retryId === "" || matches(retryId, uuidPattern)) && ["0", "1"].includes(recovery);
  return {
    subjectId, attemptId, traceId, mode: "cloud", feature: valid ? feature : "other",
    route: "cloud-default", operationId: valid ? operationId : undefined, version: valid ? version : undefined,
    retryId: valid && retryId ? retryId : undefined, trackRecovery: valid && Boolean(retryId) && recovery === "1"
  };
}
