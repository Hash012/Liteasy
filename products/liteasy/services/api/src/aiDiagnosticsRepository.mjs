import { randomUUID } from "node:crypto";
import { withAccountWriteTransaction } from "./accountDeletionFence.mjs";
import { classifyAiError, diagnosticCode, tracePattern, visualizationDiagnosticCodes } from "../../../packages/shared/aiDiagnostics.mjs";

const eventRecord = `
  event_id uuid, attempt_id uuid, operation_id uuid, retry_id uuid, outcome text, feature text, mode text,
  phase text, code text, trace_id text, http_status smallint, client_version text, route text, occurred_at timestamptz
`;
const recentEvents = `
  WITH events AS (
    SELECT 'event:' || e.event_id::text || ':' || e.subject_id AS id, e.subject_id,
           e.origin, e.occurred_at, e.attempt_id::text, e.operation_id::text, e.retry_id,
           e.feature, e.mode, e.phase, e.code, e.trace_id, e.http_status, e.client_version, e.route
      FROM ai_diagnostic_events e
     WHERE e.outcome = 'failed' AND e.occurred_at >= $1 AND e.occurred_at < $2
       AND ($6::text IS NULL OR e.subject_id = $6)
       AND NOT (e.origin = 'desktop' AND EXISTS (
         SELECT 1 FROM ai_diagnostic_events server
          WHERE server.subject_id = e.subject_id AND server.origin = 'server'
            AND server.outcome = 'failed' AND server.mode = e.mode AND e.mode IN ('cloud', 'visualization')
            AND server.attempt_id = e.attempt_id AND server.trace_id = e.trace_id
       ))
    UNION ALL
    SELECT 'visualization:' || length(v.subject_id)::text || ':' || v.subject_id || ':' || v.request_id,
           v.subject_id, 'server', v.updated_at, v.request_id, v.request_id, NULL::uuid,
           'visualization', 'visualization',
           CASE WHEN v.terminal_reason IN ('provider_unavailable','provider_timeout','modality_unavailable') THEN 'provider'
                WHEN v.terminal_reason IN ('validation_failed','evidence_invalid') THEN 'response'
                WHEN v.terminal_reason IN ('capability_unauthorized','source_access_revoked','preference_disabled','quota_exhausted') THEN 'admission'
                ELSE 'execution' END,
           CASE WHEN v.terminal_reason = ANY($10::text[]) THEN v.terminal_reason ELSE 'unknown' END,
           v.trace_id, NULL, NULL, invocation.route_id
      FROM visualization_generation_requests v
      LEFT JOIN LATERAL (
        SELECT i.route_id
          FROM visualization_provider_invocations i
         WHERE i.subject_id = v.subject_id AND i.generation_request_id = v.request_id
           AND i.state IN ('failed', 'timed_out')
         ORDER BY i.started_at DESC, i.invocation_id DESC LIMIT 1
      ) invocation ON true
     WHERE (v.state = 'failed' OR (v.state = 'succeeded' AND v.terminal_reason = 'partial_generation_failed'))
       AND v.updated_at >= $1 AND v.updated_at < $2 AND ($6::text IS NULL OR v.subject_id = $6)
  ), filtered AS (
    SELECT * FROM events
     WHERE ($3::text IS NULL OR feature = $3) AND ($4::text IS NULL OR mode = $4)
       AND ($5::text IS NULL OR client_version = $5) AND ($7::text IS NULL OR trace_id = $7)
       AND ($8::text IS NULL OR phase = $8) AND ($9::text IS NULL OR code = $9)
  )
`;

function metric(row) {
  return { attempts: Number(row.attempts), accounts: Number(row.accounts) };
}

function detail(row) {
  const code = diagnosticCode(row.code);
  return {
    id: row.id, subjectId: row.subject_id, origin: row.origin, occurredAt: row.occurred_at.toISOString(),
    attemptId: row.attempt_id, operationId: row.operation_id, feature: row.feature, mode: row.mode,
    phase: row.phase, code, category: classifyAiError(code).category, reason: classifyAiError(code).label,
    traceId: tracePattern.test(row.trace_id) ? row.trace_id : null, httpStatus: row.http_status,
    version: row.client_version, route: row.route, recoveredAt: row.recovered_at?.toISOString() ?? null
  };
}

export class PostgresAiDiagnosticsRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async record(subject, origin, events) {
    if (!events.length) return;
    await withAccountWriteTransaction(this.pool, subject, (client) => client.query(`
      INSERT INTO ai_diagnostic_events
        (subject_id, origin, event_id, attempt_id, operation_id, retry_id, outcome, feature, mode, phase, code,
         trace_id, http_status, client_version, route, occurred_at)
      SELECT $1, $2, event_id, attempt_id, operation_id, retry_id, outcome, feature, mode, phase, code,
             trace_id, http_status, client_version, route, occurred_at
        FROM jsonb_to_recordset($3::jsonb) AS event(${eventRecord})
      ON CONFLICT DO NOTHING
    `, [subject, origin, JSON.stringify(events)]));
  }

  async prune() {
    const result = await this.pool.query("DELETE FROM ai_diagnostic_events WHERE occurred_at < now() - interval '30 days'");
    return result.rowCount;
  }

  async query(input, principal) {
    const params = [input.from, input.to, input.feature, input.mode, input.version, input.subjectId,
      input.traceId, input.phase, input.code, visualizationDiagnosticCodes];
    if (input.view === "summary") {
      const { rows: [row] } = await this.pool.query(`${recentEvents}
        SELECT count(*) AS attempts, count(DISTINCT subject_id) AS accounts,
          (SELECT coalesce(jsonb_agg(item ORDER BY hour), '[]') FROM (
             SELECT date_trunc('hour', occurred_at, 'UTC') AS hour, count(*) AS attempts
               FROM filtered GROUP BY 1
           ) item) AS trend,
          (SELECT coalesce(jsonb_agg(item ORDER BY attempts DESC, feature, mode, phase, code), '[]') FROM (
             SELECT feature, mode, phase, code, count(*) AS attempts, count(DISTINCT subject_id) AS accounts,
                    min(occurred_at) AS first_at, max(occurred_at) AS last_at,
                    mode() WITHIN GROUP (ORDER BY client_version) AS top_version,
                    mode() WITHIN GROUP (ORDER BY route) AS top_route
               FROM filtered GROUP BY 1, 2, 3, 4 ORDER BY attempts DESC, 1, 2, 3, 4 LIMIT 50
           ) item) AS groups
          FROM filtered
      `, params);
      return {
        ...metric(row), trend: row.trend, groups: row.groups.map((group) => ({
          feature: group.feature, mode: group.mode, phase: group.phase, code: diagnosticCode(group.code),
          reason: classifyAiError(group.code).label, ...metric(group),
          firstAt: group.first_at, lastAt: group.last_at, topVersion: group.top_version, topRoute: group.top_route
        }))
      };
    }

    // Audit all reads that return individual accounts, including trace-based lookups.
    await this.pool.query(`
      INSERT INTO audit_events (audit_id, actor_id, actor_audience, action, resource_type, resource_id, trace_id, detail)
      VALUES ($1, $2, 'liteasy-admin', 'ai_diagnostics.details.read', 'ai_diagnostics', $3, $4, '{}'::jsonb)
    `, [`audit_${randomUUID()}`, principal.subjectId, input.subjectId, input.auditTraceId]);
    const limit = 50;
    params.push(input.cursor?.time ?? null, input.cursor?.id ?? null, limit + 1, input.operationId, input.attemptId);
    const { rows } = await this.pool.query(`${recentEvents}
      SELECT f.*, to_char(f.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time, recovery.recovered_at
        FROM filtered f
        LEFT JOIN LATERAL (
          SELECT min(r.occurred_at) AS recovered_at FROM ai_diagnostic_events r
           WHERE r.subject_id = f.subject_id AND r.mode = f.mode AND r.feature = f.feature
             AND r.origin = f.origin AND r.operation_id = CASE WHEN f.retry_id IS NOT NULL THEN f.operation_id::uuid END AND r.retry_id = f.retry_id AND r.outcome = 'recovered'
             AND r.attempt_id::text <> f.attempt_id AND r.occurred_at >= f.occurred_at
        ) recovery ON f.mode <> 'visualization' OR f.origin = 'desktop'
       WHERE ($11::timestamptz IS NULL OR (f.occurred_at, f.id) < ($11::timestamptz, $12::text))
         AND ($14::text IS NULL OR f.operation_id = $14)
         AND ($15::text IS NULL OR f.attempt_id = $15)
         AND ($16::text IS NULL OR f.origin = $16)
       ORDER BY f.occurred_at DESC, f.id DESC LIMIT $13
    `, [...params, input.origin]);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const result = {
      items: page.map(detail),
      next: rows.length > limit ? Buffer.from(JSON.stringify({ time: last.cursor_time, id: last.id })).toString("base64url") : null
    };
    if (input.mode === "visualization" && input.origin === "server" && input.operationId && !input.cursor && page.length) {
      const { rows: steps } = await this.pool.query(`
        SELECT invocation_id, operation, state, route_id, started_at, completed_at, error_code
          FROM visualization_provider_invocations
         WHERE subject_id = $1 AND generation_request_id = $2 AND started_at >= $3 AND started_at < $4
         ORDER BY started_at, invocation_id LIMIT 50
      `, [input.subjectId, input.operationId, input.from, input.to]);
      result.providerSteps = steps.map((step) => ({
        id: step.invocation_id, operation: step.operation, state: step.state, route: step.route_id,
        startedAt: step.started_at.toISOString(), finishedAt: step.completed_at?.toISOString() ?? null,
        code: step.error_code ? diagnosticCode(step.error_code) : null
      }));
    }
    return result;
  }
}
