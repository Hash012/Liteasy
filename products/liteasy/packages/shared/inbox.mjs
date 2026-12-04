export class InboxError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const subjectPattern = /^[A-Za-z0-9._:-]{1,300}$/;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const unsupportedCharacters = /[\u0000-\u0008\u000B-\u001F\u007F\p{Surrogate}]/u;
export const inboxStartupReminderLimit = 5;
export const inboxMaximumJsonBytes = 80 * 1024;

function object(input, keys) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => !keys.includes(key))) {
    throw new InboxError("inbox_input_invalid");
  }
}

function text(value, limit, { optional = false, multiline = false } = {}) {
  if (typeof value !== "string") throw new InboxError("inbox_input_invalid");
  const normalized = value.replaceAll("\r\n", "\n").trim();
  if ((!optional && !normalized) || normalized.length > limit || unsupportedCharacters.test(normalized) ||
      (!multiline && /[\n\t]/u.test(normalized))) throw new InboxError("inbox_input_invalid");
  return normalized;
}

function uuid(value) {
  if (typeof value !== "string" || !uuidPattern.test(value)) throw new InboxError("inbox_input_invalid");
  return value;
}

function revision(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value >= 2147483647) throw new InboxError("inbox_input_invalid");
  return value;
}

export function noticeDraft(input) {
  object(input, ["audience", "body", "expectedRevision", "expiresAt", "id", "recipients", "showOnStartup", "tag", "title"]);
  if ("showOnStartup" in input && typeof input.showOnStartup !== "boolean") throw new InboxError("inbox_input_invalid");
  const { audience, expiresAt, recipients } = input;
  if (!Array.isArray(recipients) || recipients.length > 100 ||
      recipients.some((value) => typeof value !== "string" || !subjectPattern.test(value)) ||
      !["all", "selected"].includes(audience) || (audience === "all" ? recipients.length !== 0 : recipients.length === 0)) {
    throw new InboxError("inbox_audience_invalid");
  }
  if (expiresAt !== null && (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)) ||
      new Date(expiresAt).toISOString() !== expiresAt)) throw new InboxError("inbox_expiry_invalid");
  return {
    audience, body: text(input.body, 8000, { multiline: true }), expectedRevision: revision(input.expectedRevision),
    expiresAt, id: uuid(input.id), ...(input.showOnStartup === undefined ? {} : { showOnStartup: input.showOnStartup }), recipients: [...new Set(recipients)].sort(), tag: text(input.tag, 40), title: text(input.title, 120)
  };
}

function defaultNoticeChange(input) {
  object(input, ["action", "expectedRevision", "draft"]);
  const { action, draft } = input;
  const expectedRevision = revision(input.expectedRevision);
  if (action === "draft") {
    object(draft, ["title", "tag", "body"]);
    return { action, expectedRevision, draft: {
      title: text(draft.title, 120), tag: text(draft.tag, 40), body: text(draft.body, 8000, { multiline: true })
    } };
  }
  if (!["publish", "scan"].includes(action) || draft !== undefined) throw new InboxError("inbox_input_invalid");
  return { action, expectedRevision };
}

function defaultNoticeRepository(repo) {
  if (!repo.defaultNotice) throw new InboxError("inbox_default_notice_unavailable", 503);
  return repo.defaultNotice;
}

function noticeChange(input) {
  object(input, ["expectedRevision", "id"]);
  return { expectedRevision: revision(input.expectedRevision), id: uuid(input.id) };
}

function item(input) {
  object(input, ["id"]);
  return uuid(input.id);
}

function dismissals(input) {
  object(input, ["ids"]);
  if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > inboxStartupReminderLimit) {
    throw new InboxError("inbox_input_invalid");
  }
  return [...new Set(input.ids.map(uuid))];
}

function feedback(input) {
  object(input, ["body", "idempotencyKey", "title"]);
  return { body: text(input.body, 4000, { multiline: true }), idempotencyKey: uuid(input.idempotencyKey), title: text(input.title, 120) };
}

function resolution(input) {
  object(input, ["id", "note"]);
  return { id: uuid(input.id), note: text(input.note ?? "", 2000, { optional: true, multiline: true }) };
}

export const inboxRoles = Object.freeze({ feedback: "feedback_operator", notices: "notification_publisher" });

export function canManageInbox(roles, area) {
  return roles?.includes("platform_admin") || roles?.includes(inboxRoles[area]);
}

function paging(url, allowedStatus = false) {
  const raw = url.searchParams.get("after");
  const status = url.searchParams.get("status");
  if (raw !== null && (!/^[1-9]\d{0,18}$/.test(raw) || BigInt(raw) > 9223372036854775807n)) {
    throw new InboxError("inbox_cursor_invalid");
  }
  if (status !== null && (!allowedStatus || !["pending", "resolved"].includes(status))) {
    throw new InboxError("inbox_input_invalid");
  }
  return { after: raw, status };
}

export function inboxPage(rows, map, sequence = "sequence") {
  const items = rows.slice(0, 20);
  return { items: items.map(map), next: rows.length > items.length ? String(items.at(-1)[sequence]) : null };
}

function timestamp(value) {
  return value == null ? null : new Date(value).toISOString();
}

export function inboxNoticeView(row) {
  return {
    body: row.body, id: row.notice_id, publishedAt: timestamp(row.published_at),
    readAt: timestamp(row.read_at), tag: row.tag, title: row.title
  };
}

export function inboxStartupReminderView(row) {
  const preview = Array.from(row.body);
  const shortened = preview.length > 240 ? `${preview.slice(0, 240).join("")}…` : row.body;
  return { ...inboxNoticeView(row), body: shortened, expiresAt: timestamp(row.expires_at) };
}

export function adminNoticeView(row, recipients) {
  return {
    ...inboxNoticeView(row), audience: row.audience, createdAt: timestamp(row.created_at),
    expiresAt: timestamp(row.expires_at), recipients, revision: row.revision,
    revokedAt: timestamp(row.revoked_at), showOnStartup: Boolean(row.show_on_startup), status: row.status
  };
}

export function inboxFeedbackView(row, admin = false) {
  return {
    body: row.body, createdAt: timestamp(row.created_at), id: row.feedback_id,
    resolutionAt: timestamp(row.resolved_at), status: row.status, title: row.title,
    ...(admin ? { note: row.resolution_note ?? "", subjectId: row.subject_id } : {})
  };
}

const userRoutes = new Map([
  ["GET /v1/inbox/summary", { run: (repo, subject, url) => repo.summary(subject, url.searchParams.get("startup") === "1") }],
  ["GET /v1/inbox/notices", { run: (repo, subject, url) => repo.notices(subject, paging(url)) }],
  ["POST /v1/inbox/notices/read", { parse: item, run: (repo, subject, id) => repo.markRead(subject, id) }],
  ["POST /v1/inbox/notices/dismiss", { parse: dismissals, run: (repo, subject, ids) => repo.dismissReminders(subject, ids) }],
  ["GET /v1/inbox/feedback", { run: (repo, subject, url) => repo.feedback(subject, paging(url)) }],
  ["POST /v1/inbox/feedback", { parse: feedback, run: (repo, subject, input) => repo.submitFeedback(subject, input) }]
]);

const adminRoutes = new Map([
  ["GET /v1/admin/inbox/default-notice", { area: "notices", run: (repo) => defaultNoticeRepository(repo).configuration() }],
  ["POST /v1/admin/inbox/default-notice", { area: "notices", parse: defaultNoticeChange,
    run: (repo, actor, input) => defaultNoticeRepository(repo).change(actor, input) }],
  ["GET /v1/admin/inbox/notices", { area: "notices", run: (repo, actor, url) => repo.adminNotices(paging(url)) }],
  ["POST /v1/admin/inbox/notices/draft", { area: "notices", parse: noticeDraft, run: (repo, actor, input) => repo.saveDraft(actor, input) }],
  ["POST /v1/admin/inbox/notices/publish", { area: "notices", parse: noticeChange, run: (repo, actor, input) => repo.changeNotice(actor, input, "publish") }],
  ["POST /v1/admin/inbox/notices/revoke", { area: "notices", parse: noticeChange, run: (repo, actor, input) => repo.changeNotice(actor, input, "revoke") }],
  ["POST /v1/admin/inbox/notices/delete", { area: "notices", parse: noticeChange, run: (repo, actor, input) => repo.deleteNotice(actor, input) }],
  ["GET /v1/admin/inbox/feedback", { area: "feedback", run: (repo, actor, url) => repo.adminFeedback(paging(url, true)) }],
  ["POST /v1/admin/inbox/feedback/resolve", { area: "feedback", parse: resolution, run: (repo, actor, input) => repo.resolveFeedback(actor, input) }]
]);

export async function handleInbox({ request, url, repository, authenticate, readBody, send }) {
  const key = `${request.method} ${url.pathname}`;
  const admin = adminRoutes.get(key);
  const route = admin ?? userRoutes.get(key);
  if (!route) return false;
  const actor = await authenticate({ admin: Boolean(admin), mutation: Boolean(route.parse) });
  if (admin && !canManageInbox(actor.roles, admin.area)) throw new InboxError("inbox_permission_required", 403);
  const input = route.parse ? route.parse(await readBody()) : url;
  send(await route.run(repository, admin ? actor : actor.subjectId, input));
  return true;
}
