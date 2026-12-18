import { createHmac } from "node:crypto";
import { withAccountWriteTransaction } from "./accountDeletionFence.mjs";
import { ModelProxyError } from "./modelProxyError.mjs";
import { withPostgresTransaction } from "./postgres.mjs";

export const defaultDailyTokenLimit = 5_000_000;
export const maxPlatformDailyTokens = 1_000_000_000;
export const maxDailyTokenOverride = 50_000_000;
export const maxCloudRequestTokens = 128_000;

// A missing receipt is not evidence of usage. Keep visualization reconciliation independent.
const abandonedChat = `source_kind = 'chat' AND state IN ('submitted', 'pending')
  AND active_until <= statement_timestamp() - interval '1 hour'`;

const businessDay = "(statement_timestamp() AT TIME ZONE 'Asia/Shanghai')::date";

async function currentDay(client) {
  const { rows: [row] } = await client.query(`
    SELECT day::text, ((day + 1)::timestamp AT TIME ZONE 'Asia/Shanghai') AS resets_at
    FROM (SELECT ${businessDay} AS day) calendar
  `);
  return { day: row.day, resetsAt: row.resets_at.toISOString() };
}

export function tokenCounts(row = {}) {
  return {
    inputTokens: Number(row.input_tokens ?? 0),
    outputTokens: Number(row.output_tokens ?? 0),
    cachedTokens: Number(row.cached_tokens ?? 0),
    unclassifiedTokens: Number(row.unclassified_tokens ?? 0),
    convertedTokens: Number(row.converted_tokens ?? 0),
    totalTokens: Number(row.total_tokens ?? 0)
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
        ...(!user ? { meteringEnabled: this.meteringEnabled, blocked: false /* today.blocked === true */ } : {})
      }
    };
  }

  async reserve({ requestId, subject, source, minimumTokens = 16, chatModelId, visualizationInvocationId, capability, upstreamTimeoutMs }) {
    if (!Number.isSafeInteger(minimumTokens) || minimumTokens < 16 || minimumTokens > maxCloudRequestTokens) {
      throw new ModelProxyError("model_quota_insufficient", 429);
    }
    if (!this.meteringEnabled) throw new ModelProxyError("model_cloud_disabled", 503);
    const supportedCapabilities = new Set(["paper_variables", "tree", "ppt", "thin_reading", "mindmap", "layered_graph", "comparison_table", "visualization", "assistant", "quick_ask", "other"]);
    if (capability !== undefined && !supportedCapabilities.has(capability)) throw new ModelProxyError("model_request_invalid", 400);
    const sourceKey = this.sourceKeySecret && source
      ? createHmac("sha256", this.sourceKeySecret).update(source).digest("hex") : null;
    // A delayed maintenance job must not strand a returning user's quota.
    const { rows: stale } = await this.pool.query(`SELECT request_id FROM cloud_model_requests
      WHERE subject_id = $1 AND ${abandonedChat} ORDER BY active_until LIMIT 100`, [subject]);
    for (const row of stale) await this.finish(row.request_id, undefined, { expiredOnly: true });
    const classifiedCapability = capability ?? (visualizationInvocationId ? "visualization" : "other");
    return withAccountWriteTransaction(this.pool, subject, async (client) => {
      const { rows: [status] } = await client.query(`
        SELECT status FROM account_status_projections WHERE subject_id = $1
      `, [subject]);
      if (status && status.status !== "active") throw new ModelProxyError("model_account_ineligible", 403);

      if (chatModelId) {
        await client.query("SELECT pg_advisory_xact_lock_shared(hashtext('provider-chat-model'))");
        const { rows: [model] } = await client.query("SELECT enabled FROM provider_chat_models WHERE model_id = $1", [chatModelId]);
        if (!model?.enabled) throw new ModelProxyError("model_provider_unavailable", 503);
      }
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('cloud-model-admission', 0))");
      const { rows: [quota] } = await client.query("SELECT limit_tokens FROM cloud_model_platform_quota");
      const platformLimit = Number(quota.limit_tokens);
      if (!platformLimit) throw new ModelProxyError("model_cloud_disabled", 503);
      const { day, resetsAt } = await currentDay(client);
      await client.query("INSERT INTO cloud_model_platform_days(usage_day) VALUES ($1) ON CONFLICT DO NOTHING", [day]);
      const { rows: [platform] } = await client.query("SELECT * FROM cloud_model_platform_days WHERE usage_day = $1 FOR UPDATE", [day]);
      // R53: see codex/1219/complementation.md before restoring the daily block.
      // if (platform.blocked) throw new ModelProxyError("model_cloud_disabled", 503);
      const { rows: [prior] } = await client.query("SELECT request_id FROM cloud_model_requests WHERE request_id = $1", [requestId]);
      if (prior) throw new ModelProxyError("model_request_replayed", 409);

      const { rows: [rate] } = await client.query(`
        SELECT
          (SELECT count(*) FROM cloud_model_requests WHERE subject_id = $1 AND source_kind = 'chat'
            AND (state = 'pending' OR (state = 'submitted' AND active_until <= now()))
            AND active_until > statement_timestamp() - interval '1 hour') AS unresolved_chat,
          (SELECT count(*) FROM cloud_model_requests WHERE usage_day = $3) AS daily_rate,
          (SELECT count(*) FROM cloud_model_requests WHERE created_at > clock_timestamp() - interval '1 minute') AS global_rate,
          (SELECT count(*) FROM cloud_model_requests WHERE subject_id = $1 AND created_at > clock_timestamp() - interval '1 minute') AS user_rate,
          (SELECT count(*) FROM cloud_model_requests WHERE source_key = $2 AND created_at > clock_timestamp() - interval '1 minute') AS source_rate,
          (SELECT count(*) FROM cloud_model_requests WHERE state IN ('preflight', 'submitted') AND active_until > now()) AS global_active,
          (SELECT count(*) FROM cloud_model_requests WHERE subject_id = $1 AND state IN ('preflight', 'submitted') AND active_until > now()) AS user_active
      `, [subject, sourceKey, day]);
      const occupiedSlots = Number(rate.user_active) + (visualizationInvocationId ? 0 : Number(rate.unresolved_chat));
      if (rate.daily_rate >= 10_000 || rate.global_rate >= 120 || rate.user_rate >= 12 || rate.source_rate >= 36 ||
          rate.global_active >= 48 || occupiedSlots >= 3) throw requestRateError();

      await client.query("INSERT INTO cloud_model_user_days(subject_id, usage_day) VALUES ($1, $2) ON CONFLICT DO NOTHING", [subject, day]);
      const { rows: [user] } = await client.query("SELECT * FROM cloud_model_user_days WHERE subject_id = $1 AND usage_day = $2 FOR UPDATE", [subject, day]);
      const userAvailable = availableTokens(user, Number(user.limit_tokens ?? defaultDailyTokenLimit));
      if (userAvailable < minimumTokens) throw new ModelProxyError("model_quota_exhausted", 429, { resetsAt });
      const platformAvailable = availableTokens(platform, platformLimit);
      if (platformAvailable < minimumTokens) throw new ModelProxyError("model_platform_quota_exhausted", 429, { resetsAt });
      const reservedTokens = Math.min(userAvailable, platformAvailable, maxCloudRequestTokens);
      await client.query("UPDATE cloud_model_platform_days SET reserved_tokens = reserved_tokens + $2 WHERE usage_day = $1", [day, reservedTokens]);
      await client.query("UPDATE cloud_model_user_days SET reserved_tokens = reserved_tokens + $3 WHERE subject_id = $1 AND usage_day = $2", [subject, day, reservedTokens]);
      await client.query(`
        INSERT INTO cloud_model_requests(request_id, subject_id, source_key, usage_day, active_until, reserved_tokens, state, chat_model_id, visualization_invocation_id, source_kind, capability)
        VALUES ($1, $2, $3, $4, clock_timestamp() + ($5::integer * interval '1 millisecond'), $6, 'preflight', $7, $8, $9, $10)
      `, [requestId, subject, sourceKey, day, Math.max(2 * this.timeoutMs, upstreamTimeoutMs ?? 0) + 10_000,
        reservedTokens, chatModelId, visualizationInvocationId, visualizationInvocationId ? "visualization" : "chat", classifiedCapability]);
      return { reservedTokens, resetsAt };
    });
  }

  async submit(requestId, subject, bound) {
    return withAccountWriteTransaction(this.pool, subject, async (client) => {
      const { rows: [status] } = await client.query("SELECT status FROM account_status_projections WHERE subject_id = $1", [subject]);
      if (status && status.status !== "active") throw new ModelProxyError("model_account_ineligible", 403);
      const { rows: [request] } = await client.query(`
        SELECT usage_day::text AS day, reserved_tokens,
          created_at < (SELECT available_from FROM cloud_model_capability_statistics WHERE singleton) AS before_capability_start
        FROM cloud_model_requests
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
      const { rows: [classification] } = await client.query("SELECT usage_day::text AS day, capability FROM cloud_model_requests WHERE request_id = $1", [requestId]);
      if (!request.before_capability_start) await client.query(`
        INSERT INTO cloud_model_capability_days(usage_day, capability, submitted_requests)
        VALUES ($1, $2, 1) ON CONFLICT (usage_day, capability) DO UPDATE
        SET submitted_requests = cloud_model_capability_days.submitted_requests + 1
      `, [classification.day, classification.capability ?? "unknown_legacy"]);
    });
  }

  async finish(requestId, usage, { expiredOnly = false } = {}) {
    return withPostgresTransaction(this.pool, async (client) => {
      const { rows: [request] } = await client.query(`
        SELECT *, usage_day::text AS day,
          created_at < (SELECT started_at FROM cloud_model_statistics) AS before_start,
          created_at < (SELECT available_from FROM cloud_model_capability_statistics WHERE singleton) AS before_capability_start,
          active_until <= clock_timestamp() AS expired,
          (${abandonedChat}) AS abandoned_chat
        FROM cloud_model_requests WHERE request_id = $1 FOR UPDATE
      `, [requestId]);
      if (!request || (expiredOnly && !request.expired) || !["preflight", "submitted", "pending"].includes(request.state)) return;
      // Decide under the row lock so a delayed sweep and a late receipt agree on the cutoff.
      if (request.abandoned_chat) usage = undefined;
      if (!usage && !request.abandoned_chat && request.state !== "preflight") {
        await client.query("UPDATE cloud_model_requests SET state = 'pending' WHERE request_id = $1", [requestId]);
        if (request.state !== "pending" && !request.before_capability_start) await client.query(`UPDATE cloud_model_capability_days SET pending_requests = pending_requests + 1
          WHERE usage_day = $1 AND capability = $2`, [request.day, request.capability ?? "unknown_legacy"]);
        return;
      }
      const input = request.before_start ? 0 : usage?.inputTokens ?? 0;
      const output = request.before_start ? 0 : usage?.outputTokens ?? 0;
      const cached = request.before_start ? 0 : usage?.cachedTokens ?? 0;
      const unclassified = request.before_start ? 0 : usage?.unclassifiedTokens ?? 0;
      const converted = request.before_start ? 0 : usage?.convertedTokens ?? 0;
      const total = input + output + unclassified + converted;
      if (request.state === "pending" && !request.before_capability_start) await client.query(`UPDATE cloud_model_capability_days SET pending_requests = pending_requests - 1
        WHERE usage_day = $1 AND capability = $2`, [request.day, request.capability ?? "unknown_legacy"]);
      if (usage && !request.before_capability_start) await client.query(`
        UPDATE cloud_model_capability_days SET confirmed_requests = confirmed_requests + 1,
          input_tokens = input_tokens + $3, output_tokens = output_tokens + $4, cached_tokens = cached_tokens + $5,
          unclassified_tokens = unclassified_tokens + $6, converted_tokens = converted_tokens + $7
        WHERE usage_day = $1 AND capability = $2
      `, [request.day, request.capability ?? "unknown_legacy", input, output, cached, unclassified, converted]);
      const reservation = Number(request.reserved_tokens);
      if (request.source_kind === "visualization" && !request.before_start && (total || !usage)) {
        await client.query(`
          INSERT INTO cloud_model_visualization_days(usage_day, total_tokens, released_tokens) VALUES ($1, $2, $3)
          ON CONFLICT (usage_day) DO UPDATE SET total_tokens = cloud_model_visualization_days.total_tokens + EXCLUDED.total_tokens,
            released_tokens = cloud_model_visualization_days.released_tokens + EXCLUDED.released_tokens
        `, [request.day, total, usage ? 0 : reservation]);
      }
      await client.query(`
        UPDATE cloud_model_platform_days SET input_tokens = input_tokens + $2, output_tokens = output_tokens + $3,
          cached_tokens = cached_tokens + $4, reserved_tokens = reserved_tokens - $5, /* blocked = blocked OR $6, */
          unclassified_tokens = unclassified_tokens + $6, converted_tokens = converted_tokens + $7
        WHERE usage_day = $1
      `, [request.day, input, output, cached, reservation, /* total > reservation, */ unclassified, converted]);
      if (request.subject_id) {
        await client.query(`
          UPDATE cloud_model_user_days SET input_tokens = input_tokens + $3, output_tokens = output_tokens + $4,
            cached_tokens = cached_tokens + $5, reserved_tokens = reserved_tokens - $6,
            unclassified_tokens = unclassified_tokens + $7, converted_tokens = converted_tokens + $8
          WHERE subject_id = $1 AND usage_day = $2
        `, [request.subject_id, request.day, input, output, cached, reservation, unclassified, converted]);
        if (total) await client.query(`
          INSERT INTO cloud_model_user_totals(subject_id, total_tokens) VALUES ($1, $2)
          ON CONFLICT (subject_id) DO UPDATE SET total_tokens = cloud_model_user_totals.total_tokens + EXCLUDED.total_tokens
        `, [request.subject_id, total]);
      }
      const reconciled = request.before_start && usage
        ? (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) + (usage.unclassifiedTokens ?? 0) + (usage.convertedTokens ?? 0)
        : null;
      if (reconciled !== null) await client.query(`
        INSERT INTO cloud_model_legacy_reconciliations(request_id, usage_day, verified_tokens, released_tokens)
        VALUES ($1, $2, $3, $4)
      `, [requestId, request.day, reconciled, reservation]);
      await client.query("UPDATE cloud_model_requests SET state = $2, reconciled_tokens = $3 WHERE request_id = $1",
        [requestId, usage ? "settled" : "released", reconciled]);
    }, { isolation: "READ COMMITTED" });
  }

  async recoverExpired() {
    const { rows } = await this.pool.query(`
      SELECT request_id FROM cloud_model_requests
      WHERE (state IN ('preflight', 'submitted') AND active_until <= now()) OR (${abandonedChat})
      ORDER BY active_until LIMIT 1000
    `);
    for (const { request_id: requestId } of rows) await this.finish(requestId, undefined, { expiredOnly: true });
    await this.pool.query("DELETE FROM cloud_model_requests WHERE state IN ('settled', 'released') AND usage_day < (now() AT TIME ZONE 'Asia/Shanghai')::date - 30");
    return { expiredCloudModelRequestsProcessed: rows.length };
  }

  async capacity(subject) {
    if (!this.meteringEnabled) return { available: false };
    const { rows: [row] } = await this.pool.query(`
      SELECT quota.limit_tokens AS platform_limit, COALESCE(u.limit_tokens, $2) AS user_limit, p.blocked,
        COALESCE(p.total_tokens + p.reserved_tokens, 0) AS platform_committed,
        COALESCE(u.total_tokens + u.reserved_tokens, 0) AS user_committed
      FROM cloud_model_platform_quota quota
      LEFT JOIN cloud_model_platform_days p ON p.usage_day = ${businessDay}
      LEFT JOIN cloud_model_user_days u ON u.subject_id = $1 AND u.usage_day = ${businessDay}
    `, [subject, defaultDailyTokenLimit]);
    const remaining = Math.min(row.user_limit - row.user_committed, row.platform_limit - row.platform_committed);
    return {
      available: /* !row.blocked && */ remaining >= 16,
      remainingBand: remaining < 16 ? "none" : remaining <= Math.min(row.user_limit, row.platform_limit) * 0.1 ? "low" : "available"
    };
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
