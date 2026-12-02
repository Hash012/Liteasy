import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";
import { migratePostgres } from "./migrations.mjs";
import { PostgresCloudModelUsageRepository } from "./cloudModelUsageRepository.mjs";
import { PostgresInboxRepository } from "./inboxRepository.mjs";
import { PostgresPlatformAdminRepository } from "./platformAdminRepository.mjs";

const connectionString = process.env.LITEASY_MODEL_TEST_DATABASE_URL;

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
    await migratePostgres(pool);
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
    await usage.finish(admitted.requestId);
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
