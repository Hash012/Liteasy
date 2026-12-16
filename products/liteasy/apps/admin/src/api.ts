import type { DefaultInboxNoticeChange, DefaultInboxNoticeConfiguration } from "./types";
import type {
  AccountIdentity, AdminPageResult, AuditQuery, ForumQuery, ForumAudit,
  AiErrorDetails,
  AiErrorQuery,
  AiErrorSummary,
  AccountDirectoryDetail,
  AccountDirectoryRow,
  DirectoryAccount,
  DirectoryAccountStatus,
  AdminApiErrorBody,
  AdminIdentity,
  AdminInboxFeedback,
  AdminInboxNotice,
  AuditEvent,
  CloudModelUsage,
  CloudModelUsageToday,
  UsageMetric, UsageStatistics, UsageDay, UsageAccount, UsagePending, UsageCapabilityStatistics,
  ForumAnnotation,
  ForumTagAppeal,
  GovernanceDirectory,
  InboxNoticeDraft,
  InboxPage,
  ModelPolicy,
  PlatformRole,
  ProviderConfiguration,
  ProviderMutation,
  RetrievalSource,
  StorageQuota,
  LibraryScope,
  OrganizationSearchResult,
  SupportGrantStatus,
  SupportGrantSummary,
  VisualizationAuditRow,
  VisualizationDashboardAccountQuota,
  VisualizationDashboardArtifact,
  VisualizationDashboardData,
  VisualizationDashboardDetail,
  VisualizationDashboardKind,
  VisualizationDashboardRange,
  VisualizationDashboardSamples,
  VisualizationFeedbackItem,
  VisualizationFeedbackSummary,
  VisualizationEntitlement,
  VisualizationProviderRoute,
  VisualizationProviderRouteMutation,
  VisualizationUsageRow
} from "./types";

type AdminApiClientInput = {
  accessToken: string;
  cloudUrl: string;
  fetchImpl?: typeof fetch;
  forumUrl: string;
};

export class AdminApiError extends Error {
  code: string;
  status: number;
  traceId?: string;

  constructor(status: number, payload: AdminApiErrorBody) {
    super(payload.message ?? payload.code ?? payload.error ?? `admin_request_failed:${status}`);
    this.code = payload.code ?? payload.error ?? "admin_request_failed";
    this.status = status;
    this.traceId = payload.traceId;
  }
}

function idempotencyKey(prefix: string) {
  return `${prefix}:${crypto.randomUUID()}`;
}

function safeFileName(header: string | null) {
  const encoded = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return "support-document.pdf";
    }
  }
  return "support-document.pdf";
}

export function createAdminApiClient({
  accessToken,
  cloudUrl,
  fetchImpl = fetch,
  forumUrl
}: AdminApiClientInput) {
  async function request<T>(baseUrl: string, path: string, init: RequestInit = {}) {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers
      }
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as AdminApiErrorBody;
      throw new AdminApiError(response.status, payload);
    }
    return response.json() as Promise<T>;
  }

  function cloudGet<T>(path: string, signal?: AbortSignal) {
    return request<T>(cloudUrl, path, { cache: "no-store", method: "GET", signal });
  }

  function cloudPost<T>(path: string, body: Record<string, unknown>, signal?: AbortSignal) {
    return request<T>(cloudUrl, path, { body: JSON.stringify(body), method: "POST", signal });
  }

  return {
    providerConfiguration(signal?: AbortSignal) {
      return cloudGet<ProviderConfiguration>("/v1/admin/provider-connections", signal);
    },
    mutateProvider(input: ProviderMutation & { reason: string; idempotencyKey: string }) {
      return cloudPost<{ saved?: true; passed?: boolean }>("/v1/admin/provider-connections/mutate", input);
    },
    aiErrorSummary(input: AiErrorQuery, signal: AbortSignal) {
      return cloudPost<AiErrorSummary>("/v1/admin/diagnostics/ai/query", { ...input, view: "summary" }, signal);
    },
    aiErrorDetails(input: AiErrorQuery, signal: AbortSignal) {
      return cloudPost<AiErrorDetails>("/v1/admin/diagnostics/ai/query", { ...input, view: "details" }, signal);
    },
    accounts(input: { q?: string; offset?: number; role?: PlatformRole | ""; status?: DirectoryAccountStatus | "" }, signal?: AbortSignal) {
      const params = new URLSearchParams();
      if (input.q) params.set("q", input.q);
      if (input.role) params.set("role", input.role);
      if (input.status) params.set("status", input.status);
      if (input.offset) params.set("offset", String(input.offset));
      return cloudGet<{ accounts: AccountDirectoryRow[]; next: number | null }>(`/v1/admin/accounts?${params}`, signal);
    },
    account(subjectId: string, signal?: AbortSignal) {
      return cloudGet<{ account: AccountDirectoryDetail }>(`/v1/admin/accounts/${encodeURIComponent(subjectId)}`, signal);
    },
    notificationRecipients(q: string, offset: number, signal?: AbortSignal) {
      const params = new URLSearchParams({ q, offset: String(offset) });
      return cloudGet<{ accounts: DirectoryAccount[]; next: number | null }>(`/v1/admin/notification-recipients?${params}`, signal);
    },
    accountStatus(input: { idempotencyKey?: string; reason: string; status: "active" | "disabled" | "deleted"; subjectId: string }) {
      return cloudPost<{ account: { status: string; subjectId: string } }>("/v1/admin/accounts/status", {
        ...input,
        idempotencyKey: input.idempotencyKey ?? idempotencyKey("account-status")
      });
    },
    resolveAccounts(subjectIds: string[], signal?: AbortSignal) {
      return cloudPost<{ accounts: AccountIdentity[]; partial: boolean }>("/v1/admin/accounts/resolve", { subjectIds }, signal);
    },
    audit(input: AuditQuery = {}, signal?: AbortSignal) {
      return cloudPost<{ events: AuditEvent[]; nextBefore: string | null; nextCursor: string | null; page?: number; totalPages?: number }>("/v1/admin/audit/list", input, signal);
    },
    downloadSupportDocument(input: { documentId: string; grantId: string }) {
      return fetchImpl(`${cloudUrl}/v1/admin/support/documents/download`, {
        body: JSON.stringify(input),
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json"
        },
        method: "POST"
      }).then(async (response) => {
        if (!response.ok) {
          throw new AdminApiError(
            response.status,
            await response.json().catch(() => ({})) as AdminApiErrorBody
          );
        }
        return {
          blob: await response.blob(),
          fileName: safeFileName(response.headers.get("content-disposition"))
        };
      });
    },
    forumPendingCount(signal?: AbortSignal) {
      return request<{ count: number }>(forumUrl, "/v1/admin/forum/pending-count", { cache: "no-store", signal });
    },
    feedbackPendingCount(signal?: AbortSignal) {
      return cloudGet<{ count: number }>("/v1/admin/inbox/feedback/pending-count", signal);
    },
    forumPage<K extends "annotations" | "appeals" | "audit">(kind: K, query: ForumQuery, signal?: AbortSignal) {
      const search = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) if (value) search.set(key, String(value));
      return request<AdminPageResult<{ annotations: ForumAnnotation; appeals: ForumTagAppeal; audit: ForumAudit }[K]> & { page?: number; totalPages?: number }>(
        forumUrl, `/v1/admin/forum/${kind}?${search}`, { cache: "no-store", method: "GET", signal }
      );
    },
    forumAnnotations() {
      return request<{ annotations: ForumAnnotation[] }>(forumUrl, "/v1/admin/annotations", {
        cache: "no-store",
        method: "GET"
      });
    },
    forumTagAppeals(status: ForumTagAppeal["status"] = "pending") {
      return request<{ appeals: ForumTagAppeal[] }>(forumUrl, `/v1/admin/annotation-tag-appeals?status=${status}`, {
        cache: "no-store",
        method: "GET"
      });
    },
    grantRole(input: { idempotencyKey?: string; reason: string; role: PlatformRole; subjectId: string }) {
      return cloudPost<{ grant: { grantId: string } }>("/v1/admin/roles/grant", {
        ...input,
        idempotencyKey: input.idempotencyKey ?? idempotencyKey("grant-role")
      });
    },
    searchOrganizations(q: string, offset: number, signal: AbortSignal) {
      const params = new URLSearchParams({ q, offset: String(offset) });
      return cloudGet<{ organizations: OrganizationSearchResult[]; next: number | null }>(`/v1/admin/organizations/search?${params}`, signal);
    },
    supportGrants(status: SupportGrantStatus, mine: boolean, offset: number, signal: AbortSignal) {
      const params = new URLSearchParams({ status, mine: String(mine), offset: String(offset) });
      return cloudGet<{ grants: SupportGrantSummary[]; next: number | null }>(`/v1/admin/support-access?${params}`, signal);
    },
    inspectSupportDocument(input: LibraryScope & { documentId: string }) {
      return cloudPost<{ document: { documentId: string; fileName: string } }>("/v1/admin/support/documents/inspect", input);
    },
    grantSupport(input: {
      documentId: string;
      durationMinutes: number;
      granteeSubject: string;
      idempotencyKey?: string;
      reason: string;
      scopeId: string;
      scopeType: "user" | "organization";
    }) {
      return cloudPost<{ grant: { expiresAt: string; grantId: string } }>("/v1/admin/support-access/grant", {
        ...input,
        idempotencyKey: input.idempotencyKey ?? idempotencyKey("grant-support")
      });
    },
    identity() {
      return cloudGet<AdminIdentity>("/v1/admin/me");
    },
    defaultInboxNotice(signal?: AbortSignal) {
      return cloudGet<DefaultInboxNoticeConfiguration>("/v1/admin/inbox/default-notice", signal);
    },
    changeDefaultInboxNotice(input: DefaultInboxNoticeChange) {
      return cloudPost<DefaultInboxNoticeConfiguration>("/v1/admin/inbox/default-notice", input);
    },
    inboxNotices(after: string | null, signal: AbortSignal) {
      return cloudGet<InboxPage<AdminInboxNotice>>(`/v1/admin/inbox/notices${after ? `?after=${encodeURIComponent(after)}` : ""}`, signal);
    },
    saveInboxDraft(input: InboxNoticeDraft) {
      return cloudPost<{ notice: AdminInboxNotice }>("/v1/admin/inbox/notices/draft", input);
    },
    changeInboxNotice(action: "publish" | "revoke", input: { id: string; expectedRevision: number }) {
      return cloudPost<{ notice: AdminInboxNotice }>(`/v1/admin/inbox/notices/${action}`, input);
    },
    deleteInboxNotice(input: { id: string; expectedRevision: number }) {
      return cloudPost<{ ok: boolean }>("/v1/admin/inbox/notices/delete", input);
    },
    inboxFeedback(status: AdminInboxFeedback["status"], after: string | null, signal: AbortSignal) {
      const query = new URLSearchParams({ status });
      if (after) query.set("after", after);
      return cloudGet<InboxPage<AdminInboxFeedback>>(`/v1/admin/inbox/feedback?${query}`, signal);
    },
    resolveInboxFeedback(input: { id: string; note: string }) {
      return cloudPost<{ feedback: AdminInboxFeedback }>("/v1/admin/inbox/feedback/resolve", input);
    },
    governance() {
      return cloudGet<GovernanceDirectory>("/v1/admin/governance");
    },
    modelPolicy() {
      return cloudGet<ModelPolicy>("/v1/admin/model-policy");
    },
    moderateForumAnnotation(input: { action: "restore" | "withdraw"; annotationId: string; reason: string; expectedUpdatedAt?: string }) {
      return request<{ action: string; annotationId: string; ok: boolean; traceId?: string }>(
        forumUrl,
        `/v1/admin/${input.expectedUpdatedAt ? "forum/" : ""}annotations/${encodeURIComponent(input.annotationId)}/moderate`,
        {
          body: JSON.stringify({ action: input.action, reason: input.reason, expectedUpdatedAt: input.expectedUpdatedAt }),
          method: "POST"
        }
      );
    },
    deleteForumAnnotation({ annotationId, ...input }: { annotationId: string; reason: string; expectedUpdatedAt: string }) {
      return request<{ ok: boolean; traceId?: string }>(
        forumUrl, `/v1/admin/forum/annotations/${encodeURIComponent(annotationId)}/delete`,
        { body: JSON.stringify(input), method: "POST" }
      );
    },
    resolveForumTagAppeal(input: { appealId: string; decision: "accepted" | "rejected"; reason: string; expectedVersion?: string }) {
      return request<{ appealId: string; decision: string; resolvedAt: string; traceId?: string }>(
        forumUrl,
        `/v1/admin/${input.expectedVersion ? "forum/appeals" : "annotation-tag-appeals"}/${encodeURIComponent(input.appealId)}/resolve`,
        { body: JSON.stringify({ decision: input.decision, reason: input.reason, expectedVersion: input.expectedVersion }), method: "POST" }
      );
    },
    quota(input: { scopeId: string; scopeType: "user" | "organization" }) {
      return cloudPost<{ quota: StorageQuota }>("/v1/admin/quotas/get", input);
    },
    cloudModelUsage() {
      return cloudGet<CloudModelUsage>("/v1/admin/model-usage");
    },
    usageDirectory(signal?: AbortSignal) {
      return cloudGet<UsageMetric>("/v1/admin/model-usage/directory", signal);
    },
    refreshUsageDirectory() {
      return cloudPost<UsageMetric>("/v1/admin/model-usage/directory-refresh", {});
    },
    forumPublicPostCount(signal?: AbortSignal) {
      return request<UsageMetric>(forumUrl, "/v1/admin/forum/public-post-count", { cache: "no-store", signal });
    },
    usageTrend(days: number, subject?: string, signal?: AbortSignal) {
      const params = new URLSearchParams({ days: String(days), ...(subject ? { subject } : {}) });
      return cloudGet<UsageStatistics<UsageDay>>(`/v1/admin/model-usage/trend?${params}`, signal);
    },
    usageDays(params: URLSearchParams, signal?: AbortSignal) {
      return cloudGet<UsageStatistics<UsageDay>>(`/v1/admin/model-usage/days?${params}`, signal);
    },
    usageRanking(params: URLSearchParams, signal?: AbortSignal) {
      return cloudGet<UsageStatistics<UsageAccount>>(`/v1/admin/model-usage/ranking?${params}`, signal);
    },
    usageUsers(params: URLSearchParams, signal?: AbortSignal) {
      return cloudGet<UsageStatistics<UsageAccount>>(`/v1/admin/model-usage/users?${params}`, signal);
    },
    usagePending(page: number, signal?: AbortSignal) {
      return cloudGet<UsageStatistics<UsagePending>>(`/v1/admin/model-usage/pending?page=${page}`, signal);
    },
    usageByCapability(from: string, to: string, signal?: AbortSignal) {
      const params = new URLSearchParams({ from, to });
      return cloudGet<UsageCapabilityStatistics>(`/v1/admin/model/usage/by-capability?${params}`, signal);
    },
    cloudModelUsageForUser(subject: string) {
      return cloudPost<CloudModelUsage>("/v1/admin/model-usage/user", { subject });
    },
    setCloudModelPlatformQuota(input: { expectedRevision: number; limitTokens: number; reason: string; idempotencyKey: string }) {
      return cloudPost<{ limitTokens: number; revision: number }>("/v1/admin/model-usage/platform/set", input);
    },
    setCloudModelQuota(input: { day: string; subject: string; expectedRevision: number; limitTokens: number; reason: string }) {
      return cloudPost<{ today: CloudModelUsageToday }>("/v1/admin/model-usage/set", {
        ...input, idempotencyKey: idempotencyKey("cloud-model-quota")
      });
    },
    removeRetrievalSource(input: { expectedRevision: number; reason: string; sourceId: string }) {
      return cloudPost<{ removed: true; sourceId: string }>("/v1/admin/retrieval-sources/remove", {
        ...input,
        idempotencyKey: idempotencyKey("remove-source")
      });
    },
    retrievalSources() {
      return cloudGet<{ sources: RetrievalSource[] }>("/v1/admin/retrieval-sources");
    },
    revokeRole(input: { idempotencyKey?: string; grantId: string; reason: string; subjectId?: string }) {
      return cloudPost<{ grantId: string; revoked: true }>("/v1/admin/roles/revoke", {
        ...input,
        idempotencyKey: input.idempotencyKey ?? idempotencyKey("revoke-role")
      });
    },
    revokeSupport(input: { grantId: string; reason: string; idempotencyKey?: string }) {
      return cloudPost<{ grantId: string; revoked: true }>("/v1/admin/support-access/revoke", {
        ...input,
        idempotencyKey: input.idempotencyKey ?? idempotencyKey("revoke-support")
      });
    },
    saveModelPolicy(input: {
      cloudProxyEndpoint: string;
      defaultProvider: string;
      expectedRevision: number;
      reason: string;
    }) {
      return cloudPost<{ policy: ModelPolicy }>("/v1/admin/model-policy/set", {
        ...input,
        idempotencyKey: idempotencyKey("set-model-policy")
      });
    },
    saveQuota(input: {
      expectedRevision: number;
      limitBytes: number;
      idempotencyKey?: string;
      reason: string;
      scopeId: string;
      scopeType: "user" | "organization";
    }) {
      return cloudPost<{ quota: StorageQuota }>("/v1/admin/quotas/set", {
        ...input,
        idempotencyKey: input.idempotencyKey ?? idempotencyKey("set-quota")
      });
    },
    saveRetrievalSource(input: {
      baseUrl: string;
      connectorType: "crossref" | "openalex" | "semantic_scholar";
      enabled: boolean;
      expectedRevision: number;
      name: string;
      reason: string;
      sourceId?: string;
      sourceKind: "website" | "database";
    }) {
      return cloudPost<{ source: RetrievalSource }>("/v1/admin/retrieval-sources/save", {
        ...input,
        idempotencyKey: idempotencyKey("save-source")
      });
    },
    setOrganizationStatus(input: {
      expectedRevision: number;
      organizationId: string;
      reason: string;
      status: "active" | "suspended";
    }) {
      return cloudPost<{ organization: GovernanceDirectory["organizations"][number] }>(
        "/v1/admin/organizations/status",
        { ...input, idempotencyKey: idempotencyKey("organization-status") }
      );
    },
    getVisualizationEntitlement(input: { subjectId: string }) {
      return cloudPost<{ entitlement: VisualizationEntitlement }>(
        "/v1/admin/visualization/entitlements/get",
        input
      );
    },
    listVisualizationAudit(input: { action?: string; from?: string; limit?: number; subjectId?: string; to?: string } = {}) {
      const params = new URLSearchParams();
      if (input.action) params.set("action", input.action);
      if (input.from) params.set("from", input.from);
      if (input.limit !== undefined) params.set("limit", String(input.limit));
      if (input.subjectId) params.set("subjectId", input.subjectId);
      if (input.to) params.set("to", input.to);
      return cloudGet<{ rows: VisualizationAuditRow[] }>(
        `/v1/admin/visualization/audit${params.size ? `?${params.toString()}` : ""}`
      );
    },
    visualizationDashboard(range: VisualizationDashboardRange, signal: AbortSignal) {
      return cloudGet<VisualizationDashboardData>(`/v1/admin/visualization/dashboard?${new URLSearchParams(range)}`, signal);
    },
    visualizationDashboardDetails(input: VisualizationDashboardRange & {
      kind: VisualizationDashboardKind; state?: string; subjectId?: string; routeId?: string; operation?: string; traceId?: string; cursor?: string;
    }, signal: AbortSignal) {
      return cloudGet<{ items: (VisualizationDashboardDetail | VisualizationDashboardArtifact)[]; next: string | null }>(
        `/v1/admin/visualization/dashboard/details?${new URLSearchParams(input)}`, signal
      );
    },
    visualizationFeedback(input: VisualizationDashboardRange & { action?: string; modality?: string; cursor?: string }, signal: AbortSignal) {
      return cloudGet<{ summary: VisualizationFeedbackSummary; items: VisualizationFeedbackItem[]; next: string | null }>(`/v1/admin/visualization/dashboard/feedback?${new URLSearchParams({ ...input, traceId: crypto.randomUUID() })}`, signal);
    },
    visualizationDashboardAccountQuota(subjectId: string, signal: AbortSignal) {
      const params = new URLSearchParams({ subjectId });
      return cloudGet<{ quota: VisualizationDashboardAccountQuota | null }>(
        `/v1/admin/visualization/dashboard/account-quota?${params}`, signal
      );
    },
    visualizationDashboardSamples(signal: AbortSignal) {
      return cloudGet<VisualizationDashboardSamples>("/v1/admin/visualization/dashboard/samples", signal);
    },
    listVisualizationProviderRoutes() {
      return cloudGet<{ routes: VisualizationProviderRoute[] }>("/v1/admin/visualization/providers");
    },
    listVisualizationUsage(input: { limit?: number; subjectId?: string } = {}) {
      const params = new URLSearchParams();
      if (input.limit !== undefined) params.set("limit", String(input.limit));
      if (input.subjectId) params.set("subjectId", input.subjectId);
      return cloudGet<{ rows: VisualizationUsageRow[] }>(
        `/v1/admin/visualization/usage${params.size ? `?${params.toString()}` : ""}`
      );
    },
    saveVisualizationProviderRoute(input: {
      expectedRevision: number;
      reason: string;
      route: VisualizationProviderRouteMutation;
    }) {
      return cloudPost<{ route: VisualizationProviderRoute }>(
        "/v1/admin/visualization/providers/save",
        { ...input, idempotencyKey: idempotencyKey("save-visualization-provider") }
      );
    },
    deleteVisualizationProviderRoute(input: { routeId: string; expectedRevision: number; reason: string; idempotencyKey?: string }) {
      return cloudPost<{ deleted: boolean }>("/v1/admin/visualization/providers/delete", {
        ...input, idempotencyKey: input.idempotencyKey ?? idempotencyKey("delete-visualization-provider")
      });
    },
    setVisualizationEntitlement(input: {
      allowed: boolean;
      allowedModalities: VisualizationEntitlement["allowedModalities"];
      expectedRevision: number;
      explicitRequestsAllowed: boolean;
      reason: string;
      subjectId: string;
    }) {
      return cloudPost<{ entitlement: VisualizationEntitlement }>(
        "/v1/admin/visualization/entitlements/set",
        { ...input, idempotencyKey: idempotencyKey("set-visualization-entitlement") }
      );
    },
    async testVisualizationProviderRoute(input: {
      expectedRevision: number;
      routeId: string;
      reason: string;
    }) {
      const result = await cloudPost<{
        error?: { code: string; status: number };
        probe?: { checks?: { modality: string; version: number; passed: boolean; code?: string }[] };
      }>("/v1/admin/visualization/providers/test", {
        ...input,
        idempotencyKey: idempotencyKey("test-visualization-provider")
      });
      if (result.error) throw new AdminApiError(result.error.status, { code: result.error.code });
      return result;
    }
  };
}

export type AdminApiClient = ReturnType<typeof createAdminApiClient>;
