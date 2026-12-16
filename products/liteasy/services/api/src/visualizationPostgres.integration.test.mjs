import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { withPostgresTransaction } from "./postgres.mjs";
import { PostgresAccountLifecycleRepository } from "./accountLifecycleRepository.mjs";
import { createVisualizationTestPool, cleanupVisualizationTestSubject } from "./testSupport/visualizationTestPool.mjs";
import { validateVisualizationArtifact } from "./visualizationArtifactValidator.mjs";
import { canonicalVisualizationArtifact } from "./visualizationArtifactTestFixture.mjs";
import { PostgresVisualizationGenerationRepository } from "./visualizationGenerationRepository.mjs";
import { PostgresVisualizationRepository } from "./visualizationRepository.mjs";

const connectionString = process.env.LITEASY_TEST_DATABASE_URL;
const referenceTime = new Date("2026-08-10T04:00:00.000Z");

function reservation(idempotencyKey, routeId, suffix) {
  return {
    idempotencyKey,
    modality: "semantic_graph",
    routeId,
    traceId: `trace-reservation-${suffix}`
  };
}

async function auditCount(pool, action, resourceId) {
  const result = await pool.query(
    "SELECT count(*)::integer AS count FROM audit_events WHERE action = $1 AND resource_id = $2",
    [action, resourceId]
  );
  return result.rows[0].count;
}

async function cleanupMutableVisualizationState(pool, { adminId, routeId, subjectId }) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await cleanupVisualizationTestSubject(client, subjectId);
    await client.query("DELETE FROM visualization_provider_configs WHERE route_id = $1", [routeId]);
    await client.query(
      "DELETE FROM idempotency_records WHERE actor_id = ANY($1::text[])",
      [[adminId, subjectId]]
    );
    await client.query("COMMIT");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* preserve cleanup failure */ }
    throw error;
  } finally {
    client.release();
  }
}

async function insertPublicationDocument(pool, subjectId, suffix) {
  const documentId = `viz-publication-document-${suffix}`;
  const sourceHash = createHash("sha256").update(`visualization-source-${suffix}`).digest("hex");
  const fileName = `visualization-${suffix}.pdf`;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`
      INSERT INTO storage_objects(
        content_hash, byte_length, storage_key, media_type, checksum_verified_at, status
      ) VALUES ($1, 16, $2, 'application/pdf', now(), 'available')
    `, [sourceHash, `objects/visualization-${suffix}.pdf`]);
    await client.query(`
      UPDATE storage_objects
         SET security_scanned_at = now(), security_scanner = 'integration',
             security_scanner_version = '1', security_scan_hash = content_hash
       WHERE content_hash = $1
    `, [sourceHash]);
    await client.query(`
      INSERT INTO library_entries(
        document_id, scope_type, scope_id, entry_kind, file_name, normalized_name,
        title, metadata, logical_bytes, availability, created_by
      ) VALUES ($1, 'user', $2, 'pdf', $3, $3, 'Visualization integration paper',
        '{}', 16, 'available', $2)
    `, [documentId, subjectId, fileName]);
    await client.query(`
      INSERT INTO storage_object_references(document_id, content_hash) VALUES ($1, $2)
    `, [documentId, sourceHash]);
    await client.query("COMMIT");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* preserve fixture failure */ }
    throw error;
  } finally {
    client.release();
  }
  return {
    access: { allowed: true, scopeId: subjectId, scopeType: "user", sourceIdentityHash: sourceHash },
    document: { documentId, sourceIdentityHash: sourceHash },
    sourceHash
  };
}

async function cleanupPublicationDocument(pool, documentId, sourceHash) {
  await pool.query("DELETE FROM library_entries WHERE document_id = $1", [documentId]);
  await pool.query("DELETE FROM storage_objects WHERE content_hash = $1", [sourceHash]);
}

function publicationArtifact(suffix, modality = "semantic_graph") {
  const artifactId = `viz-publication-artifact-${suffix}`;
  const nodeId = `viz-publication-node-${suffix}`;
  const spec = modality === "circuit"
    ? {
        modality,
        payload: {
          components: [],
          currents: [],
          measurementPoints: [],
          networks: [],
          parameters: [],
          voltages: [],
          wires: []
        }
      }
    : canonicalVisualizationArtifact().spec;
  return {
    artifactId,
    body: canonicalVisualizationArtifact({ artifactId, modality, nodeId, spec }),
    contentHash: null,
    evidenceHash: createHash("sha256").update(`evidence-${suffix}`).digest("hex"),
    modality,
    nodeId,
    specHash: createHash("sha256").update(`spec-${suffix}`).digest("hex"),
    state: "ready"
  };
}

function publicationValidation(artifact) {
  const validation = validateVisualizationArtifact({ artifact, modality: artifact.modality, phase: "publication" });
  assert.equal(validation.outcome, "pass", "publication fixture satisfies the production artifact validator");
  return validation;
}

async function publicationSnapshot(pool, subjectId, reservationId) {
  return withPostgresTransaction(pool, async (client) => {
    const result = await client.query(`
      SELECT reservation.reservation_id, reservation.reserved_units, reservation.settled_units,
             reservation.state, artifact.reservation_id AS artifact_reservation_id,
             artifact.artifact_id, usage.event_type, usage.units_delta
        FROM visualization_quota_reservations reservation
        LEFT JOIN visualization_artifacts artifact
          ON artifact.subject_id = reservation.subject_id
         AND artifact.reservation_id = reservation.reservation_id
        LEFT JOIN visualization_usage_ledger usage
          ON usage.subject_id = reservation.subject_id
         AND usage.reservation_id = reservation.reservation_id
         AND usage.event_type = 'settled'
       WHERE reservation.subject_id = $1 AND reservation.reservation_id = $2
    `, [subjectId, reservationId]);
    return result.rows;
  }, { isolation: "REPEATABLE READ" });
}

async function failedPublicationSnapshot(pool, subjectId, reservationId) {
  const result = await pool.query(`
    SELECT reservation.state,
           count(artifact.artifact_id)::integer AS artifact_count,
           count(usage.event_id) FILTER (WHERE usage.event_type = 'settled')::integer AS settlement_count
      FROM visualization_quota_reservations reservation
      LEFT JOIN visualization_artifacts artifact
        ON artifact.subject_id = reservation.subject_id
       AND artifact.reservation_id = reservation.reservation_id
      LEFT JOIN visualization_usage_ledger usage
        ON usage.subject_id = reservation.subject_id
       AND usage.reservation_id = reservation.reservation_id
     WHERE reservation.subject_id = $1 AND reservation.reservation_id = $2
     GROUP BY reservation.state
  `, [subjectId, reservationId]);
  return result.rows[0];
}

async function expiryAccountingSnapshot(pool, subjectId, reservationId) {
  return withPostgresTransaction(pool, async (client) => {
    const reservationResult = await client.query(`
      SELECT state, settled_units
        FROM visualization_quota_reservations
       WHERE subject_id = $1 AND reservation_id = $2
    `, [subjectId, reservationId]);
    const ledgerResult = await client.query(`
      SELECT event_type, units_delta, reason_code
        FROM visualization_usage_ledger
       WHERE subject_id = $1 AND reservation_id = $2
       ORDER BY event_type
    `, [subjectId, reservationId]);
    return {
      ledger: ledgerResult.rows.map((row) => ({
        eventType: row.event_type,
        reasonCode: row.reason_code,
        unitsDelta: Number(row.units_delta)
      })),
      reservation: reservationResult.rows[0]
    };
  }, { isolation: "REPEATABLE READ" });
}

function providerCost(invocationId, providerRequestId, routeId, providerId, suffix) {
  return {
    amount: 0.02,
    currency: "USD",
    invocationId,
    metadata: { traceId: `trace-provider-cost-${suffix}` },
    providerId,
    providerRequestId,
    reasonCode: "provider_succeeded",
    routeId,
    units: 1
  };
}

async function insertWindowFixtures(pool, subjectId, suffix) {
  const fixtures = [
    ["day-before", 7, "2026-08-09T15:59:59.000Z"],
    ["day-after-positive", 2, "2026-08-09T16:00:01.000Z"],
    ["day-after-negative", -1, "2026-08-09T16:00:02.000Z"],
    ["month-before", 11, "2026-07-31T15:59:59.000Z"],
    ["month-after", 3, "2026-07-31T16:00:01.000Z"]
  ];
  for (const [name, unitsDelta, createdAt] of fixtures) {
    await pool.query(`
      INSERT INTO visualization_usage_ledger(
        event_id, subject_id, idempotency_key, event_type, units_delta, trace_id, created_at
      ) VALUES ($1,$2,$3,'adjustment',$4,$5,$6)
    `, [
      `vusage-window-${name}-${suffix}`,
      subjectId,
      `window-${name}-${suffix}`,
      unitsDelta,
      `trace-window-${suffix}`,
      new Date(createdAt)
    ]);
  }
}

async function waitForContendedAdvisoryLock(pool, lock) {
  for (let poll = 0; poll < 5000; poll += 1) {
    const result = await pool.query(`
      SELECT count(*)::integer AS waiting
        FROM pg_locks
       WHERE locktype = 'advisory' AND granted = false
         AND classid = $1 AND objid = $2 AND objsubid = $3
    `, [lock.classid, lock.objid, lock.objsubid]);
    if (result.rows[0].waiting === 2) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("visualization_advisory_lock_contention_not_observed");
}

async function reserveUnderProvenContention(pool, repository, subjectId, routeId, suffix) {
  const coordinator = await pool.connect();
  let locked = false;
  let requests = [];
  try {
    await coordinator.query("BEGIN");
    await coordinator.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`visualization-reserve:${subjectId}`]);
    locked = true;
    const lock = (await coordinator.query(`
      SELECT classid, objid, objsubid
        FROM pg_locks
       WHERE locktype = 'advisory' AND granted = true AND pid = pg_backend_pid()
    `)).rows[0];
    assert.ok(lock, "coordinator holds the subject advisory lock");
    requests = [
      repository.reserve(subjectId, reservation(`reserve-a-${suffix}`, routeId, suffix)),
      repository.reserve(subjectId, reservation(`reserve-b-${suffix}`, routeId, suffix))
    ];
    await waitForContendedAdvisoryLock(pool, lock);
    await coordinator.query("COMMIT");
    locked = false;
    return await Promise.allSettled(requests);
  } finally {
    if (locked) await coordinator.query("ROLLBACK");
    coordinator.release();
    if (locked && requests.length > 0) await Promise.allSettled(requests);
  }
}

async function verifyGovernanceTransactions(pool) {
  const suffix = randomUUID();
  const adminId = `viz-governance-admin-${suffix}`;
  const subjectId = `viz-governance-subject-${suffix}`;
  const routeId = `viz-governance-route-${suffix}`;
  let currentTime = referenceTime;
  const repository = new PostgresVisualizationRepository(pool, { now: () => currentTime });
  const routeInput = {
    expectedRevision: 0,
    idempotencyKey: `provider-save-${suffix}`,
    reason: "Approved PostgreSQL integration route",
    route: {
      circuitFailures: 0,
      circuitOpenUntil: null,
      circuitState: "closed",
      dataClasses: ["paper"],
      enabled: true,
      endpoint: "https://visual.integration.example/v1",
      maxConcurrency: 1,
      modalities: ["semantic_graph"],
      model: "integration-visual-model",
      operations: ["structured_generation"],
      priority: 10,
      providerId: `viz-governance-provider-${suffix}`,
      region: "cn-east",
      revision: 1,
      routeId,
      secretRef: `viz-secret:integration-${suffix}`,
      timeoutMs: 30000
    },
    traceId: `trace-provider-${suffix}`,
    updatedBy: adminId
  };

  try {
    const entitlement = await repository.setEntitlement(subjectId, {
      allowed: true,
      allowedModalities: ["semantic_graph"],
      expectedRevision: 0,
      explicitRequestsAllowed: true,
      grantedBy: adminId,
      idempotencyKey: `entitlement-${suffix}`,
      reason: "Approved PostgreSQL integration entitlement",
      traceId: `trace-entitlement-${suffix}`
    });
    assert.deepEqual(entitlement.entitlement, {
      allowed: true,
      allowedModalities: ["semantic_graph"],
      explicitRequestsAllowed: true,
      revision: 1
    });

    const policy = await repository.setQuotaPolicy(subjectId, {
      dailyUnits: 2,
      expectedRevision: 0,
      idempotencyKey: `quota-policy-${suffix}`,
      maxConcurrency: 1,
      monthlyUnits: 4,
      reason: "Approved PostgreSQL integration quota",
      timezone: "Asia/Shanghai",
      traceId: `trace-quota-${suffix}`,
      updatedBy: adminId
    });
    assert.equal(policy.policy.revision, 1);
    assert.equal(policy.policy.timezone, "Asia/Shanghai");

    const savedRoute = await repository.saveProviderRoute(routeInput);
    assert.equal(savedRoute.route.revision, 1);
    assert.deepEqual(savedRoute.costPolicies.map((costPolicy) => ({
      dataClass: costPolicy.dataClass,
      modality: costPolicy.modality,
      operation: costPolicy.operation,
      providerId: costPolicy.providerId,
      revision: costPolicy.revision,
      unitCost: costPolicy.unitCost
    })), [{
      dataClass: "paper",
      modality: "semantic_graph",
      operation: "structured_generation",
      providerId: routeInput.route.providerId,
      revision: 1,
      unitCost: 1
    }]);
    assert.deepEqual(await repository.saveProviderRoute(routeInput), savedRoute);

    const quotaAuditBeforeConflict = await auditCount(pool, "visualization_quota_updated", subjectId);
    await assert.rejects(() => repository.setQuotaPolicy(subjectId, {
      ...policy.policy,
      dailyUnits: 2,
      expectedRevision: 0,
      idempotencyKey: `quota-policy-stale-${suffix}`,
      maxConcurrency: 1,
      monthlyUnits: 4,
      reason: "Rejected stale PostgreSQL integration quota",
      timezone: "Asia/Shanghai",
      traceId: `trace-quota-stale-${suffix}`,
      updatedBy: adminId
    }), /visualization_quota_revision_conflict/);
    assert.equal(await auditCount(pool, "visualization_quota_updated", subjectId), quotaAuditBeforeConflict);

    const results = await reserveUnderProvenContention(pool, repository, subjectId, routeId, suffix);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(results.filter((result) => result.status === "rejected").length, 1);
    assert.match(results.find((result) => result.status === "rejected").reason.message, /visualization_concurrency_exceeded/);

    const successfulReservation = results.find((result) => result.status === "fulfilled").value.reservation;
    await repository.rollback(subjectId, {
      reasonCode: "integration_concurrency_release",
      reservationId: successfulReservation.reservationId,
      traceId: `trace-rollback-${suffix}`
    });
    const pinned = await repository.reserve(subjectId, reservation(`reserve-pinned-${suffix}`, routeId, suffix));
    assert.equal(pinned.reservation.routeId, routeId);
    assert.equal(pinned.reservation.routeRevision, 1);
    assert.equal(pinned.reservation.policyRevision, 1);
    assert.equal(pinned.reservation.costTableRevision, 1);
    await repository.rollback(subjectId, {
      reasonCode: "integration_window_release",
      reservationId: pinned.reservation.reservationId,
      traceId: `trace-window-rollback-${suffix}`
    });

    const expiring = await repository.reserve(subjectId, {
      ...reservation(`reserve-expiring-${suffix}`, routeId, suffix),
      ttlMs: 1000
    });
    currentTime = new Date(referenceTime.getTime() + 1000);
    const capabilityAfterExpiry = await repository.capability(subjectId);
    assert.equal(capabilityAfterExpiry.quota.dailyUsedUnits, 0);
    assert.equal(capabilityAfterExpiry.quota.monthlyUsedUnits, 0);
    const afterExpiry = await repository.reserve(
      subjectId,
      reservation(`reserve-after-expiry-${suffix}`, routeId, suffix)
    );
    const expirySnapshot = await expiryAccountingSnapshot(
      pool,
      subjectId,
      expiring.reservation.reservationId
    );
    assert.deepEqual(expirySnapshot.reservation, { settled_units: 0, state: "expired" });
    assert.deepEqual(expirySnapshot.ledger, [
      { eventType: "expired", reasonCode: "reservation_expired", unitsDelta: -1 },
      { eventType: "reserved", reasonCode: null, unitsDelta: 1 }
    ]);
    assert.equal(
      expirySnapshot.ledger.reduce((total, event) => total + event.unitsDelta, 0),
      0,
      "expiry transition refunds all reserved units in the committed transaction"
    );
    await repository.rollback(subjectId, {
      reasonCode: "integration_expiry_replacement_release",
      reservationId: afterExpiry.reservation.reservationId,
      traceId: `trace-expiry-replacement-rollback-${suffix}`
    });

    await insertWindowFixtures(pool, subjectId, suffix);
    const capability = await repository.capability(subjectId);
    assert.equal(capability.quota.dailyUsedUnits, 1);
    assert.equal(capability.quota.monthlyUsedUnits, 11);
  } finally {
    await cleanupMutableVisualizationState(pool, { adminId, routeId, subjectId });
  }
}

async function verifyPublicationAndProviderAccountingTransactions(pool) {
  const suffix = randomUUID();
  const adminId = `viz-accounting-admin-${suffix}`;
  const subjectId = `viz-accounting-subject-${suffix}`;
  const routeId = `viz-accounting-route-${suffix}`;
  const providerId = `viz-accounting-provider-${suffix}`;
  const repository = new PostgresVisualizationRepository(pool);
  const routeInput = {
    expectedRevision: 0,
    idempotencyKey: `accounting-provider-save-${suffix}`,
    reason: "Approved PostgreSQL accounting route",
    route: {
      circuitFailures: 0,
      circuitOpenUntil: null,
      circuitState: "closed",
      dataClasses: ["paper"],
      enabled: true,
      endpoint: "https://visual.integration.example/v1",
      maxConcurrency: 1,
      modalities: ["semantic_graph"],
      model: "integration-accounting-model",
      operations: ["structured_generation", "image_generation"],
      priority: 10,
      providerId,
      region: "cn-east",
      revision: 1,
      routeId,
      secretRef: `viz-secret:accounting-${suffix}`,
      timeoutMs: 30000
    },
    traceId: `trace-accounting-provider-${suffix}`,
    updatedBy: adminId
  };
  let documentFixture;
  let secondaryDocumentFixture;

  function publishInput(reserved, artifact, access = documentFixture.access, document = documentFixture.document) {
    return {
      access,
      artifact,
      document,
      reservationId: reserved.reservationId,
      routeId: reserved.routeId,
      routeRevision: reserved.routeRevision,
      traceId: `trace-publication-${suffix}`,
      validation: publicationValidation(artifact)
    };
  }

  async function reserveFor(label) {
    return (await repository.reserve(subjectId, reservation(`accounting-${label}-${suffix}`, routeId, suffix))).reservation;
  }

  async function assertRejectedPublication(label, configure) {
    const reserved = await reserveFor(label);
    const artifact = publicationArtifact(`${suffix}-${label}`);
    const input = publishInput(reserved, artifact);
    await configure({ artifact, input, reserved });
    await assert.rejects(() => repository.publish(subjectId, input));
    const snapshot = await failedPublicationSnapshot(pool, subjectId, reserved.reservationId);
    assert.equal(snapshot.state, "reserved", `${label} rejection does not settle the reservation`);
    assert.equal(snapshot.artifact_count, 0, `${label} rejection does not publish an artifact`);
    assert.equal(snapshot.settlement_count, 0, `${label} rejection does not append a settlement`);
    await repository.rollback(subjectId, {
      reasonCode: `publication_${label}_rejected`,
      reservationId: reserved.reservationId,
      traceId: `trace-publication-${label}-${suffix}`
    });
  }

  try {
    await repository.setEntitlement(subjectId, {
      allowed: true,
      allowedModalities: ["semantic_graph"],
      expectedRevision: 0,
      explicitRequestsAllowed: true,
      grantedBy: adminId,
      idempotencyKey: `accounting-entitlement-${suffix}`,
      reason: "Approved PostgreSQL accounting entitlement",
      traceId: `trace-accounting-entitlement-${suffix}`
    });
    await repository.setQuotaPolicy(subjectId, {
      dailyUnits: 20,
      expectedRevision: 0,
      idempotencyKey: `accounting-quota-${suffix}`,
      maxConcurrency: 1,
      monthlyUnits: 20,
      reason: "Approved PostgreSQL accounting quota",
      timezone: "Asia/Shanghai",
      traceId: `trace-accounting-quota-${suffix}`,
      updatedBy: adminId
    });
    await repository.saveProviderRoute(routeInput);
    documentFixture = await insertPublicationDocument(pool, subjectId, suffix);
    secondaryDocumentFixture = await insertPublicationDocument(pool, subjectId, `${suffix}-secondary`);

    const settledReservation = await reserveFor("settlement");
    const settledArtifact = publicationArtifact(`${suffix}-settlement`);
    const published = await repository.publish(subjectId, publishInput(settledReservation, settledArtifact));
    assert.equal(published.replayed, false);
    const settlementSnapshot = await publicationSnapshot(pool, subjectId, settledReservation.reservationId);
    assert.equal(settlementSnapshot.length, 1);
    const [settlement] = settlementSnapshot;
    assert.equal(settlement.state, "settled");
    assert.equal(Number(settlement.settled_units), Number(settlement.reserved_units));
    assert.equal(settlement.artifact_reservation_id, settlement.reservation_id);
    assert.equal(settlement.event_type, "settled");
    assert.equal(Number(settlement.units_delta), 0);

    const replayedPublication = await repository.publish(subjectId, publishInput(settledReservation, settledArtifact));
    assert.equal(replayedPublication.replayed, true);
    assert.equal(replayedPublication.artifact.artifactId, published.artifact.artifactId);
    const publicationLedgerRows = await pool.query(`
      SELECT count(*)::integer AS count FROM visualization_usage_ledger
       WHERE subject_id = $1 AND reservation_id = $2 AND event_type = 'settled'
    `, [subjectId, settledReservation.reservationId]);
    assert.equal(publicationLedgerRows.rows[0].count, 1);

    const localRequestId = `local-request-${suffix}`;
    const localHash = "c".repeat(64);
    const localSourceHash = createHash("sha256").update(JSON.stringify({
      documentHash: localHash, kind: "user_supplied", subjectId
    })).digest("hex");
    const generation = new PostgresVisualizationGenerationRepository(pool);
    const submittedSource = { kind: "local_pdf", documentHash: localHash, evidence: [{ quote: "Synthetic local evidence" }] };
    const localRequest = {
      artifactId: `local-thin-reading-${suffix}`, artifactRevision: 1, intentHash: "e".repeat(64),
      nodeId: `local-node-${suffix}`, requestId: localRequestId, requestedArtifactCount: 1, submittedSource,
      traceId: `trace-local-request-${suffix}`
    };
    await generation.create(subjectId, localRequest);
    assert.deepEqual((await generation.claimNext(`local-worker-${suffix}`)).submittedSource, submittedSource);
    const localReservation = (await repository.reserve(subjectId, reservation(`${localRequestId}:artifact:0`, routeId, suffix))).reservation;
    const localArtifact = publicationArtifact(`${suffix}-local`);
    const localInput = {
      ...publishInput(localReservation, localArtifact),
      access: undefined,
      document: undefined,
      generationRequestId: localRequestId,
      documents: [{
        documentId: `local:${localSourceHash}`, isPrimary: true, kind: "user_supplied", sourceIdentityHash: localSourceHash,
        access: { allowed: true, scopeType: "user", scopeId: subjectId, sourceIdentityHash: localSourceHash }
      }]
    };
    const localPublication = await repository.publish(subjectId, localInput);
    assert.equal(localPublication.reservation.state, "settled");
    assert.equal((await repository.publish(subjectId, localInput)).replayed, true);
    await generation.markSucceeded(subjectId, localRequestId, [localArtifact.artifactId]);
    assert.equal((await pool.query(
      "SELECT submitted_source FROM visualization_generation_requests WHERE subject_id = $1 AND request_id = $2",
      [subjectId, localRequestId]
    )).rows[0].submitted_source, null);

    const multiSourceReservation = await reserveFor("multi-source");
    const multiSourceArtifact = publicationArtifact(`${suffix}-multi-source`);
    await repository.publish(subjectId, {
      ...publishInput(multiSourceReservation, multiSourceArtifact),
      access: undefined,
      document: undefined,
      documents: [
        {
          ...documentFixture.document,
          access: documentFixture.access,
          isPrimary: true
        },
        {
          ...secondaryDocumentFixture.document,
          access: secondaryDocumentFixture.access,
          isPrimary: false
        }
      ]
    });
    const multiSourceRows = await pool.query(`
      SELECT document_id, is_primary
        FROM visualization_artifact_sources
       WHERE subject_id = $1 AND artifact_id = $2
       ORDER BY document_id
    `, [subjectId, multiSourceArtifact.artifactId]);
    assert.deepEqual(multiSourceRows.rows, [
      { document_id: secondaryDocumentFixture.document.documentId, is_primary: false },
      { document_id: documentFixture.document.documentId, is_primary: true }
    ].sort((left, right) => left.document_id.localeCompare(right.document_id)));

    const groupSchema = await pool.query(`
      SELECT column_name, is_nullable
        FROM information_schema.columns
       WHERE table_schema = current_schema()
         AND table_name = 'visualization_quota_reservations'
         AND column_name = 'reservation_group_id'
    `);
    assert.deepEqual(groupSchema.rows, [{ column_name: "reservation_group_id", is_nullable: "NO" }]);
    const groupForeignKey = await pool.query(`
      SELECT pg_get_constraintdef(oid) AS definition
        FROM pg_constraint
       WHERE conname = 'visualization_reservation_group_fk'
         AND conrelid = 'visualization_quota_reservations'::regclass
    `);
    assert.match(groupForeignKey.rows[0]?.definition ?? "", /FOREIGN KEY \(reservation_group_id\).*visualization_quota_reservations\(reservation_id\)/);

    const groupRoot = (await repository.reserve(subjectId, {
      ...reservation(`accounting-group-structured-${suffix}`, routeId, suffix),
      operation: "structured_generation",
      reservationId: `vizres-group-root-${suffix}`
    })).reservation;
    const groupImage = (await repository.reserve(subjectId, {
      ...reservation(`accounting-group-image-${suffix}`, routeId, suffix),
      operation: "image_generation",
      reservationGroupId: groupRoot.reservationId,
      reservationId: `vizres-group-image-${suffix}`
    })).reservation;
    assert.equal(groupRoot.reservationGroupId, groupRoot.reservationId);
    assert.equal(groupImage.reservationGroupId, groupRoot.reservationId);
    await assert.rejects(() => repository.reserve(subjectId, {
      ...reservation(`accounting-group-independent-${suffix}`, routeId, suffix),
      operation: "structured_generation"
    }), /visualization_concurrency_exceeded/);

    const groupedArtifact = publicationArtifact(`${suffix}-reservation-group`);
    const groupedPublication = await repository.publish(subjectId, {
      ...publishInput(groupImage, groupedArtifact),
      auxiliaryReservationIds: [groupRoot.reservationId]
    });
    assert.deepEqual(groupedPublication.reservations.map((item) => ({
      reservationGroupId: item.reservationGroupId,
      reservationId: item.reservationId,
      state: item.state
    })), [
      { reservationGroupId: groupRoot.reservationId, reservationId: groupImage.reservationId, state: "settled" },
      { reservationGroupId: groupRoot.reservationId, reservationId: groupRoot.reservationId, state: "settled" }
    ]);
    const groupedRows = await pool.query(`
      SELECT reservation.reservation_id, reservation.reservation_group_id, reservation.state,
             count(DISTINCT usage.event_id) FILTER (WHERE usage.event_type = 'settled')::integer AS settlement_count,
             count(DISTINCT artifact.artifact_id)::integer AS artifact_count
        FROM visualization_quota_reservations reservation
        LEFT JOIN visualization_usage_ledger usage
          ON usage.subject_id = reservation.subject_id
         AND usage.reservation_id = reservation.reservation_id
        LEFT JOIN visualization_artifacts artifact
          ON artifact.subject_id = reservation.subject_id
         AND artifact.reservation_id = reservation.reservation_id
       WHERE reservation.subject_id = $1
         AND reservation.reservation_id = ANY($2::text[])
       GROUP BY reservation.reservation_id, reservation.reservation_group_id, reservation.state
       ORDER BY reservation.reservation_id
    `, [subjectId, [groupRoot.reservationId, groupImage.reservationId]]);
    assert.deepEqual(groupedRows.rows, [
      {
        artifact_count: 1,
        reservation_group_id: groupRoot.reservationId,
        reservation_id: groupImage.reservationId,
        settlement_count: 1,
        state: "settled"
      },
      {
        artifact_count: 0,
        reservation_group_id: groupRoot.reservationId,
        reservation_id: groupRoot.reservationId,
        settlement_count: 1,
        state: "settled"
      }
    ].sort((left, right) => left.reservation_id.localeCompare(right.reservation_id)));

    await assertRejectedPublication("modality", async ({ artifact, input }) => {
      Object.assign(artifact, publicationArtifact(`${suffix}-modality-invalid`, "circuit"), {
        artifactId: artifact.artifactId,
        nodeId: artifact.nodeId
      });
      artifact.body.artifactId = artifact.artifactId;
      artifact.body.nodeId = artifact.nodeId;
      input.validation = publicationValidation(artifact);
    });
    await assertRejectedPublication("expired", async ({ reserved }) => {
      await pool.query("UPDATE visualization_quota_reservations SET expires_at = now() - interval '1 second' WHERE reservation_id = $1", [reserved.reservationId]);
    });
    await assertRejectedPublication("revoked", async () => {
      await pool.query("UPDATE visualization_entitlements SET allowed = false WHERE subject_id = $1", [subjectId]);
    });
    await pool.query("UPDATE visualization_entitlements SET allowed = true WHERE subject_id = $1", [subjectId]);
    await assertRejectedPublication("source", async ({ input }) => {
      input.access = { ...input.access, sourceIdentityHash: "f".repeat(64) };
    });

    const succeededReservation = await reserveFor("provider-succeeded");
    const succeededInvocationId = `viz-invocation-succeeded-${suffix}`;
    const succeededProviderRequestId = `viz-provider-request-succeeded-${suffix}`;
    await repository.startProviderInvocation({
      dataClass: "paper",
      idempotencyKey: `provider-invocation-succeeded-${suffix}`,
      invocationId: succeededInvocationId,
      modality: "semantic_graph",
      operation: "structured_generation",
      reservationId: succeededReservation.reservationId,
      routeId,
      routeRevision: 1,
      subjectId
    });
    const succeededCost = providerCost(succeededInvocationId, succeededProviderRequestId, routeId, providerId, suffix);
    const completion = {
      cost: succeededCost,
      invocationId: succeededInvocationId,
      providerRequestId: succeededProviderRequestId,
      providerUnits: 1,
      responseHash: createHash("sha256").update(`provider-response-${suffix}`).digest("hex"),
      state: "succeeded"
    };
    const concurrentFinalizations = await Promise.all([
      repository.finalizeProviderInvocation(completion),
      repository.finalizeProviderInvocation(completion)
    ]);
    assert.equal(concurrentFinalizations.filter((row) => row.state === "succeeded").length, 2);
    const succeededAccounting = await pool.query(`
      SELECT invocation.state,
             count(cost.cost_event_id)::integer AS provider_cost_rows
        FROM visualization_provider_invocations invocation
        LEFT JOIN visualization_provider_cost_ledger cost USING(invocation_id)
       WHERE invocation.invocation_id = $1
       GROUP BY invocation.state
    `, [succeededInvocationId]);
    assert.deepEqual(succeededAccounting.rows[0], { state: "succeeded", provider_cost_rows: 1 });
    await repository.finalizeProviderInvocation(completion);
    const replayCostRows = await pool.query(
      "SELECT count(*)::integer AS count FROM visualization_provider_cost_ledger WHERE invocation_id = $1",
      [succeededInvocationId]
    );
    assert.equal(replayCostRows.rows[0].count, 1);
    await repository.rollback(subjectId, {
      reasonCode: "provider_succeeded_test_release",
      reservationId: succeededReservation.reservationId,
      traceId: `trace-provider-succeeded-release-${suffix}`
    });

    const collisionReservation = await reserveFor("provider-collision");
    const collisionInvocationId = `viz-invocation-collision-${suffix}`;
    await repository.startProviderInvocation({
      dataClass: "paper",
      idempotencyKey: `provider-invocation-collision-${suffix}`,
      invocationId: collisionInvocationId,
      modality: "semantic_graph",
      operation: "structured_generation",
      reservationId: collisionReservation.reservationId,
      routeId,
      routeRevision: 1,
      subjectId
    });
    await assert.rejects(() => repository.finalizeProviderInvocation({
      cost: providerCost(collisionInvocationId, succeededProviderRequestId, routeId, providerId, `${suffix}-collision`),
      invocationId: collisionInvocationId,
      providerRequestId: succeededProviderRequestId,
      providerUnits: 1,
      responseHash: createHash("sha256").update(`provider-collision-${suffix}`).digest("hex"),
      state: "succeeded"
    }), /visualization_provider_request_id_conflict|duplicate key/);
    const collisionAccounting = await pool.query(`
      SELECT invocation.state,
             count(cost.cost_event_id)::integer AS provider_cost_rows
        FROM visualization_provider_invocations invocation
        LEFT JOIN visualization_provider_cost_ledger cost USING(invocation_id)
       WHERE invocation.invocation_id = $1
       GROUP BY invocation.state
    `, [collisionInvocationId]);
    assert.deepEqual(collisionAccounting.rows[0], { state: "started", provider_cost_rows: 0 });
    await repository.rollback(subjectId, {
      reasonCode: "provider_collision_test_release",
      reservationId: collisionReservation.reservationId,
      traceId: `trace-provider-collision-release-${suffix}`
    });

    const cancelledReservation = await reserveFor("provider-cancelled");
    const cancelledInvocationId = `viz-invocation-cancelled-${suffix}`;
    const cancelledProviderRequestId = `viz-provider-request-cancelled-${suffix}`;
    await repository.startProviderInvocation({
      dataClass: "paper",
      idempotencyKey: `provider-invocation-cancelled-${suffix}`,
      invocationId: cancelledInvocationId,
      modality: "semantic_graph",
      operation: "structured_generation",
      reservationId: cancelledReservation.reservationId,
      routeId,
      routeRevision: 1,
      subjectId
    });
    await repository.finalizeProviderInvocation({
      cost: {
        ...providerCost(cancelledInvocationId, cancelledProviderRequestId, routeId, providerId, `${suffix}-cancelled`),
        reasonCode: "provider_cancelled"
      },
      errorCode: "visualization_request_aborted",
      invocationId: cancelledInvocationId,
      providerRequestId: cancelledProviderRequestId,
      providerUnits: 1,
      state: "cancelled"
    });
    await repository.rollback(subjectId, {
      reasonCode: "visualization_request_aborted",
      reservationId: cancelledReservation.reservationId,
      traceId: `trace-provider-cancelled-${suffix}`
    });
    const cancelledAccounting = await pool.query(`
      SELECT invocation.state,
             count(DISTINCT cost.cost_event_id)::integer AS provider_cost_rows,
             count(DISTINCT usage.event_id) FILTER (WHERE usage.event_type = 'settled')::integer AS user_settlement_rows,
             count(DISTINCT usage.event_id) FILTER (WHERE usage.event_type = 'rollback')::integer AS user_rollback_rows
        FROM visualization_provider_invocations invocation
        LEFT JOIN visualization_provider_cost_ledger cost USING(invocation_id)
        LEFT JOIN visualization_usage_ledger usage
          ON usage.reservation_id = invocation.reservation_id
       WHERE invocation.invocation_id = $1
       GROUP BY invocation.state
    `, [cancelledInvocationId]);
    assert.deepEqual(cancelledAccounting.rows[0], {
      state: "cancelled",
      provider_cost_rows: 1,
      user_settlement_rows: 0,
      user_rollback_rows: 1
    });

    const staleGroupRoot = (await repository.reserve(subjectId, {
      ...reservation(`accounting-stale-group-structured-${suffix}`, routeId, suffix),
      operation: "structured_generation",
      reservationId: `vizres-stale-group-root-${suffix}`
    })).reservation;
    const staleGroupImage = (await repository.reserve(subjectId, {
      ...reservation(`accounting-stale-group-image-${suffix}`, routeId, suffix),
      operation: "image_generation",
      reservationGroupId: staleGroupRoot.reservationId,
      reservationId: `vizres-stale-group-image-${suffix}`
    })).reservation;
    await pool.query("UPDATE visualization_provider_configs SET revision = revision + 1 WHERE route_id = $1", [routeId]);
    const staleGroupedArtifact = publicationArtifact(`${suffix}-stale-reservation-group`);
    await assert.rejects(() => repository.publish(subjectId, {
      ...publishInput(staleGroupImage, staleGroupedArtifact),
      auxiliaryReservationIds: [staleGroupRoot.reservationId]
    }), /visualization_route_revision_changed/);
    for (const reservationRow of [staleGroupRoot, staleGroupImage]) {
      const snapshot = await failedPublicationSnapshot(pool, subjectId, reservationRow.reservationId);
      assert.deepEqual(snapshot, { artifact_count: 0, settlement_count: 0, state: "reserved" });
      await repository.rollback(subjectId, {
        reasonCode: "integration_stale_group_release",
        reservationId: reservationRow.reservationId,
        traceId: `trace-stale-group-rollback-${suffix}`
      });
    }

    const deletionRequest = {
      artifactId: multiSourceArtifact.artifactId,
      artifactRevision: 1,
      intentHash: createHash("sha256").update(`delete-intent-${suffix}`).digest("hex"),
      nodeId: multiSourceArtifact.nodeId,
      requestId: `viz-generation-delete-${suffix}`,
      requestedArtifactCount: 1,
      traceId: `trace-generation-delete-${suffix}`
    };
    await new PostgresVisualizationGenerationRepository(pool).create(subjectId, deletionRequest);
    const lifecycle = new PostgresAccountLifecycleRepository(pool);
    await lifecycle.beginDeletion({
      actorId: adminId,
      reason: "Approved visualization PostgreSQL integration deletion",
      subjectId
    });
    const purge = await lifecycle.purgeLiteasyData({
      actorId: adminId,
      reason: "Approved visualization PostgreSQL integration deletion",
      subjectId,
      traceId: `trace-visualization-delete-${suffix}`
    });
    assert.equal(purge.result.deletedVisualizationGenerationRequests, 2);
    assert.equal(purge.result.deletedVisualizationArtifactSources, 5);
    assert.equal((await pool.query(
      "SELECT count(*)::integer AS count FROM visualization_generation_requests WHERE subject_id = $1",
      [subjectId]
    )).rows[0].count, 0);
    assert.equal((await pool.query(
      "SELECT count(*)::integer AS count FROM visualization_artifact_sources WHERE subject_id = $1",
      [subjectId]
    )).rows[0].count, 0);
  } finally {
    if (documentFixture) {
      await cleanupPublicationDocument(pool, documentFixture.document.documentId, documentFixture.sourceHash);
    }
    if (secondaryDocumentFixture) {
      await cleanupPublicationDocument(
        pool,
        secondaryDocumentFixture.document.documentId,
        secondaryDocumentFixture.sourceHash
      );
    }
    await pool.query("DELETE FROM account_deletion_jobs WHERE subject_id = $1", [subjectId]);
    await cleanupMutableVisualizationState(pool, { adminId, routeId, subjectId });
  }
}

async function verifyGenerationRequestTransactions(pool) {
  const suffix = randomUUID();
  const subjectId = `viz-generation-subject-${suffix}`;
  const request = {
    artifactId: `viz-generation-artifact-${suffix}`,
    artifactRevision: 2,
    intentHash: createHash("sha256").update(`intent-${suffix}`).digest("hex"),
    nodeId: `viz-generation-node-${suffix}`,
    requestId: `viz-generation-request-${suffix}`,
    requestedArtifactCount: 1,
    traceId: `trace-generation-${suffix}`
  };
  let currentTime = new Date("2026-08-10T04:00:00.000Z");
  const repository = new PostgresVisualizationGenerationRepository(pool, { now: () => currentTime });
  const otherSubjectId = `${subjectId}-other`;
  try {
    const created = await repository.create(subjectId, request);
    assert.equal(created.status, "queued");
    assert.deepEqual(await repository.create(subjectId, request), created);
    await assert.rejects(
      () => repository.create(subjectId, { ...request, nodeId: `${request.nodeId}-other` }),
      /visualization_request_id_reused/
    );
    await assert.rejects(
      () => repository.get(otherSubjectId, request.requestId),
      /visualization_request_not_found/
    );

    const claimed = await repository.claimNext(`viz-generation-worker-${suffix}`);
    assert.equal(claimed.requestId, request.requestId);
    assert.equal(claimed.state, "running");
    assert.equal(claimed.attempts, 1);

    const cancelKey = `viz-generation-cancel-${suffix}`;
    assert.equal((await repository.requestCancel(subjectId, request.requestId, cancelKey)).status, "cancel_requested");
    await assert.rejects(
      () => repository.markSucceeded(subjectId, request.requestId, [`viz-result-${suffix}`]),
      /visualization_request_cancelled/
    );
    const cancelled = await repository.markTerminal(subjectId, request.requestId, "cancelled", "cancelled");
    assert.equal(cancelled.status, "cancelled");
    assert.deepEqual(await repository.requestCancel(subjectId, request.requestId, cancelKey), cancelled);

    const replayRequest = { ...request, requestId: `${request.requestId}-replay` };
    const [firstReplay, secondReplay] = await Promise.all([
      repository.create(subjectId, replayRequest),
      repository.create(subjectId, replayRequest)
    ]);
    assert.deepEqual(firstReplay, secondReplay);
    assert.equal(firstReplay.status, "queued");
    await repository.markTerminal(subjectId, replayRequest.requestId, "omitted", "modality_unavailable");

    const isolatedRequest = {
      ...request,
      nodeId: `${request.nodeId}-isolated`,
      requestId: `${request.requestId}-isolated`
    };
    const isolated = await repository.create(otherSubjectId, isolatedRequest);
    assert.equal(isolated.status, "queued");
    await assert.rejects(
      () => repository.get(subjectId, isolatedRequest.requestId),
      /visualization_request_not_found/
    );
    await repository.markTerminal(otherSubjectId, isolatedRequest.requestId, "failed", "internal_failure");

    const lockedRequest = { ...request, requestId: `${request.requestId}-skip-a` };
    const skippableRequest = { ...request, requestId: `${request.requestId}-skip-b` };
    await repository.create(subjectId, lockedRequest);
    await repository.create(subjectId, skippableRequest);
    const lockClient = await pool.connect();
    try {
      await lockClient.query("BEGIN");
      await lockClient.query(`
        SELECT 1 FROM visualization_generation_requests
         WHERE subject_id = $1 AND request_id = $2
         FOR UPDATE
      `, [subjectId, lockedRequest.requestId]);
      const skippedClaim = await repository.claimNext(`viz-generation-skip-worker-${suffix}`);
      assert.equal(skippedClaim.requestId, skippableRequest.requestId);
      await lockClient.query("COMMIT");
    } catch (error) {
      try { await lockClient.query("ROLLBACK"); } catch { /* preserve assertion failure */ }
      throw error;
    } finally {
      lockClient.release();
    }
    const lockedClaim = await repository.claimNext(`viz-generation-lock-worker-${suffix}`);
    assert.equal(lockedClaim.requestId, lockedRequest.requestId);
    assert.equal(await repository.claimNext(`viz-generation-empty-worker-${suffix}`), null);
    await repository.markTerminal(subjectId, lockedRequest.requestId, "failed", "internal_failure");
    await repository.markTerminal(subjectId, skippableRequest.requestId, "failed", "internal_failure");

    const raceRequest = { ...request, requestId: `${request.requestId}-race` };
    await repository.create(subjectId, raceRequest);
    assert.equal((await repository.claimNext(`viz-generation-race-worker-${suffix}`)).requestId, raceRequest.requestId);
    const raceResults = await Promise.allSettled([
      repository.requestCancel(subjectId, raceRequest.requestId, `viz-generation-race-cancel-${suffix}`),
      repository.markSucceeded(subjectId, raceRequest.requestId, [`viz-race-result-${suffix}`])
    ]);
    assert.equal(raceResults.filter(({ status }) => status === "fulfilled").length, 1);
    assert.equal(raceResults.filter(({ status }) => status === "rejected").length, 1);
    const raceState = await repository.get(subjectId, raceRequest.requestId);
    if (raceState.status === "cancel_requested") {
      await repository.markTerminal(subjectId, raceRequest.requestId, "cancelled", "cancelled");
    } else {
      assert.equal(raceState.status, "succeeded");
      assert.deepEqual(
        await repository.markSucceeded(subjectId, raceRequest.requestId, [`viz-race-result-${suffix}`]),
        raceState
      );
    }

    const recoveryRequest = { ...request, requestId: `${request.requestId}-recovery` };
    await repository.create(subjectId, recoveryRequest);
    const recoveryClaim = await repository.claimNext(`viz-generation-recovery-worker-${suffix}`);
    assert.equal(recoveryClaim.requestId, recoveryRequest.requestId);
    currentTime = new Date(currentTime.getTime() + 30_001);
    assert.deepEqual(await repository.requeueExpired(), {
      cancelledRequestIds: [],
      failedRequestIds: [],
      requeuedRequestIds: [recoveryRequest.requestId]
    });
    assert.equal((await repository.claimNext(`viz-generation-recovery-worker-2-${suffix}`)).attempts, 2);
    const succeeded = await repository.markSucceeded(subjectId, recoveryRequest.requestId, [`viz-result-${suffix}`]);
    assert.equal(succeeded.status, "succeeded");
    assert.deepEqual(succeeded.resultArtifactIds, [`viz-result-${suffix}`]);
    await assert.rejects(
      () => repository.markTerminal(subjectId, recoveryRequest.requestId, "failed", "internal_failure"),
      /visualization_request_terminal/
    );

    const fencedRequest = { ...request, requestId: `${request.requestId}-fenced` };
    await repository.create(subjectId, fencedRequest);
    const fencedClaim = await repository.claimNext(`viz-generation-fenced-worker-${suffix}`);
    const lease = { owner: fencedClaim.leaseOwner, attempt: fencedClaim.attempts };
    currentTime = new Date(currentTime.getTime() + 20_000);
    assert.equal(await repository.renewLease(subjectId, fencedRequest.requestId, lease), true);
    currentTime = new Date(currentTime.getTime() + 20_000);
    assert.deepEqual(await repository.requeueExpired(), { cancelledRequestIds: [], failedRequestIds: [], requeuedRequestIds: [] });
    currentTime = new Date(currentTime.getTime() + 10_001);
    assert.deepEqual(await repository.requeueExpired(), {
      cancelledRequestIds: [], failedRequestIds: [], requeuedRequestIds: [fencedRequest.requestId]
    });
    await repository.claimNext(`viz-generation-next-worker-${suffix}`);
    await assert.rejects(() => repository.markSucceeded(subjectId, fencedRequest.requestId, [`viz-result-fenced-${suffix}`], undefined, lease),
      /visualization_lease_lost/);
    await repository.markTerminal(subjectId, fencedRequest.requestId, "failed", "internal_failure");

    const interruptedRequest = { ...request, requestId: `${request.requestId}-interrupted` };
    await repository.create(subjectId, interruptedRequest);
    const interruptedClaim = await repository.claimNext(`viz-generation-interrupted-worker-${suffix}`);
    const reservationId = `viz-reservation-interrupted-${suffix}`;
    const invocationId = `viz-invocation-interrupted-${suffix}`;
    await pool.query(`
      INSERT INTO visualization_quota_reservations(reservation_id, reservation_group_id, subject_id, idempotency_key, modality,
        route_id, route_revision, policy_revision, reserved_units, state, expires_at)
      VALUES ($1,$1,$2,$3,'semantic_graph','interrupted-route',1,1,1,'reserved',$4)
    `, [reservationId, subjectId, `${interruptedRequest.requestId}:artifact:0`, new Date(currentTime.getTime() + 900000)]);
    await pool.query(`
      INSERT INTO visualization_provider_invocations(invocation_id, reservation_id, subject_id, route_id,
        route_revision, idempotency_key, provider_request_id, operation, state, generation_request_id)
      VALUES ($1,$2,$3,'interrupted-route',1,$4,$1,'structured_generation','started',$5)
    `, [invocationId, reservationId, subjectId, `${interruptedRequest.requestId}:artifact:0`, interruptedRequest.requestId]);
    currentTime = new Date(currentTime.getTime() + 30_001);
    assert.deepEqual(await repository.requeueExpired(), {
      cancelledRequestIds: [], failedRequestIds: [interruptedRequest.requestId], requeuedRequestIds: []
    });
    const recovered = (await pool.query(`
      SELECT request.terminal_reason, request.failure_stage, request.failure_code,
        reservation.state AS reservation_state, invocation.state AS invocation_state
      FROM visualization_generation_requests request
      JOIN visualization_quota_reservations reservation ON reservation.reservation_id = $3
      JOIN visualization_provider_invocations invocation ON invocation.invocation_id = $4
      WHERE request.subject_id = $1 AND request.request_id = $2
    `, [subjectId, interruptedRequest.requestId, reservationId, invocationId])).rows[0];
    assert.deepEqual(recovered, { terminal_reason: "provider_result_recovery_required", failure_stage: "generate",
      failure_code: "visualization_lease_expired", reservation_state: "rolled_back", invocation_state: "failed" });
    await assert.rejects(() => repository.markSucceeded(subjectId, interruptedRequest.requestId, [`viz-result-late-${suffix}`], undefined,
      { owner: interruptedClaim.leaseOwner, attempt: interruptedClaim.attempts }), /visualization_lease_lost/);
  } finally {
    await pool.query(
      "DELETE FROM visualization_generation_requests WHERE subject_id = ANY($1::text[])",
      [[subjectId, otherSubjectId]]
    );
  }
}

test("visualization governance is atomic in PostgreSQL", {
  skip: connectionString ? false : "LITEASY_TEST_DATABASE_URL is not configured"
}, async () => {
  const pool = createVisualizationTestPool({ connectionString, sslMode: "disable" });
  try {
    await verifyGovernanceTransactions(pool);
  } finally {
    await pool.end();
  }
});

test("visualization publication and provider accounting are atomic in PostgreSQL", {
  skip: connectionString ? false : "LITEASY_TEST_DATABASE_URL is not configured"
}, async () => {
  const pool = createVisualizationTestPool({ connectionString, sslMode: "disable" });
  try {
    await verifyPublicationAndProviderAccountingTransactions(pool);
  } finally {
    await pool.end();
  }
});

test("visualization generation requests are durable in PostgreSQL", {
  skip: connectionString ? false : "LITEASY_TEST_DATABASE_URL is not configured"
}, async () => {
  const pool = createVisualizationTestPool({ connectionString, sslMode: "disable" });
  try {
    await verifyGenerationRequestTransactions(pool);
  } finally {
    await pool.end();
  }
});
