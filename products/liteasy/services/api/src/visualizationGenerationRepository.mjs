import { createHash, randomUUID } from "node:crypto";
import { withPostgresTransaction } from "./postgres.mjs";
import { withAccountWriteTransaction } from "./accountDeletionFence.mjs";

const activeStates = new Set(["cancel_requested", "queued", "running"]);
const terminalStates = new Set(["cancelled", "failed", "omitted", "succeeded"]);
const terminalMutationStates = new Set(["cancelled", "failed", "omitted"]);

export class VisualizationGenerationRepositoryError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function boundedText(value, maximum, code, pattern) {
  if (typeof value !== "string") throw new VisualizationGenerationRepositoryError(code);
  const normalized = value.normalize("NFKC").trim();
  if (!normalized || normalized.length > maximum || (pattern && !pattern.test(normalized))) {
    throw new VisualizationGenerationRepositoryError(code);
  }
  return normalized;
}

function identifier(value, maximum, code) {
  return boundedText(value, maximum, code, /^[A-Za-z0-9._:-]+$/);
}

function subjectId(value) {
  return boundedText(value, 300, "identity_subject_invalid");
}

function hashValue(value, code) {
  return boundedText(value, 64, code, /^[a-f0-9]{64}$/);
}

function digest(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function safeInteger(value, minimum, maximum, code) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new VisualizationGenerationRepositoryError(code);
  }
  return value;
}

function resultArtifactIds(value, { allowEmpty = false } = {}) {
  if (!Array.isArray(value) || value.length > 2 || (!allowEmpty && value.length === 0)) {
    throw new VisualizationGenerationRepositoryError("visualization_result_artifacts_invalid");
  }
  const ids = value.map((item) => identifier(item, 160, "visualization_result_artifacts_invalid"));
  if (new Set(ids).size !== ids.length) {
    throw new VisualizationGenerationRepositoryError("visualization_result_artifacts_invalid");
  }
  return ids;
}

function requestInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new VisualizationGenerationRepositoryError("visualization_request_invalid");
  }
  return {
    artifactId: identifier(input.artifactId, 160, "visualization_artifact_id_invalid"),
    artifactRevision: safeInteger(input.artifactRevision, 1, Number.MAX_SAFE_INTEGER, "visualization_artifact_revision_invalid"),
    intentHash: hashValue(input.intentHash, "visualization_intent_hash_invalid"),
    nodeId: identifier(input.nodeId, 160, "visualization_node_id_invalid"),
    requestId: identifier(input.requestId, 200, "visualization_request_id_invalid"),
    requestedArtifactCount: safeInteger(input.requestedArtifactCount, 1, 2, "visualization_requested_count_invalid"),
    traceId: identifier(input.traceId, 160, "trace_id_invalid")
  };
}

function publicProjection(row) {
  return {
    resultArtifactIds: row.state === "succeeded" && Array.isArray(row.result_artifact_ids)
      ? row.result_artifact_ids
      : [],
    reasonCode: row.terminal_reason ?? undefined,
    requestId: row.request_id,
    retryAfterMs: activeStates.has(row.state) ? 500 : undefined,
    status: row.state
  };
}

function claimProjection(row) {
  return {
    artifactId: row.artifact_id,
    artifactRevision: Number(row.artifact_revision),
    attempts: Number(row.attempts),
    intentHash: row.intent_hash,
    leaseExpiresAt: row.lease_expires_at?.toISOString?.() ?? null,
    leaseOwner: row.lease_owner,
    nodeId: row.node_id,
    requestId: row.request_id,
    requestedArtifactCount: Number(row.requested_artifact_count),
    state: row.state,
    subjectId: row.subject_id,
    traceId: row.trace_id,
    submittedSource: row.submitted_source ?? undefined,
    sourceExpiresAt: row.source_expires_at ?? undefined
  };
}

function requireRow(row) {
  if (!row) throw new VisualizationGenerationRepositoryError("visualization_request_not_found", 404);
  return row;
}

function sameIds(left, right) {
  return Array.isArray(left) && left.length === right.length && left.every((value, index) => value === right[index]);
}

function assertLease(row, lease, currentTime) {
  if (!lease) return;
  if (row.lease_owner !== lease.owner || Number(row.attempts) !== lease.attempt ||
      !row.lease_expires_at || new Date(row.lease_expires_at) <= currentTime) {
    throw new VisualizationGenerationRepositoryError("visualization_lease_lost", 409);
  }
}

async function rollbackRequestReservations(client, row, currentTime, reason) {
  const reservations = await client.query(`
    UPDATE visualization_quota_reservations
       SET state = 'rolled_back', settled_units = 0, updated_at = $3
     WHERE subject_id = $1 AND state = 'reserved'
       AND left(idempotency_key, length($2) + 10) = $2 || ':artifact:'
     RETURNING *
  `, [row.subject_id, row.request_id, currentTime]);
  for (const reservation of reservations.rows) {
    await client.query(`
      INSERT INTO visualization_usage_ledger(event_id, subject_id, reservation_id, idempotency_key,
        event_type, units_delta, policy_revision, cost_table_revision, reason_code, trace_id)
      VALUES ($1,$2,$3,$4,'rollback',$5,$6,$7,$8,$9)
      ON CONFLICT (subject_id, idempotency_key) DO NOTHING
    `, [`vusage_${randomUUID()}`, row.subject_id, reservation.reservation_id,
      `${reservation.reservation_id}:rolled_back`, -Number(reservation.reserved_units),
      Number(reservation.policy_revision), Number(reservation.cost_table_revision ?? reservation.policy_revision),
      reason, row.trace_id]);
  }
}

export class PostgresVisualizationGenerationRepository {
  constructor(pool, options = {}) {
    if (!pool) throw new Error("visualization_generation_repository_pool_required");
    this.pool = pool;
    this.now = options.now ?? (() => new Date());
    this.leaseMs = options.leaseMs ?? 30_000;
    this.recoveryBatchSize = options.recoveryBatchSize ?? 50;
  }

  async feedback(subjectInput, artifactId, action) {
    const subject = subjectId(subjectInput);
    return withAccountWriteTransaction(this.pool, subject, async client => {
      const { rows } = await client.query(`
        WITH owned AS (
          SELECT a.subject_id, r.request_id, a.artifact_id, a.body->>'artifactVersion' AS artifact_version, a.modality
          FROM visualization_artifacts a
          JOIN visualization_generation_requests r ON r.subject_id = a.subject_id AND r.node_id = a.node_id
            AND r.state = 'succeeded' AND r.result_artifact_ids ? a.artifact_id
          WHERE a.subject_id = $1 AND a.artifact_id = $2 AND a.state IN ('ready','degraded')
            AND a.body->>'artifactVersion' = 'liteasy.visualization/v1'
          ORDER BY r.updated_at DESC LIMIT 1
        ), recorded AS (
          INSERT INTO visualization_feedback (subject_id, request_id, artifact_id, artifact_version, modality, action)
          SELECT owned.*, $3 FROM owned ON CONFLICT DO NOTHING
        )
        SELECT request_id FROM owned
      `, [subject, artifactId, action]);
      return rows[0]?.request_id;
    });
  }

  async create(subjectInput, input) {
    const subject = subjectId(subjectInput);
    const request = requestInput(input);
    const requestHash = digest({
      artifactId: request.artifactId,
      artifactRevision: request.artifactRevision,
      intentHash: request.intentHash,
      nodeId: request.nodeId,
      requestId: request.requestId,
      requestedArtifactCount: request.requestedArtifactCount,
      subjectId: subject
    });
    const currentTime = this.now();
    return withAccountWriteTransaction(this.pool, subject, async (client) => {
      const inserted = await client.query(`
        INSERT INTO visualization_generation_requests(
          subject_id, request_id, artifact_id, artifact_revision, node_id,
          request_hash, intent_hash, requested_artifact_count, trace_id,
          state, created_at, updated_at, submitted_source, source_expires_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'queued',$10,$10,$11::jsonb,$12)
        ON CONFLICT (subject_id, request_id) DO NOTHING
        RETURNING *
      `, [
        subject, request.requestId, request.artifactId, request.artifactRevision,
        request.nodeId, requestHash, request.intentHash,
        request.requestedArtifactCount, request.traceId, currentTime,
        input.submittedSource ? JSON.stringify(input.submittedSource) : null,
        input.submittedSource ? new Date(currentTime.getTime() + 24 * 60 * 60 * 1000) : null
      ]);
      if (inserted.rows[0]) return publicProjection(inserted.rows[0]);
      const existing = requireRow((await client.query(`
        SELECT * FROM visualization_generation_requests
         WHERE subject_id = $1 AND request_id = $2
         FOR UPDATE
      `, [subject, request.requestId])).rows[0]);
      if (existing.request_hash !== requestHash) {
        throw new VisualizationGenerationRepositoryError("visualization_request_id_reused", 409);
      }
      return publicProjection(existing);
    });
  }

  async get(subjectInput, requestInputValue) {
    const subject = subjectId(subjectInput);
    const request = identifier(requestInputValue, 200, "visualization_request_id_invalid");
    const result = await this.pool.query(`
      SELECT * FROM visualization_generation_requests
       WHERE subject_id = $1 AND request_id = $2
    `, [subject, request]);
    return publicProjection(requireRow(result.rows[0]));
  }

  async expireSubmittedSources() {
    const currentTime = this.now();
    return withPostgresTransaction(this.pool, async (client) => {
      const expired = await client.query(`
        UPDATE visualization_generation_requests SET submitted_source = NULL,
          state = CASE WHEN state = 'queued' THEN 'failed' ELSE state END,
          terminal_reason = CASE WHEN state = 'queued' THEN 'stale_artifact' ELSE terminal_reason END,
          updated_at = $1
        WHERE submitted_source IS NOT NULL AND source_expires_at <= $1
        RETURNING subject_id, request_id, trace_id, state
      `, [currentTime]);
      for (const row of expired.rows) {
        if (row.state === "failed") await rollbackRequestReservations(client, row, currentTime, "stale_artifact");
      }
      return expired;
    }, { isolation: "READ COMMITTED" });
  }

  async claimNext(workerInput) {
    const worker = identifier(workerInput, 160, "visualization_worker_id_invalid");
    const currentTime = this.now();
    const leaseExpiresAt = new Date(currentTime.getTime() + this.leaseMs);
    return withPostgresTransaction(this.pool, async (client) => {
      const stale = await client.query(`
        UPDATE visualization_generation_requests
           SET state = 'failed', terminal_reason = 'stale_artifact',
               submitted_source = NULL, updated_at = $1
         WHERE state = 'queued' AND source_expires_at <= $1
         RETURNING subject_id, request_id, trace_id
      `, [currentTime]);
      for (const row of stale.rows) await rollbackRequestReservations(client, row, currentTime, "stale_artifact");
      const candidate = (await client.query(`
        SELECT * FROM visualization_generation_requests
         WHERE state = 'queued' AND attempts < 3
         ORDER BY created_at, subject_id, request_id
         LIMIT 1
         FOR UPDATE SKIP LOCKED
      `)).rows[0];
      if (!candidate) return null;
      const claimed = requireRow((await client.query(`
        UPDATE visualization_generation_requests
           SET state = 'running', lease_owner = $3, lease_expires_at = $4,
               attempts = attempts + 1, failure_stage = NULL, failure_code = NULL, updated_at = $5
         WHERE subject_id = $1 AND request_id = $2 AND state = 'queued'
         RETURNING *
      `, [candidate.subject_id, candidate.request_id, worker, leaseExpiresAt, currentTime])).rows[0]);
      return claimProjection(claimed);
    }, { isolation: "READ COMMITTED" });
  }

  async renewLease(subjectInput, requestInputValue, lease) {
    const subject = subjectId(subjectInput);
    const request = identifier(requestInputValue, 200, "visualization_request_id_invalid");
    const owner = identifier(lease?.owner, 160, "visualization_worker_id_invalid");
    const attempt = safeInteger(lease?.attempt, 1, Number.MAX_SAFE_INTEGER, "visualization_lease_invalid");
    const currentTime = this.now();
    const result = await this.pool.query(`
      UPDATE visualization_generation_requests
         SET lease_expires_at = $5, updated_at = $4
       WHERE subject_id = $1 AND request_id = $2 AND lease_owner = $3
         AND state = 'running' AND attempts = $6 AND lease_expires_at > $4
       RETURNING lease_expires_at
    `, [subject, request, owner, currentTime, new Date(currentTime.getTime() + this.leaseMs), attempt]);
    return result.rows.length > 0;
  }

  async requestCancel(subjectInput, requestInputValue, idempotencyInput) {
    const subject = subjectId(subjectInput);
    const request = identifier(requestInputValue, 200, "visualization_request_id_invalid");
    const idempotencyKey = identifier(idempotencyInput, 200, "idempotency_key_invalid");
    if (idempotencyKey.length < 8) throw new VisualizationGenerationRepositoryError("idempotency_key_invalid");
    const cancellationHash = digest({ requestId: request, subjectId: subject });
    const currentTime = this.now();
    return withPostgresTransaction(this.pool, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `visualization-cancel:${subject}:${idempotencyKey}`
      ]);
      const row = requireRow((await client.query(`
        SELECT * FROM visualization_generation_requests
         WHERE subject_id = $1 AND request_id = $2
         FOR UPDATE
      `, [subject, request])).rows[0]);
      if (row.cancellation_idempotency_key != null) {
        if (row.cancellation_idempotency_key !== idempotencyKey || row.cancellation_hash !== cancellationHash) {
          throw new VisualizationGenerationRepositoryError("idempotency_key_reused", 409);
        }
        return publicProjection(row);
      }
      if (terminalStates.has(row.state)) {
        throw new VisualizationGenerationRepositoryError("visualization_request_terminal", 409);
      }
      const prior = (await client.query(`
        SELECT request_id, cancellation_hash
          FROM visualization_generation_requests
         WHERE subject_id = $1 AND cancellation_idempotency_key = $2
         FOR UPDATE
      `, [subject, idempotencyKey])).rows[0];
      if (prior && (prior.request_id !== request || prior.cancellation_hash !== cancellationHash)) {
        throw new VisualizationGenerationRepositoryError("idempotency_key_reused", 409);
      }
      const state = row.state === "queued" ? "cancelled" : "cancel_requested";
      if (state === "cancelled") await rollbackRequestReservations(client, row, currentTime, "cancelled");
      const updated = requireRow((await client.query(`
        UPDATE visualization_generation_requests
           SET state = $5, cancellation_idempotency_key = $3,
               cancellation_hash = $4, cancellation_requested_at = $6,
               submitted_source = CASE WHEN $5 = 'cancelled' THEN NULL ELSE submitted_source END,
               terminal_reason = CASE WHEN $5 = 'cancelled' THEN 'cancelled' ELSE NULL END,
               lease_owner = CASE WHEN $5 = 'cancelled' THEN NULL ELSE lease_owner END,
               lease_expires_at = CASE WHEN $5 = 'cancelled' THEN NULL ELSE lease_expires_at END,
               updated_at = $6
         WHERE subject_id = $1 AND request_id = $2
         RETURNING *
      `, [subject, request, idempotencyKey, cancellationHash, state, currentTime])).rows[0]);
      return publicProjection(updated);
    }, { isolation: "READ COMMITTED" });
  }

  async markSucceeded(subjectInput, requestInputValue, artifactsInput, reasonInput, lease) {
    const subject = subjectId(subjectInput);
    const request = identifier(requestInputValue, 200, "visualization_request_id_invalid");
    const artifacts = resultArtifactIds(artifactsInput);
    const reason = reasonInput == null ? null : identifier(reasonInput, 120, "visualization_terminal_reason_invalid");
    const currentTime = this.now();
    return withPostgresTransaction(this.pool, async (client) => {
      const row = requireRow((await client.query(`
        SELECT * FROM visualization_generation_requests
         WHERE subject_id = $1 AND request_id = $2
         FOR UPDATE
      `, [subject, request])).rows[0]);
      assertLease(row, lease, currentTime);
      if (new Set(["cancel_requested", "cancelled"]).has(row.state)) {
        throw new VisualizationGenerationRepositoryError("visualization_request_cancelled", 409);
      }
      if (row.state === "succeeded" && sameIds(row.result_artifact_ids, artifacts) && row.terminal_reason === reason) {
        return publicProjection(row);
      }
      if (terminalStates.has(row.state)) {
        throw new VisualizationGenerationRepositoryError("visualization_request_terminal", 409);
      }
      if (row.state !== "running" || artifacts.length > Number(row.requested_artifact_count)) {
        throw new VisualizationGenerationRepositoryError("visualization_request_transition_invalid", 409);
      }
      const updated = requireRow((await client.query(`
        UPDATE visualization_generation_requests
           SET state = 'succeeded', submitted_source = NULL, result_artifact_ids = $3::jsonb,
               terminal_reason = $4, lease_owner = NULL, lease_expires_at = NULL,
               updated_at = $5
         WHERE subject_id = $1 AND request_id = $2
         RETURNING *
      `, [subject, request, JSON.stringify(artifacts), reason, currentTime])).rows[0]);
      return publicProjection(updated);
    }, { isolation: "READ COMMITTED" });
  }

  async markTerminal(subjectInput, requestInputValue, stateInput, reasonInput, lease, diagnostic = {}) {
    const subject = subjectId(subjectInput);
    const request = identifier(requestInputValue, 200, "visualization_request_id_invalid");
    const state = boundedText(stateInput, 32, "visualization_request_state_invalid");
    if (!terminalMutationStates.has(state)) {
      throw new VisualizationGenerationRepositoryError("visualization_request_state_invalid");
    }
    const reason = identifier(reasonInput, 120, "visualization_terminal_reason_invalid");
    const stage = ["sources", "generate", "validate", "save"].includes(diagnostic.stage) ? diagnostic.stage : null;
    const code = typeof diagnostic.code === "string" && /^[A-Za-z0-9._:-]{1,120}$/.test(diagnostic.code)
      ? diagnostic.code : null;
    const currentTime = this.now();
    return withPostgresTransaction(this.pool, async (client) => {
      const row = requireRow((await client.query(`
        SELECT * FROM visualization_generation_requests
         WHERE subject_id = $1 AND request_id = $2
         FOR UPDATE
      `, [subject, request])).rows[0]);
      assertLease(row, lease, currentTime);
      if (row.state === state && row.terminal_reason === reason) return publicProjection(row);
      if (terminalStates.has(row.state)) {
        throw new VisualizationGenerationRepositoryError("visualization_request_terminal", 409);
      }
      const allowed = state === "cancelled"
        ? new Set(["cancel_requested", "queued"])
        : new Set(["queued", "running"]);
      if (!allowed.has(row.state)) {
        throw new VisualizationGenerationRepositoryError("visualization_request_transition_invalid", 409);
      }
      const updated = requireRow((await client.query(`
        UPDATE visualization_generation_requests
           SET state = $3, submitted_source = NULL, terminal_reason = $4, result_artifact_ids = '[]'::jsonb,
               failure_stage = $6, failure_code = $7,
               lease_owner = NULL, lease_expires_at = NULL, updated_at = $5
         WHERE subject_id = $1 AND request_id = $2
         RETURNING *
      `, [subject, request, state, reason, currentTime, stage, code])).rows[0]);
      return publicProjection(updated);
    }, { isolation: "READ COMMITTED" });
  }

  async requeueExpired() {
    const currentTime = this.now();
    return withPostgresTransaction(this.pool, async (client) => {
      const expired = await client.query(`
        SELECT request.*,
               EXISTS (
                 SELECT 1
                   FROM visualization_quota_reservations reservation
                   JOIN visualization_provider_invocations invocation
                     ON invocation.reservation_id = reservation.reservation_id
                  WHERE invocation.subject_id = request.subject_id
                    AND (invocation.generation_request_id = request.request_id OR
                      left(reservation.idempotency_key, length(request.request_id) + 10) = request.request_id || ':artifact:')
               ) AS has_provider_invocation
          FROM visualization_generation_requests request
         WHERE request.state IN ('running','cancel_requested')
           AND request.lease_expires_at <= $1
         ORDER BY request.lease_expires_at, request.subject_id, request.request_id
         LIMIT $2
         FOR UPDATE OF request SKIP LOCKED
      `, [currentTime, this.recoveryBatchSize]);
      const cancelledRequestIds = [];
      const failedRequestIds = [];
      const requeuedRequestIds = [];
      for (const row of expired.rows) {
        let state = "queued";
        let reason = null;
        if (row.state === "cancel_requested") {
          state = "cancelled";
          reason = "cancelled";
        } else if (row.has_provider_invocation) {
          state = "failed";
          reason = "provider_result_recovery_required";
        } else if (Number(row.attempts) >= 3) {
          state = "failed";
          reason = "internal_failure";
        }
        if (row.has_provider_invocation) {
          await client.query(`
            UPDATE visualization_provider_invocations
               SET state = 'failed', completed_at = $3, error_code = 'visualization_lease_expired'
             WHERE subject_id = $1 AND generation_request_id = $2 AND state = 'started'
          `, [row.subject_id, row.request_id, currentTime]);
        }
        if (state !== "queued") await rollbackRequestReservations(client, row, currentTime, reason);
        const updated = requireRow((await client.query(`
          UPDATE visualization_generation_requests
             SET state = $3, terminal_reason = $4,
                 failure_stage = CASE WHEN $4 = 'provider_result_recovery_required' THEN 'generate' ELSE NULL END,
                 failure_code = CASE WHEN $4 = 'provider_result_recovery_required' THEN 'visualization_lease_expired' ELSE NULL END,
                 submitted_source = CASE WHEN $3 = 'queued' THEN submitted_source ELSE NULL END,
                 lease_owner = NULL, lease_expires_at = NULL, updated_at = $5
           WHERE subject_id = $1 AND request_id = $2
           RETURNING *
        `, [row.subject_id, row.request_id, state, reason, currentTime])).rows[0]);
        if (updated.state === "queued") requeuedRequestIds.push(updated.request_id);
        else if (updated.state === "cancelled") cancelledRequestIds.push(updated.request_id);
        else failedRequestIds.push(updated.request_id);
      }
      return { cancelledRequestIds, failedRequestIds, requeuedRequestIds };
    }, { isolation: "READ COMMITTED" });
  }
}
