import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PostgresAccountLifecycleRepository } from "../src/accountLifecycleRepository.mjs";
import { PostgresAiDiagnosticsRepository } from "../src/aiDiagnosticsRepository.mjs";
import { desktopDiagnosticBatch, diagnosticQuery } from "../src/aiDiagnosticsRoutes.mjs";

export async function verifyAiDiagnostics(pool) {
  const repository = new PostgresAiDiagnosticsRepository(pool);
  const subjectId = "diagnostic_test_reader";
  const principal = { subjectId: "diagnostic_test_admin" };
  const now = Date.now();
  const at = (offset) => new Date(now + offset).toISOString();
  const traceId = `trace_${randomUUID()}`;
  const trace = () => `trace_${randomUUID()}`;
  const failure = {
    event_id: randomUUID(), attempt_id: randomUUID(), operation_id: randomUUID(), retry_id: randomUUID(),
    outcome: "failed", feature: "thin_reading", mode: "cloud", phase: "admission",
    code: "model_platform_quota_exhausted", trace_id: traceId,
    client_version: "0.1.64", http_status: 429, route: "cloud-openai", occurred_at: at(-4000)
  };
  const { events } = desktopDiagnosticBatch({ schemaVersion: 1, events: [{
    id: randomUUID(), attemptId: failure.attempt_id, operationId: failure.operation_id, retryId: failure.retry_id,
    outcome: "failed", feature: "thin_reading", mode: "cloud", phase: "admission",
    code: failure.code, traceId, httpStatus: 429, version: "0.1.64", occurredAt: at(-3500)
  }] }, now);
  await repository.record(subjectId, "desktop", events);
  await repository.record(subjectId, "desktop", events);
  await repository.record(subjectId, "server", [failure]);
  await repository.record(subjectId, "server", [failure]);
  const retryFailure = { ...failure, event_id: randomUUID(), attempt_id: randomUUID(), trace_id: trace(), occurred_at: at(-3000) };
  const unrelatedFailure = { ...failure, event_id: randomUUID(), attempt_id: randomUUID(), retry_id: randomUUID(), trace_id: trace(), occurred_at: at(-3000) };
  const recovery = { ...failure, event_id: randomUUID(), attempt_id: randomUUID(), outcome: "recovered",
    code: "unknown", trace_id: trace(), http_status: null, occurred_at: at(-1000) };
  await repository.record(subjectId, "server", [retryFailure, unrelatedFailure, recovery]);
  // Without an exact trace and account match, the second observation stays independent.
  await repository.record(subjectId, "desktop", [{ ...events[0], event_id: randomUUID(), attempt_id: retryFailure.attempt_id, trace_id: trace() }]);
  await repository.record("diagnostic_other_reader", "desktop", events);
  const rejectedTrace = trace();
  const rejected = { ...failure, event_id: randomUUID(), attempt_id: rejectedTrace.slice(6), operation_id: randomUUID(), retry_id: null,
    feature: "visualization", mode: "visualization", code: "visualization_request_invalid", trace_id: rejectedTrace };
  await repository.record(subjectId, "server", [rejected]);
  await repository.record(subjectId, "desktop", [{ ...rejected, event_id: randomUUID() }]);

  await pool.query(`
    INSERT INTO visualization_generation_requests(subject_id, request_id, artifact_id, artifact_revision,
      node_id, request_hash, intent_hash, requested_artifact_count, state, terminal_reason, trace_id, updated_at)
    SELECT $1, request_id, 'artifact', 1, 'node', repeat('a',64), repeat('b',64), 2, state, reason, $2, $3
      FROM (VALUES ('viz-partial','succeeded','partial_generation_failed'),
        ('viz-recovery','failed','provider_result_recovery_required'),
        ('viz-skip','omitted','quota_exhausted'), ('viz-cancel','cancelled','cancelled')) AS items(request_id,state,reason)
  `, [subjectId, trace(), at(-2000)]);
  await pool.query(`
    INSERT INTO visualization_provider_invocations(invocation_id, reservation_id, subject_id, route_id, route_revision,
      idempotency_key, provider_request_id, operation, state, started_at, completed_at, generation_request_id)
    VALUES ('diagnostic_invocation', 'diagnostic_reservation', $1, 'raster_route', 1, 'diagnostic_key',
      'diagnostic_provider_request', 'image_generation', 'failed', $2, $3, 'viz-partial')
  `, [subjectId, at(-2600), at(-2400)]);

  const query = (input) => repository.query({
    ...diagnosticQuery({ from: at(-60_000), to: at(0), ...input }, now), auditTraceId: trace()
  }, principal);
  const summary = await query({ view: "summary" });
  assert.equal(summary.attempts, 8);
  assert.equal(summary.accounts, 2);
  assert.equal(summary.trend.reduce((total, row) => total + row.attempts, 0), 8);
  assert(summary.groups.some((group) => group.code === "partial_generation_failed" && group.topRoute === "raster_route"));
  assert(summary.groups.some((group) => group.code === "provider_result_recovery_required"));
  const focused = await query({ view: "details", subjectId, traceId });
  assert.equal(focused.items.length, 1);
  assert.equal(focused.items[0].origin, "server");
  assert.equal(focused.items[0].reason, "平台每日额度触顶");
  const timeline = await query({ view: "details", subjectId, mode: "cloud", origin: "server", operationId: failure.operation_id });
  assert.equal(timeline.items.length, 3);
  assert.equal(timeline.items.find((item) => item.attemptId === unrelatedFailure.attempt_id).recoveredAt, null);
  assert(timeline.items.filter((item) => item.attemptId !== unrelatedFailure.attempt_id).every((item) => item.recoveredAt === at(-1000)));
  assert.equal((await pool.query(`
    SELECT count(*)::int AS count FROM audit_events
     WHERE action = 'ai_diagnostics.details.read' AND actor_id = $1 AND resource_id = $2
  `, [principal.subjectId, subjectId])).rows[0].count, 2);

  const visualization = await query({ view: "details", subjectId, mode: "visualization", origin: "server", operationId: "viz-partial" });
  assert.equal(visualization.items[0].code, "partial_generation_failed");
  assert.deepEqual(visualization.providerSteps.map(({ state, route }) => ({ state, route })), [{ state: "failed", route: "raster_route" }]);
  const rejectedDetails = await query({ view: "details", subjectId, traceId: rejectedTrace });
  assert.equal(rejectedDetails.items.length, 1);
  assert.equal(rejectedDetails.items[0].origin, "server");

  const extra = Array.from({ length: 51 }, () => {
    const id = randomUUID();
    return { ...failure, event_id: id, attempt_id: id, mode: "direct", code: "direct_limit", trace_id: null };
  });
  await repository.record(subjectId, "desktop", extra);
  const first = await query({ view: "details", mode: "direct", subjectId });
  const second = await query({ view: "details", mode: "direct", subjectId, cursor: first.next });
  assert.equal(first.items.length, 50);
  assert.equal(second.items.length, 1);
  assert(!first.items.some((item) => item.id === second.items[0].id));

  await repository.record(subjectId, "server", [{ ...failure, event_id: randomUUID(), attempt_id: randomUUID(), occurred_at: at(-31 * 86_400_000) }]);
  assert.equal(await repository.prune(), 1);
  const lifecycle = new PostgresAccountLifecycleRepository(pool);
  const operation = { subjectId, actorId: principal.subjectId, reason: "Delete test data", traceId: trace() };
  await lifecycle.beginDeletion(operation);
  await assert.rejects(repository.record(subjectId, "desktop", events), { code: "account_deletion_started" });
  await lifecycle.purgeLiteasyData(operation);
  assert.equal((await query({ view: "summary", subjectId })).attempts, 0);
}
