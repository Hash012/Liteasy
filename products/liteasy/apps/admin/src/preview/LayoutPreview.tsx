import { FluentProvider, MessageBar, MessageBarBody, webLightTheme } from "@fluentui/react-components";
import { AdminWorkspace } from "../AdminWorkspace";
import { createAdminApiClient } from "../api";
import type { AdminView } from "../adminRoutes";
import type { AdminSession, ProviderConfiguration, VisualizationDashboardData, VisualizationProviderRoute } from "../types";
import "../styles.css";

const pages = ["models", "retrieval", "visualization"] as const satisfies readonly [AdminView, ...AdminView[]];
const origin = "https://provider.example";
const reference = "viz-secret:example";
const date = new Date().toISOString();
const subjectId = "layout-preview";
const session: AdminSession = { accessToken: "layout-preview", expiresAt: date, mode: "oauth", subjectId };
const account = { subjectId, email: "admin@example.test", nickname: "预览管理员", status: "active", grants: [] };
const providers: ProviderConfiguration = {
  available: true,
  connections: [{ reference, origin, baseUrl: `${origin}/v1`, name: "示例 AI 服务商", configured: true, revision: 1 }],
  chatModels: [{ id: "example-chat", reference, origin, model: "example-chat", revision: 1, enabled: true, tested: true }],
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
  days: [{ day: date.slice(0, 10), total: 12, succeeded: 10, failed: 1, cancelled: 0, omitted: 0, unfinished: 1 }],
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

const responses = new Map<string, unknown>([
  ["GET /v1/admin/me", { authentication: { fresh: true, methods: ["pwd", "mfa"] }, principal: { grants: [], roles: ["platform_admin"], subjectId } }],
  ["GET /v1/admin/accounts", { accounts: [account], next: null }],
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
  ["GET /v1/admin/visualization/dashboard/details", { items: [], next: null }],
  ["GET /v1/admin/visualization/dashboard/samples", { configured: false, requests: [] }],
  ["GET /v1/admin/visualization/dashboard/account-quota", { quota: {
    timezone: "Asia/Singapore", dailyUsed: 2, monthlyUsed: 10, dailyLimit: 20, monthlyLimit: 100, activeGroups: 1, maxConcurrency: 2
  } }],
  ["GET /v1/admin/visualization/quota-policies", { policies: [] }],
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
    const key = `${init?.method ?? "GET"} ${new URL(String(input)).pathname}`;
    if (responses.has(key)) return Response.json(responses.get(key));
    return Response.json({ message: "布局预览中无法提交此操作。" }, { status: 403 });
  }
});

const noop = async () => {};

export function LayoutPreview() {
  return (
    <FluentProvider className="admin-provider" theme={webLightTheme}>
      <MessageBar intent="info"><MessageBarBody>本地布局预览 · 使用示例数据，表单提交不会保存。</MessageBarBody></MessageBar>
      <AdminWorkspace api={api} availableViews={pages} session={session} onLogout={noop} onReauthenticate={noop} />
    </FluentProvider>
  );
}
