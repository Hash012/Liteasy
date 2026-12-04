import { randomUUID } from "node:crypto";
import { InboxError, inboxNoticeView } from "../../../packages/shared/inbox.mjs";
import { withAccountWriteTransaction } from "./accountDeletionFence.mjs";
import { withPostgresTransaction } from "./postgres.mjs";

const day = 86_400_000;

export class DefaultInboxNotice {
  constructor(pool, directory) {
    this.pool = pool;
    this.directory = directory;
  }

  async configuration(client = this.pool) {
    const { rows: [row] } = await client.query(`
      SELECT settings.*, notice.notice_id, notice.title, notice.tag, notice.body, notice.published_at,
        (SELECT count(*) FROM inbox_default_notice_deliveries) AS delivered
      FROM inbox_default_notice settings LEFT JOIN inbox_notices notice ON notice.notice_id = settings.active_notice_id
    `);
    return { revision: row.revision, draft: row.draft, active: row.notice_id ? inboxNoticeView(row) : null,
      delivered: Number(row.delivered), scannedAt: row.scanned_at, scanResult: row.scan_result,
      scanQueued: Boolean(row.notice_id && row.next_scan_at <= new Date()) };
  }

  async change(actor, { action, expectedRevision, draft }) {
    return withPostgresTransaction(this.pool, async (client) => {
      const { rows: [current] } = await client.query("SELECT * FROM inbox_default_notice WHERE singleton FOR UPDATE");
      if (current.revision !== expectedRevision) throw new InboxError("inbox_version_conflict", 409);
      let noticeId = current.active_notice_id;
      if (action === "publish") {
        if (!current.draft) throw new InboxError("inbox_input_invalid");
        const { title, tag, body } = current.draft;
        noticeId = randomUUID();
        await client.query(`
          INSERT INTO inbox_notices(notice_id, title, tag, body, audience, status, published_at,
            published_sequence, show_on_startup, source)
          VALUES ($1, $2, $3, $4, 'selected', 'published', clock_timestamp(),
            nextval('inbox_publication_sequence'), true, 'default_notice')
        `, [noticeId, title, tag, body]);
      }
      if (action === "scan" && !noticeId) throw new InboxError("inbox_input_invalid");
      const nextDraft = action === "draft" ? draft : action === "publish" ? null : current.draft;
      await client.query(`
        UPDATE inbox_default_notice SET draft = $1, active_notice_id = $2, revision = revision + 1,
          next_scan_at = CASE WHEN $3 THEN date_trunc('milliseconds', clock_timestamp()) ELSE next_scan_at END WHERE singleton
      `, [nextDraft, noticeId, action === "scan" || (action === "publish" && !current.active_notice_id)]);
      await client.query(`
        INSERT INTO audit_events(audit_id, actor_id, actor_audience, action, resource_type, resource_id, trace_id, detail)
        VALUES ($1, $2, 'liteasy-admin', $3, 'inbox_default_notice', $4, $5, $6)
      `, [`audit_${randomUUID()}`, actor.subjectId, `inbox_default_notice_${action}`, noticeId, actor.traceId,
        JSON.stringify({ revision: current.revision + 1 })]);
      return this.configuration(client);
    }, { isolation: "READ COMMITTED" });
  }

  async deliver(subject) {
    try {
      return await withAccountWriteTransaction(this.pool, subject, async (client) => {
        const { rowCount } = await client.query(`
          WITH delivery AS (
            INSERT INTO inbox_default_notice_deliveries(subject_id, notice_id)
            SELECT $1, active_notice_id FROM inbox_default_notice WHERE active_notice_id IS NOT NULL
            ON CONFLICT (subject_id) DO NOTHING RETURNING notice_id, subject_id
          )
          INSERT INTO inbox_notice_recipients(notice_id, subject_id)
          SELECT notice_id, subject_id FROM delivery
        `, [subject]);
        return rowCount;
      });
    } catch (error) {
      if (error.code === "account_deletion_started") return 0;
      throw error;
    }
  }

  async pending(subjects) {
    const { rows } = await this.pool.query(`
      SELECT DISTINCT subject_id FROM unnest($1::text[]) AS ids(subject_id)
      WHERE NOT EXISTS (SELECT 1 FROM inbox_default_notice_deliveries d WHERE d.subject_id = ids.subject_id)
    `, [subjects]);
    return rows.map((row) => row.subject_id);
  }

  async scan(settings, requireVerified) {
    const result = { eligible: 0, sent: 0 };
    try {
      for (let first = 0; ; first += 100) {
        const accounts = await this.directory.listAccounts({ first, max: 100 });
        const eligible = accounts.filter((account) => eligibleAccount(account, requireVerified));
        result.eligible += eligible.length;
        for (const subject of await this.pending(eligible.map((account) => account.subjectId))) {
          result.sent += await this.deliver(subject);
        }
        if (accounts.length < 100) break;
      }
    } catch (error) {
      await this.recordScan(settings, { ...result, failed: true }, 60_000);
      throw error;
    }
    await this.recordScan(settings, { ...result, failed: false }, day);
  }

  async recordScan(settings, result, wait) {
    await this.pool.query(`
      UPDATE inbox_default_notice SET scanned_at = now(), scan_result = $2,
        next_scan_at = CASE WHEN next_scan_at = $1::timestamptz THEN now() + $3 * interval '1 millisecond' ELSE next_scan_at END
      WHERE singleton
    `, [settings.scan_due, result, wait]);
  }

  async run({ eventsSince }) {
    const { rows: [settings] } = await this.pool.query(`
      SELECT active_notice_id, next_scan_at <= now() AS due, next_scan_at::text AS scan_due FROM inbox_default_notice
    `);
    if (!settings.active_notice_id) return Date.now();
    let requireVerified;
    if (settings.due) {
      requireVerified = await this.directory.defaultNoticeEmailVerification();
      await this.scan(settings, requireVerified);
    }
    const through = Date.now();
    for (let first = 0; ; first += 100) {
      const events = await this.directory.defaultNoticeRegistrationEvents({
        from: eventsSince, to: through, first, max: 100
      });
      for (const subject of events.length ? await this.pending(events) : []) {
        requireVerified ??= await this.directory.defaultNoticeEmailVerification();
        const account = await this.directory.getAccount(subject);
        if (eligibleAccount(account, requireVerified)) await this.deliver(subject);
      }
      if (events.length < 100) break;
    }
    return through - 60_000;
  }
}

function eligibleAccount(account, requireVerified) {
  return account?.enabled && account.email && (!requireVerified || account.emailVerified);
}

export function startDefaultNoticeDelivery(repository, { logger = console, interval = 30_000 } = {}) {
  let cursor = Date.now() - day;
  let job;
  const tick = () => {
    if (job) return;
    job = repository.run({ eventsSince: cursor }).then((next) => { cursor = next; })
      .catch((error) => logger.error("[default-inbox-notice] delivery_failed", error.code ?? "unknown"))
      .finally(() => { job = undefined; });
  };
  const timer = setInterval(tick, interval);
  timer.unref();
  return async () => { clearInterval(timer); await job; };
}
