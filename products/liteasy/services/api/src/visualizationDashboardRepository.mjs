import { withPostgresTransaction } from "./postgres.mjs";

const statusCounts = `
  count(*)::int AS total,
  count(*) FILTER (WHERE state = 'succeeded')::int AS succeeded,
  count(*) FILTER (WHERE state = 'failed')::int AS failed,
  count(*) FILTER (WHERE state = 'cancelled')::int AS cancelled,
  count(*) FILTER (WHERE state = 'omitted')::int AS omitted,
  count(*) FILTER (WHERE state IN ('queued','running','cancel_requested'))::int AS unfinished
`;

const requestWindow = `created_at >= $1 AND created_at < $2`;
const callWindow = `started_at >= $1 AND started_at < $2`;

function boundedCode(value) {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(value) ? value : null;
}

function artifactMetadata(row) {
  const validation = row.validation ?? {};
  const artifactValidation = row.artifact_validation ?? {};
  const reportedChecks = artifactValidation.checks ?? validation.checks;
  const checks = Array.isArray(reportedChecks) ? reportedChecks.slice(0, 50).map((check) => ({
    id: boundedCode(check?.validatorId),
    version: boundedCode(check?.validatorVersion),
    gate: boundedCode(check?.gate),
    outcome: boundedCode(check?.outcome),
    reason: boundedCode(check?.reasonCode) ?? boundedCode(check?.diagnosticCode)
  })) : [];
  return {
    artifactId: row.artifact_id, requestId: row.request_id, traceId: row.trace_id, modality: row.modality,
    state: row.state, createdAt: row.created_at.toISOString(), sourceCount: row.source_count,
    outcome: boundedCode(artifactValidation.outcome) ?? boundedCode(validation.outcome),
    publicationOutcome: boundedCode(validation.outcome),
    repairCount: Number.isSafeInteger(artifactValidation.repairCount) ? artifactValidation.repairCount : null,
    reason: boundedCode(artifactValidation.reasonCode) ?? boundedCode(validation.reasonCode), checks
  };
}

export async function visualizationDashboard(pool, { from, to }, { unified = false, managed = false } = {}) {
  return withPostgresTransaction(pool, async (client) => {
    const { rows: [clock] } = await client.query("SELECT transaction_timestamp() AS as_of");
    const bound = [from, new Date(Math.min(Date.parse(to), clock.as_of.getTime())).toISOString()];
    const { rows: days } = await client.query(`
      SELECT to_char(day, 'YYYY-MM-DD') AS day, COALESCE(stats.total, 0) AS total,
        COALESCE(stats.succeeded, 0) AS succeeded, COALESCE(stats.failed, 0) AS failed,
        COALESCE(stats.cancelled, 0) AS cancelled, COALESCE(stats.omitted, 0) AS omitted,
        COALESCE(stats.unfinished, 0) AS unfinished
      FROM generate_series(($1::timestamptz AT TIME ZONE 'Asia/Shanghai')::date::timestamp,
        (($3::timestamptz AT TIME ZONE 'Asia/Shanghai')::date - 1)::timestamp, interval '1 day') day
      LEFT JOIN (
        SELECT (created_at AT TIME ZONE 'Asia/Shanghai')::date AS local_day, ${statusCounts}
        FROM visualization_generation_requests WHERE ${requestWindow} GROUP BY 1
      ) stats ON stats.local_day = day::date ORDER BY day
    `, [...bound, to]);
    const { rows: [queue] } = await client.query(`
      SELECT count(*) FILTER (WHERE state = 'queued')::int AS queued,
        count(*) FILTER (WHERE state = 'running')::int AS running,
        count(*) FILTER (WHERE state = 'cancel_requested')::int AS "cancelRequested"
      FROM visualization_generation_requests WHERE state IN ('queued','running','cancel_requested')
    `);
    const { rows: routes } = await client.query(`
      WITH stats AS (
        SELECT route_id, operation, count(*)::int AS total,
          count(*) FILTER (WHERE state = 'failed')::int AS failed,
          count(*) FILTER (WHERE state = 'timed_out')::int AS "timedOut",
          count(completed_at)::int AS samples,
          round(percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM completed_at - started_at) * 1000))::int AS "p50Ms",
          round(percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM completed_at - started_at) * 1000))::int AS "p95Ms"
        FROM visualization_provider_invocations WHERE ${callWindow} GROUP BY route_id, operation
      )
      SELECT COALESCE(route.route_id, stats.route_id) AS "routeId", route.provider_id AS "providerId", route.model,
        route.enabled, route.circuit_state AS circuit, route.circuit_open_until AS "circuitUntil", stats.operation,
        COALESCE(stats.total, 0) AS total, COALESCE(stats.failed, 0) AS failed, COALESCE(stats."timedOut", 0) AS "timedOut",
        COALESCE(stats.samples, 0) AS samples, stats."p50Ms", stats."p95Ms"
      FROM visualization_provider_configs route FULL JOIN stats USING (route_id)
      ORDER BY 1, stats.operation
    `, bound);
    const { rows: effectiveRoutes } = await client.query(`
      WITH modalities(modality) AS (VALUES
        ('semantic_graph'), ('circuit'), ('physics_diagram'), ('biology_structure'),
        ('geometry_2d'), ('function_plot'), ('geometry_3d'), ('physics_process'),
        ('reaction_process'), ('raster_illustration')
      )
      SELECT modalities.modality,
        structured.route_id AS "structuredRouteId", structured.model AS "structuredModel",
        image.route_id AS "imageRouteId", image.model AS "imageModel"
      FROM modalities
      LEFT JOIN LATERAL (
        SELECT route.route_id, route.model FROM visualization_provider_configs route
        WHERE route.enabled AND route.circuit_state <> 'open' AND route.data_classes ? 'paper'
          AND route.modalities ? modalities.modality AND route.operations ? 'structured_generation'
          AND NOT (route.operations ? 'image_generation')
          AND EXISTS (SELECT 1 FROM visualization_cost_policies cost WHERE cost.provider_id = route.provider_id
            AND cost.modality = modalities.modality AND cost.operation = 'structured_generation' AND cost.data_class = 'paper' AND cost.enabled)
          AND (NOT $1::boolean OR EXISTS (SELECT 1 FROM provider_connections connection
            JOIN provider_credentials credential USING(reference) WHERE connection.reference = route.secret_ref
              AND connection.purpose = 'llm' AND credential.ciphertext IS NOT NULL
              AND connection.origin = split_part(route.endpoint, '/', 1) || '//' || split_part(route.endpoint, '/', 3)))
        ORDER BY route.priority, route.route_id LIMIT 1
      ) structured ON true
      LEFT JOIN LATERAL (
        SELECT route.route_id, route.model FROM visualization_provider_configs route
        WHERE modalities.modality = 'raster_illustration' AND route.enabled AND route.circuit_state <> 'open'
          AND route.data_classes ? 'paper' AND route.modalities ? modalities.modality AND route.operations ? 'image_generation'
          AND NOT (route.operations ? 'structured_generation')
          AND EXISTS (SELECT 1 FROM visualization_cost_policies cost WHERE cost.provider_id = route.provider_id
            AND cost.modality = modalities.modality AND cost.operation = 'image_generation' AND cost.data_class = 'paper' AND cost.enabled)
          AND (NOT $1::boolean OR EXISTS (SELECT 1 FROM provider_connections connection
            JOIN provider_credentials credential USING(reference) WHERE connection.reference = route.secret_ref
              AND connection.purpose = 'image' AND credential.ciphertext IS NOT NULL
              AND connection.origin = split_part(route.endpoint, '/', 1) || '//' || split_part(route.endpoint, '/', 3)))
        ORDER BY route.priority, route.route_id LIMIT 1
      ) image ON true ORDER BY modalities.modality
    `, [managed]);
    const { rows: artifacts } = await client.query(`
      SELECT modality, state, count(*)::int AS total
      FROM visualization_artifacts WHERE ${requestWindow}
      GROUP BY modality, state ORDER BY modality, state
    `, bound);
    const { rows: [usage] } = await client.query(unified ? `
      SELECT (
        SELECT COALESCE(sum(total_tokens), 0)::text FROM cloud_model_visualization_days
        WHERE usage_day >= ($1::timestamptz AT TIME ZONE 'Asia/Shanghai')::date
          AND usage_day <= (($2::timestamptz - interval '1 microsecond') AT TIME ZONE 'Asia/Shanghai')::date
      ) AS settled, (
        SELECT COALESCE(sum(reserved_tokens), 0)::text FROM cloud_model_requests
        WHERE source_kind = 'visualization' AND state IN ('preflight', 'submitted', 'pending') AND created_at <= $3
      ) AS reserved, (
        SELECT COALESCE(sum(released_tokens), 0)::text FROM cloud_model_visualization_days
        WHERE usage_day >= ($1::timestamptz AT TIME ZONE 'Asia/Shanghai')::date
          AND usage_day <= (($2::timestamptz - interval '1 microsecond') AT TIME ZONE 'Asia/Shanghai')::date
      ) AS released, (
        SELECT COALESCE(sum(input_tokens + output_tokens + unclassified_tokens), 0)::text FROM cloud_model_capability_days
        WHERE capability = 'visualization' AND usage_day >= ($1::timestamptz AT TIME ZONE 'Asia/Shanghai')::date
          AND usage_day <= (($2::timestamptz - interval '1 microsecond') AT TIME ZONE 'Asia/Shanghai')::date
      ) AS "confirmedTokens", (
        SELECT COALESCE(sum(converted_tokens), 0)::text FROM cloud_model_capability_days
        WHERE capability = 'visualization' AND usage_day >= ($1::timestamptz AT TIME ZONE 'Asia/Shanghai')::date
          AND usage_day <= (($2::timestamptz - interval '1 microsecond') AT TIME ZONE 'Asia/Shanghai')::date
      ) AS "convertedTokens", (
        SELECT COALESCE(sum(reserved_tokens), 0)::text FROM cloud_model_requests
        WHERE source_kind = 'visualization' AND state = 'pending' AND created_at <= $3
      ) AS "pendingTokens", (
        SELECT count(*)::int FROM visualization_usage_ledger WHERE event_type = 'cache_reuse' AND ${requestWindow}
      ) AS "cacheReuse"
    ` : `
      SELECT (
        SELECT COALESCE(sum(settled_units), 0)::text FROM visualization_quota_reservations
        WHERE state = 'settled' AND updated_at >= $1 AND updated_at < $2
      ) AS settled, (
        SELECT COALESCE(sum(reserved_units), 0)::text FROM visualization_quota_reservations
        WHERE state = 'reserved' AND expires_at > $3
      ) AS reserved, (
        SELECT COALESCE(-sum(units_delta), 0)::text FROM visualization_usage_ledger
        WHERE event_type IN ('rollback','expired') AND ${requestWindow}
      ) AS released, (
        SELECT count(*)::int FROM visualization_usage_ledger WHERE event_type = 'cache_reuse' AND ${requestWindow}
      ) AS "cacheReuse"
    `, [...bound, clock.as_of]);
    const { rows: costs } = await client.query(`
      SELECT cost.currency, sum(cost.amount)::text AS amount
      FROM visualization_provider_cost_ledger cost
      JOIN visualization_provider_invocations invocation USING (invocation_id)
      WHERE invocation.started_at >= $1 AND invocation.started_at < $2
      GROUP BY cost.currency ORDER BY cost.currency
    `, bound);
    const { rows: [coverage] } = await client.query(`
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM visualization_provider_cost_ledger cost WHERE cost.invocation_id = invocation.invocation_id
        ))::int AS recorded
      FROM visualization_provider_invocations invocation WHERE ${callWindow}
    `, bound);
    return { asOf: clock.as_of.toISOString(), days, queue, routes, effectiveRoutes, artifacts, usage, costs, coverage };
  }, { isolation: "REPEATABLE READ" });
}

export async function visualizationDashboardDetails(pool, query) {
  const { from, to, subjectId, routeId, operation, traceId, state, cursor, kind } = query;
  const args = [from, to, subjectId, state, cursor?.at ?? null, cursor?.id ?? null, cursor?.subject ?? null];
  let rows;
  if (kind === "requests") {
    ({ rows } = await pool.query(`
      SELECT request_id AS id, subject_id, created_at, created_at::text AS cursor_at, updated_at AS "updatedAt", state, attempts,
        terminal_reason AS reason, failure_stage AS "failureStage", failure_code AS "failureCode",
        trace_id AS "traceId", result_artifact_ids AS "artifactIds"
      FROM visualization_generation_requests
      WHERE ${requestWindow} AND created_at < clock_timestamp()
        AND ($3::text IS NULL OR subject_id = $3) AND ($4::text IS NULL OR state = $4)
        AND ($8::text IS NULL OR trace_id = $8)
        AND ($5::timestamptz IS NULL OR (created_at, request_id, subject_id) < ($5, $6::text, $7::text))
      ORDER BY created_at DESC, request_id DESC, subject_id DESC LIMIT 26
    `, [...args, traceId]));
  } else if (kind === "calls") {
    ({ rows } = await pool.query(`
      SELECT invocation_id AS id, subject_id, started_at AS created_at, started_at::text AS cursor_at, completed_at AS "completedAt",
        route_id AS "routeId", route_revision::text AS "routeRevision", operation, state, error_code AS reason
      FROM visualization_provider_invocations
      WHERE ${callWindow} AND started_at < clock_timestamp()
        AND ($3::text IS NULL OR subject_id = $3) AND ($4::text IS NULL OR state = $4)
        AND ($5::timestamptz IS NULL OR (started_at, invocation_id, subject_id) < ($5, $6::text, $7::text))
        AND ($8::text IS NULL OR route_id = $8) AND ($9::text IS NULL OR operation = $9)
      ORDER BY started_at DESC, invocation_id DESC, subject_id DESC LIMIT 26
    `, [...args, routeId, operation]));
  } else {
    ({ rows } = await pool.query(`
      SELECT artifact.artifact_id AS id, artifact.artifact_id, artifact.subject_id, artifact.created_at,
        artifact.created_at::text AS cursor_at, artifact.modality, artifact.state, artifact.validation, artifact.body->'validation' AS artifact_validation, linked.request_id, linked.trace_id,
        (SELECT count(*)::int FROM visualization_artifact_sources source
          WHERE source.subject_id = artifact.subject_id AND source.artifact_id = artifact.artifact_id) AS source_count
      FROM visualization_artifacts artifact
      LEFT JOIN LATERAL (
        SELECT request_id, trace_id FROM visualization_generation_requests request
        WHERE request.subject_id = artifact.subject_id AND request.result_artifact_ids ? artifact.artifact_id
        ORDER BY request.created_at DESC, request.request_id DESC LIMIT 1
      ) linked ON true
      WHERE artifact.created_at >= $1 AND artifact.created_at < $2 AND artifact.created_at < clock_timestamp()
        AND ($3::text IS NULL OR artifact.subject_id = $3) AND ($4::text IS NULL OR artifact.state = $4)
        AND ($5::timestamptz IS NULL OR (artifact.created_at, artifact.artifact_id, artifact.subject_id) < ($5, $6::text, $7::text))
      ORDER BY artifact.created_at DESC, artifact.artifact_id DESC, artifact.subject_id DESC LIMIT 26
    `, args));
  }
  const page = rows.slice(0, 25);
  const last = page.at(-1);
  return {
    items: page.map(({ id, subject_id, created_at, cursor_at, ...row }) => {
      if (kind === "artifacts") return artifactMetadata({ ...row, created_at });
      const reason = boundedCode(row.reason);
      return { ...row, reason: kind === "calls" && reason && !reason.startsWith("visualization_") ? "provider_failed" : reason,
        id, subjectId: subject_id, createdAt: created_at.toISOString() };
    }),
    next: rows.length > 25 ? Buffer.from(JSON.stringify({ at: last.cursor_at, id: last.id, subject: last.subject_id })).toString("base64url") : null
  };
}

export async function visualizationFeedbackDetails(pool, query) {
  const { from, to, action, modality, cursor } = query;
  const { rows } = await pool.query(`
    SELECT feedback.request_id AS "requestId", feedback.artifact_id AS "artifactId", feedback.artifact_version AS "artifactVersion",
      feedback.modality, feedback.action, feedback.created_at, feedback.created_at::text AS cursor_at,
      request.trace_id AS "traceId", invocation.route_id AS "routeId", invocation.route_revision AS "routeRevision",
      CASE WHEN config.revision = invocation.route_revision THEN config.model END AS model
    FROM visualization_feedback feedback
      LEFT JOIN visualization_generation_requests request ON request.subject_id = feedback.subject_id AND request.request_id = feedback.request_id
    LEFT JOIN LATERAL (
      SELECT invocation.route_id, invocation.route_revision FROM visualization_provider_invocations invocation
      JOIN visualization_quota_reservations reservation ON reservation.reservation_id = invocation.reservation_id
        AND reservation.subject_id = invocation.subject_id
      WHERE invocation.subject_id = feedback.subject_id AND invocation.generation_request_id = feedback.request_id
        AND invocation.state = 'succeeded' AND invocation.operation <> 'validation'
      ORDER BY invocation.started_at DESC, invocation.invocation_id DESC LIMIT 1
    ) invocation ON true
    LEFT JOIN visualization_provider_configs config ON config.route_id = invocation.route_id
    WHERE feedback.created_at >= $1 AND feedback.created_at < $2
      AND ($3::text IS NULL OR feedback.action = $3) AND ($4::text IS NULL OR feedback.modality = $4)
      AND ($5::timestamptz IS NULL OR (feedback.created_at, feedback.request_id, feedback.artifact_id, feedback.artifact_version, feedback.action) < ($5, $6::text, $7::text, $8::text, $9::text))
    ORDER BY feedback.created_at DESC, feedback.request_id DESC, feedback.artifact_id DESC, feedback.artifact_version DESC, feedback.action DESC LIMIT 26
  `, [from, to, action, modality, cursor?.at ?? null, cursor?.requestId ?? null, cursor?.artifactId ?? null, cursor?.artifactVersion ?? null, cursor?.action ?? null]);
  const { rows: summary } = await pool.query(`SELECT action, modality, count(*)::int AS total FROM visualization_feedback
    WHERE created_at >= $1 AND created_at < $2 AND ($3::text IS NULL OR action = $3) AND ($4::text IS NULL OR modality = $4)
    GROUP BY action, modality ORDER BY action, modality`, [from, to, action, modality]);
  const page = rows.slice(0, 25);
  const last = page.at(-1);
  return { summary, items: page.map(({ cursor_at, created_at, ...row }) => ({ ...row, createdAt: created_at.toISOString() })),
    next: rows.length > 25 ? Buffer.from(JSON.stringify({ at: last.cursor_at, requestId: last.requestId, artifactId: last.artifactId, artifactVersion: last.artifactVersion, action: last.action })).toString("base64url") : null };
}

export async function visualizationDashboardSamples(pool, sample) {
  if (!sample) return { configured: false, requests: [] };
  const { rows } = await pool.query(`
    SELECT request.request_id, request.state, request.created_at, request.updated_at, request.trace_id,
      request.terminal_reason, artifact.artifact_id, artifact.modality, artifact.validation, artifact.state AS artifact_state,
      artifact.created_at AS artifact_created_at, artifact.body->'validation' AS artifact_validation, artifact.body #> '{spec,payload}' AS spec
    FROM visualization_generation_requests request
    LEFT JOIN visualization_artifacts artifact ON artifact.subject_id = request.subject_id
      AND request.result_artifact_ids ? artifact.artifact_id AND artifact.state = 'ready'
      AND artifact.modality IN ('function_plot', 'semantic_graph')
    WHERE request.subject_id = $1 AND request.request_id = ANY($2::text[])
    ORDER BY request.created_at DESC, request.request_id, artifact.artifact_id
  `, [sample.subjectId, sample.requests]);
  return {
    configured: true,
    requests: sample.requests.map((id) => {
      const records = rows.filter((row) => row.request_id === id);
      const request = records[0];
      if (!request) return { requestId: id, state: "missing", artifacts: [] };
      return {
        requestId: id, state: request.state, reason: boundedCode(request.terminal_reason),
        traceId: request.trace_id, updatedAt: request.updated_at.toISOString(),
        artifacts: records.filter((row) => row.artifact_id && row.spec).map((row) => ({
          ...artifactMetadata({ ...row, created_at: row.artifact_created_at, state: row.artifact_state, source_count: null }), spec: row.spec
        }))
      };
    })
  };
}
