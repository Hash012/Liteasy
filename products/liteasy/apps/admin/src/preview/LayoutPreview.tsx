import { FluentProvider, MessageBar, MessageBarBody, webLightTheme } from "@fluentui/react-components";
import { AdminWorkspace } from "../AdminWorkspace";
import { createAdminApiClient } from "../api";
import type { AdminView } from "../adminRoutes";
import type { AdminSession, ProviderConfiguration, VisualizationDashboardData, VisualizationProviderRoute } from "../types";
import "../styles.css";

const pages = ["overview", "accounts", "diagnostics", "visualization", "quotas"] as const satisfies readonly [AdminView, ...AdminView[]];
const origin = "https://provider.example";
const reference = "viz-secret:example";
const date = new Date().toISOString();
const subjectId = "layout-preview";
const session: AdminSession = { accessToken: "layout-preview", expiresAt: date, mode: "oauth", subjectId };
const account = { subjectId, email: "admin@example.test", nickname: "预览管理员", status: "active", grants: [] };
const providers: ProviderConfiguration = {
  available: true,
  connections: [{ reference, origin, baseUrl: `${origin}/v1`, name: "示例 AI 服务商", purpose: "llm", configured: true, revision: 1 }],
  chatModels: [{ id: "example-chat", reference, origin, model: "example-chat", reasoningEffort: "high", revision: 1, enabled: true, tested: true }],
  retrieval: { configured: true, revision: 1 }
};
const route: VisualizationProviderRoute = {
  circuitFailures: 0, circuitOpenUntil: null, circuitState: "closed", dataClasses: ["paper"], enabled: true,
  endpoint: `${origin}/v1/chat/completions`, maxConcurrency: 2, modalities: ["semantic_graph"],
  model: "example-chat", operations: ["structured_generation", "validation"], priority: 100,
  providerId: "example", region: "global", revision: 1, routeId: "example-structured",
  secretRef: reference, timeoutMs: 30000, updatedAt: date, updatedBy: subjectId
};
const dashboard: VisualizationDashboardData = {
  asOf: date,
  days: Array.from({ length: 7 }, (_, index) => { const day = new Date(Date.now() - index * 86_400_000).toISOString().slice(0, 10); return { day, total: 12 - index, succeeded: 10 - index, failed: 1, cancelled: 0, omitted: 0, unfinished: 1 }; }).reverse(),
  queue: { queued: 0, running: 1, cancelRequested: 0 },
  routes: [{
    routeId: route.routeId, providerId: route.providerId, model: route.model, enabled: true, circuit: "closed", circuitUntil: null,
    operation: "structured_generation", total: 11, failed: 1, timedOut: 0, samples: 11, p50Ms: 1800, p95Ms: 3100
  }],
  artifacts: [{ modality: "semantic_graph", state: "validated", total: 10 }],
  usage: { settled: "10", reserved: "1", released: "1", cacheReuse: 0 },
  costs: [{ currency: "USD", amount: "0.01" }],
  coverage: { total: 11, recorded: 11 }
};

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date(date));
const days = Array.from({ length: 30 }, (_, index) => {
  const day = new Date(Date.parse(today) - index * 86_400_000).toISOString().slice(0, 10);
  const inputTokens = 60_000 + (index * 139_113) % 710_000;
  return { day, inputTokens, outputTokens: 4000, cachedTokens: 12_000, totalTokens: inputTokens + 4000,
    available: index < 24, partial: index === 23 };
});
let limitTokens = 200_000_000;
let revision = 1;
const totals = [{ subjectId: "example-user", displayName: "示例用户", totalTokens: 123_456, dailyTokens: 64_000 }];
const stats = { today, startedAt: date, updatedAt: date, directoryUpdatedAt: date, meteringEnabled: true };

const responses = new Map<string, unknown>([
  ["GET /v1/admin/me", { authentication: { fresh: true, methods: ["pwd", "mfa"] }, principal: { grants: [], roles: ["platform_admin"], subjectId } }],
  ["GET /v1/admin/accounts", { accounts: [{ ...account, createdAt: date, roles: ["platform_admin"] }], next: null }],
  ["POST /v1/admin/accounts/resolve", { accounts: [account], partial: false }],
  ["GET /v1/admin/model-policy", {
    cloudProxyEndpoint: "https://api.example.test", defaultProvider: "openai",
    policyVersion: "preview-1", revision: 1, syncedAt: date, updatedBy: subjectId
  }],
  ["GET /v1/admin/provider-connections", providers],
  ["GET /v1/admin/retrieval-sources", { sources: [{
    baseUrl: "https://api.semanticscholar.org/graph/v1/paper/search", connectorType: "semantic_scholar",
    enabled: true, name: "Semantic Scholar", revision: 1, sourceId: "preview-scholar", sourceKind: "database",
    updatedAt: date, updatedBy: subjectId
  }] }],
  ["GET /v1/admin/visualization/providers", { routes: [route] }],
  ["GET /v1/admin/visualization/dashboard", dashboard],
  ["GET /v1/admin/visualization/dashboard/details", { items: [{ id: "req_2026_001", requestId: "req_2026_001", subjectId: "example-user", state: "succeeded", reason: null, traceId: "trace_2026_001", createdAt: date, updatedAt: date, attempts: 1, artifactIds: ["artifact_2026_001"] }], next: null }],
  ["GET /v1/admin/visualization/dashboard/samples", { configured: false, requests: [] }],
  ["GET /v1/admin/visualization/dashboard/account-quota", { quota: {
    totalTokens: 64_000, limitTokens: 5_000_000, reservedTokens: 1000
  } }],
  ["GET /v1/admin/visualization/usage", { rows: [] }],
  ["GET /v1/admin/visualization/audit", { rows: [] }],
  ["POST /v1/admin/visualization/entitlements/get", { entitlement: {
    allowed: true, explicitRequestsAllowed: true, allowedModalities: ["semantic_graph"], revision: 1
  } }]
]);

const api = createAdminApiClient({
  accessToken: session.accessToken,
  cloudUrl: "https://preview.example.test",
  forumUrl: "https://preview.example.test",
  fetchImpl: async (input, init) => {
    const url = new URL(String(input));
    const key = `${init?.method ?? "GET"} ${url.pathname}`;
    switch (key) {
      case "POST /v1/admin/diagnostics/ai/query": {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const occurredAt = new Date(Date.now() - 3_600_000).toISOString();
        if (body.view === "summary") return Response.json({ attempts: 2, accounts: 1, trend: [{ hour: occurredAt, attempts: 2 }], taskStats: [{ capability: "tree", succeeded: 8, failed: 2, cancelled: 1, running: 0, p50Ms: 2100, p95Ms: 5400, recovered: 1, everFailed: 2, saveFailures: 0, calls: 10, successfulCalls: 9 }], groups: [{ feature: "assistant", mode: "cloud", phase: "provider", code: "provider_unavailable", reason: "模型服务暂不可用", attempts: 2, accounts: 1, firstAt: occurredAt, lastAt: occurredAt, topVersion: "0.1.64", topRoute: "cloud-default" }] });
        return Response.json({ items: [{ id: "preview-event", subjectId, origin: "server", occurredAt, attemptId: "attempt_preview_001", operationId: "operation_preview_001", feature: "assistant", mode: "cloud", phase: "provider", code: "provider_unavailable", category: "provider", reason: "模型服务暂不可用", traceId: "trace_preview_001", httpStatus: 503, version: "0.1.64", route: "cloud-default", model: "example-chat", recoveredAt: null }], next: null });
      }
      case "GET /v1/admin/model-usage":
        return Response.json({ today: { ...days[0], limitTokens, revision, reservedTokens: 0,
          remainingTokens: limitTokens - days[0].totalTokens }, days: days.slice(0, 7),
          resetsAt: new Date(Date.parse(today) + 16 * 3_600_000).toISOString() });
      case "GET /v1/admin/model-usage/directory":
        return Response.json({ count: 128, complete: true, updatedAt: date });
      case "POST /v1/admin/model-usage/directory-refresh":
        return Response.json({ count: 128, complete: true, updatedAt: date });
      case "GET /v1/admin/visualization/dashboard/feedback":
        return Response.json({ summary: ["helpful", "incorrect_content", "incorrect_relationship", "display_issue", "not_grounded"].map((action, index) => ({ action, modality: "semantic_graph", total: index + 1 })), items: [{ requestId: "req_2026_001", artifactId: "artifact_2026_001", artifactVersion: "liteasy.visualization/v1", modality: "semantic_graph", action: "incorrect_relationship", createdAt: date, traceId: "trace_2026_001", routeId: route.routeId, routeRevision: 1, model: route.model }], next: null });
      case "POST /v1/admin/model-usage/platform/set": {
        const body = JSON.parse(String(init?.body));
        if (body.expectedRevision !== revision || body.reason?.length < 8) return new Response(null, { status: 400 });
        limitTokens = body.limitTokens;
        revision++;
        return Response.json({ limitTokens, revision });
      }
      case "POST /v1/admin/model-usage/user":
        return Response.json({ today: { ...days[0], limitTokens: 5_000_000, revision: 1, reservedTokens: 1_000, remainingTokens: 5_000_000 - days[0].totalTokens }, days: days.slice(0, 7), resetsAt: new Date(Date.parse(today) + 16 * 3_600_000).toISOString() });
      case "GET /v1/admin/model-usage/trend": {
        const personal = url.searchParams.has("subject");
        const rows = days.slice(0, Number(url.searchParams.get("days"))).reverse().map((row) => ({
          ...row, totalTokens: personal ? Math.ceil(row.totalTokens / 4) : row.totalTokens
        }));
        return Response.json({ ...stats, rows });
      }
      case "GET /v1/admin/model/usage/by-capability":
        return Response.json({ from: url.searchParams.get("from"), to: url.searchParams.get("to"), availableFrom: date,
          rows: [
            { capability: "assistant", requests: 214, confirmedRequests: 208, pendingRequests: 6, totalTokens: 1_240_000 },
            { capability: "thin_reading", requests: 73, confirmedRequests: 70, pendingRequests: 3, totalTokens: 680_000 },
            { capability: "quick_ask", requests: 46, confirmedRequests: 46, pendingRequests: 0, totalTokens: 156_000 }
          ] });
      case "GET /v1/admin/model-usage/days": {
        const page = Number(url.searchParams.get("page") ?? 1);
        return Response.json({ ...stats, rows: days.slice((page - 1) * 10, page * 10), total: 30, hasNext: page < 3 });
      }
      case "GET /v1/admin/model-usage/users":
        return Response.json({ ...stats, rows: totals });
      case "GET /v1/admin/model-usage/ranking":
        return Response.json({ ...stats, rows: totals.map((row) => ({ ...row, totalTokens: row.dailyTokens })), available: true });
    }
    if (responses.has(key)) return Response.json(responses.get(key));
    return Response.json({ message: "布局预览中无法提交此操作。" }, { status: 403 });
  }
});

const noop = async () => {};

export function LayoutPreview() {
  return (
    <FluentProvider className="admin-provider" theme={webLightTheme}>
      <MessageBar className="admin-layout-preview-notice" intent="info"><MessageBarBody>本地布局预览 · 使用示例数据，改动只保留至页面刷新。</MessageBarBody></MessageBar>
      <AdminWorkspace api={api} availableViews={pages} session={session} onLogout={noop} onReauthenticate={noop} />
    </FluentProvider>
  );
}
