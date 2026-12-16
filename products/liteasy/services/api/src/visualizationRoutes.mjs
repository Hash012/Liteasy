import { requireFreshMfa } from "./identityVerifier.mjs";
import { normalizeVisualizationAuditQuery, VisualizationServiceError } from "./visualizationService.mjs";

const adminReadQueryKeys = new Map([
  ["/v1/admin/visualization/dashboard/account-quota", new Set(["subjectId"])],
  ["/v1/admin/visualization/dashboard/samples", new Set()],
  ["/v1/admin/visualization/dashboard", new Set(["from", "to"])],
  ["/v1/admin/visualization/dashboard/details", new Set(["from", "to", "kind", "state", "subjectId", "routeId", "operation", "traceId", "cursor"])],
  ["/v1/admin/visualization/dashboard/feedback", new Set(["from", "to", "action", "modality", "cursor", "traceId"])],
  ["/v1/admin/visualization/providers", new Set()],
  ["/v1/admin/visualization/usage", new Set(["limit", "subjectId"])],
  ["/v1/admin/visualization/audit", new Set(["action", "from", "limit", "subjectId", "to"])]
]);
const activeGenerationStates = new Set(["cancel_requested", "queued", "running"]);

function exactObject(value, fields, code) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).some((key) => !fields.has(key))) {
    throw new VisualizationServiceError(code);
  }
  return value;
}

function requestIdentifier(value, code, maximum = 200) {
  if (typeof value !== "string" || value.length > maximum || !/^[A-Za-z0-9._:-]+$/.test(value)) {
    throw new VisualizationServiceError(code);
  }
  return value;
}

function accountStartInput(value) {
  const input = exactObject(
    value,
    new Set(["artifactId", "nodeId", "requestId", "requestedArtifactCount", "source"]),
    "visualization_request_invalid"
  );
  if (!Number.isSafeInteger(input.requestedArtifactCount) ||
    input.requestedArtifactCount < 1 || input.requestedArtifactCount > 2) {
    throw new VisualizationServiceError("visualization_requested_count_invalid");
  }
  return {
    artifactId: requestIdentifier(input.artifactId, "visualization_artifact_id_invalid", 160),
    nodeId: requestIdentifier(input.nodeId, "visualization_node_id_invalid", 160),
    requestId: requestIdentifier(input.requestId, "visualization_request_id_invalid"),
    ...(input.source !== undefined ? { source: input.source } : {}),
    requestedArtifactCount: input.requestedArtifactCount
  };
}

function accountCancelInput(value) {
  const input = exactObject(value, new Set(["idempotencyKey"]), "visualization_cancel_invalid");
  const idempotencyKey = requestIdentifier(input.idempotencyKey, "idempotency_key_invalid");
  if (idempotencyKey.length < 8) throw new VisualizationServiceError("idempotency_key_invalid");
  return { idempotencyKey };
}

function accountRequestId(pathname) {
  const match = pathname.match(/^\/v1\/account\/visualization\/requests\/([A-Za-z0-9._:-]{1,200})(\/cancel)?$/);
  return match ? { cancel: Boolean(match[2]), requestId: match[1] } : null;
}

function sendGenerationProjection(sendJson, response, projection) {
  sendJson(response, activeGenerationStates.has(projection?.status) ? 202 : 200, projection);
}

function adminReadInput(url) {
  const allowed = adminReadQueryKeys.get(url.pathname);
  const input = {};
  for (const [key, value] of url.searchParams) {
    if (!allowed?.has(key) || Object.hasOwn(input, key)) {
      throw new VisualizationServiceError("visualization_query_invalid");
    }
    input[key] = value;
  }
  return url.pathname === "/v1/admin/visualization/audit"
    ? normalizeVisualizationAuditQuery(input)
    : input;
}

async function desktopIdentity(runtime, request) {
  return runtime.identityVerifier.verifyAuthorizationHeader(
    request.headers.authorization,
    "liteasy-desktop"
  );
}

async function adminPrincipal(runtime, request, { fresh = false, environment, clientId } = {}) {
  const identity = await runtime.identityVerifier.verifyAuthorizationHeader(
    request.headers.authorization,
    "liteasy-admin",
    clientId
  );
  if (fresh) requireFreshMfa(identity, { environment });
  return runtime.platformAdminRepository.principal(identity);
}

export async function handleVisualizationRequest({
  config,
  readJsonBody,
  reportAi,
  request,
  response,
  runtime,
  sendJson,
  traceId,
  url
}) {
  if (request.method === "POST" && url.pathname === "/v1/account/visualization/feedback") {
    const identity = await desktopIdentity(runtime, request);
    const input = exactObject(await readJsonBody(request, 1024), new Set(["artifactId", "action"]), "visualization_feedback_invalid");
    const artifactId = requestIdentifier(input.artifactId, "visualization_artifact_id_invalid", 160);
    if (!["helpful", "incorrect_content", "incorrect_relationship", "display_issue", "not_grounded"].includes(input.action)) {
      throw new VisualizationServiceError("visualization_feedback_invalid");
    }
    const requestId = await runtime.visualizationGenerationRepository.feedback(identity.subject, artifactId, input.action);
    if (!requestId) throw new VisualizationServiceError("visualization_artifact_not_found", 404);
    sendJson(response, 200, { artifactId, requestId });
    return true;
  }

  if (request.method === "POST" && url.pathname === "/v1/account/visualization/requests") {
    const identity = await desktopIdentity(runtime, request);
    try {
      const input = accountStartInput(await readJsonBody(request, 160 * 1024));
      const projection = await runtime.visualizationOrchestrationService.start(identity.subject, input, traceId);
      sendGenerationProjection(sendJson, response, projection);
    } catch (error) {
      if (!request.aborted && !response.destroyed) {
        reportAi?.({ subjectId: identity.subject, feature: "visualization", mode: "visualization", traceId, attemptId: traceId.slice(6) }, error);
      }
      throw error;
    }
    return true;
  }

  const accountRequest = accountRequestId(url.pathname);
  if (request.method === "GET" && accountRequest && !accountRequest.cancel) {
    const identity = await desktopIdentity(runtime, request);
    if ([...url.searchParams].length > 0) throw new VisualizationServiceError("visualization_query_invalid");
    const projection = await runtime.visualizationOrchestrationService.status(
      identity.subject,
      requestIdentifier(accountRequest.requestId, "visualization_request_id_invalid")
    );
    sendGenerationProjection(sendJson, response, projection);
    return true;
  }

  if (request.method === "POST" && accountRequest?.cancel) {
    const identity = await desktopIdentity(runtime, request);
    const input = accountCancelInput(await readJsonBody(request, 16 * 1024));
    sendJson(response, 200, await runtime.visualizationOrchestrationService.cancel(
      identity.subject,
      requestIdentifier(accountRequest.requestId, "visualization_request_id_invalid"),
      input,
      traceId
    ));
    return true;
  }

  if (request.method === "GET" && url.pathname === "/v1/account/capabilities") {
    const identity = await desktopIdentity(runtime, request);
    const developerDiagnostics = config.environment !== "production" &&
      await runtime.platformAdminRepository.hasRole(identity.subject, "developer_diagnostics");
    const multimodalVisualization = await runtime.visualizationService.accountCapability(identity.subject);
    sendJson(response, 200, { developerDiagnostics, multimodalVisualization });
    return true;
  }

  if (request.method === "POST" && url.pathname === "/v1/account/preferences/multimodal-visualization/set") {
    const identity = await desktopIdentity(runtime, request);
    const body = await readJsonBody(request);
    sendJson(response, 200, await runtime.visualizationService.setPreference(identity.subject, {
      ...body,
      traceId
    }));
    return true;
  }

  const adminReads = new Map([
    ["/v1/admin/visualization/dashboard/account-quota", "dashboardAccountQuota"],
    ["/v1/admin/visualization/dashboard/samples", "dashboardSamples"],
    ["/v1/admin/visualization/dashboard", "dashboard"],
    ["/v1/admin/visualization/dashboard/details", "dashboardDetails"],
    ["/v1/admin/visualization/dashboard/feedback", "feedbackDetails"],
    ["/v1/admin/visualization/providers", "listProviderRoutes"],
    ["/v1/admin/visualization/usage", "listUsage"],
    ["/v1/admin/visualization/audit", "listAudit"]
  ]);
  if (request.method === "GET" && adminReads.has(url.pathname)) {
    const clientId = url.pathname.startsWith("/v1/admin/visualization/dashboard") ? config.identity?.adminClientId : undefined;
    const principal = await adminPrincipal(runtime, request, { clientId });
    const input = adminReadInput(url);
    sendJson(response, 200, await runtime.visualizationService[adminReads.get(url.pathname)](principal, input));
    return true;
  }

  if (request.method === "POST" && url.pathname === "/v1/admin/visualization/entitlements/get") {
    const principal = await adminPrincipal(runtime, request);
    sendJson(response, 200, await runtime.visualizationService.getEntitlement(
      principal,
      await readJsonBody(request)
    ));
    return true;
  }

  const adminMutations = new Map([
    ["/v1/admin/visualization/providers/save", "saveProviderRoute"],
    ["/v1/admin/visualization/providers/delete", "deleteProviderRoute"],
    ["/v1/admin/visualization/providers/test", "testProviderRoute"],
    ["/v1/admin/visualization/entitlements/set", "setEntitlement"]
  ]);
  if (request.method === "POST" && adminMutations.has(url.pathname)) {
    const principal = await adminPrincipal(runtime, request, { fresh: true, environment: config.environment });
    const controller = new AbortController();
    request.once("aborted", () => controller.abort());
    const input = { ...await readJsonBody(request), traceId };
    sendJson(response, 200, await runtime.visualizationService[adminMutations.get(url.pathname)](
      principal,
      input,
      controller.signal
    ));
    return true;
  }

  if (request.method === "POST" && new Set([
    "/v1/internal/visualization/generate",
    "/v1/internal/visualization/submit"
  ]).has(url.pathname)) {
    await runtime.identityVerifier.verifyServiceAuthorizationHeader(
      request.headers.authorization,
      {
        clientId: config.identity.visualizationServiceClientId,
        requiredScope: "visualization:generate"
      }
    );
    const body = await readJsonBody(request, 12 * 1024 * 1024);
    const controller = new AbortController();
    request.once("aborted", () => controller.abort());
    const method = url.pathname.endsWith("/submit") ? "submit" : "generate";
    sendJson(response, 200, await runtime.visualizationService[method](
      body.subjectId,
      body.input,
      { signal: controller.signal, traceId }
    ));
    return true;
  }

  return false;
}
