import { AccountRequestNotDispatchedError } from "../account/accountAuthenticatedFetch";
import { forumAuthenticatedFetch, ForumEndpointNotTrustedError } from "./forumAuthenticatedFetch";
import { CloudServiceError, readCloudServiceError } from "../network/cloudErrorMessage";
import type { CommunitySourceReference, CommunitySourceRevision } from "./communitySourceReference";
import { desktopAnnotationPublicationPayload } from "../../../../../../../intuecho/packages/contracts/src/desktopAnnotationPublicationPayload.js";
import { sha256Hex } from "../paper-identity/paperIdentity";
import type {
  ForumAnnotationPublicationFailure,
  ForumAnnotationPublicationOperation,
  ForumAnnotationPublicationReceipt,
  ForumAnnotationPublicationResult,
  ForumContext,
  ForumDraftUpdate,
  ForumFeedQuery,
  ForumPost
} from "./forum.types";
import { forumHandoffPayload } from "./forumHandoffPayload";
import { normalizePublicationAuthorProfile, normalizePublicationActorBinding, samePublicationActor, type PublicationActorBinding } from "./publicationActorBinding";

type ForumClientOptions = {
  getActorBinding?: () => PublicationActorBinding | undefined;
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
  getSessionId?: () => string | undefined;
  sessionId?: string;
};

function joinUrl(baseUrl: string, path: string) {
  return `${baseUrl.replace(/\/$/, "")}${path}`;
}

type ForumFailureDetails = Pick<ForumAnnotationPublicationFailure, "code" | "message" | "notApplied" | "status" | "traceId">;

function forumPostFailure(error: unknown): ForumFailureDetails & { error: string } {
  if (error instanceof CloudServiceError) {
    const { code, message, status, traceId } = error;
    const notApplied = status === 401 || (status === 400 && code === "INVALID_ANNOTATIONS") ||
      (status === 403 && (code === "access_token_audience_mismatch" || code === "identity_display_name_missing"));
    const advice = status === 401 ? "请重新登录 Liteasy 后重试。" : message;
    return {
      code, message, status, traceId,
      ...(notApplied ? { notApplied: true as const } : {}),
      error: `${advice}（HTTP ${status}，错误码：${code}${traceId ? `，追踪编号：${traceId}` : ""}）`
    };
  }
  if (error instanceof AccountRequestNotDispatchedError) {
    return {
      code: error.code, notApplied: true,
      error: error.code === "account_session_renewal_failed"
        ? "登录续期未完成，本次未发送到论坛。请检查网络或重新登录 Liteasy。"
        : "账号或会话已变化，本次未发送到论坛。请检查当前登录账号。"
    };
  }
  if (error instanceof ForumEndpointNotTrustedError) {
    return { code: "forum_endpoint_not_trusted", error: error.message, notApplied: true };
  }
  if (error instanceof Error && error.message === "请先登录 Liteasy 再打开论坛发布页。") {
    return { error: error.message, notApplied: true };
  }
  return { error: "无法确认论坛是否收到请求，请检查网络后重试。" };
}

export function createForumClient({
  apiBaseUrl = import.meta.env.VITE_FORUM_API_URL ?? "http://127.0.0.1:4040",
  fetchImpl = forumAuthenticatedFetch,
  getSessionId,
  getActorBinding,
  sessionId
}: ForumClientOptions = {}) {
  function authenticationHeaders(required: boolean): Record<string, string> {
    const currentSessionId = getSessionId?.() ?? sessionId;
    if (!currentSessionId && required) {
      throw new Error("请先登录 Liteasy 再打开论坛发布页。");
    }
    return required && currentSessionId ? { Authorization: `Bearer ${currentSessionId}` } : {};
  }

  async function request<T>(path: string, authenticationRequired = false): Promise<T> {
    const response = await fetchImpl(joinUrl(apiBaseUrl, path), {
      headers: authenticationHeaders(authenticationRequired)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(body.message ?? body.error ?? "论坛请求失败");
    }
    return body as T;
  }

  async function postJson<T>(path: string, payload: unknown): Promise<T> {
    const response = await fetchImpl(joinUrl(apiBaseUrl, path), {
      body: JSON.stringify(payload),
      headers: { "Content-Type": "application/json", ...authenticationHeaders(true) },
      method: "POST"
    });
    if (!response.ok) {
      throw await readCloudServiceError(response, { code: "FORUM_REQUEST_FAILED", message: "论坛请求未完成。" });
    }
    return await response.json().catch(() => ({})) as T;
  }

  function failedPublication(
    operation: ForumAnnotationPublicationOperation,
    error = "论坛发布响应无法验证，请稍后重试。",
    details: ForumFailureDetails = {}
  ): ForumAnnotationPublicationResult {
    return {
      annotationId: operation.annotationId,
      ...details,
      error,
      pendingOperation: operation,
      queueKey: operation.queueKey,
      state: "failed"
    };
  }

  function normalizePublicationResults(
    operations: readonly ForumAnnotationPublicationOperation[],
    value: unknown
  ): ForumAnnotationPublicationResult[] {
    const values = value && typeof value === "object" && !Array.isArray(value) &&
      "results" in value && Array.isArray(value.results) ? value.results : [];
    const byQueueKey = new Map<string, ForumAnnotationPublicationResult>();
    const seenQueueKeys = new Set<string>();
    for (const value of values) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const candidate = value as Partial<ForumAnnotationPublicationReceipt> & {
        code?: unknown;
        error?: unknown;
        message?: unknown;
      };
      const operation = typeof candidate.queueKey === "string"
        ? operations.find((item) => item.queueKey === candidate.queueKey)
        : undefined;
      if (!operation) continue;
      if (seenQueueKeys.has(operation.queueKey)) {
        byQueueKey.set(operation.queueKey, failedPublication(operation,
          "论坛发布响应包含重复回执，请核实后重试。",
          { code: "DUPLICATE_PUBLICATION_RECEIPT" }));
        continue;
      }
      seenQueueKeys.add(operation.queueKey);
      if (candidate.annotationId !== operation.annotationId) continue;
      if (typeof candidate.error === "string" && candidate.error.trim()) {
        const code = typeof candidate.code === "string" && candidate.code.trim() ? candidate.code
          : candidate.error === "AUTHOR_PROFILE_CHANGED" || candidate.error === "LITERATURE_NOT_FOUND" ? candidate.error : undefined;
        byQueueKey.set(operation.queueKey, failedPublication(operation, candidate.error, {
          ...(code ? { code } : {}),
          ...(typeof candidate.message === "string" && candidate.message.trim() ? { message: candidate.message } : {})
        }));
        continue;
      }
      if ((candidate.state !== "published" && candidate.state !== "retracted") ||
        typeof candidate.remoteAnnotationId !== "string" || !candidate.remoteAnnotationId.trim() ||
        typeof candidate.remoteRevision !== "number" || !Number.isInteger(candidate.remoteRevision) || candidate.remoteRevision <= 0 ||
        typeof candidate.syncedAt !== "string" || !Number.isFinite(Date.parse(candidate.syncedAt))) {
        continue;
      }
      const expectedState = operation.operation === "retract" ? "retracted" : "published";
      if (candidate.state !== expectedState) continue;
      if (operation.operation === "retract" && candidate.remoteAnnotationId !== operation.remoteAnnotationId) continue;
      byQueueKey.set(operation.queueKey, {
        annotationId: operation.annotationId,
        queueKey: operation.queueKey,
        remoteAnnotationId: candidate.remoteAnnotationId,
        remoteRevision: candidate.remoteRevision,
        sourceRevision: operation.revision,
        state: candidate.state,
        syncedAt: candidate.syncedAt
      });
    }
    return operations.map((operation) => byQueueKey.get(operation.queueKey) ?? failedPublication(operation));
  }

  return {
    async readCommunitySource(source: CommunitySourceReference): Promise<CommunitySourceRevision> {
      const actor = normalizePublicationActorBinding(getActorBinding?.());
      if (!actor) throw new Error("请先登录，再核对社区来源。普通本机阅读不受影响。");
      if (actor.endpoint !== normalizePublicationActorBinding({ ...actor, endpoint: apiBaseUrl })?.endpoint) throw new Error("社区服务已变化，请重新登录后打开来源。");
      const result = await request<CommunitySourceRevision>(`/v1/integrations/desktop/community-sources/${encodeURIComponent(source.sourceNamespace)}/${encodeURIComponent(source.sourceId)}/revisions/${source.revision}`, true);
      if (!samePublicationActor(actor, getActorBinding?.())) throw new Error("账号或服务已变化，请重新打开来源。");
      if (result.sourceNamespace !== source.sourceNamespace || result.sourceId !== source.sourceId || result.revision !== source.revision ||
        !Number.isSafeInteger(result.currentRevision) || result.currentRevision < source.revision || result.historical !== (result.currentRevision !== source.revision) ||
        (result.body !== undefined && typeof result.body !== "string")) throw new Error("来源修订无法核实；尚未保存任何来源正文。");
      return { ...result, ...(source.locator ? { locator: source.locator } : {}) };
    },
    lookupAnnotationPublications: async (operations: readonly ForumAnnotationPublicationOperation[], actorBinding: PublicationActorBinding) => {
      const failures = (message: string, details?: ForumFailureDetails) => ({
        results: operations.map((operation) => failedPublication(operation, message, details))
      });
      const actorIsCurrent = () => samePublicationActor(actorBinding, getActorBinding?.()) &&
        normalizePublicationActorBinding(actorBinding)?.endpoint === normalizePublicationActorBinding({ ...actorBinding, endpoint: apiBaseUrl })?.endpoint;
      if (!actorIsCurrent()) return failures("账号或会话已变化，请由原账号核实发布结果。");
      if (!operations.length) return { results: [] };
      if (new Set(operations.map((operation) => operation.queueKey)).size !== operations.length) return failures("查询包含重复队列键，无法核实原请求。");
      try {
        const queries = operations.map((operation) => ({ annotationId: operation.annotationId, queueKey: operation.queueKey,
          revision: operation.revision, updatedAt: operation.updatedAt, operationDigest: sha256Hex(desktopAnnotationPublicationPayload(operation)) }));
        const value = await postJson<unknown>("/v1/pdf-annotations:lookup", { queries });
        if (!actorIsCurrent()) return failures("账号或会话已变化，请由原账号核实发布结果。");
        const results = value && typeof value === "object" && "results" in value && Array.isArray(value.results) ? value.results : [];
        const counts = new Map<string, number>();
        for (const result of results) if (result && typeof result.queueKey === "string") counts.set(result.queueKey, (counts.get(result.queueKey) ?? 0) + 1);
        const receipts = results.map((candidate: unknown) => {
          if (!candidate || typeof candidate !== "object") return candidate;
          const result = candidate as Record<string, unknown>;
          const query = queries.find((item) => item.queueKey === result.queueKey);
          const receipt = result.receipt as Partial<ForumAnnotationPublicationReceipt> | undefined;
          if (query && counts.get(query.queueKey) === 1 && result.status === "matched" && result.annotationId === query.annotationId && result.revision === query.revision &&
              result.updatedAt === query.updatedAt && result.operationDigest === query.operationDigest &&
              receipt?.annotationId === query.annotationId && receipt?.queueKey === query.queueKey) return receipt;
          if (query && counts.get(query.queueKey) === 1 && result.annotationId === query.annotationId) {
            if (result.status === "not_found") return { annotationId: query.annotationId, queueKey: query.queueKey,
              code: "PUBLICATION_LOOKUP_NOT_FOUND", error: "未找到原发布回执；原请求和本地批注已保留。" };
            if (result.status === "conflict") return { annotationId: query.annotationId, queueKey: query.queueKey,
              code: "PUBLICATION_LOOKUP_CONFLICT", error: "论坛记录与原请求版本不符；原请求和本地批注已保留。" };
          }
          return { annotationId: result.annotationId, queueKey: result.queueKey, error: "原发布结果尚未核实；原请求和本地批注已保留。" };
        });
        return { results: normalizePublicationResults(operations, { results: receipts }) };
      } catch (error) {
        const { error: message, ...details } = forumPostFailure(error);
        return failures(message, details);
      }
    },
    readPublicationAuthorProfile: async (actorBinding: PublicationActorBinding) => {
      const assertActor = () => {
        if (!samePublicationActor(actorBinding, getActorBinding?.()) || normalizePublicationActorBinding(actorBinding)?.endpoint !==
          normalizePublicationActorBinding({ ...actorBinding, endpoint: apiBaseUrl })?.endpoint) throw new Error("账号或会话已变化，请重新确认发布资料。");
      };
      assertActor();
      const value = await postJson<unknown>("/v1/integrations/desktop/publication-profile", {}).catch((error) => {
        throw new Error(forumPostFailure(error).error);
      });
      assertActor();
      const profile = normalizePublicationAuthorProfile(value);
      if (!profile || profile.author.id !== actorBinding.subject) throw new Error("无法核实当前发布身份和资料，请重新登录后确认。");
      return profile;
    },
    applyAnnotationPublications: async (operations: readonly ForumAnnotationPublicationOperation[], actorBinding?: PublicationActorBinding) => {
      const actorIsCurrent = () => !actorBinding || (samePublicationActor(actorBinding, getActorBinding?.()) &&
        normalizePublicationActorBinding(actorBinding)?.endpoint ===
          normalizePublicationActorBinding({ ...actorBinding, endpoint: apiBaseUrl })?.endpoint);
      if (!actorIsCurrent()) return { results: operations.map((operation) => failedPublication(operation,
        "发布账号或会话已变化，请由原账号核实。", { code: "PUBLICATION_ACTOR_CHANGED" })) };
      const queueKeyCounts = new Map<string, number>();
      for (const operation of operations) {
        queueKeyCounts.set(operation.queueKey, (queueKeyCounts.get(operation.queueKey) ?? 0) + 1);
      }
      const duplicateQueueKeys = new Set(
        [...queueKeyCounts].filter(([, count]) => count > 1).map(([queueKey]) => queueKey)
      );
      const sendable = operations.filter((operation) => !duplicateQueueKeys.has(operation.queueKey));
      const duplicateFailures = new Map(operations
        .filter((operation) => duplicateQueueKeys.has(operation.queueKey))
        .map((operation) => [operation, failedPublication(
          operation,
          "同一批发布请求包含重复的队列键。",
          { code: "DUPLICATE_PUBLICATION_QUEUE_KEY" }
        )]));
      if (sendable.length === 0) {
        return { results: operations.map((operation) => duplicateFailures.get(operation)!) };
      }
      try {
        const body = await postJson<unknown>("/v1/pdf-annotations:sync", { operations: sendable });
        if (!actorIsCurrent()) return { results: operations.map((operation) => failedPublication(operation,
          "发布账号或会话已变化，结果待核实。", { code: "PUBLICATION_ACTOR_CHANGED" })) };
        const normalized = normalizePublicationResults(sendable, body);
        const sendableResults = new Map(sendable.map((operation, index) => [operation, normalized[index]]));
        return { results: operations.map((operation) => duplicateFailures.get(operation) ?? sendableResults.get(operation)!) };
      } catch (error) {
        const { error: message, ...details } = forumPostFailure(error);
        return { results: operations.map((operation) =>
          duplicateFailures.get(operation) ?? failedPublication(operation, message, details)) };
      }
    },
    async createDraftHandoff(context: ForumContext, update?: ForumDraftUpdate) {
      const headers = { "Content-Type": "application/json", ...authenticationHeaders(true) };
      const payload = forumHandoffPayload(context, update);
      const response = await fetchImpl(joinUrl(apiBaseUrl, "/v1/integrations/desktop/annotation-handoffs"), {
        body: JSON.stringify(payload),
        headers,
        method: "POST"
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.message ?? body.error ?? "论坛交接创建失败");
      }
      return body as { expiresAt: string; handoffId: string };
    },
    feed(query: ForumFeedQuery) {
      const params = new URLSearchParams({
        limit: "3",
        literatureId: query.literatureId,
        sort: "recommended"
      });
      return request<{ annotations: Array<{
        author: { name: string };
        body: string;
        createdAt: string;
        helpful: number;
        id: string;
        tags: Array<{ name: string }>;
        viewerSaved: boolean;
      }> }>(`/v1/plaza?${params.toString()}`).then(({ annotations }) => ({
        posts: annotations.map((annotation) => ({
          author_name: annotation.author.name,
          body: annotation.body,
          created_at: annotation.createdAt,
          helpful: annotation.helpful,
          id: annotation.id,
          tags: annotation.tags.map((tag) => tag.name),
          title: null,
          viewer_saved: annotation.viewerSaved,
          work_id: null
        }))
      }));
    },
  };
}

export type ForumClient = ReturnType<typeof createForumClient>;

export function openForumHandoff(handoffId: string, webBaseUrl = import.meta.env.VITE_FORUM_WEB_URL ?? "http://127.0.0.1:5174") {
  const url = `${webBaseUrl.replace(/\/$/, "")}/?handoff=${encodeURIComponent(handoffId)}`;
  window.location.assign(url);
}
