import { randomUUID } from "node:crypto";
import { adminNoticeView, InboxError, inboxFeedbackView, inboxNoticeView, inboxPage, inboxStartupReminderLimit, inboxStartupReminderView } from "../../../products/liteasy/packages/shared/inbox.mjs";

const visible = `notice.status = 'published' AND (notice.expires_at IS NULL OR notice.expires_at > @now)
  AND (notice.audience = 'all' OR EXISTS (
    SELECT 1 FROM inbox_notice_recipients WHERE notice_id = notice.notice_id AND subject_id = @subject
  ))`;

export function createInboxRepository(database, clock = () => new Date()) {
  const now = () => clock().toISOString();
  const notice = (id) => database.prepare("SELECT * FROM inbox_notices WHERE notice_id = ?").get(id);
  const recipients = (id) => database.prepare("SELECT subject_id FROM inbox_notice_recipients WHERE notice_id = ? ORDER BY subject_id").all(id).map((row) => row.subject_id);
  const adminNotice = (row) => adminNoticeView(row, recipients(row.notice_id));
  const receipt = (subject, id) => database.prepare(`SELECT 1 FROM inbox_notices notice WHERE notice_id = @id AND ${visible}`).get({ id, now: now(), subject });
  const checkExpiry = (value) => { if (value !== null && value <= now()) throw new InboxError("inbox_expiry_invalid"); };
  const conflict = () => new InboxError("inbox_version_conflict", 409);
  const notFound = () => new InboxError("inbox_not_found", 404);
  const audit = (actor, action, type, id, metadata = {}) => database.prepare(`
    INSERT INTO platform_audit_events(event_id, actor_user_id, action, target_type, target_id, risk, metadata_json, occurred_at)
    VALUES (?, ?, ?, ?, ?, 'high', ?, ?)
  `).run(randomUUID(), actor.subjectId, action, type, id, JSON.stringify(metadata), now());

  return {
    summary(subject, startup = false) {
      const { unread } = database.prepare(`SELECT count(*) AS unread FROM inbox_notices notice WHERE ${visible}
        AND NOT EXISTS (SELECT 1 FROM inbox_notice_reads WHERE notice_id = notice.notice_id AND subject_id = @subject)
      `).get({ now: now(), subject });
      if (!startup) return { unreadCount: unread };
      const rows = database.prepare(`
        SELECT notice.* FROM inbox_notices notice WHERE notice.show_on_startup = 1 AND ${visible}
          AND NOT EXISTS (SELECT 1 FROM inbox_notice_reads WHERE notice_id = notice.notice_id AND subject_id = @subject)
          AND NOT EXISTS (SELECT 1 FROM inbox_notice_dismissals WHERE notice_id = notice.notice_id AND subject_id = @subject)
        ORDER BY notice.published_sequence DESC LIMIT @limit
      `).all({ now: now(), subject, limit: inboxStartupReminderLimit });
      return { unreadCount: unread, startupReminders: rows.map(inboxStartupReminderView) };
    },
    dismissReminders: database.transaction((subject, ids) => {
      const dismiss = database.prepare(`
        INSERT OR IGNORE INTO inbox_notice_dismissals(notice_id, subject_id)
        SELECT notice.notice_id, @subject FROM inbox_notices notice
        WHERE notice.notice_id = @id AND notice.show_on_startup = 1 AND ${visible}
      `);
      const timestamp = now();
      for (const id of ids) dismiss.run({ subject, id, now: timestamp });
      return { dismissed: true };
    }),
    notices(subject, { after }) {
      const rows = database.prepare(`SELECT notice.*, receipt.read_at FROM inbox_notices notice
        LEFT JOIN inbox_notice_reads receipt ON receipt.notice_id = notice.notice_id AND receipt.subject_id = @subject
        WHERE ${visible} AND (@after IS NULL OR notice.published_sequence < CAST(@after AS INTEGER))
        ORDER BY notice.published_sequence DESC LIMIT 21`).all({ after, now: now(), subject });
      return inboxPage(rows, inboxNoticeView, "published_sequence");
    },
    markRead: database.transaction((subject, id) => {
      if (!receipt(subject, id)) throw notFound();
      database.prepare("INSERT OR IGNORE INTO inbox_notice_reads(notice_id, subject_id, read_at) VALUES (?,?,?)").run(id, subject, now());
      return { read: true };
    }),
    adminNotices({ after }) {
      return inboxPage(database.prepare(`SELECT * FROM inbox_notices WHERE (? IS NULL OR sequence < CAST(? AS INTEGER))
        ORDER BY sequence DESC LIMIT 21`).all(after, after), adminNotice);
    },
    saveDraft: database.transaction((actor, input) => {
      const { id, title, tag, body, audience, expiresAt, expectedRevision, showOnStartup = false } = input;
      checkExpiry(expiresAt);
      const row = notice(id);
      if (row) {
        if (row.status !== "draft") throw conflict();
        if (row.revision === expectedRevision + 1 && row.title === title && row.tag === tag && row.body === body && row.audience === audience &&
            row.expires_at === expiresAt && Boolean(row.show_on_startup) === showOnStartup && JSON.stringify(recipients(id)) === JSON.stringify(input.recipients)) return { notice: adminNotice(row) };
        if (row.revision !== expectedRevision) throw conflict();
        database.prepare(`UPDATE inbox_notices SET title = ?, tag = ?, body = ?, audience = ?, expires_at = ?, show_on_startup = ?, revision = revision + 1
          WHERE notice_id = ?`).run(title, tag, body, audience, expiresAt, Number(showOnStartup), id);
      } else {
        if (expectedRevision !== 0) throw notFound();
        database.prepare("INSERT INTO inbox_notices(notice_id, title, tag, body, audience, expires_at, created_at, show_on_startup) VALUES (?,?,?,?,?,?,?,?)")
          .run(id, title, tag, body, audience, expiresAt, now(), Number(showOnStartup));
      }
      database.prepare("DELETE FROM inbox_notice_recipients WHERE notice_id = ?").run(id);
      const insert = database.prepare("INSERT INTO inbox_notice_recipients(notice_id, subject_id) VALUES (?,?)");
      for (const subject of input.recipients) {
        if (database.prepare("SELECT status FROM users WHERE id = ?").get(subject)?.status === "deleted") throw new InboxError("inbox_audience_invalid");
        insert.run(id, subject);
      }
      return { notice: adminNotice(notice(id)) };
    }),
    changeNotice: database.transaction((actor, input, action) => {
      const { id, expectedRevision } = input;
      const row = notice(id);
      if (!row) throw notFound();
      const publish = action === "publish";
      const status = publish ? "published" : "revoked";
      if (row.status === status && row.revision === expectedRevision + 1) return { notice: adminNotice(row) };
      if (row.status !== (publish ? "draft" : "published") || row.revision !== expectedRevision) throw conflict();
      const selected = recipients(id);
      if (publish) {
        checkExpiry(row.expires_at);
        if (row.audience === "selected" && !selected.length) throw new InboxError("inbox_audience_invalid");
        database.prepare("UPDATE inbox_publication_counter SET last_value = last_value + 1 WHERE id = 1").run();
        database.prepare(`UPDATE inbox_notices SET status = 'published', published_at = ?, revision = revision + 1,
          published_sequence = (SELECT last_value FROM inbox_publication_counter WHERE id = 1) WHERE notice_id = ?`).run(now(), id);
      } else {
        database.prepare("UPDATE inbox_notices SET status = 'revoked', revoked_at = ?, revision = revision + 1 WHERE notice_id = ?").run(now(), id);
      }
      audit(actor, publish ? "inbox_notice_published" : "inbox_notice_revoked", "inbox_notice", id, {
        audience: row.audience, showOnStartup: Boolean(row.show_on_startup), ...(row.audience === "selected" ? { recipientCount: selected.length } : {})
      });
      return { notice: adminNotice(notice(id)) };
    }),
    deleteNotice: database.transaction((actor, { id, expectedRevision }) => {
      const row = notice(id);
      if (!row) throw notFound();
      if (row.status !== "revoked" || row.revision !== expectedRevision) throw conflict();
      database.prepare("DELETE FROM inbox_notices WHERE notice_id = ?").run(id);
      audit(actor, "inbox_notice_deleted", "inbox_notice", id);
      return { ok: true };
    }),
    feedback(subject, { after }) {
      const rows = database.prepare(`SELECT * FROM inbox_feedback WHERE subject_id = ? AND (? IS NULL OR sequence < CAST(? AS INTEGER))
        ORDER BY sequence DESC LIMIT 21`).all(subject, after, after);
      return inboxPage(rows, (row) => inboxFeedbackView(row));
    },
    submitFeedback: database.transaction((subject, { idempotencyKey, title, body }) => {
      const prior = database.prepare("SELECT * FROM inbox_feedback WHERE subject_id = ? AND idempotency_key = ?").get(subject, idempotencyKey);
      if (prior) {
        if (prior.title !== title || prior.body !== body) throw new InboxError("inbox_idempotency_conflict", 409);
        return { feedback: inboxFeedbackView(prior) };
      }
      const since = new Date(clock().getTime() - 86_400_000).toISOString();
      if (database.prepare("SELECT count(*) AS total FROM inbox_feedback WHERE subject_id = ? AND created_at > ?").get(subject, since).total >= 5) {
        throw new InboxError("inbox_feedback_rate_limit", 429);
      }
      const row = database.prepare(`INSERT INTO inbox_feedback(feedback_id, subject_id, idempotency_key, title, body, created_at)
        VALUES (?,?,?,?,?,?) RETURNING *`).get(randomUUID(), subject, idempotencyKey, title, body, now());
      return { feedback: inboxFeedbackView(row) };
    }),
    adminFeedback({ after, status }) {
      const rows = database.prepare(`SELECT * FROM inbox_feedback WHERE (? IS NULL OR sequence < CAST(? AS INTEGER)) AND (? IS NULL OR status = ?)
        ORDER BY sequence DESC LIMIT 21`).all(after, after, status, status);
      return inboxPage(rows, (row) => inboxFeedbackView(row, true));
    },
    resolveFeedback: database.transaction((actor, { id, note }) => {
      const row = database.prepare("SELECT * FROM inbox_feedback WHERE feedback_id = ?").get(id);
      if (!row) throw notFound();
      if (row.status === "resolved") {
        if (row.resolution_note !== note) throw conflict();
        return { feedback: inboxFeedbackView(row, true) };
      }
      const updated = database.prepare("UPDATE inbox_feedback SET status = 'resolved', resolved_at = ?, resolution_note = ? WHERE feedback_id = ? RETURNING *")
        .get(now(), note, id);
      audit(actor, "inbox_feedback_resolved", "inbox_feedback", id);
      return { feedback: inboxFeedbackView(updated, true) };
    })
  };
}
