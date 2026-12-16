export type AdminSession = {
  accessToken: string;
  expiresAt: string;
  mode: "oauth";
  subjectId: string;
};

export type PlatformRole = "platform_admin" | "developer_diagnostics" | "notification_publisher" | "feedback_operator";

export type PlatformRoleGrant = {
  activatedAt: string | null;
  bootstrap: boolean;
  grantId: string;
  grantedAt: string;
  grantedBy: string;
  reason: string;
  role: PlatformRole;
  revokedAt?: string | null;
  revokedReason?: string | null;
  state: string;
  subjectId: string;
};

export type DirectoryAccountStatus = "active" | "disabled" | "deleted" | "deletion_pending";

export type DirectoryAccount = {
  subjectId: string;
  email: string | null;
  emailVerified: boolean;
  nickname: string | null;
  status: DirectoryAccountStatus;
  createdAt?: string;
};

export type AccountDirectoryRow = DirectoryAccount & { grants: PlatformRoleGrant[] };

export type AccountDirectoryDetail = AccountDirectoryRow & {
  availableRoles: PlatformRole[];
  statusReason: string | null;
  statusUpdatedAt: string | null;
  deletionReason: string | null;
};

export type SupportGrant = {
  documentId: string;
  expiresAt: string;
  grantId: string;
  grantedAt: string;
  grantedBy: string;
  granteeSubject: string;
  reason: string;
  revokedAt: string | null;
  scopeId: string;
  scopeType: "user" | "organization";
};

export type LibraryScope = { scopeId: string; scopeType: "user" | "organization" };
export type LibraryTarget = LibraryScope & { label: string };
export type OrganizationSearchResult = Pick<OrganizationGovernance, "organizationId" | "name" | "status">;
export type SupportGrantStatus = "active" | "expired" | "revoked" | "all";
export type SupportGrantSummary = SupportGrant & {
  documentName: string | null;
  granteeEmail: string | null;
  grantedByEmail: string | null;
  scopeName: string | null;
  revokedBy: string | null;
  revokedReason: string | null;
};

export type OrganizationGovernance = {
  createdAt: string;
  limitBytes: number | null;
  memberCount: number;
  name: string;
  organizationId: string;
  ownerSubject: string;
  revision: number;
  status: "active" | "suspended" | "deleted";
  updatedAt: string;
  usedBytes: number;
};

export type AccountStatusProjection = {
  identityUpdatedAt: string;
  reason: string;
  status: "active" | "disabled" | "deleted";
  subjectId: string;
  updatedAt: string;
  updatedBy: string;
};

export type GovernanceDirectory = {
  accountStatuses: AccountStatusProjection[];
  organizations: OrganizationGovernance[];
  roleGrants: PlatformRoleGrant[];
  supportGrants: SupportGrant[];
};

export type AdminPrincipal = {
  grants: PlatformRoleGrant[];
  roles: string[];
  subjectId: string;
};

export type AdminIdentity = {
  authentication: {
    fresh: boolean;
    methods: string[];
  };
  principal: AdminPrincipal;
};

export type DefaultInboxNoticeDraft = { title: string; tag: string; body: string };
export type DefaultInboxNoticeConfiguration = {
  revision: number;
  draft: DefaultInboxNoticeDraft | null;
  active: (DefaultInboxNoticeDraft & { id: string; publishedAt: string }) | null;
  delivered: number;
  scanQueued: boolean;
  scannedAt: string | null;
  scanResult: { eligible: number; sent: number; failed: boolean } | null;
};
export type DefaultInboxNoticeChange = { expectedRevision: number } &
  ({ action: "draft"; draft: DefaultInboxNoticeDraft } | { action: "publish" | "scan" });

export type InboxNoticeDraft = {
  audience: "all" | "selected";
  body: string;
  expectedRevision: number;
  expiresAt: string | null;
  id: string;
  recipients: string[];
  showOnStartup?: boolean;
  tag: string;
  title: string;
};

export type AdminInboxNotice = Omit<InboxNoticeDraft, "expectedRevision"> & {
  createdAt: string;
  publishedAt: string | null;
  revision: number;
  status: "draft" | "published" | "revoked";
};

export type AdminInboxFeedback = {
  body: string;
  createdAt: string;
  id: string;
  note: string;
  resolutionAt: string | null;
  status: "pending" | "resolved";
  subjectId: string;
  title: string;
};

export type InboxPage<Item> = { items: Item[]; next: string | null };

export type StorageQuota = {
  configured: boolean;
  limitBytes: number | null;
  revision: number;
  scopeId: string;
  scopeType: "user" | "organization";
  updatedAt: string | null;
  updatedBy: string | null;
  usedBytes: number;
};

export type CloudModelUsageDay = { day: string; inputTokens: number; outputTokens: number; cachedTokens: number; totalTokens: number };
export type UsageMetric = { count: number | null; updatedAt: string | null; stale?: boolean; syncing?: boolean; complete?: boolean };
export type UsageDay = { day: string; available: boolean; partial: boolean } & Partial<CloudModelUsageDay>;
export type UsageAccount = { subjectId: string; displayName: string; totalTokens: number; dailyTokens?: number | null };
export type UsagePending = { requestId: string; subjectId: string | null; day: string; createdAt: string; reservedTokens: number; beforeStart: boolean; source: string };
export type UsageCapability = "paper_variables" | "tree" | "ppt" | "thin_reading" | "mindmap" | "layered_graph" | "comparison_table" | "visualization" | "assistant" | "quick_ask" | "other" | "unknown_legacy";
export type UsageCapabilityRow = { capability: UsageCapability; requests: number; confirmedRequests: number; pendingRequests: number; totalTokens: number };
export type UsageCapabilityStatistics = { from: string; to: string; availableFrom: string | null; rows: UsageCapabilityRow[] };
export type UsageStatistics<T> = {
  rows: T[]; today: string; startedAt: string; startDay: string; updatedAt: string; partialStart: boolean;
  meteringEnabled: boolean; directoryUpdatedAt: string | null; page?: number; pageSize?: number; hasNext?: boolean;
  total?: number; available?: boolean;
};
export type CloudModelUsageToday = CloudModelUsageDay & { limitTokens: number; remainingTokens: number; reservedTokens: number; revision?: number; meteringEnabled?: boolean; blocked?: boolean };
export type CloudModelUsage = { days: CloudModelUsageDay[]; today: CloudModelUsageToday; resetsAt: string };

export type ModelPolicy = {
  cloudProxyEndpoint: string;
  defaultProvider: string;
  policyVersion: string;
  revision: number;
  syncedAt: string;
  updatedBy: string;
};

export type ProviderConnection = {
  reference: string;
  origin: string;
  baseUrl: string;
  name: string;
  purpose: "llm" | "image";
  configured: boolean;
  revision: number;
};

export type ProviderConfiguration = {
  available: boolean;
  connections: ProviderConnection[];
  chatModels: {
    id: string;
    reference: string;
    origin: string;
    model: string;
    reasoningEffort: "low" | "medium" | "high";
    revision: number;
    enabled: boolean;
    tested: boolean;
  }[];
  retrieval: { configured: boolean; revision: number };
};

export type ProviderMutation =
  | { action: "connection_create"; name: string; baseUrl: string; apiKey: string; purpose: "llm" | "image" }
  | { action: "credential_set"; reference: string; apiKey: string | null; expectedRevision: number }
  | { action: "chat_create"; reference: string; origin: string; model: string; reasoningEffort: "low" | "medium" | "high" }
  | { action: "chat_reasoning_set"; id: string; expectedRevision: number; reasoningEffort: "low" | "medium" | "high" }
  | { action: "chat_test" | "chat_enable" | "chat_disable" | "chat_delete"; id: string; expectedRevision: number };

export type RetrievalSource = {
  baseUrl: string;
  connectorType: "crossref" | "openalex" | "semantic_scholar" | null;
  enabled: boolean;
  name: string;
  revision: number;
  sourceId: string;
  sourceKind: "website" | "database";
  updatedAt: string;
  updatedBy: string;
};

export type AuditEvent = {
  action: string;
  actorAudience: string;
  actorId: string;
  auditId: string;
  detail: Record<string, unknown>;
  occurredAt: string;
  reason: string | null;
  resourceId: string | null;
  resourceType: string;
  scopeId: string | null;
  scopeType: string | null;
  traceId: string;
};

export type ForumAnnotation = {
  authorId: string;
  authorName: string;
  body: string;
  id: string;
  parentAnnotationId?: string | null;
  updatedAt: string;
  visibility: "private" | "organization" | "mutual_followers" | "public";
  withdrawnAt: string | null;
};

export type ForumTagAppeal = {
  authorId?: string | null;
  reviewVersion?: string | null;
  detailsAvailable?: boolean;
  submittedRevision?: number | null;
  annotationBody: string;
  annotationId: string;
  appealId: string;
  authorName: string;
  createdAt: string;
  reason: string;
  resolutionReason: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  status: "pending" | "accepted" | "rejected";
  submittedBy: string;
  tag: string;
};

export type AccountIdentity = Pick<DirectoryAccount, "subjectId" | "email" | "nickname">;
export type ForumAudit = {
  id: string; annotationId: string; resourceId: string; actorId: string;
  action: string; reason: string; traceId: string; occurredAt: string;
};
export type ForumQuery = {
  subjectId?: string; status?: string; from?: string; to?: string;
  id?: string; resourceId?: string; traceId?: string; cursor?: string; page?: number;
};
export type AdminPageResult<T> = { items: T[]; nextCursor: string | null };
export type AuditQuery = {
  action?: string; before?: string; cursor?: string; limit?: number; supportGrantId?: string; page?: number;
  actorId?: string; resourceId?: string; traceId?: string; from?: string; to?: string;
};

export type AdminApiErrorBody = {
  code?: string;
  error?: string;
  message?: string;
  traceId?: string;
};

export type VisualizationModality =
  | "semantic_graph"
  | "circuit"
  | "physics_diagram"
  | "biology_structure"
  | "geometry_2d"
  | "function_plot"
  | "geometry_3d"
  | "physics_process"
  | "reaction_process"
  | "raster_illustration";

export type VisualizationProviderRoute = {
  circuitFailures: number;
  circuitOpenUntil: string | null;
  circuitState: "closed" | "open" | "half_open";
  dataClasses: string[];
  enabled: boolean;
  endpoint: string;
  maxConcurrency: number;
  modalities: VisualizationModality[];
  model: string;
  operations: Array<"structured_generation" | "image_generation" | "validation">;
  priority: number;
  providerId: string;
  region: string;
  revision: number;
  routeId: string;
  secretRef: string;
  timeoutMs: number;
  updatedAt: string | null;
  updatedBy: string;
};

export type VisualizationProviderRouteMutation = Omit<VisualizationProviderRoute, "updatedAt" | "updatedBy">;

export type VisualizationEntitlement = {
  allowed: boolean;
  explicitRequestsAllowed: boolean;
  allowedModalities: VisualizationModality[];
  revision: number;
};

export type VisualizationUsageRow = {
  createdAt: string | null;
  eventId: string;
  eventType: string;
  idempotencyKey: string;
  reasonCode: string | null;
  reservationId: string | null;
  subjectId: string;
  traceId: string;
  unitsDelta: number;
};

export type VisualizationAuditRow = {
  action: string;
  actorId: string;
  auditId: string;
  detail: Record<string, unknown>;
  occurredAt: string | null;
  reason: string | null;
  resourceId: string | null;
  resourceType: string;
  traceId: string;
};

export type VisualizationDashboardKind = "requests" | "calls" | "artifacts";
export type VisualizationDashboardRange = { from: string; to: string };
export type VisualizationDashboardDay = {
  day: string; total: number; succeeded: number; failed: number; cancelled: number; omitted: number; unfinished: number;
};
export type VisualizationDashboardRoute = {
  model?: string | null;
  routeId: string; providerId: string | null; enabled: boolean | null; circuit: string | null; circuitUntil: string | null;
  operation: string | null; total: number; failed: number; timedOut: number; samples: number; p50Ms: number | null; p95Ms: number | null;
};
export type VisualizationDashboardData = {
  asOf: string;
  days: VisualizationDashboardDay[];
  queue: { queued: number; running: number; cancelRequested: number };
  routes: VisualizationDashboardRoute[];
  effectiveRoutes?: { modality: string; structuredRouteId: string | null; structuredModel: string | null; imageRouteId: string | null; imageModel: string | null }[];
  artifacts: { modality: string; state: string; total: number }[];
  usage: { settled: string; reserved: string; released: string; cacheReuse: number; confirmedTokens?: string; convertedTokens?: string; pendingTokens?: string };
  costs: { currency: string; amount: string }[];
  coverage: { total: number; recorded: number };
};
export type VisualizationDashboardArtifact = {
  artifactId: string; requestId: string | null; traceId: string | null; modality: string; state: string; createdAt: string;
  sourceCount: number | null; outcome: string | null; publicationOutcome: string | null; repairCount: number | null; reason: string | null;
  checks: { id: string | null; version: string | null; gate: string | null; outcome: string | null; reason: string | null }[];
};
export type VisualizationDashboardDetail = {
  id: string; subjectId: string; createdAt: string; state: string; reason: string | null; traceId?: string;
  attempts?: number; routeId?: string; routeRevision?: string; operation?: string; completedAt?: string | null;
  artifactIds?: string[]; failureStage?: string | null; failureCode?: string | null;
};
export type VisualizationDashboardSamples = {
  configured: boolean;
  requests: {
    requestId: string; state: string; reason?: string | null; traceId?: string; updatedAt?: string;
    artifacts: (VisualizationDashboardArtifact & { spec: unknown })[];
  }[];
};
export type VisualizationFeedbackItem = { requestId: string; artifactId: string; artifactVersion: string; modality: string; action: "helpful" | "incorrect_content" | "incorrect_relationship" | "display_issue" | "not_grounded"; createdAt: string; traceId: string | null; routeId: string | null; routeRevision: number | null; model: string | null };
export type VisualizationFeedbackSummary = { action: string; modality: string; total: number }[];


export type VisualizationDashboardAccountQuota = CloudModelUsageToday;

export type AiErrorGroupKey = { feature: string; mode: string; phase: string; code: string };
export type AiErrorFilters = Partial<AiErrorGroupKey> & { capability?: string; version?: string; traceId?: string; subjectId?: string };
export type AiErrorQuery = AiErrorFilters & {
  from: string; to: string; cursor?: string; operationId?: string; attemptId?: string; origin?: "server" | "desktop";
};
type AiErrorMetrics = { attempts: number; accounts: number };
type AiErrorGroup = AiErrorGroupKey & AiErrorMetrics & { reason: string; firstAt: string; lastAt: string; topVersion: string | null; topRoute: string | null };
export type AiTaskStats = {
  total?: number; everFailed?: number; recovered?: number; saveFailures?: number; calls?: number; successfulCalls?: number;
  capability: string;
  succeeded: number;
  failed: number;
  cancelled: number;
  running: number;
  p50Ms: number | null;
  p95Ms: number | null;
};
export type AiErrorSummary = AiErrorMetrics & { groups: AiErrorGroup[]; trend: { hour: string; attempts: number }[]; taskStats?: AiTaskStats[] };
type AiErrorItem = AiErrorGroupKey & {
  id: string; subjectId: string; origin: "server" | "desktop"; occurredAt: string; attemptId: string; operationId: string;
  reason: string; traceId: string | null; httpStatus: number | null; version: string | null; route: string | null; model?: string | null; recoveredAt: string | null;
  outcome?: "created" | "started" | "succeeded" | "failed" | "cancelled" | "recovered";
  durationMs?: number;
  taskStage?: string;
  capability?: string;
};
export type AiErrorDetails = {
  items: AiErrorItem[];
  next: string | null;
  providerSteps?: {
    id: string; operation: string; state: string; route: string; model?: string | null; durationMs?: number | null; startedAt: string; finishedAt: string | null; code: string | null;
  }[];
};
