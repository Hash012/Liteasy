import { ModelProxyError } from "./modelProxyError.mjs";
import { tokenCounts } from "./cloudModelUsageRepository.mjs";

const week = 7;
const pageSize = 10;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const subjectPattern = /^[A-Za-z0-9._:-]{1,300}$/;
const orderOptions = {
  days: { newest: "day DESC", oldest: "day ASC", highest: "total_tokens DESC, day DESC", lowest: "total_tokens ASC, day DESC" },
  users: { highest: "total_tokens DESC, subject_id", lowest: "total_tokens ASC, subject_id",
    dailyHighest: "daily_tokens DESC NULLS LAST, subject_id", dailyLowest: "daily_tokens ASC NULLS LAST, subject_id" }
};
const filterKeys = {
  trend: ["days", "subject"], days: ["from", "to", "minimumTokens", "maximumTokens", "sort", "page"], ranking: ["day", "page"],
  users: ["day", "sort", "page"], pending: ["page"]
};
const activeAccount = `NOT EXISTS (SELECT 1 FROM account_deletion_jobs deletion WHERE deletion.subject_id = a.subject_id)
  AND NOT EXISTS (SELECT 1 FROM account_status_projections status WHERE status.subject_id = a.subject_id AND status.status <> 'active')`;

function invalid() {
  return new ModelProxyError("cloud_usage_query_invalid", 400);
}

function validatedDay(value, today) {
  if (!dayPattern.test(value) || value < "0001-01-01" || value > today) throw invalid();
  const parsed = new Date(value);
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== value) throw invalid();
  return value;
}

function dayView(row, metadata) {
  const available = row.day >= metadata.startDay && row.eligible !== false;
  return { day: row.day, ...(available ? tokenCounts(row) : {}), available,
    partial: available && row.day === metadata.startDay && metadata.partialStart };
}

export class CloudUsageStatistics {
  constructor(pool, identity, { enabled } = {}) {
    this.pool = pool;
    this.identity = identity;
    this.enabled = enabled === true;
  }

  async directoryStatus() {
    const { rows: [status] } = await this.pool.query(`
      SELECT snapshot.synced_at AS "updatedAt",
        (SELECT count(*)::int FROM cloud_model_directory_accounts a WHERE ${activeAccount}) AS count,
        snapshot.synced_at IS NOT NULL AS complete
      FROM (SELECT synced_at FROM cloud_model_directory_snapshot UNION ALL
        SELECT NULL::timestamptz WHERE NOT EXISTS (SELECT 1 FROM identity_directory_accounts LIMIT 1)) snapshot
    `);
    return { count: status?.count ?? null, updatedAt: status?.updatedAt ?? null,
      complete: status?.complete === true,
      stale: this.syncFailed === true || !status?.updatedAt || Date.now() - status.updatedAt.getTime() >= 86_400_000, syncing: Boolean(this.syncing) };
  }

  startDirectorySync({ force = false } = {}) {
    if (this.syncing) return;
    this.syncing = this.#syncDirectory(force).catch((error) => {
      this.syncFailed = true;
      console.warn("[usage-directory] refresh failed", { code: error.code ?? "directory_sync_failed" });
    }).finally(() => { this.syncing = undefined; });
  }

  async close() {
    await this.syncing;
  }

  async capabilityUsage(params) {
    if ([...params.keys()].some((key) => !["from", "to"].includes(key)) ||
        params.getAll("from").length > 1 || params.getAll("to").length > 1) throw invalid();
    const { rows: [state] } = await this.pool.query(`
      SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date::text AS today,
        (available_from AT TIME ZONE 'Asia/Shanghai')::date::text AS available_from
      FROM cloud_model_capability_statistics WHERE singleton
    `);
    const to = validatedDay(params.get("to") ?? state.today, state.today);
    const fallbackFrom = new Date(`${to}T00:00:00Z`);
    fallbackFrom.setUTCDate(fallbackFrom.getUTCDate() - 6);
    const requestedFrom = validatedDay(params.get("from") ?? fallbackFrom.toISOString().slice(0, 10), state.today);
    const from = requestedFrom < state.available_from ? state.available_from : requestedFrom;
    if (from > to) return { from: requestedFrom, to, availableFrom: state.available_from, rows: [] };
    const { rows } = await this.pool.query(`
      SELECT capability, sum(submitted_requests)::int AS requests,
        sum(confirmed_requests)::int AS confirmed_requests, sum(pending_requests)::int AS pending_requests,
        sum(input_tokens + output_tokens + unclassified_tokens + converted_tokens)::text AS total_tokens
      FROM cloud_model_capability_days
      WHERE usage_day BETWEEN $1::date AND $2::date
      GROUP BY capability ORDER BY sum(input_tokens + output_tokens + unclassified_tokens + converted_tokens) DESC, capability
    `, [from, to]);
    return { from: requestedFrom, to, availableFrom: state.available_from, rows: rows.map((row) => ({
      capability: row.capability, requests: Number(row.requests), confirmedRequests: Number(row.confirmed_requests),
      pendingRequests: Number(row.pending_requests), totalTokens: Number(row.total_tokens)
    })) };
  }

  async #syncDirectory(force) {
    const client = await this.pool.connect();
    let locked = false;
    try {
      const { rows: [lock] } = await client.query("SELECT pg_try_advisory_lock(hashtext('cloud-model-directory-sync')) AS locked");
      locked = lock.locked;
      if (!locked) return;
      if (!force) {
        const { rowCount } = await client.query(`SELECT 1 FROM cloud_model_directory_snapshot WHERE synced_at > now() - interval '24 hours'`);
        if (rowCount) return;
      }
      await client.query("CREATE TEMP TABLE model_directory_import (LIKE cloud_model_directory_accounts INCLUDING INDEXES)");
      await client.query(`CREATE TEMP TABLE identity_directory_import (
        subject_id text PRIMARY KEY, email text, email_verified boolean NOT NULL, nickname text, enabled boolean NOT NULL, created_at timestamptz
      )`);
      try {
        const expected = await this.identity.countAccounts();
        const limit = 100;
        let imported = 0;
        for (let first = 0; ; first += limit) {
          const accounts = await this.identity.listAccounts({ first, max: limit });
          if (!accounts.length) break;
          imported += accounts.length;
          if (imported > expected) throw new Error("directory_changed_during_sync");
          // Stage every subject to reject duplicate pages even when the duplicate is disabled.
          await client.query(`INSERT INTO identity_directory_import (subject_id, email, email_verified, nickname, enabled, created_at)
            SELECT item.subject_id, item.email, item.email_verified, item.nickname, item.enabled, item.created_at
            FROM jsonb_to_recordset($1::jsonb) AS item(subject_id text, email text, email_verified boolean, nickname text, enabled boolean, created_at timestamptz)`,
          [JSON.stringify(accounts.map((account) => ({ subject_id: account.subjectId, email: account.email ?? null,
            email_verified: account.emailVerified === true, nickname: account.nickname ?? null, enabled: account.enabled, created_at: account.createdAt ?? null })))]);
          await client.query(`
            INSERT INTO model_directory_import (subject_id, display_name, registered_at)
            SELECT item.subject_id, item.display_name, item.registered_at
            FROM jsonb_to_recordset($1::jsonb) AS item(subject_id text, display_name text, registered_at timestamptz)
          `, [JSON.stringify(accounts.map((account) => ({
            subject_id: account.subjectId,
            display_name: account.enabled ? (account.nickname || account.email || account.subjectId).slice(0, 320) : "",
            registered_at: account.createdAt ?? null
          })))]);
          if (accounts.length < limit) break;
        }
        if (imported !== expected || await this.identity.countAccounts() !== expected) {
          throw new Error("directory_changed_during_sync");
        }
        await client.query("BEGIN");
        try {
          await client.query("LOCK TABLE cloud_model_directory_accounts IN SHARE ROW EXCLUSIVE MODE");
          await client.query("LOCK TABLE identity_directory_accounts IN SHARE ROW EXCLUSIVE MODE");
          await client.query("DELETE FROM identity_directory_accounts current WHERE NOT EXISTS (SELECT 1 FROM identity_directory_import incoming WHERE incoming.subject_id = current.subject_id)");
          await client.query(`INSERT INTO identity_directory_accounts AS current SELECT * FROM identity_directory_import
            WHERE NOT EXISTS (SELECT 1 FROM account_deletion_jobs deleted WHERE deleted.subject_id = identity_directory_import.subject_id AND deleted.state = 'completed')
            ON CONFLICT (subject_id) DO UPDATE SET email = EXCLUDED.email, email_verified = EXCLUDED.email_verified, nickname = EXCLUDED.nickname,
              enabled = EXCLUDED.enabled, created_at = EXCLUDED.created_at
            WHERE (current.email, current.email_verified, current.nickname, current.enabled, current.created_at) IS DISTINCT FROM
              (EXCLUDED.email, EXCLUDED.email_verified, EXCLUDED.nickname, EXCLUDED.enabled, EXCLUDED.created_at)`);
          await client.query(`DELETE FROM cloud_model_directory_accounts current
            WHERE NOT EXISTS (SELECT 1 FROM model_directory_import incoming
              WHERE incoming.subject_id = current.subject_id AND incoming.display_name <> '')`);
          await client.query(`INSERT INTO cloud_model_directory_accounts AS current SELECT a.* FROM model_directory_import a
            WHERE a.display_name <> '' AND ${activeAccount}
            ON CONFLICT (subject_id) DO UPDATE SET display_name = EXCLUDED.display_name, registered_at = EXCLUDED.registered_at
            WHERE (current.display_name, current.registered_at) IS DISTINCT FROM (EXCLUDED.display_name, EXCLUDED.registered_at)`);
          await client.query(`INSERT INTO cloud_model_directory_snapshot (synced_at) VALUES (clock_timestamp())
            ON CONFLICT (singleton) DO UPDATE SET synced_at = EXCLUDED.synced_at`);
          await client.query("COMMIT");
          this.syncFailed = false;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
      } finally {
        await client.query("DROP TABLE model_directory_import");
        await client.query("DROP TABLE identity_directory_import");
      }
    } finally {
      try {
        if (locked) await client.query("SELECT pg_advisory_unlock(hashtext('cloud-model-directory-sync'))");
      } finally {
        client.release();
      }
    }
  }

  async query(kind, params) {
    if (!Object.hasOwn(filterKeys, kind) || [...params.keys()].some((key) =>
      !filterKeys[kind].includes(key) || params.getAll(key).length !== 1)) throw invalid();
    const { rows: [state] } = await this.pool.query(`
      SELECT started_at, now() AS updated_at,
        (now() AT TIME ZONE 'Asia/Shanghai')::date::text AS today,
        (started_at AT TIME ZONE 'Asia/Shanghai')::date::text AS start_day,
        (started_at AT TIME ZONE 'Asia/Shanghai')::time <> '00:00' AS partial_start,
        (SELECT synced_at FROM cloud_model_directory_snapshot) AS directory_at
      FROM cloud_model_statistics
    `);
    const meta = { startedAt: state.started_at, updatedAt: state.updated_at, today: state.today, startDay: state.start_day,
      partialStart: state.partial_start, meteringEnabled: this.enabled, directoryUpdatedAt: state.directory_at };
    const readDay = (key, fallback) => validatedDay(params.get(key) ?? fallback, meta.today);
    if (kind === "trend") {
      const days = Number(params.get("days") ?? week);
      const subject = params.get("subject");
      if (![7, 14, 30].includes(days) || (subject !== null && !subjectPattern.test(subject))) throw invalid();
      return { ...meta, rows: await this.#trend(days, subject, meta) };
    }
    const page = Number(params.get("page") ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) throw invalid();
    const offset = (page - 1) * pageSize;
    let result;
    if (kind === "days") {
      const from = readDay("from", meta.startDay > meta.today ? meta.today : meta.startDay);
      const to = readDay("to", meta.today);
      if (params.has("from") && from > to) throw invalid();
      const sort = params.get("sort") ?? "newest";
      if (!Object.hasOwn(orderOptions.days, sort)) throw invalid();
      const tokenFilter = (key) => {
        const raw = params.get(key);
        if (raw === null) return null;
        if (!/^\d{1,16}$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw invalid();
        return Number(raw);
      };
      const minimum = tokenFilter("minimumTokens");
      const maximum = tokenFilter("maximumTokens");
      if (minimum !== null && maximum !== null && minimum > maximum) throw invalid();
      result = await this.#days(from, to, minimum, maximum, orderOptions.days[sort], offset, meta);
    } else if (kind === "ranking") {
      result = await this.#ranking(readDay("day", meta.today), offset, meta);
    } else if (kind === "users") {
      const sort = params.get("sort") ?? "highest";
      if (!Object.hasOwn(orderOptions.users, sort)) throw invalid();
      result = await this.#users(readDay("day", meta.today), orderOptions.users[sort], offset, meta);
    } else {
      result = await this.#pending(offset);
    }
    return { ...meta, ...result, page, pageSize, hasNext: result.rows.length > pageSize,
      rows: result.rows.slice(0, pageSize) };
  }

  async #trend(days, subject, meta) {
    const account = subject === null ? null : (await this.pool.query(`
      SELECT (registered_at AT TIME ZONE 'Asia/Shanghai')::date::text AS registered_day
      FROM cloud_model_directory_accounts a WHERE subject_id = $1 AND ${activeAccount}
    `, [subject])).rows[0];
    if (subject !== null && !account) throw new ModelProxyError("cloud_usage_account_not_found", 404);
    const params = [meta.today, days - 1];
    if (subject !== null) params.push(subject);
    const { rows } = await this.pool.query(`
      SELECT calendar.day::date::text AS day, usage.*
      FROM generate_series(($1::date - $2::int)::timestamp, $1::date::timestamp, interval '1 day') calendar(day)
      LEFT JOIN ${account ? "cloud_model_user_days" : "cloud_model_platform_days"} usage
        ON usage.usage_day = calendar.day::date ${account ? "AND usage.subject_id = $3" : ""}
      ORDER BY calendar.day
    `, params);
    return rows.map((row) => dayView({ ...row, eligible: !account?.registered_day || row.day >= account.registered_day }, meta));
  }

  async #days(from, to, minimum, maximum, order, offset, meta) {
    from = from < meta.startDay ? meta.startDay : from;
    const { rows } = await this.pool.query(`
      WITH filtered AS MATERIALIZED (
        SELECT calendar.day::date::text AS day, usage.input_tokens, usage.output_tokens,
          usage.cached_tokens, usage.converted_tokens, usage.unclassified_tokens, COALESCE(usage.total_tokens, 0) AS total_tokens
        FROM generate_series($1::date::timestamp, $2::date::timestamp, interval '1 day') calendar(day)
        LEFT JOIN cloud_model_platform_days usage ON usage.usage_day = calendar.day::date
        WHERE ($5::bigint IS NULL OR COALESCE(usage.total_tokens, 0) >= $5)
          AND ($6::bigint IS NULL OR COALESCE(usage.total_tokens, 0) <= $6)
      )
      SELECT (SELECT count(*)::int FROM filtered) AS total,
        COALESCE((SELECT jsonb_agg(page ORDER BY ${order}) FROM (
          SELECT * FROM filtered ORDER BY ${order} OFFSET $3 LIMIT $4
        ) page), '[]'::jsonb) AS items
    `, [from, to, offset, pageSize + 1, minimum, maximum]);
    return { total: rows[0].total, rows: rows[0].items.map((row) => dayView(row, meta)) };
  }

  async #ranking(day, offset, meta) {
    if (day < meta.startDay) return { available: false, rows: [] };
    const { rows } = await this.pool.query(`
      SELECT u.subject_id AS "subjectId", COALESCE(a.display_name, u.subject_id) AS "displayName", u.total_tokens
      FROM cloud_model_user_days u LEFT JOIN cloud_model_directory_accounts a USING (subject_id)
      WHERE u.usage_day = $1 AND u.total_tokens > 0
      ORDER BY u.total_tokens DESC, u.subject_id OFFSET $2 LIMIT $3
    `, [day, offset, pageSize + 1]);
    return { available: true, rows: rows.map(({ total_tokens, ...row }) => ({ ...row, totalTokens: Number(total_tokens) })) };
  }

  async #users(day, order, offset, meta) {
    const { rows } = await this.pool.query(`
      SELECT a.subject_id, a.display_name, COALESCE(t.total_tokens, 0) AS total_tokens,
        CASE WHEN $1::date >= $4 AND (a.registered_at IS NULL OR
          $1::date >= (a.registered_at AT TIME ZONE 'Asia/Shanghai')::date) THEN COALESCE(u.total_tokens, 0) END AS daily_tokens
      FROM cloud_model_directory_accounts a LEFT JOIN cloud_model_user_totals t USING (subject_id)
      LEFT JOIN cloud_model_user_days u ON u.subject_id = a.subject_id AND u.usage_day = $1::date
      WHERE ${activeAccount}
      ORDER BY ${order} OFFSET $2 LIMIT $3
    `, [day, offset, pageSize + 1, meta.startDay]);
    return { available: Boolean(meta.directoryUpdatedAt), rows: rows.map((row) => ({
      subjectId: row.subject_id, displayName: row.display_name, totalTokens: Number(row.total_tokens),
      dailyTokens: row.daily_tokens === null ? null : Number(row.daily_tokens)
    })) };
  }

  async #pending(offset) {
    const { rows } = await this.pool.query(`
      SELECT request_id AS "requestId", subject_id AS "subjectId", usage_day::text AS day, created_at AS "createdAt",
        reserved_tokens::int AS "reservedTokens", created_at < stats.started_at AS "beforeStart",
        source_kind AS source
      FROM cloud_model_requests CROSS JOIN cloud_model_statistics stats WHERE state = 'pending'
      ORDER BY created_at DESC, request_id OFFSET $1 LIMIT $2
    `, [offset, pageSize + 1]);
    return { rows };
  }
}
