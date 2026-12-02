import { platformForumQuery } from "../src/platformForumPage.mjs";
import assert from "node:assert/strict";
import { PostgresAnnotationCommunityRepository } from "../src/postgresAnnotationCommunityRepository.mjs";

export async function verifyPlatformGovernanceVisibility({ pool, literatureId }) {
  const author = { id: "platform-privacy-fixture-author", name: "Synthetic privacy author", initials: "PA" };
  const repository = new PostgresAnnotationCommunityRepository(pool, {
    authorizeOrganizationAccess: async () => ({ allowed: true, role: "admin" }),
    authorizeOrganizationVisibility: async () => true
  });
  const tagId = "tag-platform-privacy-fixture";
  await pool.query("INSERT INTO tags(id, slug, name) VALUES ($1, 'platform-privacy-fixture', 'Synthetic privacy label')", [tagId]);
  const cases = [];
  for (const visibility of ["private", "organization", "mutual_followers", "public"]) {
    const annotation = await repository.createAnnotation(author, { body: `Synthetic ${visibility} body for governance boundary.`, organizationId: visibility === "organization" ? "org-privacy-fixture" : undefined, visibility, shareToPlaza: false, tags: [], targets: [{ kind: "whole_document", literature: { literatureId } }] });
    await pool.query("INSERT INTO annotation_tags(annotation_id, tag_id, origin, state) VALUES ($1, $2, 'platform', 'active')", [annotation.id, tagId]);
    const appeal = await repository.appealPlatformTag(annotation.id, "platform-privacy-fixture", author.id, `Synthetic ${visibility} appeal reason.`);
    cases.push({ annotation, appeal });
    assert.equal((await repository.annotation(annotation.id, author)).body, annotation.body);
  }
  const annotationList = await repository.listAdminAnnotations();
  const appealList = await repository.listTagAppeals();
  for (const item of cases.slice(0, 3)) {
    assert.equal(annotationList.some((row) => row.id === item.annotation.id), false);
    assert.equal(appealList.some((row) => row.appealId === item.appeal.appealId), false);
    await assert.rejects(repository.resolveTagAppeal(item.appeal.appealId, "platform-admin", { decision: "accepted", reason: "Must not access nonpublic appeal material." }, "trace-private"), (error) => error.code === "TAG_APPEAL_NOT_FOUND");
  }
  assert.equal(annotationList.some((row) => row.id === cases[3].annotation.id), true);
  assert.equal(appealList.find((row) => row.appealId === cases[3].appeal.appealId).detailsAvailable, true);

  const legacy = cases[3];
  await pool.query("UPDATE annotation_tag_appeals SET submitted_visibility = NULL, submitted_organization_id = NULL, submitted_revision = NULL WHERE id = $1", [legacy.appeal.appealId]);
  const redacted = (await repository.listTagAppeals()).find((row) => row.appealId === legacy.appeal.appealId);
  assert.equal(redacted.detailsAvailable, false);
  assert.equal(redacted.reason, "");
  assert.equal(redacted.annotationBody, "");
  assert.equal(redacted.submittedBy, "");
  assert.deepEqual((await repository.listPlatformForum(platformForumQuery("appeals", {
    id: legacy.appeal.appealId, subjectId: author.id
  }))).items, []);
  await assert.rejects(repository.resolveTagAppeal(legacy.appeal.appealId, "platform-admin", { decision: "accepted", reason: "Historical audience unknown." }, "trace-legacy"), (error) => error.code === "TAG_APPEAL_NOT_FOUND");
  const resubmitted = await repository.appealPlatformTag(legacy.annotation.id, "platform-privacy-fixture", author.id, "New public material explicitly resubmitted by the author.");
  assert.equal(resubmitted.appealId, legacy.appeal.appealId);
  assert.equal((await repository.listTagAppeals()).find((row) => row.appealId === legacy.appeal.appealId).detailsAvailable, true);
  const readAppeal = async () => (await repository.listPlatformForum(platformForumQuery("appeals", { id: legacy.appeal.appealId }))).items[0];
  const priorReview = await readAppeal();
  await repository.appealPlatformTag(legacy.annotation.id, "platform-privacy-fixture", author.id, "Public clarification submitted before the review was complete.");
  const review = { decision: "accepted", reason: "Fresh material reviewed under its public audience." };
  await assert.rejects(repository.resolveTagAppeal(legacy.appeal.appealId, "platform-admin",
    { ...review, expectedVersion: priorReview.reviewVersion }, "trace-public-stale"), { code: "TAG_APPEAL_REVIEW_CONFLICT" });
  await repository.resolveTagAppeal(legacy.appeal.appealId, "platform-admin",
    { ...review, expectedVersion: (await readAppeal()).reviewVersion }, "trace-public");

  const query = (kind, filters = {}) => repository.listPlatformForum(platformForumQuery(kind, filters));
  const publicId = legacy.annotation.id;
  const [visible] = (await query("annotations", { id: publicId })).items;
  assert.equal(visible.id, publicId);
  assert.deepEqual((await query("annotations", { id: cases[0].annotation.id })).items, []);
  const moderation = { annotationId: publicId, action: "withdraw", adminId: "platform-admin",
    reason: "Public annotation moderation verification.", traceId: "trace-new-public", expectedUpdatedAt: visible.updatedAt };
  const submitted = await Promise.allSettled([repository.moderateAnnotation(moderation), repository.moderateAnnotation(moderation)]);
  assert.equal(submitted.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(submitted.find((result) => result.status === "rejected").reason.status, 409);
  assert.equal((await query("audit", { traceId: moderation.traceId, resourceId: publicId })).items.length, 1);
  assert.equal((await query("audit", { traceId: "trace-public" })).items.length, 1);

  await repository.updateAnnotation(cases[0].annotation.id, author, { visibility: "public" });
  assert.equal((await repository.listTagAppeals()).some((row) => row.appealId === cases[0].appeal.appealId), false);
  await repository.appealPlatformTag(cases[0].annotation.id, "platform-privacy-fixture", author.id, "Public resubmission intentionally replaces the old private material.");
  assert.equal((await repository.listTagAppeals()).find((row) => row.appealId === cases[0].appeal.appealId).submittedRevision, 2);
  const first = await query("annotations", { subjectId: author.id, limit: "1" });
  const second = await query("annotations", { subjectId: author.id, limit: "1", cursor: first.nextCursor });
  assert.equal(first.items.length, 1);
  assert.equal(second.items.length, 1);
  assert.notEqual(first.items[0].id, second.items[0].id);
  const [withdrawn] = (await query("annotations", { id: publicId })).items;
  const deletion = { ...moderation, expectedUpdatedAt: withdrawn.updatedAt, traceId: "trace-permanent-delete" };
  await assert.rejects(repository.deleteWithdrawnAnnotation({ ...deletion, expectedUpdatedAt: visible.updatedAt }), { code: "ANNOTATION_DELETE_CONFLICT" });
  await repository.deleteWithdrawnAnnotation(deletion);
  assert.deepEqual((await query("annotations", { id: publicId })).items, []);
  for (const table of ["annotations", "annotation_versions", "annotation_targets", "annotation_tag_appeals"]) {
    const idColumn = table === "annotations" ? "id" : "annotation_id";
    assert.equal((await pool.query(`SELECT 1 FROM ${table} WHERE ${idColumn} = $1`, [publicId])).rowCount, 0);
  }
  assert.equal((await query("audit", { traceId: deletion.traceId })).items[0].action, "delete");
  const page = await query("audit", { page: 1, limit: 1, subjectId: "platform-admin" });
  const last = await query("audit", { page: 999, limit: 1, subjectId: "platform-admin" });
  assert.equal(page.totalPages, 3);
  assert.equal(last.page, 3);
  assert.notEqual(page.items[0].id, last.items[0].id);
  assert.deepEqual(await query("audit", { page: 1, traceId: "does-not-exist" }), {
    items: [], nextCursor: null, page: 1, totalPages: 1
  });
  return { publicListsOnly: true, historicalAppealsRedacted: true, authorResubmission: true };
}
