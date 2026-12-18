import { AiDiagnosticError, beginAiOperation, type AiOperation } from "../ai-diagnostics/aiDiagnostics";
import { tracePattern } from "../../../../../../packages/shared/aiDiagnostics.mjs";
import { accountAuthenticatedFetch } from "../account/accountAuthenticatedFetch";
import type {
  ThinReadingVisualizationGenerationRequest,
  ThinReadingVisualizationOmissionReason
} from "../artifacts/artifact.types";
import type { MultimodalVisualizationCapability } from "../account/accountCapabilitiesClient";
import { parseVisualizationArtifact } from "./visualizationArtifact.schema";
import type { VisualizationArtifactV1 } from "./visualizationArtifact.types";
import {
  createVisualizationPendingRequestStore,
  type PendingVisualizationRequest
} from "./visualizationPendingRequestStore";

type HttpResponse = {
  json(): Promise<unknown>;
  ok: boolean;
  status: number;
};

type ClientInput = {
  endpoint: string;
  issuer: string;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<HttpResponse>;
  getAccessToken: () => string | undefined;
  getCapability: () => MultimodalVisualizationCapability;
  now?: () => Date;
  retainUntilSaved?: boolean;
  setTimeoutImpl?: typeof setTimeout;
  storage?: Storage;
  subjectId: string;
  workspace?: string;
};

type VisualizationCancellationReason = "preference_disabled" | "user_cancelled" | "workflow_disposed";

const activeStates = new Set(["cancel_requested", "queued", "running"]);
const terminalStates = new Set(["cancelled", "failed", "omitted", "succeeded"]);

export class VisualizationOrchestrationClientError extends Error {
  constructor(public readonly reasonCode: ThinReadingVisualizationOmissionReason, readonly diagnostic?: AiDiagnosticError, readonly fromTerminal = false) {
    super(reasonCode);
  }
}

function reason(code: unknown): ThinReadingVisualizationOmissionReason {
  if (code === "source_access_revoked") return "source_access_revoked";
  if (code === "capability_unauthorized") return "capability_unavailable";
  if (code === "quota_exhausted") return "quota_unavailable";
  if (code === "stale_artifact" || code === "cancelled") return "stale_request";
  if (code === "evidence_invalid" || code === "validation_failed") return "result_invalid";
  if (code === "provider_unavailable") return "service_unavailable";
  if (code === "provider_timeout") return "provider_timeout";
  if (code === "preference_disabled" || code === "modality_unavailable") return code;
  return "generation_failed";
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[]) {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function endpoint(value: string) {
  const url = new URL(value);
  if (!new Set(["http:", "https:"]).has(url.protocol)) throw new Error("visualization_endpoint_invalid");
  return value.replace(/\/+$/, "");
}

function preflightCapability(capability: MultimodalVisualizationCapability, request: ThinReadingVisualizationGenerationRequest) {
  if (!capability.allowed) return "capability_unavailable";
  if (!capability.enabled) return "preference_disabled";
  if (!capability.serviceAvailable) return "service_unavailable";
  if (!capability.quota.available) return "quota_unavailable";
  if (request.requestedArtifactCount === 2 && !capability.explicitRequestsAllowed) {
    return "explicit_request_unavailable";
  }
  if (!request.candidateModalities.some((modality) => capability.availableModalities.includes(modality))) {
    return "modality_unavailable";
  }
  return null;
}

function wait(milliseconds: number, signal: AbortSignal, setTimeoutImpl: typeof setTimeout) {
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeoutImpl(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function createVisualizationOrchestrationClient({
  endpoint: endpointInput,
  fetchImpl = accountAuthenticatedFetch,
  getAccessToken,
  getCapability,
  issuer,
  now = () => new Date(),
  retainUntilSaved = false,
  setTimeoutImpl = setTimeout,
  storage,
  subjectId,
  workspace
}: ClientInput) {
  const baseUrl = endpoint(endpointInput);
  const store = createVisualizationPendingRequestStore({ endpoint: baseUrl, issuer, now, storage, subjectId, workspace });

  async function request(path: string, init: RequestInit, signal?: AbortSignal) {
    const token = getAccessToken()?.trim();
    if (!token) throw new VisualizationOrchestrationClientError("capability_unavailable");
    const response = await fetchImpl(`${baseUrl}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {})
      },
      signal
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const data = record(payload);
      const code = typeof data?.code === "string" ? data.code : "unknown";
      const traceId = typeof data?.traceId === "string" && tracePattern.test(data.traceId) ? data.traceId : undefined;
      const diagnostic = new AiDiagnosticError("", [401, 403].includes(response.status) && code === "unknown" ? "desktop_auth" : code, response.status, traceId);
      if (response.status === 401 || (response.status === 403 && code !== "source_access_revoked")) {
        throw new VisualizationOrchestrationClientError("capability_unavailable", diagnostic);
      }
      throw new VisualizationOrchestrationClientError(reason(code), diagnostic);
    }
    return payload;
  }

  async function terminalResult(value: unknown, pending: PendingVisualizationRequest) {
    const payload = record(value);
    if (!payload || !exactKeys(payload, [
      "artifacts", "reasonCode", "requestId", "resultArtifactIds", "retryAfterMs", "status"
    ]) || payload.requestId !== pending.requestId || typeof payload.status !== "string" ||
      !terminalStates.has(payload.status)) {
      throw new VisualizationOrchestrationClientError("result_invalid");
    }
    if (payload.status !== "succeeded") {
      store.remove(pending.requestId);
      throw new VisualizationOrchestrationClientError(reason(payload.reasonCode), undefined, true);
    }
    if (!Array.isArray(payload.artifacts) || !Array.isArray(payload.resultArtifactIds) ||
      payload.artifacts.length < 1 || payload.artifacts.length > pending.requestedArtifactCount ||
      payload.resultArtifactIds.length !== payload.artifacts.length ||
      !payload.resultArtifactIds.every((artifactId) => typeof artifactId === "string")) {
      throw new VisualizationOrchestrationClientError("result_invalid");
    }
    const resultArtifactIds = payload.resultArtifactIds as string[];
    let artifacts: VisualizationArtifactV1[];
    try {
      artifacts = payload.artifacts.map(parseVisualizationArtifact);
    } catch {
      throw new VisualizationOrchestrationClientError("result_invalid");
    }
    if (artifacts.some((artifact, index) => (
      artifact.artifactId !== resultArtifactIds[index] || artifact.nodeId !== pending.nodeId
    ))) {
      throw new VisualizationOrchestrationClientError("result_invalid");
    }
    if (!retainUntilSaved) store.remove(pending.requestId);
    return artifacts;
  }

  async function poll(pending: PendingVisualizationRequest, signal: AbortSignal, initial?: unknown) {
    let payload = initial;
    while (true) {
      const current = record(payload);
      if (current?.status && terminalStates.has(String(current.status))) return terminalResult(current, pending);
      if (payload !== undefined && (!current || !activeStates.has(String(current.status)) ||
        current.requestId !== pending.requestId ||
        // Status GET includes an empty artifacts array while the initial POST can omit it.
        (current.artifacts !== undefined && (!Array.isArray(current.artifacts) || current.artifacts.length !== 0)) ||
        !exactKeys(current, ["artifacts", "requestId", "resultArtifactIds", "retryAfterMs", "status"]))) {
        throw new VisualizationOrchestrationClientError("result_invalid");
      }
      const delay = Math.max(250, Math.min(2_000,
        Number.isSafeInteger(current?.retryAfterMs) ? Number(current?.retryAfterMs) : 500
      ));
      if (payload !== undefined) await wait(delay, signal, setTimeoutImpl);
      payload = await request(
        `/v1/account/visualization/requests/${encodeURIComponent(pending.requestId)}`,
        { method: "GET" },
        signal
      );
    }
  }

  async function diagnosed<T>(phase: "admission" | "poll", signal: AbortSignal, run: () => Promise<T>, operation: AiOperation) {
    const attempt = operation.start();
    try {
      return await run();
    } catch (error) {
      const local = error instanceof VisualizationOrchestrationClientError ? error : undefined;
      // Terminal job state is already counted by the service. A traced start failure
      // uses the request's server-issued UUID so both observations can be matched.
      if (!local?.fromTerminal) {
        const trace = phase === "admission" ? local?.diagnostic?.traceId : undefined;
        const observed = trace ? { ...attempt, attemptId: trace.slice(6) } : attempt;
        operation.failure(observed, local?.diagnostic ?? error, signal, phase,
          error instanceof TypeError ? "desktop_network" : local?.reasonCode === "result_invalid" ? "desktop_response_invalid" : "unknown");
      }
      throw error;
    }
  }

  return {
    acknowledge(requestId: string) { store.remove(requestId); },
    async cancel(input: {
      artifactId: string;
      nodeId: string;
      reason: VisualizationCancellationReason;
      requestId: string;
    }) {
      const controller = new AbortController();
      const timer = setTimeoutImpl(() => controller.abort(), 1_000);
      try {
        await request(`/v1/account/visualization/requests/${encodeURIComponent(input.requestId)}/cancel`, {
          body: JSON.stringify({ idempotencyKey: `${input.requestId}:cancel:${input.reason}` }),
          method: "POST"
        }, controller.signal);
        store.remove(input.requestId);
      } catch {
        // Pending coordinates remain available for recovery when cancellation is unconfirmed.
      } finally {
        clearTimeout(timer);
      }
    },
    pending() {
      return store.list();
    },
    async resumeAndWait(pending: PendingVisualizationRequest, signal: AbortSignal) {
      try {
        return await diagnosed("poll", signal, () => poll(pending, signal), beginAiOperation("visualization", "visualization"));
      } catch (error) {
        if (error instanceof VisualizationOrchestrationClientError && error.diagnostic?.status === 404) store.remove(pending.requestId);
        throw error;
      }
    },
    async startAndWait(generation: ThinReadingVisualizationGenerationRequest) {
      const denied = preflightCapability(getCapability(), generation);
      if (denied) throw new VisualizationOrchestrationClientError(denied);
      const pending: PendingVisualizationRequest = {
        artifactId: generation.artifactId,
        createdAt: now().toISOString(),
        nodeId: generation.nodeId,
        requestId: generation.requestId,
        requestedArtifactCount: generation.requestedArtifactCount
      };
      store.put(pending);
      const operation = beginAiOperation("visualization", "visualization");
      const initial = await diagnosed("admission", generation.signal, () => request("/v1/account/visualization/requests", {
        body: JSON.stringify({
          artifactId: generation.artifactId,
          nodeId: generation.nodeId,
          requestId: generation.requestId,
          requestedArtifactCount: generation.requestedArtifactCount,
          ...(generation.source ? { source: generation.source } : {})
        }),
        method: "POST"
      }, generation.signal), operation).catch((error: unknown) => {
        if (error instanceof VisualizationOrchestrationClientError && error.diagnostic?.status &&
            [400, 401, 403, 404, 409, 413, 422, 429].includes(error.diagnostic.status)) store.remove(pending.requestId);
        throw error;
      });
      return diagnosed("poll", generation.signal, () => poll(pending, generation.signal, initial), operation);
    }
  };
}

export type VisualizationOrchestrationClient = ReturnType<typeof createVisualizationOrchestrationClient>;
