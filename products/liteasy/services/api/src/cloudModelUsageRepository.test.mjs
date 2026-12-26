import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";
import { migratePostgres } from "./migrations.mjs";
import { PostgresCloudModelUsageRepository } from "./cloudModelUsageRepository.mjs";
import { PostgresInboxRepository } from "./inboxRepository.mjs";
import { PostgresPlatformAdminRepository } from "./platformAdminRepository.mjs";
import { CloudUsageStatistics } from "./cloudUsageStatistics.mjs";

const connectionString = process.env.LITEASY_MODEL_TEST_DATABASE_URL;

test("maintenance retains daily user totals and unresolved requests", async () => {
  const statements = [];
  const usage = new PostgresCloudModelUsageRepository({ query: async (sql) => {
    statements.push(sql);
    return { rows: [] };
  } });
  await usage.recoverExpired();
  assert.equal(statements.some((sql) => /DELETE FROM cloud_model_user_days/i.test(sql)), false);
  const cleanup = statements.find((sql) => /DELETE FROM cloud_model_requests/i.test(sql));
  assert.match(cleanup, /state IN \('settled', 'released'\)/);
});

test("PostgreSQL enforces cloud token holds, adjustments, settlement and seven Beijing usage days", { skip: !connectionString }, async () => {
  const url = new URL(connectionString);
  assert.match(url.hostname, /^(?:localhost|127\.0\.0\.1|\[::1\])$/);
  assert.match(url.pathname, /_test$/);
  assert.equal(url.search, "");
  const owner = new pg.Pool({ connectionString });
  const schema = `model_${randomUUID().replaceAll("-", "")}`;
  const pool = new pg.Pool({ connectionString, options: `-c search_path=${schema},public -c timezone=America/New_York` });
  try {
    await owner.query(`CREATE SCHEMA ${schema}`);
    // This scenario covers requests wholly after metering starts. A fresh migration
    // otherwise puts the cutoff just milliseconds before the first reservation.
    const statisticsStart = new Date(Date.now() - 86_400_000).toISOString();
    await migratePostgres(pool, { statisticsStart });
    const cutoff = await pool.query("UPDATE cloud_model_capability_statistics SET available_from = $1 WHERE singleton", [statisticsStart]);
    assert.equal(cutoff.rowCount, 1);
    const usage = new PostgresCloudModelUsageRepository(pool, { meteringEnabled: true, sourceKeySecret: "integration-source-key" });
    const admin = new PostgresPlatformAdminRepository(pool, { environment: "test" });
    const inbox = new PostgresInboxRepository(pool);
    const principal = { subjectId: "test.admin", roles: ["platform_admin"] };
    assert.equal((await usage.overview()).today.limitTokens, 200_000_000);
    const adjustPlatform = (limitTokens, expectedRevision, idempotencyKey = randomUUID()) =>
      admin.setCloudModelPlatformQuota(principal, usage, {
        limitTokens, expectedRevision, idempotencyKey, traceId: "trace_platform_quota", reason: "Exercise platform quota"
      });
    const first = await usage.overview("user.alpha");
    assert.equal(first.days.length, 7);
    assert.equal(first.today.limitTokens, 5_000_000);
    assert.equal(first.today.totalTokens, 0);
    assert.match(first.resetsAt, /T16:00:00\.000Z$/);
    const day = first.today.day;
    const adjust = (subject, limitTokens, expectedRevision, idempotencyKey = randomUUID(), targetDay = day) => admin.setCloudModelQuota(principal, usage, {
      subject, day: targetDay, limitTokens, expectedRevision, idempotencyKey, traceId: "trace_integration", reason: "Exercise daily quota"
    });
    const adjustmentId = randomUUID();
    const newQuota = await adjust("user.alpha", 300, 0, adjustmentId);
    assert.deepEqual(await adjust("user.alpha", 300, 0, adjustmentId), newQuota);
    await assert.rejects(adjust("user.alpha", 100, 0), { code: "model_quota_revision_conflict" });
    await assert.rejects(adjust("user.alpha", 100, 1, randomUUID(), "2000-01-01"), { code: "model_quota_day_changed" });
    await assert.rejects(admin.getCloudModelUsage({ roles: ["developer_diagnostics"] }, usage), { code: "platform_admin_required" });

    const firstReminders = (await inbox.summary("user.alpha", true)).startupReminders;
    assert.equal(firstReminders.length, 1);
    assert.match(firstReminders[0].body, /5,000,000.*300/);
    assert.equal(firstReminders[0].expiresAt, first.resetsAt);
    assert.deepEqual((await inbox.summary("user.beta", true)).startupReminders, []);
    assert.deepEqual((await inbox.adminNotices({ after: null })).items, []);
    await assert.rejects(inbox.changeNotice(principal, { id: firstReminders[0].id, expectedRevision: 1 }, "revoke"),
      { code: "inbox_not_found" });

    const candidates = Array.from({ length: 4 }, () => ({ requestId: randomUUID(), subject: "user.alpha", source: "127.0.0.1" }));
    const admissions = await Promise.allSettled(candidates.map((candidate) => usage.reserve(candidate)));
    const admittedIndex = admissions.findIndex(({ status }) => status === "fulfilled");
    assert.equal(admissions.filter(({ status }) => status === "fulfilled").length, 1);
    assert.equal(admissions[admittedIndex].value.reservedTokens, 300);
    const admitted = candidates[admittedIndex];
    await assert.rejects(usage.reserve(admitted), { code: "model_request_replayed" });
    await usage.submit(admitted.requestId, admitted.subject, 180);
    assert.equal((await usage.overview(admitted.subject)).today.reservedTokens, 180);
    // Model a timeout and duplicate maintenance passes before a late receipt arrives.
    await pool.query("UPDATE cloud_model_requests SET active_until = now() - interval '1 second' WHERE request_id = $1", [admitted.requestId]);
    await Promise.all([usage.recoverExpired(), usage.recoverExpired(), usage.finish(admitted.requestId)]);
    const counters = async () => (await pool.query(`SELECT pending_requests::int, confirmed_requests::int
      FROM cloud_model_capability_days WHERE capability = (SELECT capability FROM cloud_model_requests WHERE request_id = $1)`,
    [admitted.requestId])).rows;
    assert.deepEqual(await counters(), [{ pending_requests: 1, confirmed_requests: 0 }]);
    const pending = (await usage.overview(admitted.subject)).today;
    assert.equal(pending.reservedTokens, 180);
    assert.equal(pending.totalTokens, 0);

    await pool.query(`ALTER TABLE inbox_notices ADD CONSTRAINT fixture_fail_notice CHECK (source <> 'cloud_model_quota') NOT VALID`);
    await assert.rejects(adjust("user.alpha", 0, 1), { code: "23514" });
    assert.equal((await usage.overview("user.alpha")).today.limitTokens, 300);
    await pool.query("ALTER TABLE inbox_notices DROP CONSTRAINT fixture_fail_notice");
    await adjust("user.alpha", 0, 1);
    const latestReminders = (await inbox.summary("user.alpha", true)).startupReminders;
    assert.equal(latestReminders.length, 1);
    assert.match(latestReminders[0].body, /300.*0 Token/);
    assert.equal((await inbox.notices("user.alpha", { after: null })).items.length, 2);
    await assert.rejects(usage.reserve(candidates.find((item) => item !== admitted)), { code: "model_quota_exhausted" });
    const actual = { inputTokens: 100, outputTokens: 32, cachedTokens: 40 };
    await Promise.all([usage.finish(admitted.requestId, actual), usage.finish(admitted.requestId, actual)]);
    const settled = (await usage.overview("user.alpha")).today;
    assert.equal(settled.totalTokens, 132);
    assert.equal(settled.cachedTokens, 40);
    assert.equal(settled.reservedTokens, 0);
    assert.equal(settled.remainingTokens, 0);
    assert.equal((await usage.overview()).today.totalTokens, 132);
    assert.equal((await usage.overview("user.beta")).today.totalTokens, 0);

    const previousDay = first.days[1].day;
    await pool.query("INSERT INTO cloud_model_platform_days(usage_day, reserved_tokens) VALUES ($1, 100)", [previousDay]);
    const previous = randomUUID();
    await pool.query(`INSERT INTO cloud_model_requests(request_id, usage_day, reserved_tokens, state, active_until)
      VALUES ($1, $2, 100, 'submitted', now())`, [previous, previousDay]);
    await usage.finish(previous, { inputTokens: 40, outputTokens: 10, cachedTokens: 5 });
    const report = await usage.overview();
    assert.equal(report.today.totalTokens, 132);
    assert.equal(report.days[1].totalTokens, 50);

    const limitKey = randomUUID();
    const limit = await adjustPlatform(132, 0, limitKey);
    assert.deepEqual(await adjustPlatform(132, 0, limitKey), limit);
    await assert.rejects(adjustPlatform(250, 0), { code: "model_platform_quota_revision_conflict" });
    assert.equal((await usage.overview()).today.remainingTokens, 0);
    await assert.rejects(usage.reserve({ requestId: randomUUID(), subject: "user.beta" }), { code: "model_platform_quota_exhausted" });
    await assert.rejects(new PostgresCloudModelUsageRepository(pool).reserve({ requestId: randomUUID(), subject: "user.beta" }), { code: "model_cloud_disabled" });
    await adjustPlatform(0, 1);
    await assert.rejects(usage.reserve({ requestId: randomUUID(), subject: "user.beta" }), { code: "model_cloud_disabled" });
    await adjustPlatform(1_000_000, 2);
    const lostPreflight = { requestId: randomUUID(), subject: "user.beta" };
    const lostSubmission = { requestId: randomUUID(), subject: "user.beta" };
    await usage.reserve(lostPreflight);
    await usage.reserve(lostSubmission);
    await usage.submit(lostSubmission.requestId, lostSubmission.subject, 140);
    await pool.query("UPDATE cloud_model_requests SET active_until = now() WHERE request_id = ANY($1::uuid[])", [[lostPreflight.requestId, lostSubmission.requestId]]);
    assert.deepEqual(await usage.recoverExpired(), { expiredCloudModelRequestsProcessed: 2 });
    assert.equal((await usage.overview("user.beta")).today.reservedTokens, 140);
    assert.equal((await usage.overview()).today.reservedTokens, 140);
    const timedOut = [lostSubmission.requestId];
    for (let index = 0; index < 2; index++) {
      const requestId = randomUUID();
      await usage.reserve({ requestId, subject: "user.beta" });
      await usage.submit(requestId, "user.beta", 140);
      await usage.finish(requestId);
      timedOut.push(requestId);
    }
    const retry = { requestId: randomUUID(), subject: "user.beta" };
    await assert.rejects(usage.reserve(retry), { code: "model_request_rate_limited" });
    await pool.query(`UPDATE cloud_model_requests SET active_until = now() - interval '61 minutes'
      WHERE request_id = ANY($1::uuid[])`, [timedOut]);
    // Even without maintenance a receipt outside the grace period cannot charge the user.
    await usage.finish(timedOut[0], actual);
    await usage.reserve(retry);
    await usage.finish(retry.requestId);
    const abandoned = { requestId: randomUUID(), subject: "user.beta" };
    await usage.reserve(abandoned);
    await usage.submit(abandoned.requestId, abandoned.subject, 140);
    await usage.finish(abandoned.requestId);
    await pool.query(`UPDATE cloud_model_requests SET active_until = now() - interval '61 minutes'
      WHERE request_id = $1`, [abandoned.requestId]);
    await Promise.all([usage.recoverExpired(), usage.recoverExpired()]);
    assert.equal((await usage.overview()).today.reservedTokens, 0);
    await Promise.all([usage.finish(timedOut[1], actual), usage.finish(abandoned.requestId, actual)]);
    await assert.rejects(usage.reserve(lostSubmission), { code: "model_request_replayed" });
    assert.equal((await usage.overview("user.beta")).today.reservedTokens, 0);
    assert.equal((await usage.overview("user.beta")).today.totalTokens, 0);
    assert.equal((await usage.overview()).today.reservedTokens, 0);
    assert.equal((await usage.overview()).today.totalTokens, 132);
    assert.deepEqual(await counters(), [{ pending_requests: 0, confirmed_requests: 1 }]);
    const audit = await pool.query("SELECT count(*)::integer AS count FROM audit_events WHERE action = 'cloud_model_quota_updated'");
    assert.equal(audit.rows[0].count, 2);
    await adjust("user.alpha", 0, 2);
    assert.equal((await inbox.notices("user.alpha", { after: null })).items.length, 2);
  } finally {
    await pool.end();
    try { await owner.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await owner.end(); }
  }
});

test("upgrades existing accounts and keeps new usage, old pending holds and long-term totals consistent", { skip: !connectionString }, async () => {
  const { CloudUsageStatistics } = await import("./cloudUsageStatistics.mjs");
  const { PostgresVisualizationRepository } = await import("./visualizationRepository.mjs");
  const { VisualizationService } = await import("./visualizationService.mjs");
  const { openAiCompatibleVisualizationAdapter } = await import("./visualizationStructuredProviderAdapter.mjs");
  const { mkdtempSync, readdirSync, copyFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  assert.match(connectionString, /^postgres(?:ql)?:\/\/[^/]+@(?:127\.0\.0\.1|localhost):\d+\/\w+_test$/);
  const owner = new pg.Pool({ connectionString });
  const schema = `unified_${randomUUID().replaceAll("-", "")}`;
  const pool = new pg.Pool({ connectionString, options: `-c search_path=${schema},public -c timezone=America/New_York` });
  const history = mkdtempSync(join(tmpdir(), "liteasy-prior-migrations-"));
  try {
    const migrations = new URL("../migrations/", import.meta.url);
    for (const name of readdirSync(migrations).filter((entry) => /^(00\d|0[1-3]\d)_/.test(entry))) {
      copyFileSync(new URL(name, migrations), join(history, name));
    }
    await owner.query(`CREATE SCHEMA ${schema}`);
    await migratePostgres(pool, { directory: history });
    const start = new Date(Date.now() - 40 * 86_400_000).toISOString();
    await pool.query("INSERT INTO visualization_entitlements(subject_id) VALUES ('legacy.user')");
    const day = (await pool.query("SELECT (($1::timestamptz AT TIME ZONE 'Asia/Shanghai')::date - 1)::text AS day", [start])).rows[0].day;
    await pool.query("INSERT INTO cloud_model_platform_days(usage_day, input_tokens, reserved_tokens) VALUES ($1, 47, 200)", [day]);
    await pool.query("INSERT INTO cloud_model_user_days(subject_id, usage_day, input_tokens, reserved_tokens) VALUES ('legacy.user', $1, 47, 200)", [day]);
    const old = randomUUID();
    await pool.query(`INSERT INTO cloud_model_requests(request_id, subject_id, usage_day, reserved_tokens, state, active_until, created_at)
      VALUES ($1, 'legacy.user', $2, 200, 'pending', now(), $3::timestamptz - interval '24 hours')`, [old, day, start]);
    const { applied } = await migratePostgres(pool, { statisticsStart: start });
    assert.equal(applied[0], "040_unified_model_usage.sql");
    assert.equal((await pool.query("SELECT to_regclass('cloud_model_capability_days') AS table_name")).rows[0].table_name, "cloud_model_capability_days");
    assert.equal((await pool.query("SELECT to_regclass('identity_directory_accounts') AS table_name")).rows[0].table_name, "identity_directory_accounts");
    assert.deepEqual((await migratePostgres(pool)).applied, []);

    const usage = new PostgresCloudModelUsageRepository(pool, { meteringEnabled: true });
    const repository = new PostgresVisualizationRepository(pool, { cloudModelUsage: usage });
    assert.equal((await repository.getEntitlement("legacy.user")).revision, 2);
    assert.equal((await repository.getEntitlement("legacy.user")).allowedModalities.length, 10);
    assert.equal((await repository.getEntitlement("zero.user")).allowed, true);
    const auditInput = { grantedBy: "admin", idempotencyKey: randomUUID(), traceId: "trace-test", reason: "Explicit disable",
      allowed: false, expectedRevision: 0, explicitRequestsAllowed: false, allowedModalities: [] };
    assert.equal((await repository.setEntitlement("blocked.user", auditInput)).entitlement.allowed, false);
    assert.equal((await repository.capability("blocked.user")).allowed, false);
    assert.equal((await repository.capability("zero.user")).serviceAvailable, false);
    await repository.setPreference("zero.user", { enabled: false, traceId: "trace-test", idempotencyKey: randomUUID() });
    assert.equal((await repository.capability("zero.user")).enabled, false);

    let accounts = [
      { subjectId: "legacy.user", nickname: "Reader", enabled: true, createdAt: start },
      { subjectId: "zero.user", nickname: "Zero", enabled: true, createdAt: start },
      { subjectId: "disabled.user", nickname: "Disabled", enabled: false, createdAt: start }
    ];
    const stats = new CloudUsageStatistics(pool, { countAccounts: async () => 3, listAccounts: async () => {
      if (!accounts) throw new Error("directory error");
      return accounts;
    } }, { enabled: true });
    stats.startDirectorySync();
    await stats.close();
    stats.startDirectorySync({ force: true });
    await stats.close();
    stats.startDirectorySync({ force: true });
    await stats.close();
    assert.equal((await stats.directoryStatus()).count, 2);
    const adminDirectory = await pool.query(`SELECT subject_id, email, email_verified, nickname, enabled, created_at
      FROM identity_directory_accounts ORDER BY created_at DESC NULLS LAST, subject_id`);
    assert.deepEqual(adminDirectory.rows.map(({ subject_id, email, email_verified, enabled, created_at }) => ({
      subject_id, email, email_verified, enabled, created_at: created_at?.toISOString() ?? null
    })), [
      { subject_id: "disabled.user", email: null, email_verified: false, enabled: false, created_at: start },
      { subject_id: "legacy.user", email: null, email_verified: false, enabled: true, created_at: start },
      { subject_id: "zero.user", email: null, email_verified: false, enabled: true, created_at: start }
    ]);
    const directoryRepo = new PostgresPlatformAdminRepository(pool, { environment: "production", identityDirectory: {} });
    const listed = await directoryRepo.listDirectoryAccounts({ roles: ["platform_admin"] }, new URLSearchParams("status=disabled"));
    assert.deepEqual(listed.accounts.map((account) => account.subjectId), ["disabled.user"]);
    assert.equal(listed.accounts[0].createdAt, start);
    accounts = null;
    stats.startDirectorySync({ force: true });
    await stats.close();
    assert.equal((await stats.directoryStatus()).count, 2);
    assert.equal((await stats.directoryStatus()).stale, true);
    assert.equal((await stats.query("pending", new URLSearchParams())).rows[0].beforeStart, true);
    await usage.finish(old, { unclassifiedTokens: 78 });
    await usage.recoverExpired();
    const days = await stats.query("days", new URLSearchParams({ from: day, to: day }));
    assert.deepEqual(days.rows, []);
    assert.equal((await pool.query("SELECT count(*) FROM cloud_model_user_totals WHERE subject_id = 'legacy.user'")).rows[0].count, "0");
    const before = (await stats.query("days", new URLSearchParams({ to: "2000-01-01" }))).rows;
    assert.deepEqual(before, []);
    await assert.rejects(stats.query("ranking", new URLSearchParams({ day: "2026-02-30" })), { code: "cloud_usage_query_invalid" });

    const { today } = await usage.overview();
    const admin = new PostgresPlatformAdminRepository(pool, { environment: "test" });
    await admin.setCloudModelPlatformQuota({ roles: ["platform_admin"], subjectId: "admin" }, usage, {
      expectedRevision: 0, limitTokens: 40_015, idempotencyKey: randomUUID(), reason: "Mixed quota test", traceId: "trace-test"
    });
    const chat = randomUUID();
    await usage.reserve({ requestId: chat, subject: "legacy.user", capability: "ppt" });
    await usage.submit(chat, "legacy.user", 15);
    let providerCalls = 0;
    const imageRoute = { routeId: "image-route", revision: 1, enabled: true, model: "image-model", endpoint: "https://example.test/v1/images/generations" };
    const viz = new VisualizationService({
      authorizeDocument: async () => ({ allowed: true }),
      validateArtifact: async () => ({ outcome: "fail" }),
      cloudModelUsage: usage,
      repository: {
        reserve: async () => ({ reservation: { reservationId: randomUUID(), routeId: imageRoute.routeId, routeRevision: 1,
          modality: "raster_illustration", idempotencyKey: randomUUID() } }),
        getProviderRoute: async () => imageRoute,
        rollback: async () => {}
      },
      gateway: { generateImage: (input) => openAiCompatibleVisualizationAdapter.generateImage({ ...input,
        payload: { prompt: "Draw a circle", width: 1024, height: 1024 },
        request: async () => { providerCalls++; return Response.json({ data: [{ b64_json: "MTIz" }] }); }
      }) }
    });
    await assert.rejects(viz.generate("legacy.user", { providerRequest: { operation: "image_generation" } }),
      { code: "visualization_validation_failed" });
    assert.equal(providerCalls, 1);
    await assert.rejects(usage.reserve({ requestId: randomUUID(), subject: "legacy.user" }), { code: "model_platform_quota_exhausted" });
    const chatUsage = { inputTokens: 10, outputTokens: 5, cachedTokens: 4 };
    await Promise.all([usage.finish(chat, chatUsage), usage.finish(chat, chatUsage)]);
    const capabilityReport = await stats.capabilityUsage(new URLSearchParams({ from: today.day, to: today.day }));
    assert.equal(capabilityReport.from, today.day);
    assert.equal(capabilityReport.to, today.day);
    assert.equal(capabilityReport.rows.find((row) => row.capability === "ppt")?.requests, 1);
    assert.equal(capabilityReport.rows.find((row) => row.capability === "ppt")?.confirmedRequests, 1);
    assert.equal(capabilityReport.rows.find((row) => row.capability === "ppt")?.totalTokens, 15);
    const capabilityRows = (await stats.capabilityUsage(new URLSearchParams({ from: today.day, to: today.day }))).rows;
    assert.deepEqual(capabilityRows.find((row) => row.capability === "ppt"), {
      capability: "ppt", requests: 1, confirmedRequests: 1, pendingRequests: 0, totalTokens: 15
    });
    const trends = (await stats.query("trend", new URLSearchParams({ days: "14" }))).rows;
    assert.equal(trends.length, 14);
    assert.equal(trends.at(-1).convertedTokens, 40_000);
    assert.equal(trends.at(-1).totalTokens, 40_015);
    assert.equal((await stats.query("ranking", new URLSearchParams({ day: today.day }))).rows[0].subjectId, "legacy.user");
    assert.deepEqual((await stats.query("users", new URLSearchParams())).rows.map(({ totalTokens, dailyTokens }) =>
      [totalTokens, dailyTokens]), [[40_015, 40_015], [0, 0]]);
    assert.equal((await stats.query("trend", new URLSearchParams({ subject: "zero.user" }))).rows.at(-1).totalTokens, 0);
    await assert.rejects(viz.generate("legacy.user", { providerRequest: { operation: "image_generation" } }),
      { code: "visualization_quota_exceeded" });
    assert.equal(providerCalls, 1);
  } finally {
    await pool.end();
    try { await owner.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await owner.end(); rmSync(history, { recursive: true, force: true }); }
  }
});
