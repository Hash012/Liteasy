import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { noticeDraft } from "../../../packages/shared/inbox.mjs";
import { PostgresAccountLifecycleRepository } from "./accountLifecycleRepository.mjs";
import { PostgresInboxRepository } from "./inboxRepository.mjs";
import { verifyPostgresMigrations } from "./migrations.mjs";
import { createPostgresPool } from "./postgres.mjs";

const connectionString = process.env.LITEASY_TEST_DATABASE_URL;

test("notice drafts validate recipients, free-form tags, and bound plain-text input", () => {
  const draft = { id: randomUUID(), title: " 更新提示 ", tag: "用户自定义标签", body: "<script>plain text</script>\r\n第二行", audience: "selected", recipients: ["user-b", "user-a", "user-b"], expiresAt: null, expectedRevision: 0 };
  assert.deepEqual(noticeDraft(draft), { ...draft, title: "更新提示", body: "<script>plain text</script>\n第二行", recipients: ["user-a", "user-b"] });
  assert.throws(() => noticeDraft({ ...draft, audience: "all" }), { code: "inbox_audience_invalid" });
  assert.throws(() => noticeDraft({ ...draft, recipients: [] }), { code: "inbox_audience_invalid" });
  assert.throws(() => noticeDraft({ ...draft, body: "\u0000" }), { code: "inbox_input_invalid" });
  assert.throws(() => noticeDraft({ ...draft, body: "\uD800" }), { code: "inbox_input_invalid" });
  assert.throws(() => noticeDraft({ ...draft, showOnStartup: "true" }), { code: "inbox_input_invalid" });
  assert.equal(noticeDraft({ ...draft, showOnStartup: true }).showOnStartup, true);
  assert.throws(() => noticeDraft({ ...draft, expiresAt: "invalid" }), { code: "inbox_expiry_invalid" });
});

test("PostgreSQL inbox isolates recipients, serializes retries, and removes private account data", { skip: !connectionString }, async (context) => {
  const pool = createPostgresPool({ connectionString, sslMode: process.env.LITEASY_TEST_DATABASE_SSL_MODE });
  const repository = new PostgresInboxRepository(pool);
  const lifecycle = new PostgresAccountLifecycleRepository(pool);
  const owner = `inbox-owner-${randomUUID()}`;
  const other = `inbox-other-${randomUUID()}`;
  const actor = { subjectId: `inbox-admin-${randomUUID()}`, traceId: `trace_${randomUUID()}` };
  const noticeIds = [randomUUID(), randomUUID(), randomUUID()];
  const controlId = randomUUID();
  context.after(async () => {
    try {
      await pool.query("DELETE FROM inbox_notices WHERE notice_id = ANY($1::uuid[])", [[...noticeIds, controlId]]);
      await pool.query("DELETE FROM inbox_feedback WHERE subject_id = ANY($1::text[])", [[owner, other]]);
      await pool.query("DELETE FROM account_deletion_jobs WHERE subject_id = $1", [owner]);
    } finally { await pool.end(); }
  });
  await verifyPostgresMigrations(pool);

  const draft = { id: noticeIds[0], title: "Release", tag: "Custom tag", body: "Plain text", audience: "selected", recipients: [owner], expiresAt: null, expectedRevision: 0 };
  const initial = await repository.saveDraft(actor, draft);
  assert.equal(initial.notice.revision, 1);
  assert.deepEqual(await repository.saveDraft(actor, draft), initial);
  assert.equal((await repository.notices(owner, { after: null })).items.some((item) => item.id === draft.id), false);
  const saved = await repository.saveDraft(actor, { ...draft, title: "Updated Release", showOnStartup: true, expectedRevision: 1 });
  assert.equal(saved.notice.revision, 2);
  await assert.rejects(repository.changeNotice(actor, { id: draft.id, expectedRevision: 1 }, "publish"), { code: "inbox_version_conflict" });
  const [published, retried] = await Promise.all([
    repository.changeNotice(actor, { id: draft.id, expectedRevision: 2 }, "publish"),
    repository.changeNotice(actor, { id: draft.id, expectedRevision: 2 }, "publish")
  ]);
  assert.deepEqual(published, retried);
  assert.equal((await repository.notices(owner, { after: null })).items.some((item) => item.id === draft.id && item.readAt === null), true);
  assert.equal((await repository.notices(other, { after: null })).items.some((item) => item.id === draft.id), false);
  await assert.rejects(repository.markRead(other, draft.id), { code: "inbox_not_found", status: 404 });
  const unread = (await repository.summary(owner)).unreadCount;
  const startup = async (subject) => (await repository.summary(subject, true)).startupReminders.map((item) => item.id);
  assert.ok((await startup(owner)).includes(draft.id));
  assert.equal((await startup(other)).includes(draft.id), false);
  await repository.dismissReminders(other, [draft.id]);
  assert.equal((await pool.query("SELECT 1 FROM inbox_notice_dismissals WHERE subject_id = $1", [other])).rowCount, 0);
  await Promise.all([repository.dismissReminders(owner, [draft.id]), repository.dismissReminders(owner, [draft.id])]);
  assert.equal((await startup(owner)).includes(draft.id), false);
  assert.equal((await repository.summary(owner)).unreadCount, unread);
  await Promise.all([repository.markRead(owner, draft.id), repository.markRead(owner, draft.id)]);
  assert.equal((await repository.summary(owner)).unreadCount, unread - 1);
  await repository.changeNotice(actor, { id: draft.id, expectedRevision: 3 }, "revoke");
  await repository.changeNotice(actor, { id: draft.id, expectedRevision: 3 }, "revoke");
  assert.equal((await repository.notices(owner, { after: null })).items.some((item) => item.id === draft.id), false);

  for (const id of noticeIds.slice(1)) {
    await repository.saveDraft(actor, { ...draft, audience: "all", recipients: [], id });
    await repository.changeNotice(actor, { id, expectedRevision: 1 }, "publish");
    assert.equal((await repository.notices(other, { after: null })).items.some((item) => item.id === id), true);
  }
  await pool.query("UPDATE inbox_notices SET expires_at = now() - interval '1 second' WHERE notice_id = $1", [noticeIds[2]]);
  await assert.rejects(repository.markRead(other, noticeIds[2]), { code: "inbox_not_found" });
  const admin = await repository.adminNotices({ after: null });
  assert.ok(admin.items.find((item) => item.id === draft.id)?.recipients.includes(owner));

  const feedback = { idempotencyKey: randomUUID(), title: "Settings", body: "Feedback body" };
  const [first, duplicate] = await Promise.all([repository.submitFeedback(owner, feedback), repository.submitFeedback(owner, feedback)]);
  assert.deepEqual(first, duplicate);
  await assert.rejects(repository.submitFeedback(owner, { ...feedback, body: "different" }), { code: "inbox_idempotency_conflict" });
  assert.deepEqual((await repository.feedback(other, { after: null })).items, []);
  await Promise.all(Array.from({ length: 4 }, () => repository.submitFeedback(owner, { ...feedback, idempotencyKey: randomUUID() })));
  await assert.rejects(repository.submitFeedback(owner, { ...feedback, idempotencyKey: randomUUID() }), { status: 429 });
  await repository.resolveFeedback(actor, { id: first.feedback.id, note: "private note" });
  const userItem = (await repository.feedback(owner, { after: null })).items.find((item) => item.id === first.feedback.id);
  assert.equal(userItem.status, "resolved");
  assert.equal("note" in userItem || "subjectId" in userItem, false);
  assert.equal((await repository.adminFeedback({ after: null, status: "resolved" })).items.find((item) => item.id === userItem.id)?.note, "private note");
  const { rows: [{ count }] } = await pool.query("SELECT count(*)::int AS count FROM audit_events WHERE actor_id = $1 AND resource_id = $2", [actor.subjectId, draft.id]);
  assert.equal(count, 2);

  // Both subjects have rows in every private inbox table before the deletion.
  await repository.saveDraft(actor, { ...draft, id: controlId, recipients: [other], showOnStartup: true });
  await repository.changeNotice(actor, { id: controlId, expectedRevision: 1 }, "publish");
  await repository.dismissReminders(other, [controlId]);
  await repository.markRead(other, controlId);
  const control = await repository.submitFeedback(other, { ...feedback, idempotencyKey: randomUUID() });
  const counts = async (subject) => (await pool.query(`SELECT
    (SELECT count(*) FROM inbox_notice_dismissals WHERE subject_id = $1)::int AS dismissals,
    (SELECT count(*) FROM inbox_notice_reads WHERE subject_id = $1)::int AS reads,
    (SELECT count(*) FROM inbox_notice_recipients WHERE subject_id = $1)::int AS recipients,
    (SELECT count(*) FROM inbox_feedback WHERE subject_id = $1)::int AS feedback`, [subject])).rows[0];
  const controlCounts = { dismissals: 1, reads: 1, recipients: 1, feedback: 1 };
  assert.deepEqual(await counts(owner), { ...controlCounts, feedback: 5 });
  assert.deepEqual(await counts(other), controlCounts);

  const deletion = { ...actor, actorId: actor.subjectId, subjectId: owner, reason: "Remove test account data" };
  await lifecycle.beginDeletion(deletion);
  const { result } = await lifecycle.purgeLiteasyData(deletion);
  assert.equal(result.deletedInboxFeedback, 5);
  assert.equal(result.deletedInboxNoticeDismissals, 1);
  assert.equal(result.deletedInboxNoticeReads, 1);
  assert.equal(result.deletedInboxNoticeRecipients, 1);
  assert.equal((await repository.feedback(owner, { after: null })).items.length, 0);
  assert.deepEqual(await counts(owner), { dismissals: 0, reads: 0, recipients: 0, feedback: 0 });
  assert.deepEqual(await counts(other), controlCounts);
  assert.equal((await repository.feedback(other, { after: null })).items[0].id, control.feedback.id);
  assert.ok((await repository.notices(other, { after: null })).items.some((item) => item.id === controlId && item.readAt));
  await assert.rejects(repository.submitFeedback(owner, feedback), { code: "account_deletion_started" });
});
