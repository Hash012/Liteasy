import { createHmac } from "node:crypto";
import { withAccountWriteTransaction } from "./accountDeletionFence.mjs";
import { ModelProxyError } from "./modelProxyError.mjs";
import { withPostgresTransaction } from "./postgres.mjs";

export const defaultDailyTokenLimit = 5_000_000;
export const maxPlatformDailyTokens = 1_000_000_000;
export const maxDailyTokenOverride = 50_000_000;
export const maxCloudRequestTokens = 128_000;

const businessDay = "(clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date";

async function currentDay(client) {
  const { rows: [row] } = await client.query(`
    SELECT day::text, ((day + 1)::timestamp AT TIME ZONE 'Asia/Shanghai') AS resets_at
    FROM (SELECT ${businessDay} AS day) calendar
  `);
  return { day: row.day, resetsAt: row.resets_at.toISOString() };
}

function tokenCounts(row = {}) {
  return {
    inputTokens: Number(row.input_tokens ?? 0),
    outputTokens: Number(row.output_tokens ?? 0),
    cachedTokens: Number(row.cached_tokens ?? 0),
    totalTokens: Number(row.input_tokens ?? 0) + Number(row.output_tokens ?? 0)
  };
}

function availableTokens(row, limit) {
  return Math.max(0, limit - tokenCounts(row).totalTokens - Number(row.reserved_tokens ?? 0));
}

function requestRateError() {
  return new ModelProxyError("model_request_rate_limited", 429);
}

export class PostgresCloudModelUsageRepository {
  constructor(pool, { meteringEnabled = false, sourceKeySecret, timeoutMs = 60_000 } = {}) {
    this.pool = pool;
    this.meteringEnabled = meteringEnabled;
    this.sourceKeySecret = sourceKeySecret;
    this.timeoutMs = timeoutMs;
  }

  async overview(subject) {
    const { day, resetsAt } = await currentDay(this.pool);
    const user = subject !== undefined;
    const { rows } = await this.pool.query(`
      SELECT dates.day::date::text AS day, usage.*
        ${user ? "" : ", quota.limit_tokens, quota.revision"}
      FROM generate_series(($1::date - 6)::timestamp, $1::date::timestamp, interval '1 day') AS dates(day)
      LEFT JOIN ${user ? "cloud_model_user_days" : "cloud_model_platform_days"} usage
        ON usage.usage_day = dates.day::date ${user ? "AND usage.subject_id = $2" : ""}
      ${user ? "" : "CROSS JOIN cloud_model_platform_quota quota"}
      ORDER BY dates.day DESC
    `, user ? [day, subject] : [day]);
    const days = rows.map((row) => ({ day: row.day, ...tokenCounts(row) }));
    const today = rows[0];
    const limitTokens = user ? Number(today.limit_tokens ?? defaultDailyTokenLimit) : Number(today.limit_tokens);
    return {
      days,
      resetsAt,
      today: {
        ...days[0],
        limitTokens,
        reservedTokens: Number(today.reserved_tokens ?? 0),
        remainingTokens: availableTokens(today, limitTokens),
        revision: Number(today.revision ?? 0),
        ...(!user ? { meteringEnabled: this.meteringEnabled, blocked: today.blocked === true } : {})
      }
    };
  }

  async reserve({ requestId, subject, source }) {
    if (!this.meteringEnabled) throw new ModelProxyError("model_cloud_disabled", 503);
    const sourceKey = this.sourceKeySecret && source
      ? createHmac("sha256", this.sourceKeySecret).update(source).digest("hex") : null;
    return withAccountWriteTransaction(this.pool, subject, async (client) => {
      const { rows: [status] } = await client.query(`
        SELECT status FROM account_status_projections WHERE subject_id = $1
      `, [subject]);
      if (status && status.status !== "active") throw new ModelProxyError("model_account_ineligible", 403);

      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('cloud-model-admission', 0))");
      const { rows: [quota] } = await client.query("SELECT limit_tokens FROM cloud_model_platform_quota");
      const platformLimit = Number(quota.limit_tokens);
      if (!platformLimit) throw new ModelProxyError("model_cloud_disabled", 503);
      const { day, resetsAt } = await currentDay(client);
      await client.query("INSERT INTO cloud_model_platform_days(usage_day) VALUES ($1) ON CONFLICT DO NOTHING", [day]);
      const { rows: [platform] } = await client.query("SELECT * FROM cloud_model_platform_days WHERE usage_day = $1 FOR UPDATE", [day]);
      if (platform.blocked) throw new ModelProxyError("model_cloud_disabled", 503);
      const { rows: [prior] } = await client.query("SELECT request_id FROM cloud_model_requests WHERE request_id = $1", [requestId]);
      if (prior) throw new ModelProxyError("model_request_replayed", 409);

      const { rows: [rate] } = await client.query(`
        SELECT
          (SELECT count(*) FROM cloud_model_requests WHERE usage_day = $3) AS daily_rate,
          (SELECT count(*) FROM cloud_model_requests WHERE created_at > clock_timestamp() - interval '1 minute') AS global_rate,
          (SELECT count(*) FROM cloud_model_requests WHERE subject_id = $1 AND created_at > clock_timestamp() - interval '1 minute') AS user_rate,
          (SELECT count(*) FROM cloud_model_requests WHERE source_key = $2 AND created_at > clock_timestamp() - interval '1 minute') AS source_rate,
          (SELECT count(*) FROM cloud_model_requests WHERE state IN ('preflight', 'submitted') AND active_until > now()) AS global_active,
          (SELECT count(*) FROM cloud_model_requests WHERE subject_id = $1 AND state IN ('preflight', 'submitted') AND active_until > now()) AS user_active
      `, [subject, sourceKey, day]);
      if (rate.daily_rate >= 10_000 || rate.global_rate >= 120 || rate.user_rate >= 12 || rate.source_rate >= 36 ||
          rate.global_active >= 48 || rate.user_active >= 3) throw requestRateError();

      await client.query("INSERT INTO cloud_model_user_days(subject_id, usage_day) VALUES ($1, $2) ON CONFLICT DO NOTHING", [subject, day]);
      const { rows: [user] } = await client.query("SELECT * FROM cloud_model_user_days WHERE subject_id = $1 AND usage_day = $2 FOR UPDATE", [subject, day]);
      const userAvailable = availableTokens(user, Number(user.limit_tokens ?? defaultDailyTokenLimit));
      if (userAvailable < 16) throw new ModelProxyError("model_quota_exhausted", 429, { resetsAt });
      const platformAvailable = availableTokens(platform, platformLimit);
      if (platformAvailable < 16) throw new ModelProxyError("model_platform_quota_exhausted", 429, { resetsAt });
      const reservedTokens = Math.min(userAvailable, platformAvailable, maxCloudRequestTokens);
      await client.query("UPDATE cloud_model_platform_days SET reserved_tokens = reserved_tokens + $2 WHERE usage_day = $1", [day, reservedTokens]);
      await client.query("UPDATE cloud_model_user_days SET reserved_tokens = reserved_tokens + $3 WHERE subject_id = $1 AND usage_day = $2", [subject, day, reservedTokens]);
      await client.query(`
        INSERT INTO cloud_model_requests(request_id, subject_id, source_key, usage_day, active_until, reserved_tokens, state)
        VALUES ($1, $2, $3, $4, clock_timestamp() + ($5::integer * interval '1 millisecond'), $6, 'preflight')
      `, [requestId, subject, sourceKey, day, 2 * this.timeoutMs + 10_000, reservedTokens]);
      return { reservedTokens, resetsAt };
    });
  }

  async submit(requestId, subject, bound) {
    return withAccountWriteTransaction(this.pool, subject, async (client) => {
      const { rows: [status] } = await client.query("SELECT status FROM account_status_projections WHERE subject_id = $1", [subject]);
      if (status && status.status !== "active") throw new ModelProxyError("model_account_ineligible", 403);
      const { rows: [request] } = await client.query(`
        SELECT usage_day::text AS day, reserved_tokens FROM cloud_model_requests
        WHERE request_id = $1 AND subject_id = $2 AND state = 'preflight'
          AND active_until > clock_timestamp() AND reserved_tokens >= $3
        FOR UPDATE
      `, [requestId, subject, bound]);
      if (!request) throw new ModelProxyError("model_request_expired", 409);
      const released = Number(request.reserved_tokens) - bound;
      if (released) {
        await client.query("UPDATE cloud_model_platform_days SET reserved_tokens = reserved_tokens - $2 WHERE usage_day = $1", [request.day, released]);
        await client.query("UPDATE cloud_model_user_days SET reserved_tokens = reserved_tokens - $3 WHERE subject_id = $1 AND usage_day = $2", [subject, request.day, released]);
      }
      await client.query("UPDATE cloud_model_requests SET state = 'submitted', reserved_tokens = $2 WHERE request_id = $1", [requestId, bound]);
    });
  }

  async finish(requestId, usage) {
    return withPostgresTransaction(this.pool, async (client) => {
      const { rows: [request] } = await client.query(`
        SELECT *, usage_day::text AS day FROM cloud_model_requests WHERE request_id = $1 FOR UPDATE
      `, [requestId]);
      if (!request || !["preflight", "submitted", "pending"].includes(request.state)) return;
      if (!usage && request.state !== "preflight") {
        await client.query("UPDATE cloud_model_requests SET state = 'pending' WHERE request_id = $1", [requestId]);
        return;
      }
      const input = usage?.inputTokens ?? 0;
      const output = usage?.outputTokens ?? 0;
      const cached = usage?.cachedTokens ?? 0;
      const reservation = Number(request.reserved_tokens);
      await client.query(`
        UPDATE cloud_model_platform_days SET input_tokens = input_tokens + $2, output_tokens = output_tokens + $3,
          cached_tokens = cached_tokens + $4, reserved_tokens = reserved_tokens - $5, blocked = blocked OR $6
        WHERE usage_day = $1
      `, [request.day, input, output, cached, reservation, input + output > reservation]);
      if (request.subject_id) {
        await client.query(`
          UPDATE cloud_model_user_days SET input_tokens = input_tokens + $3, output_tokens = output_tokens + $4,
            cached_tokens = cached_tokens + $5, reserved_tokens = reserved_tokens - $6
          WHERE subject_id = $1 AND usage_day = $2
        `, [request.subject_id, request.day, input, output, cached, reservation]);
      }
      await client.query("UPDATE cloud_model_requests SET state = $2 WHERE request_id = $1", [requestId, usage ? "settled" : "released"]);
    }, { isolation: "READ COMMITTED" });
  }

  async recoverExpired() {
    const { rows } = await this.pool.query(`
      SELECT request_id FROM cloud_model_requests WHERE state IN ('preflight', 'submitted') AND active_until <= now()
      ORDER BY active_until LIMIT 1000
    `);
    for (const { request_id: requestId } of rows) await this.finish(requestId);
    await this.pool.query("DELETE FROM cloud_model_requests WHERE usage_day < (now() AT TIME ZONE 'Asia/Shanghai')::date - 30");
    await this.pool.query("DELETE FROM cloud_model_user_days WHERE usage_day < (now() AT TIME ZONE 'Asia/Shanghai')::date - 30");
    return { expiredCloudModelRequestsProcessed: rows.length };
  }

  async setPlatformLimit(client, { limitTokens, expectedRevision }) {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('cloud-model-admission', 0))");
    const { rows: [before] } = await client.query("SELECT limit_tokens FROM cloud_model_platform_quota");
    const { rows: [updated] } = await client.query(`
      UPDATE cloud_model_platform_quota SET limit_tokens = $1, revision = revision + 1
      WHERE singleton AND revision = $2 RETURNING revision
    `, [limitTokens, expectedRevision]);
    if (!updated) throw new ModelProxyError("model_platform_quota_revision_conflict", 409);
    return { limitTokens, previousLimitTokens: Number(before.limit_tokens), revision: updated.revision };
  }

  async setLimit(client, { subject, day, limitTokens, expectedRevision }) {
    const current = await currentDay(client);
    if (current.day !== day) throw new ModelProxyError("model_quota_day_changed", 409, { resetsAt: current.resetsAt });
    const { rows: [deleted] } = await client.query("SELECT 1 FROM account_deletion_jobs WHERE subject_id = $1", [subject]);
    if (deleted) throw new ModelProxyError("model_account_ineligible", 403);
    await client.query("INSERT INTO cloud_model_user_days(subject_id, usage_day) VALUES ($1, $2) ON CONFLICT DO NOTHING", [subject, day]);
    const { rows: [before] } = await client.query("SELECT * FROM cloud_model_user_days WHERE subject_id = $1 AND usage_day = $2 FOR UPDATE", [subject, day]);
    const { rows: [updated] } = await client.query(`
      UPDATE cloud_model_user_days SET limit_tokens = $3, revision = revision + 1
      WHERE subject_id = $1 AND usage_day = $2 AND revision = $4 AND usage_day = ${businessDay}
      RETURNING *
    `, [subject, day, limitTokens, expectedRevision]);
    if (!updated) throw new ModelProxyError("model_quota_revision_conflict", 409);
    return {
      day,
      limitTokens,
      resetsAt: current.resetsAt,
      previousLimitTokens: Number(before.limit_tokens ?? defaultDailyTokenLimit),
      remainingTokens: availableTokens(updated, limitTokens),
      reservedTokens: Number(updated.reserved_tokens),
      revision: updated.revision,
      ...tokenCounts(updated)
    };
  }
}
