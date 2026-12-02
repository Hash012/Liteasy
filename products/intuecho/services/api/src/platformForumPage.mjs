import { createHash } from "node:crypto";
import { AnnotationCommunityError } from "./annotationCommunityError.mjs";

const statuses = {
  annotations: ["active", "withdrawn"],
  appeals: ["pending", "accepted", "rejected"],
  audit: ["withdraw", "restore", "delete", "accepted", "rejected"]
};
const idPattern = /^[A-Za-z0-9._:-]{1,300}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const validDate = (value) => typeof value === "string" && datePattern.test(value) && Number.isFinite(Date.parse(value));

export function platformForumQuery(kind, query = {}) {
  const { subjectId, cursor, from, to, id, traceId, resourceId, status = kind === "appeals" && !id ? "pending" : undefined } = query;
  const limit = Number(query.limit ?? 30);
  const page = query.page === undefined ? undefined : Number(query.page);
  let after;
  const invalid = () => new AnnotationCommunityError("INVALID_PLATFORM_FORUM_QUERY");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 ||
      (page !== undefined && (kind !== "audit" || cursor !== undefined || !Number.isSafeInteger(page) || page < 1)) ||
      (status !== undefined && !statuses[kind].includes(status)) ||
      [subjectId, id, traceId, resourceId].some((value) => value !== undefined && (typeof value !== "string" || !idPattern.test(value))) ||
      (from !== undefined && !validDate(from)) || (to !== undefined && !validDate(to)) ||
      (from && to && Date.parse(from) >= Date.parse(to))) throw invalid();
  if (cursor !== undefined) {
    if (typeof cursor !== "string" || !/^[A-Za-z0-9_-]{1,600}$/.test(cursor)) throw invalid();
    try { after = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); }
    catch { throw invalid(); }
    if (!validDate(after?.time) || typeof after?.id !== "string" || !idPattern.test(after.id)) throw invalid();
  }
  return { kind, subjectId, status, from, to, id, traceId, resourceId, limit, after, page };
}

export async function platformForumPage(query, scan, project) {
  const items = [];
  let after = query.after;
  for (let batch = 0; batch < 4; batch++) {
    const rows = await scan(after);
    for (const row of rows) {
      after = { time: row.page_time, id: row.id };
      const item = await project(row);
      if (item) items.push(item);
      if (items.length === query.limit) return { items, nextCursor: encode(after) };
    }
    if (rows.length < 50) return { items, nextCursor: null };
  }
  return { items, nextCursor: encode(after) };
}

const encode = (cursor) => Buffer.from(JSON.stringify(cursor)).toString("base64url");

const numberedAuditFields = ["subjectId", "status", "from", "to", "id", "traceId", "resourceId", "limit", "page"];

// Resolve the same audience chain as #rootAudience before counting events.
export function platformNumberedAuditSql({ sqlite = false } = {}) {
  const suffix = sqlite ? "_v2" : "";
  const bind = (index) => sqlite ? `@${numberedAuditFields[index - 1]}` : `$${index}`;
  const timestamp = (index) => bind(index) + (sqlite ? "" : "::timestamptz");
  const text = (index) => bind(index) + (sqlite ? "" : "::text");
  const min = sqlite ? "min" : "least";
  const max = sqlite ? "max" : "greatest";
  const limit = bind(8) + (sqlite ? "" : "::bigint");
  const page = bind(9) + (sqlite ? "" : "::bigint");
  const pageTime = sqlite ? "selected.created_at"
    : `to_char(selected.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  return `
    WITH RECURSIVE audit AS (
      SELECT id, annotation_id, NULL AS appeal_id, action, reason, admin_user_id, trace_id, created_at
        FROM annotation_moderation_audit${suffix} WHERE platform_public
      UNION ALL
      SELECT id, annotation_id, appeal_id, decision, reason, admin_user_id, trace_id, created_at
        FROM annotation_tag_appeal_audit${suffix} WHERE platform_public
    ), filtered AS (
      SELECT event.* FROM audit event
       WHERE (${text(1)} IS NULL OR event.admin_user_id = ${text(1)})
         AND (${text(2)} IS NULL OR event.action = ${text(2)})
         AND (${timestamp(3)} IS NULL OR event.created_at >= ${timestamp(3)})
         AND (${timestamp(4)} IS NULL OR event.created_at < ${timestamp(4)})
         AND (${text(5)} IS NULL OR event.id = ${text(5)})
         AND (${text(6)} IS NULL OR event.trace_id = ${text(6)})
         AND (${text(7)} IS NULL OR coalesce(event.appeal_id, event.annotation_id) = ${text(7)})
    ), audience_chain(origin, id, organization_id, parent_id, source_id) AS (
      SELECT item.id, item.id, item.organization_id, item.parent_annotation_id, item.source_reply_id
        FROM annotations${suffix} item
        JOIN (SELECT DISTINCT annotation_id FROM filtered) candidate ON candidate.annotation_id = item.id
       WHERE item.visibility = 'public'
      UNION
      SELECT chain.origin, parent.id, parent.organization_id, parent.parent_annotation_id, parent.source_reply_id
        FROM audience_chain chain
        LEFT JOIN annotation_replies${suffix} source ON source.id = chain.source_id
        JOIN annotations${suffix} parent ON parent.id = CASE WHEN chain.source_id IS NULL
          THEN chain.parent_id ELSE source.parent_annotation_id END
       WHERE parent.visibility = 'public' AND parent.organization_id IS NOT DISTINCT FROM chain.organization_id
         AND (chain.source_id IS NULL OR (source.derived_annotation_id = chain.id AND source.visibility = 'public'
              AND source.organization_id IS NOT DISTINCT FROM chain.organization_id))
    ), matching AS (
      SELECT event.* FROM filtered event
       WHERE EXISTS (SELECT 1 FROM audience_chain WHERE origin = event.annotation_id AND parent_id IS NULL AND source_id IS NULL)
          OR (NOT EXISTS (SELECT 1 FROM annotations${suffix} WHERE id = event.annotation_id)
              AND EXISTS (SELECT 1 FROM annotation_moderation_audit${suffix} deleted
                           WHERE deleted.action = 'delete' AND deleted.platform_public
                             AND deleted.annotation_id = event.annotation_id))
    ), totals AS (
      SELECT ${max}(1, (count(*) + ${limit} - 1) / ${limit}) AS total_pages FROM matching
    ), bounds AS (
      SELECT total_pages, ${min}(${page}, total_pages) AS page FROM totals
    ), selected AS (
      SELECT * FROM matching ORDER BY created_at DESC, id DESC
      LIMIT ${limit} OFFSET (SELECT (page - 1) * ${limit} FROM bounds)
    )
    SELECT bounds.*, selected.*, ${pageTime} AS page_time
      FROM bounds LEFT JOIN selected ON true
     ORDER BY selected.created_at DESC, selected.id DESC
  `;
}

export function platformNumberedAuditParams(query, { sqlite = false } = {}) {
  const values = numberedAuditFields.map((field) => query[field] ?? null);
  return sqlite ? Object.fromEntries(numberedAuditFields.map((field, index) => [field, values[index]])) : values;
}

export function platformNumberedAuditResult(rows) {
  return {
    items: rows.filter((row) => row.id != null).map(platformAuditSummary),
    nextCursor: null,
    page: Number(rows[0].page),
    totalPages: Number(rows[0].total_pages)
  };
}

export function platformAnnotationSummary(row) {
  return {
    id: row.id,
    authorId: row.author_id,
    authorName: row.author_name,
    body: row.body,
    updatedAt: row.page_time,
    visibility: "public",
    withdrawnAt: row.withdrawn_at ?? null
  };
}

export function platformAuditSummary(row) {
  return {
    id: row.id,
    annotationId: row.annotation_id,
    resourceId: row.appeal_id ?? row.annotation_id,
    actorId: row.admin_user_id,
    action: row.action,
    reason: row.reason,
    traceId: row.trace_id,
    occurredAt: row.page_time
  };
}


export function platformAppealVersion(appeal, annotation) {
  return createHash("sha256").update(JSON.stringify([
    appeal.id, appeal.reason, appeal.status, Number(appeal.submitted_revision), Number(annotation.revision),
    annotation.body, annotation.updated_at
  ])).digest("hex");
}
