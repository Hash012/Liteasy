import { createHash } from "node:crypto";
import { AnnotationCommunityError } from "./annotationCommunityError.mjs";

const statuses = {
  annotations: ["active", "withdrawn"],
  appeals: ["pending", "accepted", "rejected"],
  audit: ["withdraw", "restore", "accepted", "rejected"]
};
const idPattern = /^[A-Za-z0-9._:-]{1,300}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const validDate = (value) => typeof value === "string" && datePattern.test(value) && Number.isFinite(Date.parse(value));

export function platformForumQuery(kind, query = {}) {
  const { subjectId, cursor, from, to, id, traceId, resourceId, status = kind === "appeals" && !id ? "pending" : undefined } = query;
  const limit = Number(query.limit ?? 30);
  let after;
  const invalid = () => new AnnotationCommunityError("INVALID_PLATFORM_FORUM_QUERY");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 ||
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
  return { kind, subjectId, status, from, to, id, traceId, resourceId, limit, after };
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
