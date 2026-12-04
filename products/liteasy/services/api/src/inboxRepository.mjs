import { DefaultInboxNotice } from "./defaultInboxNotice.mjs";
import { randomUUID } from "node:crypto";
import { adminNoticeView, InboxError, inboxFeedbackView, inboxNoticeView, inboxPage, inboxStartupReminderLimit, inboxStartupReminderView } from "../../../packages/shared/inbox.mjs";
import { withAccountWriteTransaction } from "./accountDeletionFence.mjs";
import { withPostgresTransaction } from "./postgres.mjs";

const visible = `notice.status = 'published' AND (notice.expires_at IS NULL OR notice.expires_at > now())
  AND (notice.audience = 'all' OR EXISTS (
    SELECT 1 FROM inbox_notice_recipients recipient WHERE recipient.notice_id = notice.notice_id AND recipient.subject_id = $1
  ))`;

export async function publishCloudModelQuotaNotice(client, { subject, day, expiresAt, previousLimitTokens, limitTokens }) {
  // Keep earlier adjustments in the inbox while only the latest can prompt at startup.
  await client.query(`
    UPDATE inbox_notices notice SET show_on_startup = false
    FROM inbox_notice_recipients recipient
    WHERE recipient.notice_id = notice.notice_id AND recipient.subject_id = $1
      AND notice.source = 'cloud_model_quota' AND notice.show_on_startup AND notice.expires_at = $2
  `, [subject, expiresAt]);
  const id = randomUUID();
  const format = new Intl.NumberFormat("zh-CN");
  const body = `你在 ${day}（北京时间）的云模型使用额度已从 ${format.format(previousLimitTokens)} 调整为 ${format.format(limitTokens)} Token。本次调整于北京时间次日 00:00 到期。`;
  await client.query(`
    INSERT INTO inbox_notices(notice_id, title, tag, body, audience, status, expires_at,
      published_at, published_sequence, show_on_startup, source)
    VALUES ($1, '当日额度已调整', '额度调整', $2, 'selected', 'published', $3,
      clock_timestamp(), nextval('inbox_publication_sequence'), true, 'cloud_model_quota')
  `, [id, body, expiresAt]);
  await client.query("INSERT INTO inbox_notice_recipients(notice_id, subject_id) VALUES ($1, $2)", [id, subject]);
}

async function audit(client, actor, action, resourceType, id, detail = {}) {
  await client.query(`
    INSERT INTO audit_events(audit_id, actor_id, actor_audience, action, resource_type, resource_id, trace_id, detail)
    VALUES ($1, $2, 'liteasy-admin', $3, $4, $5, $6, $7::jsonb)
  `, [`audit_${randomUUID()}`, actor.subjectId, action, resourceType, id, actor.traceId, JSON.stringify(detail)]);
}

async function recipients(client, id) {
  const result = await client.query("SELECT subject_id FROM inbox_notice_recipients WHERE notice_id = $1 ORDER BY subject_id", [id]);
  return result.rows.map((row) => row.subject_id);
}

function requireRevision(row, input, status = "draft") {
  if (!row) throw new InboxError("inbox_not_found", 404);
  if (row.status !== status || row.revision !== input.expectedRevision) throw new InboxError("inbox_version_conflict", 409);
}

function requireFutureExpiry(expiresAt) {
  if (expiresAt !== null && new Date(expiresAt).getTime() <= Date.now()) throw new InboxError("inbox_expiry_invalid");
}

export class PostgresInboxRepository {
  constructor(pool, identityDirectory) {
    this.pool = pool;
    this.defaultNotice = new DefaultInboxNotice(pool, identityDirectory);
  }

  async summary(subject, startup = false) {
    const { rows: [row] } = await this.pool.query(`
      SELECT count(*) AS unread FROM inbox_notices notice
      WHERE ${visible} AND NOT EXISTS (
        SELECT 1 FROM inbox_notice_reads receipt WHERE receipt.notice_id = notice.notice_id AND receipt.subject_id = $1
      )
    `, [subject]);
    const result = { unreadCount: Number(row.unread) };
    if (!startup) return result;
    const { rows } = await this.pool.query(`
      SELECT notice.* FROM inbox_notices notice
      WHERE notice.show_on_startup AND ${visible} AND NOT EXISTS (
        SELECT 1 FROM inbox_notice_reads WHERE notice_id = notice.notice_id AND subject_id = $1
      ) AND NOT EXISTS (
        SELECT 1 FROM inbox_notice_dismissals WHERE notice_id = notice.notice_id AND subject_id = $1
      )
      ORDER BY (notice.source = 'default_notice') DESC, notice.published_sequence DESC LIMIT $2
    `, [subject, inboxStartupReminderLimit]);
    return { ...result, startupReminders: rows.map(inboxStartupReminderView) };
  }

  async dismissReminders(subject, ids) {
    return withAccountWriteTransaction(this.pool, subject, async (client) => {
      await client.query(`
        INSERT INTO inbox_notice_dismissals(notice_id, subject_id)
        SELECT notice.notice_id, $1 FROM inbox_notices notice
        WHERE notice.notice_id = ANY($2::uuid[]) AND notice.show_on_startup AND ${visible}
        ON CONFLICT DO NOTHING
      `, [subject, ids]);
      return { dismissed: true };
    });
  }

  async notices(subject, { after }) {
    const { rows } = await this.pool.query(`
      SELECT notice.*, receipt.read_at FROM inbox_notices notice
      LEFT JOIN inbox_notice_reads receipt ON receipt.notice_id = notice.notice_id AND receipt.subject_id = $1
      WHERE ${visible} AND ($2::bigint IS NULL OR notice.published_sequence < $2)
      ORDER BY notice.published_sequence DESC LIMIT 21
    `, [subject, after]);
    return inboxPage(rows, inboxNoticeView, "published_sequence");
  }

  async markRead(subject, id) {
    return withAccountWriteTransaction(this.pool, subject, async (client) => {
      const { rows } = await client.query(`
        WITH target AS (
          SELECT notice.notice_id FROM inbox_notices notice WHERE notice.notice_id = $2 AND ${visible}
        ), receipt AS (
          INSERT INTO inbox_notice_reads(notice_id, subject_id) SELECT notice_id, $1 FROM target
          ON CONFLICT DO NOTHING
        ) SELECT notice_id FROM target
      `, [subject, id]);
      if (!rows.length) throw new InboxError("inbox_not_found", 404);
      return { read: true };
    });
  }

  async adminNotices({ after }) {
    const { rows } = await this.pool.query(`
      SELECT notice.*, ARRAY(
        SELECT subject_id FROM inbox_notice_recipients WHERE notice_id = notice.notice_id ORDER BY subject_id
      ) AS recipients FROM inbox_notices notice
      WHERE source = 'admin' AND ($1::bigint IS NULL OR sequence < $1) ORDER BY sequence DESC LIMIT 21
    `, [after]);
    return inboxPage(rows, (row) => adminNoticeView(row, row.recipients));
  }

  async saveDraft(actor, input) {
    requireFutureExpiry(input.expiresAt);
    const { id, title, tag, body, audience, expiresAt, showOnStartup = false } = input;
    return withAccountWriteTransaction(this.pool, [actor.subjectId, ...input.recipients], async (client) => {
      const { rows: [current] } = await client.query("SELECT * FROM inbox_notices WHERE notice_id = $1 FOR UPDATE", [id]);
      if (current && current.source !== "admin") throw new InboxError("inbox_not_found", 404);
      if (current?.status === "draft" && current.revision === input.expectedRevision + 1 &&
          current.title === title && current.tag === tag && current.body === body && current.audience === audience &&
          current.show_on_startup === showOnStartup && (current.expires_at?.toISOString() ?? null) === expiresAt) {
        const saved = await recipients(client, id);
        if (JSON.stringify(saved) === JSON.stringify(input.recipients)) return { notice: adminNoticeView(current, saved) };
      }
      if (current) requireRevision(current, input);
      else if (input.expectedRevision !== 0) throw new InboxError("inbox_not_found", 404);
      const params = [id, title, tag, body, audience, expiresAt, showOnStartup];
      const { rows: [row] } = await client.query(current ? `
        UPDATE inbox_notices SET title = $2, tag = $3, body = $4, audience = $5, expires_at = $6, show_on_startup = $7, revision = revision + 1
        WHERE notice_id = $1 RETURNING *
      ` : `
        INSERT INTO inbox_notices(notice_id, title, tag, body, audience, expires_at, show_on_startup) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT DO NOTHING RETURNING *
      `, params);
      if (!row) throw new InboxError("inbox_version_conflict", 409);
      await client.query("DELETE FROM inbox_notice_recipients WHERE notice_id = $1", [id]);
      if (input.recipients.length) {
        await client.query(`INSERT INTO inbox_notice_recipients(notice_id, subject_id)
          SELECT $1, subject FROM unnest($2::text[]) AS subject`, [id, input.recipients]);
      }
      return { notice: adminNoticeView(row, input.recipients) };
    });
  }

  async changeNotice(actor, input, action) {
    const publish = action === "publish";
    const status = publish ? "published" : "revoked";
    return withPostgresTransaction(this.pool, async (client) => {
      const { rows: [current] } = await client.query("SELECT * FROM inbox_notices WHERE notice_id = $1 FOR UPDATE", [input.id]);
      if (!current || current.source !== "admin") throw new InboxError("inbox_not_found", 404);
      const selected = await recipients(client, input.id);
      if (current.status === status && current.revision === input.expectedRevision + 1) return { notice: adminNoticeView(current, selected) };
      requireRevision(current, input, publish ? "draft" : "published");
      if (publish) {
        requireFutureExpiry(current.expires_at);
        if (current.audience === "selected" && !selected.length) throw new InboxError("inbox_audience_invalid");
      }
      const { rows: [row] } = await client.query(publish ? `
        UPDATE inbox_notices SET status = 'published', published_at = now(),
          published_sequence = nextval('inbox_publication_sequence'), revision = revision + 1 WHERE notice_id = $1 RETURNING *
      ` : `
        UPDATE inbox_notices SET status = 'revoked', revoked_at = now(), revision = revision + 1 WHERE notice_id = $1 RETURNING *
      `, [input.id]);
      await audit(client, actor, publish ? "inbox_notice_published" : "inbox_notice_revoked", "inbox_notice", input.id, {
        audience: current.audience, showOnStartup: current.show_on_startup, ...(current.audience === "selected" ? { recipientCount: selected.length } : {})
      });
      return { notice: adminNoticeView(row, selected) };
    }, { isolation: "READ COMMITTED" });
  }

  async deleteNotice(actor, input) {
    return withPostgresTransaction(this.pool, async (client) => {
      const { rows: [current] } = await client.query("SELECT * FROM inbox_notices WHERE notice_id = $1 FOR UPDATE", [input.id]);
      if (!current || current.source !== "admin") throw new InboxError("inbox_not_found", 404);
      requireRevision(current, input, "revoked");
      await client.query("DELETE FROM inbox_notices WHERE notice_id = $1", [input.id]);
      await audit(client, actor, "inbox_notice_deleted", "inbox_notice", input.id);
      return { ok: true };
    }, { isolation: "READ COMMITTED" });
  }

  async feedback(subject, { after }) {
    const { rows } = await this.pool.query(`SELECT * FROM inbox_feedback
      WHERE subject_id = $1 AND ($2::bigint IS NULL OR sequence < $2) ORDER BY sequence DESC LIMIT 21`, [subject, after]);
    return inboxPage(rows, (row) => inboxFeedbackView(row));
  }

  async submitFeedback(subject, input) {
    return withAccountWriteTransaction(this.pool, subject, async (client) => {
      const { rows: [prior] } = await client.query("SELECT * FROM inbox_feedback WHERE subject_id = $1 AND idempotency_key = $2", [subject, input.idempotencyKey]);
      if (prior) {
        if (prior.title !== input.title || prior.body !== input.body) throw new InboxError("inbox_idempotency_conflict", 409);
        return { feedback: inboxFeedbackView(prior) };
      }
      const { rows: [recent] } = await client.query(`SELECT count(*) AS total FROM inbox_feedback
        WHERE subject_id = $1 AND created_at > now() - interval '24 hours'`, [subject]);
      if (Number(recent.total) >= 5) throw new InboxError("inbox_feedback_rate_limit", 429);
      const { rows: [row] } = await client.query(`INSERT INTO inbox_feedback(feedback_id, subject_id, idempotency_key, title, body)
        VALUES ($1,$2,$3,$4,$5) RETURNING *`, [randomUUID(), subject, input.idempotencyKey, input.title, input.body]);
      return { feedback: inboxFeedbackView(row) };
    });
  }

  async pendingFeedbackCount() {
    const { rows: [row] } = await this.pool.query("SELECT count(*) AS count FROM inbox_feedback WHERE status = 'pending'");
    return { count: Number(row.count) };
  }

  async adminFeedback({ after, status }) {
    const { rows } = await this.pool.query(`SELECT * FROM inbox_feedback
      WHERE ($1::bigint IS NULL OR sequence < $1) AND ($2::text IS NULL OR status = $2)
      ORDER BY sequence DESC LIMIT 21`, [after, status]);
    return inboxPage(rows, (row) => inboxFeedbackView(row, true));
  }

  async resolveFeedback(actor, input) {
    return withPostgresTransaction(this.pool, async (client) => {
      const { rows: [current] } = await client.query("SELECT * FROM inbox_feedback WHERE feedback_id = $1 FOR UPDATE", [input.id]);
      if (!current) throw new InboxError("inbox_not_found", 404);
      if (current.status === "resolved") {
        if (current.resolution_note !== input.note) throw new InboxError("inbox_version_conflict", 409);
        return { feedback: inboxFeedbackView(current, true) };
      }
      const { rows: [row] } = await client.query(`UPDATE inbox_feedback SET status = 'resolved', resolved_at = now(), resolution_note = $2
        WHERE feedback_id = $1 RETURNING *`, [input.id, input.note]);
      await audit(client, actor, "inbox_feedback_resolved", "inbox_feedback", input.id);
      return { feedback: inboxFeedbackView(row, true) };
    }, { isolation: "READ COMMITTED" });
  }
}
