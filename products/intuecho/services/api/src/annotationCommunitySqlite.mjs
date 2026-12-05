import { AnnotationCommunityError } from "./annotationCommunityError.mjs";
import { platformAnnotationSummary, platformAppealVersion, platformAuditSummary, platformNumberedAuditParams, platformNumberedAuditResult, platformNumberedAuditSql, platformForumPage } from "./platformForumPage.mjs";
import { scopedPlatformTags } from "./scopedPlatformTags.mjs";
import { communityPageOptions, communityPageCursor } from "./communityPagination.mjs";
import { collaborationMetadata, assertSourceSnapshot } from "./collaborationMetadata.mjs";
import { validateCommunityCommand, assertCommandReplay, commandReceipt, assertExpectedRevision } from "./communityCommands.mjs";
import { desktopAnnotationPublicationPayload } from "@intuecho/contracts";
import { desktopPublicationLookup } from "./desktopPublicationLookup.mjs";
import { currentOrganizationChoices } from "./organizationChoices.mjs";
import { annotationContribution } from "./annotationContribution.mjs";
import { platformAppealSummary } from "./tagAppealVisibility.mjs";
import { initializeSqliteCommunityGovernance, recordSqliteCommunityReplyEvent, recordSqliteCommunitySourceEvent } from "./communityGovernanceRepository.mjs";
import { thinReadingPublicationLookup } from "./thinReadingPublicationLookup.mjs";
import { thinReadingSyncPayload } from "./thinReadingSyncPayload.mjs";
import { createHash, randomUUID } from "node:crypto";
import {
  hasCrossVersionIdentifierConflict,
  isConcreteConfirmableLiteratureIdentifier,
  isConfirmableLiteratureIdentifierKind,
  isVersionSpecificArxivIdentifier,
  literatureIdentifierRole,
  LiteratureIdentityConflictError,
  normalizeLiteratureIdentifier,
  normalizeLiteratureRelations,
  normalizeLiteratureSourceArtifact,
  normalizeLiteratureSourceEvidence,
  sameLiteratureBibliography,
  sameLiteratureVersionBibliography,
  selectLiteratureClaimIdentifier,
  titleAuthorsYearFingerprint
} from "./literatureIdentity.mjs";

const aggregateLiteratureProviders = new Set(["openalex", "semantic_scholar", "dblp"]);
const confirmedLiteratureProviders = new Set([
  "crossref",
  "arxiv",
  "openalex",
  "semantic_scholar",
  "openreview",
  "dblp",
  "pmlr"
]);
const literatureResolverActor = "literature_resolver";

export { AnnotationCommunityError } from "./annotationCommunityError.mjs";

export function assertExpectedReplyParent(parent, expectedParent) {
  if (!expectedParent) return;
  if (Number(parent.revision) !== expectedParent.revision || parent.visibility !== expectedParent.visibility ||
    (parent.organization_id ?? null) !== (expectedParent.organizationId ?? null)) {
    throw new AnnotationCommunityError("PARENT_ANNOTATION_REVISION_CONFLICT", 409);
  }
}

function normalizeIdentity(kind, value) {
  return normalizeLiteratureIdentifier(kind, value);
}

function normalizeTag(value) {
  return String(value ?? "").trim().replace(/^#/, "").replace(/\s+/g, " ").slice(0, 32);
}

function tagSlug(value) {
  return normalizeTag(value).toLocaleLowerCase("zh-CN").replace(/\s+/g, "-");
}

function uniqueTags(values) {
  return [...new Map(values.map(normalizeTag).filter(Boolean).map((name) => [tagSlug(name), name])).values()];
}

function textFeatures(value) {
  const normalized = String(value ?? "").normalize("NFKC").toLocaleLowerCase("zh-CN")
    .replace(/[\p{P}\p{S}\s]+/gu, " ").trim();
  const features = new Map();
  for (const token of normalized.split(" ").filter(Boolean)) {
    features.set(token, (features.get(token) ?? 0) + 2);
    const characters = [...token];
    for (let index = 0; index < characters.length - 1; index += 1) {
      const gram = characters.slice(index, index + 2).join("");
      features.set(gram, (features.get(gram) ?? 0) + 1);
    }
  }
  return features;
}

export function localSemanticSimilarity(left, right) {
  const a = textFeatures(left);
  const b = textFeatures(right);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const value of a.values()) normA += value * value;
  for (const value of b.values()) normB += value * value;
  for (const [feature, value] of a) dot += value * (b.get(feature) ?? 0);
  return normA && normB ? dot / Math.sqrt(normA * normB) : 0;
}

function initialsFor(name) {
  return [...String(name ?? "用户").trim()].slice(0, 2).join("") || "用户";
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

const legacyPublicationDigest = "0".repeat(64);

export function desktopAnnotationPublicationDigest(operation) {
  return createHash("sha256").update(desktopAnnotationPublicationPayload(operation)).digest("hex");
}

export function initializeAnnotationCommunitySqlite(db) {
  const hasLegacyLiteratureIdentities = Boolean(db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'literature_identities_v2'"
  ).get());
  db.exec("PRAGMA recursive_triggers = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS literature_records_v2 (id TEXT PRIMARY KEY, title TEXT NOT NULL, authors_json TEXT NOT NULL, publication_year INTEGER, version_kind TEXT, record_source TEXT NOT NULL DEFAULT 'legacy_metadata' CHECK(record_source IN ('legacy_metadata', 'public_registry', 'manual')), source_provider TEXT, confirmed_at TEXT, revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0), confirmation_status TEXT NOT NULL DEFAULT 'legacy_unverified' CHECK(confirmation_status IN ('confirmed', 'legacy_unverified')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS desktop_annotation_handoffs_v2 (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, payload_json TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, consumed_at TEXT);
    CREATE TABLE IF NOT EXISTS literature_record_versions_v2 (id TEXT PRIMARY KEY, literature_id TEXT NOT NULL REFERENCES literature_records_v2(id) ON DELETE CASCADE, revision INTEGER NOT NULL CHECK(revision > 0), snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json) AND json_type(snapshot_json) = 'object'), changed_by TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(literature_id, revision));
    CREATE TABLE IF NOT EXISTS literature_identifiers_v2 (id TEXT PRIMARY KEY, literature_id TEXT NOT NULL REFERENCES literature_records_v2(id) ON DELETE CASCADE, identifier_kind TEXT NOT NULL CHECK(identifier_kind IN ('doi', 'arxiv_id', 'semantic_scholar_id', 'openalex_id', 'openreview_id', 'dblp_key', 'pmlr_id', 'title_authors_year_hash')), identifier_role TEXT NOT NULL CHECK(identifier_role IN ('confirmable', 'candidate_alias')) CHECK((identifier_kind = 'title_authors_year_hash' AND identifier_role = 'candidate_alias') OR (identifier_kind IN ('doi', 'arxiv_id', 'semantic_scholar_id', 'openalex_id', 'openreview_id', 'dblp_key', 'pmlr_id') AND identifier_role = 'confirmable')), normalized_value TEXT NOT NULL, is_legacy_alias INTEGER NOT NULL DEFAULT 0 CHECK(is_legacy_alias IN (0, 1)), created_at TEXT NOT NULL, UNIQUE(literature_id, identifier_kind, normalized_value));
    CREATE TABLE IF NOT EXISTS literature_identity_claims_v2 (id TEXT PRIMARY KEY, identifier_id TEXT NOT NULL REFERENCES literature_identifiers_v2(id) ON DELETE CASCADE, provider TEXT NOT NULL CHECK(provider IN ('crossref', 'arxiv', 'openalex', 'semantic_scholar', 'openreview', 'dblp', 'pmlr')), provider_record_id TEXT NOT NULL, verification_status TEXT NOT NULL CHECK(verification_status = 'confirmed'), evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json) AND json_type(evidence_json) = 'object'), observed_at TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(provider, provider_record_id));
    CREATE TABLE IF NOT EXISTS literature_source_artifacts_v2 (artifact_hash TEXT PRIMARY KEY CHECK(artifact_hash GLOB 'sha256:*' AND length(artifact_hash) = 71), artifact_url TEXT NOT NULL, media_type TEXT NOT NULL CHECK(media_type = 'application/x-bibtex'), content BLOB NOT NULL CHECK(length(content) BETWEEN 1 AND 20971520), byte_length INTEGER NOT NULL CHECK(byte_length = length(content)), observed_at TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS literature_relations_v2 (id TEXT PRIMARY KEY, from_literature_id TEXT NOT NULL REFERENCES literature_records_v2(id) ON DELETE CASCADE, to_literature_id TEXT NOT NULL REFERENCES literature_records_v2(id) ON DELETE CASCADE, relation_type TEXT NOT NULL CHECK(relation_type IN ('is_preprint_of', 'version_of', 'translation_of')), provider TEXT NOT NULL CHECK(provider IN ('intuecho', 'crossref', 'arxiv', 'openalex', 'semantic_scholar', 'openreview', 'dblp', 'pmlr')), verification_status TEXT NOT NULL CHECK(verification_status = 'confirmed'), evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json) AND json_type(evidence_json) = 'object'), created_at TEXT NOT NULL, CHECK(from_literature_id <> to_literature_id), UNIQUE(from_literature_id, to_literature_id, relation_type));
    CREATE INDEX IF NOT EXISTS literature_relations_v2_from_idx ON literature_relations_v2(from_literature_id, relation_type, to_literature_id);
    CREATE INDEX IF NOT EXISTS literature_relations_v2_to_idx ON literature_relations_v2(to_literature_id, relation_type, from_literature_id);
    CREATE TRIGGER IF NOT EXISTS literature_record_versions_append_only_update_v2
    BEFORE UPDATE ON literature_record_versions_v2
    BEGIN
      SELECT RAISE(ABORT, 'literature_record_version_is_append_only');
    END;
    CREATE TRIGGER IF NOT EXISTS literature_record_versions_append_only_delete_v2
    BEFORE DELETE ON literature_record_versions_v2
    BEGIN
      SELECT RAISE(ABORT, 'literature_record_version_is_append_only');
    END;
    CREATE TRIGGER IF NOT EXISTS literature_source_artifacts_append_only_update_v2
    BEFORE UPDATE ON literature_source_artifacts_v2
    BEGIN
      SELECT RAISE(ABORT, 'literature_source_artifact_is_append_only');
    END;
    CREATE TRIGGER IF NOT EXISTS literature_source_artifacts_append_only_delete_v2
    BEFORE DELETE ON literature_source_artifacts_v2
    BEGIN
      SELECT RAISE(ABORT, 'literature_source_artifact_is_append_only');
    END;
    CREATE TRIGGER IF NOT EXISTS literature_records_record_source_insert_guard_v2
    BEFORE INSERT ON literature_records_v2
    WHEN NEW.record_source NOT IN ('legacy_metadata', 'public_registry', 'manual')
    BEGIN
      SELECT RAISE(ABORT, 'literature_record_source_invalid');
    END;
    CREATE TRIGGER IF NOT EXISTS literature_records_record_source_update_guard_v2
    BEFORE UPDATE OF record_source ON literature_records_v2
    WHEN NEW.record_source NOT IN ('legacy_metadata', 'public_registry', 'manual')
    BEGIN
      SELECT RAISE(ABORT, 'literature_record_source_invalid');
    END;
    CREATE TABLE IF NOT EXISTS community_user_profiles_v2 (user_id TEXT PRIMARY KEY, education_stage TEXT, revision INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS community_profile_institutions_v2 (user_id TEXT NOT NULL, institution_name TEXT NOT NULL, institution_type TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL, PRIMARY KEY(user_id, institution_name, institution_type));
    CREATE TABLE IF NOT EXISTS annotations_v2 (id TEXT PRIMARY KEY, parent_annotation_id TEXT, source_reply_id TEXT, body TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT NOT NULL, author_initials TEXT NOT NULL, author_profile_snapshot_json TEXT NOT NULL, visibility TEXT NOT NULL, organization_id TEXT, share_to_plaza INTEGER NOT NULL, helpful INTEGER NOT NULL DEFAULT 0, misleading INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, withdrawn_at TEXT);
    CREATE INDEX IF NOT EXISTS annotations_v2_plaza_idx ON annotations_v2(share_to_plaza, created_at DESC);
    CREATE INDEX IF NOT EXISTS annotations_v2_parent_idx ON annotations_v2(parent_annotation_id, created_at);
    CREATE TABLE IF NOT EXISTS annotation_targets_v2 (id TEXT PRIMARY KEY, annotation_id TEXT NOT NULL, literature_id TEXT NOT NULL, target_kind TEXT NOT NULL, position INTEGER NOT NULL, target_json TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS desktop_annotation_syncs_v2 (owner_id TEXT NOT NULL, queue_key TEXT NOT NULL, source_annotation_id TEXT NOT NULL, annotation_id TEXT NOT NULL UNIQUE, source_created_at TEXT NOT NULL, source_updated_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(owner_id, queue_key));
    CREATE TABLE IF NOT EXISTS desktop_annotation_publications_v2 (owner_id TEXT NOT NULL, queue_key TEXT NOT NULL, source_annotation_id TEXT NOT NULL, annotation_id TEXT NOT NULL UNIQUE, source_revision INTEGER NOT NULL CHECK(source_revision > 0), source_updated_at TEXT NOT NULL, operation_digest TEXT NOT NULL CHECK(length(operation_digest) = 64 AND operation_digest NOT GLOB '*[^0-9a-f]*'), state TEXT NOT NULL CHECK(state IN ('published', 'retracted')), remote_revision INTEGER NOT NULL CHECK(remote_revision > 0), synced_at TEXT NOT NULL, PRIMARY KEY(owner_id, queue_key));
    CREATE INDEX IF NOT EXISTS annotation_targets_v2_literature_idx ON annotation_targets_v2(literature_id, annotation_id);
    CREATE TABLE IF NOT EXISTS annotation_target_evidence_v2 (target_id TEXT NOT NULL, position INTEGER NOT NULL, literature_id TEXT NOT NULL, evidence_json TEXT NOT NULL, PRIMARY KEY(target_id, position));
    CREATE INDEX IF NOT EXISTS annotation_target_evidence_v2_literature_idx ON annotation_target_evidence_v2(literature_id, target_id);
    CREATE TABLE IF NOT EXISTS annotation_tags_v2 (annotation_id TEXT NOT NULL, tag_slug TEXT NOT NULL, tag_name TEXT NOT NULL, origin TEXT NOT NULL, state TEXT NOT NULL, confidence REAL, classifier_version TEXT, assigned_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(annotation_id, tag_slug, origin));
    CREATE TABLE IF NOT EXISTS annotation_tag_appeals_v2 (id TEXT PRIMARY KEY, annotation_id TEXT NOT NULL, tag_slug TEXT NOT NULL, submitted_by TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, resolved_by TEXT, resolution_reason TEXT, resolved_at TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS annotation_tag_appeals_v2_one_pending_idx ON annotation_tag_appeals_v2(annotation_id, tag_slug) WHERE status = 'pending';
    CREATE TABLE IF NOT EXISTS annotation_tag_appeal_audit_v2 (id TEXT PRIMARY KEY, appeal_id TEXT NOT NULL, annotation_id TEXT NOT NULL, tag_slug TEXT NOT NULL, decision TEXT NOT NULL, admin_user_id TEXT NOT NULL, reason TEXT NOT NULL, trace_id TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS annotation_signals_v2 (annotation_id TEXT NOT NULL, user_id TEXT NOT NULL, signal TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(annotation_id, user_id));
    CREATE TABLE IF NOT EXISTS annotation_ratings_v2 (annotation_id TEXT NOT NULL, user_id TEXT NOT NULL, rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(annotation_id, user_id));
    CREATE TABLE IF NOT EXISTS annotation_replies_v2 (id TEXT PRIMARY KEY, parent_annotation_id TEXT NOT NULL, derived_annotation_id TEXT UNIQUE, body TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT NOT NULL, author_initials TEXT NOT NULL, author_profile_snapshot_json TEXT NOT NULL, visibility TEXT NOT NULL, organization_id TEXT, revision INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, parent_deleted_at TEXT, moderated_at TEXT, moderation_reason TEXT, moderated_by TEXT);
    CREATE INDEX IF NOT EXISTS annotation_replies_v2_parent_idx ON annotation_replies_v2(parent_annotation_id, created_at);
    CREATE TABLE IF NOT EXISTS annotation_versions_v2 (id TEXT PRIMARY KEY, annotation_id TEXT NOT NULL, revision INTEGER NOT NULL, snapshot_json TEXT NOT NULL, changed_by TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(annotation_id, revision));
    CREATE TABLE IF NOT EXISTS annotation_reply_versions_v2 (id TEXT PRIMARY KEY, reply_id TEXT NOT NULL, revision INTEGER NOT NULL, snapshot_json TEXT NOT NULL, changed_by TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(reply_id, revision));
    CREATE TABLE IF NOT EXISTS annotation_saves_v2 (annotation_id TEXT NOT NULL, user_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(annotation_id, user_id));
    CREATE TABLE IF NOT EXISTS user_follows_v2 (follower_id TEXT NOT NULL, followed_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(follower_id, followed_id));
    CREATE TABLE IF NOT EXISTS direct_conversations_v2 (id TEXT PRIMARY KEY, first_user_id TEXT NOT NULL, second_user_id TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(first_user_id, second_user_id));
    CREATE TABLE IF NOT EXISTS direct_messages_v2 (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, sender_id TEXT NOT NULL, message_kind TEXT NOT NULL, body TEXT NOT NULL, invitation_json TEXT, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS direct_messages_v2_conversation_idx ON direct_messages_v2(conversation_id, created_at, id);
    CREATE TABLE IF NOT EXISTS direct_conversation_reads_v2 (conversation_id TEXT NOT NULL, user_id TEXT NOT NULL, last_read_message_id TEXT NOT NULL, last_read_at TEXT NOT NULL, PRIMARY KEY(conversation_id, user_id));
    CREATE TABLE IF NOT EXISTS annotation_moderation_audit_v2 (id TEXT PRIMARY KEY, annotation_id TEXT NOT NULL, linked_reply_id TEXT, action TEXT NOT NULL, reason TEXT NOT NULL, admin_user_id TEXT NOT NULL, trace_id TEXT NOT NULL, created_at TEXT NOT NULL);
  `);
  db.exec(`CREATE TABLE IF NOT EXISTS community_command_receipts (actor_id TEXT NOT NULL, operation_type TEXT NOT NULL, operation_id TEXT NOT NULL, body_digest TEXT NOT NULL, resource_id TEXT NOT NULL, target_id TEXT, committed_at TEXT NOT NULL, PRIMARY KEY(actor_id, operation_type, operation_id))`);
  for (const table of ["annotations_v2", "annotation_replies_v2"]) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some((column) => column.name === "collaboration_json")) db.exec(`ALTER TABLE ${table} ADD COLUMN collaboration_json TEXT`);
  }
  db.exec("CREATE INDEX IF NOT EXISTS annotations_v2_public_page_idx ON annotations_v2(created_at DESC, id DESC) WHERE share_to_plaza = 1 AND visibility = 'public' AND withdrawn_at IS NULL; CREATE INDEX IF NOT EXISTS literature_identifiers_v2_exact_lookup_idx ON literature_identifiers_v2(identifier_kind, normalized_value, literature_id)");
  const tagColumns = new Set(db.prepare("PRAGMA table_info(annotation_tags_v2)").all().map((column) => column.name));
  if (!tagColumns.has("source_scope_json")) db.exec("ALTER TABLE annotation_tags_v2 ADD COLUMN source_scope_json TEXT");
  const literatureColumns = new Set(db.prepare("PRAGMA table_info(literature_records_v2)").all().map((column) => column.name));
  if (!literatureColumns.has("record_source")) db.exec("ALTER TABLE literature_records_v2 ADD COLUMN record_source TEXT NOT NULL DEFAULT 'legacy_metadata'");
  if (!literatureColumns.has("source_provider")) db.exec("ALTER TABLE literature_records_v2 ADD COLUMN source_provider TEXT");
  if (!literatureColumns.has("confirmed_at")) db.exec("ALTER TABLE literature_records_v2 ADD COLUMN confirmed_at TEXT");
  if (!literatureColumns.has("revision")) db.exec("ALTER TABLE literature_records_v2 ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)");
  if (!literatureColumns.has("version_kind")) db.exec("ALTER TABLE literature_records_v2 ADD COLUMN version_kind TEXT");
  if (literatureColumns.has("document_type")) db.exec("UPDATE literature_records_v2 SET version_kind = document_type WHERE version_kind IS NULL");
  if (!literatureColumns.has("confirmation_status")) db.exec("ALTER TABLE literature_records_v2 ADD COLUMN confirmation_status TEXT NOT NULL DEFAULT 'legacy_unverified'");
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS literature_records_confirmation_status_insert_guard_v2
    BEFORE INSERT ON literature_records_v2
    WHEN NEW.confirmation_status NOT IN ('confirmed', 'legacy_unverified')
    BEGIN
      SELECT RAISE(ABORT, 'literature_confirmation_status_invalid');
    END;
    CREATE TRIGGER IF NOT EXISTS literature_records_confirmation_status_update_guard_v2
    BEFORE UPDATE OF confirmation_status ON literature_records_v2
    WHEN NEW.confirmation_status NOT IN ('confirmed', 'legacy_unverified')
    BEGIN
      SELECT RAISE(ABORT, 'literature_confirmation_status_invalid');
    END;
  `);
  const identifierTableInfo = db.prepare("PRAGMA table_info(literature_identifiers_v2)").all();
  const identifierColumns = new Set(identifierTableInfo.map((column) => column.name));
  if (!identifierColumns.has("id")) db.exec("ALTER TABLE literature_identifiers_v2 ADD COLUMN id TEXT");
  for (const identifier of db.prepare("SELECT rowid, * FROM literature_identifiers_v2 WHERE id IS NULL OR id = ''").all()) {
    const id = `literature_identifier_${createHash("sha256").update(`${identifier.literature_id}:${identifier.identifier_kind}:${identifier.normalized_value}`).digest("hex").slice(0, 32)}`;
    db.prepare("UPDATE literature_identifiers_v2 SET id = ? WHERE rowid = ?").run(id, identifier.rowid);
  }
  if (hasLegacyLiteratureIdentities) {
    for (const identity of db.prepare("SELECT * FROM literature_identities_v2 ORDER BY literature_id, identity_kind, identity_value").all()) {
      const value = normalizeIdentity(identity.identity_kind, identity.identity_value);
      const prior = db.prepare("SELECT literature_id FROM literature_identifiers_v2 WHERE identifier_kind = ? AND normalized_value = ?").get(identity.identity_kind, value);
      if (prior && prior.literature_id !== identity.literature_id) {
        throw new LiteratureIdentityConflictError("LITERATURE_IDENTIFIER_MIGRATION_CONFLICT");
      }
      const identifierId = `literature_identifier_${createHash("sha256").update(`${identity.literature_id}:${identity.identity_kind}:${value}`).digest("hex").slice(0, 32)}`;
      const isLegacyAlias = identity.identity_kind === "title_authors_year_hash" && !/^sha256:[a-f0-9]{64}$/.test(value) ? 1 : 0;
      if (identifierColumns.has("identifier_role")) {
        db.prepare("INSERT OR IGNORE INTO literature_identifiers_v2(id, literature_id, identifier_kind, identifier_role, normalized_value, is_legacy_alias, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(identifierId, identity.literature_id, identity.identity_kind, literatureIdentifierRole(identity.identity_kind), value, isLegacyAlias, identity.created_at);
      } else {
        db.prepare("INSERT OR IGNORE INTO literature_identifiers_v2(id, literature_id, identifier_kind, normalized_value, is_legacy_alias, created_at) VALUES (?, ?, ?, ?, ?, ?)")
          .run(identifierId, identity.literature_id, identity.identity_kind, value, isLegacyAlias, identity.created_at);
      }
    }
  }
  const claimColumns = new Set(db.prepare("PRAGMA table_info(literature_identity_claims_v2)").all().map((column) => column.name));
  const identifierIdIsPrimaryKey = db.prepare("PRAGMA table_info(literature_identifiers_v2)").all()
    .some((column) => column.name === "id" && column.pk === 1);
  const identifierRoleIsPresent = db.prepare("PRAGMA table_info(literature_identifiers_v2)").all()
    .some((column) => column.name === "identifier_role");
  const identifierSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'literature_identifiers_v2'").get()?.sql ?? "";
  const claimSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'literature_identity_claims_v2'").get()?.sql ?? "";
  const rebuildIdentifiers = !identifierIdIsPrimaryKey || !identifierRoleIsPresent ||
    /UNIQUE\s*\(\s*identifier_kind\s*,\s*normalized_value\s*\)/i.test(identifierSql) ||
    !identifierSql.includes("'openreview_id'") || !identifierSql.includes("'dblp_key'") || !identifierSql.includes("'pmlr_id'");
  const rebuildClaims = !claimColumns.has("identifier_id") ||
    !claimSql.includes("'openreview'") || !claimSql.includes("'dblp'") || !claimSql.includes("'pmlr'");
  if (rebuildIdentifiers || rebuildClaims) {
    db.transaction(() => {
      const identifierTable = rebuildIdentifiers ? "literature_identifiers_aligned_v2" : "literature_identifiers_v2";
      if (rebuildIdentifiers) {
        db.exec(`
          CREATE TABLE literature_identifiers_aligned_v2 (
            id TEXT PRIMARY KEY,
            literature_id TEXT NOT NULL REFERENCES literature_records_v2(id) ON DELETE CASCADE,
            identifier_kind TEXT NOT NULL CHECK(identifier_kind IN ('doi', 'arxiv_id', 'semantic_scholar_id', 'openalex_id', 'openreview_id', 'dblp_key', 'pmlr_id', 'title_authors_year_hash')),
            identifier_role TEXT NOT NULL CHECK(identifier_role IN ('confirmable', 'candidate_alias')),
            normalized_value TEXT NOT NULL,
            is_legacy_alias INTEGER NOT NULL DEFAULT 0 CHECK(is_legacy_alias IN (0, 1)),
            created_at TEXT NOT NULL,
            CHECK((identifier_kind = 'title_authors_year_hash' AND identifier_role = 'candidate_alias') OR (identifier_kind IN ('doi', 'arxiv_id', 'semantic_scholar_id', 'openalex_id', 'openreview_id', 'dblp_key', 'pmlr_id') AND identifier_role = 'confirmable')),
            UNIQUE(literature_id, identifier_kind, normalized_value)
          );
        `);
        const insertIdentifier = db.prepare("INSERT INTO literature_identifiers_aligned_v2(id, literature_id, identifier_kind, identifier_role, normalized_value, is_legacy_alias, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
        for (const identifier of db.prepare("SELECT * FROM literature_identifiers_v2 ORDER BY literature_id, identifier_kind, normalized_value").all()) {
          insertIdentifier.run(
            identifier.id,
            identifier.literature_id,
            identifier.identifier_kind,
            literatureIdentifierRole(identifier.identifier_kind),
            identifier.normalized_value,
            identifier.is_legacy_alias,
            identifier.created_at
          );
        }
      }
      db.exec(`
      CREATE TABLE literature_identity_claims_aligned_v2 (
        id TEXT PRIMARY KEY,
        identifier_id TEXT NOT NULL REFERENCES ${identifierTable}(id) ON DELETE CASCADE,
        provider TEXT NOT NULL CHECK(provider IN ('crossref', 'arxiv', 'openalex', 'semantic_scholar', 'openreview', 'dblp', 'pmlr')),
        provider_record_id TEXT NOT NULL,
        verification_status TEXT NOT NULL CHECK(verification_status = 'confirmed'),
        evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json) AND json_type(evidence_json) = 'object'),
        observed_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(provider, provider_record_id)
      )
      `);
      for (const claim of db.prepare("SELECT * FROM literature_identity_claims_v2 ORDER BY id").all()) {
        let identifierId = claim.identifier_id;
        if (!identifierId) {
          const identifiers = db.prepare(`SELECT id, identifier_kind AS kind, normalized_value AS value FROM ${identifierTable} WHERE literature_id = ? ORDER BY identifier_kind, normalized_value`).all(claim.literature_id);
          identifierId = selectLiteratureClaimIdentifier(identifiers, claim.provider)?.id;
        }
        if (!identifierId) throw new LiteratureIdentityConflictError("LITERATURE_CLAIM_IDENTIFIER_MIGRATION_FAILED");
        db.prepare("INSERT INTO literature_identity_claims_aligned_v2(id, identifier_id, provider, provider_record_id, verification_status, evidence_json, observed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(claim.id, identifierId, claim.provider, claim.provider_record_id, claim.verification_status, claim.evidence_json, claim.observed_at, claim.created_at);
      }
      db.exec("DROP TABLE literature_identity_claims_v2");
      if (rebuildIdentifiers) {
        db.exec("DROP TABLE literature_identifiers_v2");
        db.exec("ALTER TABLE literature_identifiers_aligned_v2 RENAME TO literature_identifiers_v2");
      }
      db.exec("ALTER TABLE literature_identity_claims_aligned_v2 RENAME TO literature_identity_claims_v2");
    })();
  }
  db.exec(`
    UPDATE literature_identifiers_v2
       SET is_legacy_alias = 1
     WHERE identifier_kind = 'arxiv_id'
       AND normalized_value NOT GLOB '*v[1-9]'
       AND normalized_value NOT GLOB '*v[1-9][0-9]*'
  `);
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS literature_identifiers_v2_confirmable_kind_value_idx ON literature_identifiers_v2(identifier_kind, normalized_value) WHERE identifier_role = 'confirmable' AND NOT (identifier_kind = 'arxiv_id' AND is_legacy_alias = 1)");
  db.exec("CREATE INDEX IF NOT EXISTS literature_identity_claims_v2_identifier_idx ON literature_identity_claims_v2(identifier_id, observed_at DESC)");
  const relationSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'literature_relations_v2'").get()?.sql ?? "";
  if (!relationSql.includes("'openreview'") || !relationSql.includes("'dblp'") || !relationSql.includes("'pmlr'")) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE literature_relations_aligned_v2 (
          id TEXT PRIMARY KEY,
          from_literature_id TEXT NOT NULL REFERENCES literature_records_v2(id) ON DELETE CASCADE,
          to_literature_id TEXT NOT NULL REFERENCES literature_records_v2(id) ON DELETE CASCADE,
          relation_type TEXT NOT NULL CHECK(relation_type IN ('is_preprint_of', 'version_of', 'translation_of')),
          provider TEXT NOT NULL CHECK(provider IN ('intuecho', 'crossref', 'arxiv', 'openalex', 'semantic_scholar', 'openreview', 'dblp', 'pmlr')),
          verification_status TEXT NOT NULL CHECK(verification_status = 'confirmed'),
          evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json) AND json_type(evidence_json) = 'object'),
          created_at TEXT NOT NULL,
          CHECK(from_literature_id <> to_literature_id),
          UNIQUE(from_literature_id, to_literature_id, relation_type)
        );
        INSERT INTO literature_relations_aligned_v2 SELECT * FROM literature_relations_v2;
        DROP TABLE literature_relations_v2;
        ALTER TABLE literature_relations_aligned_v2 RENAME TO literature_relations_v2;
      `);
    })();
  }
  db.exec("CREATE INDEX IF NOT EXISTS literature_relations_v2_from_idx ON literature_relations_v2(from_literature_id, relation_type, to_literature_id)");
  db.exec("CREATE INDEX IF NOT EXISTS literature_relations_v2_to_idx ON literature_relations_v2(to_literature_id, relation_type, from_literature_id)");
  db.exec(`
    UPDATE literature_records_v2
       SET confirmation_status = 'legacy_unverified'
     WHERE source_provider = 'arxiv'
       AND confirmation_status = 'confirmed'
       AND NOT EXISTS (
         SELECT 1 FROM literature_identifiers_v2 identifier
          WHERE identifier.literature_id = literature_records_v2.id
            AND identifier.identifier_kind = 'arxiv_id'
            AND identifier.is_legacy_alias = 0
       );
    UPDATE literature_records_v2
       SET confirmation_status = 'confirmed'
     WHERE record_source = 'public_registry'
       AND (
         (source_provider = 'crossref' AND EXISTS (
           SELECT 1 FROM literature_identifiers_v2 identifier
            WHERE identifier.literature_id = literature_records_v2.id AND identifier.identifier_kind = 'doi'
         ))
         OR (source_provider = 'arxiv' AND EXISTS (
           SELECT 1 FROM literature_identifiers_v2 identifier
            WHERE identifier.literature_id = literature_records_v2.id
              AND identifier.identifier_kind = 'arxiv_id'
              AND identifier.is_legacy_alias = 0
         ))
         OR (source_provider = 'openreview' AND EXISTS (
           SELECT 1 FROM literature_identifiers_v2 identifier
            WHERE identifier.literature_id = literature_records_v2.id AND identifier.identifier_kind = 'openreview_id'
         ))
         OR (source_provider = 'pmlr' AND EXISTS (
           SELECT 1 FROM literature_identifiers_v2 identifier
            WHERE identifier.literature_id = literature_records_v2.id AND identifier.identifier_kind = 'pmlr_id'
         ))
         OR (source_provider IN ('openalex', 'semantic_scholar', 'dblp') AND (
           EXISTS (
             SELECT 1 FROM literature_identity_claims_v2 claim
             JOIN literature_identifiers_v2 claim_identifier ON claim_identifier.id = claim.identifier_id
              WHERE claim_identifier.literature_id = literature_records_v2.id
                AND claim.provider IN ('openalex', 'semantic_scholar', 'dblp')
                AND (
                  NULLIF(json_extract(claim.evidence_json, '$.candidateKey'), '') IS NOT NULL
                  OR json_extract(claim.evidence_json, '$.confirmationBasis') IN (
                    'user_selected_refetch',
                    'independent_aggregate_bibliography',
                    'independent_provider_bibliography'
                  )
                )
           )
           OR 2 <= (
             SELECT count(DISTINCT claim.provider)
               FROM literature_identity_claims_v2 claim
               JOIN literature_identifiers_v2 claim_identifier ON claim_identifier.id = claim.identifier_id
              WHERE claim_identifier.literature_id = literature_records_v2.id
                AND claim.provider IN ('openalex', 'semantic_scholar', 'dblp')
           )
         ))
       )
  `);
  const downgradeLiterature = db.prepare("UPDATE literature_records_v2 SET confirmation_status = 'legacy_unverified' WHERE id = ?");
  const storedIdentifiers = db.prepare("SELECT identifier_kind AS kind, identifier_role AS role, normalized_value AS value, is_legacy_alias FROM literature_identifiers_v2 WHERE literature_id = ?");
  for (const record of db.prepare("SELECT id FROM literature_records_v2 WHERE confirmation_status = 'confirmed'").all()) {
    if (!storedIdentifiers.all(record.id).some(isConcreteConfirmableLiteratureIdentifier)) {
      downgradeLiterature.run(record.id);
    }
  }
  for (const row of db.prepare(`
    SELECT literature.*
      FROM literature_records_v2 literature
     WHERE literature.confirmation_status = 'confirmed'
       AND literature.source_provider IN ('crossref', 'arxiv', 'openalex', 'semantic_scholar', 'openreview', 'dblp', 'pmlr')
  `).all()) {
    const observedAt = row.confirmed_at ?? row.updated_at;
    const providerIdentifierKind = {
      arxiv: "arxiv_id",
      crossref: "doi",
      openalex: "openalex_id",
      semantic_scholar: "semantic_scholar_id",
      openreview: "openreview_id",
      dblp: "dblp_key",
      pmlr: "pmlr_id"
    }[row.source_provider];
    const providerIdentifier = db.prepare("SELECT id, identifier_kind AS kind, normalized_value AS value FROM literature_identifiers_v2 WHERE literature_id = ? AND identifier_kind = ? ORDER BY normalized_value LIMIT 1").get(row.id, providerIdentifierKind);
    const identifiers = db.prepare("SELECT id, identifier_kind AS kind, normalized_value AS value FROM literature_identifiers_v2 WHERE literature_id = ? ORDER BY identifier_kind, normalized_value").all(row.id);
    const claimIdentifier = selectLiteratureClaimIdentifier(identifiers, row.source_provider);
    if (!providerIdentifier || !claimIdentifier) continue;
    db.prepare("INSERT OR IGNORE INTO literature_identity_claims_v2(id, identifier_id, provider, provider_record_id, verification_status, evidence_json, observed_at, created_at) VALUES (?, ?, ?, ?, 'confirmed', ?, ?, ?)")
      .run(`literature_claim_${createHash("sha256").update(`${row.id}:${row.source_provider}:${providerIdentifier.value}`).digest("hex").slice(0, 32)}`, claimIdentifier.id, row.source_provider, providerIdentifier.value, JSON.stringify({ migration: "sqlite_source_confirmed_identity" }), observedAt, observedAt);
  }
  const targetColumns = new Set(db.prepare("PRAGMA table_info(annotation_targets_v2)").all().map((column) => column.name));
  if (!targetColumns.has("position")) {
    db.exec("ALTER TABLE annotation_targets_v2 ADD COLUMN position INTEGER NOT NULL DEFAULT 0");
    db.exec(`
      UPDATE annotation_targets_v2 AS target SET position = (
        SELECT count(*) - 1 FROM annotation_targets_v2 AS prior
         WHERE prior.annotation_id = target.annotation_id
           AND (prior.created_at < target.created_at OR (prior.created_at = target.created_at AND prior.id <= target.id))
      )
    `);
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS annotation_targets_v2_position_idx ON annotation_targets_v2(annotation_id, position)");
  const appealColumns = new Set(db.prepare("PRAGMA table_info(annotation_tag_appeals_v2)").all().map((column) => column.name));
  if (!appealColumns.has("resolved_by")) db.exec("ALTER TABLE annotation_tag_appeals_v2 ADD COLUMN resolved_by TEXT");
  if (!appealColumns.has("resolution_reason")) db.exec("ALTER TABLE annotation_tag_appeals_v2 ADD COLUMN resolution_reason TEXT");
  if (!appealColumns.has("submitted_visibility")) db.exec("ALTER TABLE annotation_tag_appeals_v2 ADD COLUMN submitted_visibility TEXT");
  if (!appealColumns.has("submitted_organization_id")) db.exec("ALTER TABLE annotation_tag_appeals_v2 ADD COLUMN submitted_organization_id TEXT");
  if (!appealColumns.has("submitted_revision")) db.exec("ALTER TABLE annotation_tag_appeals_v2 ADD COLUMN submitted_revision INTEGER");
  const annotationColumns = new Set(db.prepare("PRAGMA table_info(annotations_v2)").all().map((column) => column.name));
  if (!annotationColumns.has("contribution_json")) db.exec("ALTER TABLE annotations_v2 ADD COLUMN contribution_json TEXT NOT NULL DEFAULT '{}'");
  if (!annotationColumns.has("source_reply_id")) db.exec("ALTER TABLE annotations_v2 ADD COLUMN source_reply_id TEXT");
  const replyColumns = new Set(db.prepare("PRAGMA table_info(annotation_replies_v2)").all().map((column) => column.name));
  if (!replyColumns.has("moderated_at")) db.exec("ALTER TABLE annotation_replies_v2 ADD COLUMN moderated_at TEXT");
  if (!replyColumns.has("moderation_reason")) db.exec("ALTER TABLE annotation_replies_v2 ADD COLUMN moderation_reason TEXT");
  if (!replyColumns.has("moderated_by")) db.exec("ALTER TABLE annotation_replies_v2 ADD COLUMN moderated_by TEXT");
  const moderationAuditColumns = new Set(db.prepare("PRAGMA table_info(annotation_moderation_audit_v2)").all().map((column) => column.name));
  for (const table of ["annotation_moderation_audit_v2", "annotation_tag_appeal_audit_v2"]) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.some((column) => column.name === "platform_public")) db.exec(`ALTER TABLE ${table} ADD COLUMN platform_public INTEGER`);
  }
  if (!moderationAuditColumns.has("linked_reply_id")) db.exec("ALTER TABLE annotation_moderation_audit_v2 ADD COLUMN linked_reply_id TEXT");
  const publicationColumns = new Set(db.prepare("PRAGMA table_info(desktop_annotation_publications_v2)").all().map((column) => column.name));
  if (!publicationColumns.has("operation_digest")) {
    db.exec(`ALTER TABLE desktop_annotation_publications_v2 ADD COLUMN operation_digest TEXT NOT NULL DEFAULT '${legacyPublicationDigest}' CHECK(length(operation_digest) = 64 AND operation_digest NOT GLOB '*[^0-9a-f]*')`);
  }
  for (const row of db.prepare("SELECT * FROM literature_records_v2").all()) {
    if (db.prepare("SELECT 1 FROM literature_record_versions_v2 WHERE literature_id = ? AND revision = ?").get(row.id, row.revision)) continue;
    const identifiers = row.confirmation_status === "confirmed" || !hasLegacyLiteratureIdentities
      ? db.prepare("SELECT identifier_kind AS kind, identifier_role AS role, CASE identifier_role WHEN 'candidate_alias' THEN 'metadata' ELSE 'public_registry' END AS source, normalized_value AS value FROM literature_identifiers_v2 WHERE literature_id = ? ORDER BY identifier_kind, normalized_value").all(row.id)
      : db.prepare("SELECT identity_kind AS kind, identity_source AS source, identity_value AS value FROM literature_identities_v2 WHERE literature_id = ? ORDER BY identity_kind, identity_value").all(row.id);
    const snapshot = {
      authors: parseJson(row.authors_json, []),
      ...(row.version_kind ? { documentType: row.version_kind } : {}),
      identifiers,
      literatureId: row.id,
      ...(row.confirmation_status !== "confirmed"
        ? { recordSource: row.record_source, status: "legacy_unverified" }
        : { provenance: { confirmedAt: row.confirmed_at ?? row.updated_at, mode: "public_registry" }, revision: row.revision, status: "confirmed" }),
      title: row.title,
      ...(row.publication_year === null || row.publication_year === undefined ? {} : { year: row.publication_year })
    };
    db.prepare("INSERT INTO literature_record_versions_v2(id, literature_id, revision, snapshot_json, changed_by, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(`literature_record_version_${row.id}`, row.id, row.revision, JSON.stringify(snapshot), "migration_011", row.updated_at);
  }
  if (hasLegacyLiteratureIdentities) {
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS literature_identities_read_only_insert_v2
      BEFORE INSERT ON literature_identities_v2 BEGIN
        SELECT RAISE(ABORT, 'legacy_literature_identity_is_read_only');
      END;
      CREATE TRIGGER IF NOT EXISTS literature_identities_read_only_update_v2
      BEFORE UPDATE ON literature_identities_v2 BEGIN
        SELECT RAISE(ABORT, 'legacy_literature_identity_is_read_only');
      END;
      CREATE TRIGGER IF NOT EXISTS literature_identities_read_only_delete_v2
      BEFORE DELETE ON literature_identities_v2 BEGIN
        SELECT RAISE(ABORT, 'legacy_literature_identity_is_read_only');
      END;
    `);
  }
}

export class SqliteAnnotationCommunityRepository {
  constructor(db, { authorizeOrganizationAccess, authorizeOrganizationInvitation, authorizeOrganizationVisibility, listOrganizations } = {}) {
    this.db = db;
    this.hasLegacyLiteratureIdentities = Boolean(db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'literature_identities_v2'"
    ).get());
    this.authorizeOrganizationAccess = authorizeOrganizationAccess;
    this.authorizeOrganizationInvitation = authorizeOrganizationInvitation;
    this.authorizeOrganizationVisibility = authorizeOrganizationVisibility;
    this.listOrganizations = listOrganizations;
    initializeAnnotationCommunitySqlite(db);
    initializeSqliteCommunityGovernance(db);
  }

  profile(userId) {
    const row = this.db.prepare("SELECT * FROM community_user_profiles_v2 WHERE user_id = ?").get(userId);
    const institutions = this.db.prepare("SELECT institution_name AS name FROM community_profile_institutions_v2 WHERE user_id = ? ORDER BY position").all(userId);
    return {
      educationStage: row?.education_stage ?? null,
      institutions,
      revision: row?.revision ?? 0
    };
  }

  async findLiteratureByIdentifiers(identifiers) {
    const literatureIds = this.#matchingLiteratureIds(identifiers);
    if (literatureIds.size > 1) throw new LiteratureIdentityConflictError("LITERATURE_IDENTITY_CONFLICT");
    const id = [...literatureIds][0];
    return id ? this.#literatureRecord(id) : null;
  }

  async findLiteratureById(literatureId) {
    const id = String(literatureId ?? "").trim();
    return id ? this.#literatureRecord(id) : null;
  }

  async searchStoredLiterature(query, limit = 10) {
    const bounded = Math.max(1, Math.min(Number(limit) || 10, 10));
    const value = String(query ?? "").trim();
    if (!value) return [];
    const pattern = `%${value}%`;
    const rows = this.db.prepare(`
      SELECT DISTINCT literature.id
        FROM literature_records_v2 literature
        LEFT JOIN literature_identifiers_v2 identifier ON identifier.literature_id = literature.id
       WHERE literature.confirmation_status = 'confirmed'
         AND (literature.title LIKE ? OR literature.authors_json LIKE ? OR identifier.normalized_value LIKE ?)
       ORDER BY literature.id
       LIMIT ?
    `).all(pattern, pattern, pattern, bounded);
    return rows.map((row) => this.#literatureRecord(row.id)).filter(Boolean);
  }

  async confirmRefetchedLiterature(owner, verifiedCandidate) {
    const provider = verifiedCandidate?.provider;
    const record = verifiedCandidate?.record;
    if (!confirmedLiteratureProviders.has(provider) ||
      !verifiedCandidate?.candidateKey || !record || !Array.isArray(record.identifiers)) {
      throw new AnnotationCommunityError("LITERATURE_CANDIDATE_NOT_FOUND", 404);
    }
    const primary = record.identifiers[0];
    if (!primary || !isConfirmableLiteratureIdentifierKind(primary.kind) || primary.source !== "public_registry") {
      throw new AnnotationCommunityError("LITERATURE_CANDIDATE_NOT_FOUND", 404);
    }
    if (primary.kind === "arxiv_id" && !isVersionSpecificArxivIdentifier(primary.value)) {
      throw new AnnotationCommunityError("LITERATURE_CANDIDATE_NOT_FOUND", 404);
    }
    const expectedKey = `${provider}:${primary.kind}:${normalizeIdentity(primary.kind, primary.value)}`;
    if (verifiedCandidate.candidateKey !== expectedKey) throw new AnnotationCommunityError("LITERATURE_CANDIDATE_NOT_FOUND", 404);
    return this.#confirmLiterature(owner, verifiedCandidate);
  }

  async #confirmLiterature(owner, verifiedCandidate) {
    const { provider, record } = verifiedCandidate;
    const ownerId = typeof owner === "string" ? owner : owner?.id;
    if (!ownerId) throw new AnnotationCommunityError("LITERATURE_CONFIRMATION_OWNER_REQUIRED");
    const evidenceCandidates = [verifiedCandidate, ...(Array.isArray(verifiedCandidate.corroborations) ? verifiedCandidate.corroborations : [])];
    const sourceArtifacts = evidenceCandidates.map(normalizeLiteratureSourceArtifact).filter(Boolean);
    if (new Set(evidenceCandidates.map((candidate) => candidate?.provider)).size !== evidenceCandidates.length) {
      throw new AnnotationCommunityError("LITERATURE_CONFIRMATION_INVALID");
    }
    for (const candidate of evidenceCandidates) {
      const candidateRecord = candidate?.record;
      const primary = candidateRecord?.identifiers?.[0];
      if (!confirmedLiteratureProviders.has(candidate?.provider) || !candidate?.candidateKey || !primary ||
        !isConfirmableLiteratureIdentifierKind(primary.kind) ||
        (primary.kind === "arxiv_id" && !isVersionSpecificArxivIdentifier(primary.value)) ||
        primary.source !== "public_registry" || candidateRecord.identifiers.some((identifier) => identifier.source !== "public_registry")) {
        throw new AnnotationCommunityError("LITERATURE_CONFIRMATION_INVALID");
      }
      const expectedKey = primary ? `${candidate.provider}:${primary.kind}:${normalizeIdentity(primary.kind, primary.value)}` : "";
      if (candidate.candidateKey !== expectedKey || hasCrossVersionIdentifierConflict(candidateRecord)) {
        throw new LiteratureIdentityConflictError("LITERATURE_IDENTITY_CONFLICT");
      }
      if (candidate.provider === "pmlr" && !normalizeLiteratureSourceEvidence(candidate)) {
        throw new AnnotationCommunityError("LITERATURE_CONFIRMATION_INVALID");
      }
      if (candidate !== verifiedCandidate && !sameLiteratureVersionBibliography(record, candidateRecord)) {
        throw new LiteratureIdentityConflictError("LITERATURE_IDENTITY_CONFLICT");
      }
    }
    const input = {
      authors: [...(record.authors ?? [])],
      documentType: record.documentType,
      identifiers: evidenceCandidates.flatMap((candidate) => candidate.record.identifiers.map((identifier) => ({ ...identifier }))),
      title: record.title,
      year: record.year
    };
    if (!input.identifiers.some((identifier) => isConfirmableLiteratureIdentifierKind(identifier.kind))) {
      throw new AnnotationCommunityError("LITERATURE_IDENTITY_REQUIRED");
    }
    const providerIdentifiers = [...new Map(input.identifiers
      .filter((identifier) => isConfirmableLiteratureIdentifierKind(identifier.kind))
      .map((identifier) => {
      const value = normalizeIdentity(identifier.kind, identifier.value);
      return [`${identifier.kind}:${value}`, { ...identifier, value }];
    })).values()].filter((identifier) => identifier.kind !== "arxiv_id" || isVersionSpecificArxivIdentifier(identifier.value));
    if (!providerIdentifiers.some((identifier) => isConfirmableLiteratureIdentifierKind(identifier.kind))) {
      throw new AnnotationCommunityError("LITERATURE_IDENTITY_REQUIRED");
    }
    let bibliographyAlias = null;
    try {
      bibliographyAlias = {
        kind: "title_authors_year_hash",
        source: "metadata",
        value: titleAuthorsYearFingerprint(input)
      };
    } catch {
      // Incomplete bibliographies cannot produce a candidate alias.
    }
    const normalized = bibliographyAlias ? [...providerIdentifiers, bibliographyAlias] : providerIdentifiers;
    return this.db.transaction(() => {
      const providerRecords = evidenceCandidates.map((candidate) => ({
        candidate,
        providerRecordId: normalizeIdentity(candidate.record.identifiers[0].kind, candidate.record.identifiers[0].value)
      }));
      const identityMatches = this.#matchingLiteratureIds(providerIdentifiers);
      const bibliographyMatches = bibliographyAlias ? this.#matchingLiteratureIds([bibliographyAlias], true, true) : new Set();
      const existingClaims = providerRecords.map(({ candidate, providerRecordId }) => this.db.prepare(`
          SELECT identifier.literature_id, claim.identifier_id
            FROM literature_identity_claims_v2 claim
            JOIN literature_identifiers_v2 identifier ON identifier.id = claim.identifier_id
           WHERE claim.provider = ? AND claim.provider_record_id = ?
        `).get(candidate.provider, providerRecordId));
      const matched = new Set(identityMatches);
      for (const literatureId of bibliographyMatches) {
        const existingRecord = this.#literatureRecord(literatureId);
        if (existingRecord && sameLiteratureVersionBibliography(input, existingRecord)) matched.add(literatureId);
      }
      for (const existingClaim of existingClaims) if (existingClaim) matched.add(existingClaim.literature_id);
      const providerBibliographyMatches = new Set();
      for (const candidate of evidenceCandidates) {
        for (const literatureId of this.#independentProviderBibliographyMatches(input, candidate.provider)) {
          providerBibliographyMatches.add(literatureId);
        }
      }
      for (const literatureId of providerBibliographyMatches) {
        matched.add(literatureId);
      }
      if (matched.size > 1) throw new LiteratureIdentityConflictError("LITERATURE_IDENTITY_CONFLICT");
      const now = new Date().toISOString();
      for (const artifact of sourceArtifacts) {
        this.db.prepare("INSERT OR IGNORE INTO literature_source_artifacts_v2(artifact_hash, artifact_url, media_type, content, byte_length, observed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(artifact.artifactHash, artifact.artifactUrl, artifact.mediaType, artifact.content, artifact.byteLength, now, now);
      }
      const literatureId = [...matched][0] ?? `literature_${randomUUID()}`;
      const existing = matched.size ? this.db.prepare("SELECT * FROM literature_records_v2 WHERE id = ?").get(literatureId) : null;
      if (existing && !sameLiteratureBibliography(input, {
        authors: parseJson(existing.authors_json, []),
        title: existing.title,
        year: existing.publication_year
      })) throw new LiteratureIdentityConflictError("LITERATURE_IDENTITY_CONFLICT");
      if (!existing) {
        this.db.prepare(`INSERT INTO literature_records_v2(id, title, authors_json, publication_year, version_kind, record_source, source_provider, confirmed_at, revision, confirmation_status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'public_registry', ?, ?, 1, 'confirmed', ?, ?)`)
          .run(literatureId, input.title, JSON.stringify(input.authors), input.year ?? null, input.documentType ?? null, provider, now, now, now);
      } else {
        const existingIdentifiers = this.db.prepare("SELECT identifier_kind, normalized_value FROM literature_identifiers_v2 WHERE literature_id = ?").all(literatureId);
        const existingKeys = new Set(existingIdentifiers.map((identifier) => `${identifier.identifier_kind}:${identifier.normalized_value}`));
        const newAlias = normalized.some((identifier) => !existingKeys.has(`${identifier.kind}:${identifier.value}`));
        const changed = existing.title !== input.title || existing.authors_json !== JSON.stringify(input.authors) || existing.publication_year !== (input.year ?? null) || existing.version_kind !== (input.documentType ?? null) || existing.confirmation_status !== "confirmed" || newAlias;
        if (changed) {
          const current = this.#literatureSnapshot(literatureId);
          const revision = Number(existing.revision ?? 1);
          this.db.prepare("INSERT OR IGNORE INTO literature_record_versions_v2(id, literature_id, revision, snapshot_json, changed_by, created_at) VALUES (?, ?, ?, ?, ?, ?)")
            .run(`literature_record_version_${randomUUID()}`, literatureId, revision, JSON.stringify(current), literatureResolverActor, now);
          this.db.prepare(`UPDATE literature_records_v2 SET title = ?, authors_json = ?, publication_year = ?, version_kind = ?, record_source = 'public_registry', source_provider = CASE WHEN confirmation_status = 'confirmed' THEN source_provider ELSE ? END, confirmed_at = ?, revision = ?, confirmation_status = 'confirmed', updated_at = ? WHERE id = ?`)
            .run(input.title, JSON.stringify(input.authors), input.year ?? null, input.documentType ?? null, provider, now, revision + 1, now, literatureId);
        }
      }
      for (const identifier of normalized) {
        this.db.prepare("INSERT OR IGNORE INTO literature_identifiers_v2(id, literature_id, identifier_kind, identifier_role, normalized_value, is_legacy_alias, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)")
          .run(`literature_identifier_${randomUUID()}`, literatureId, identifier.kind, literatureIdentifierRole(identifier.kind), identifier.value, now);
      }
      const storedIdentifiers = this.db.prepare("SELECT id, identifier_kind AS kind, normalized_value AS value FROM literature_identifiers_v2 WHERE literature_id = ? ORDER BY identifier_kind, normalized_value").all(literatureId);
      for (const { candidate, providerRecordId } of providerRecords) {
        const claimIdentifier = selectLiteratureClaimIdentifier(storedIdentifiers, candidate.provider);
        if (!claimIdentifier?.id) throw new AnnotationCommunityError("LITERATURE_IDENTITY_REQUIRED");
        const relations = normalizeLiteratureRelations(candidate.relations);
        const claimEvidence = {
          candidateKey: candidate.candidateKey,
          confirmationBasis: evidenceCandidates.length > 1 || providerBibliographyMatches.size > 0
            ? "independent_provider_bibliography"
            : aggregateLiteratureProviders.has(candidate.provider)
              ? "user_selected_refetch"
              : "primary_registry_refetch",
          ...(candidate.recordUrl ? { recordUrl: candidate.recordUrl } : {}),
          ...(relations.length ? { relations } : {}),
          ...(normalizeLiteratureSourceEvidence(candidate) ? { sourceEvidence: normalizeLiteratureSourceEvidence(candidate) } : {}),
          sourceTier: new Set(["crossref", "arxiv", "openreview", "pmlr"]).has(candidate.provider) ? "primary" : "aggregate"
        };
        this.db.prepare(`INSERT INTO literature_identity_claims_v2(id, identifier_id, provider, provider_record_id, verification_status, evidence_json, observed_at, created_at)
          VALUES (?, ?, ?, ?, 'confirmed', ?, ?, ?)
          ON CONFLICT(provider, provider_record_id) DO UPDATE SET
            identifier_id = excluded.identifier_id,
            verification_status = excluded.verification_status,
            evidence_json = excluded.evidence_json,
            observed_at = excluded.observed_at
          WHERE EXISTS (
            SELECT 1 FROM literature_identifiers_v2 current_identifier
             WHERE current_identifier.id = literature_identity_claims_v2.identifier_id
               AND current_identifier.literature_id = ?
          )`)
          .run(`literature_claim_${randomUUID()}`, claimIdentifier.id, candidate.provider, providerRecordId, JSON.stringify(claimEvidence), now, now, literatureId);
        this.#confirmEvidenceRelations(literatureId, candidate.provider, candidate.candidateKey, relations, now);
      }
      this.#backfillEvidenceRelations(normalized, literatureId, now);
      if (!existing) {
        const snapshot = JSON.stringify(this.#literatureRecord(literatureId));
        this.db.prepare("INSERT INTO literature_record_versions_v2(id, literature_id, revision, snapshot_json, changed_by, created_at) VALUES (?, ?, 1, ?, ?, ?)")
          .run(`literature_record_version_${randomUUID()}`, literatureId, snapshot, literatureResolverActor, now);
      }
      return this.#literatureRecord(literatureId);
    })();
  }

  async verifyLiteratureProjection(literatureId, revision) {
    const record = this.#literatureRecord(String(literatureId ?? "").trim());
    return record && record.revision === revision ? record : null;
  }

  async confirmLiteratureRelation(input) {
    const from = this.#literatureRecord(input?.fromLiteratureId);
    const to = this.#literatureRecord(input?.toLiteratureId);
    if (!from || !to || from.literatureId === to.literatureId) throw new AnnotationCommunityError("LITERATURE_RELATION_INVALID");
    if (!input?.evidence || typeof input.evidence !== "object" || Array.isArray(input.evidence) ||
      Object.keys(input.evidence).length === 0) {
      throw new AnnotationCommunityError("LITERATURE_RELATION_EVIDENCE_REQUIRED");
    }
    const now = new Date().toISOString();
    this.db.prepare("INSERT OR IGNORE INTO literature_relations_v2(id, from_literature_id, to_literature_id, relation_type, provider, verification_status, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, 'confirmed', ?, ?)")
      .run(`literature_relation_${randomUUID()}`, from.literatureId, to.literatureId, input.relationType, input.provider, JSON.stringify(input.evidence), now);
    return this.db.prepare("SELECT * FROM literature_relations_v2 WHERE from_literature_id = ? AND to_literature_id = ? AND relation_type = ?").get(from.literatureId, to.literatureId, input.relationType);
  }

  async findLiteratureRelations(literatureId) {
    return this.db.prepare("SELECT * FROM literature_relations_v2 WHERE from_literature_id = ? OR to_literature_id = ? ORDER BY created_at, id").all(literatureId, literatureId).map((row) => ({
      createdAt: row.created_at,
      evidence: parseJson(row.evidence_json, {}),
      fromLiteratureId: row.from_literature_id,
      provider: row.provider,
      relationType: row.relation_type,
      toLiteratureId: row.to_literature_id,
      verificationStatus: row.verification_status
    }));
  }

  async findLiteratureClaims(literatureId) {
    return this.db.prepare(`
      SELECT claim.provider, claim.provider_record_id, claim.verification_status,
             claim.evidence_json, claim.observed_at,
             identifier.identifier_kind, identifier.identifier_role, identifier.normalized_value
        FROM literature_identity_claims_v2 claim
        JOIN literature_identifiers_v2 identifier ON identifier.id = claim.identifier_id
        JOIN literature_records_v2 literature ON literature.id = identifier.literature_id
       WHERE identifier.literature_id = ?
         AND literature.confirmation_status = 'confirmed'
         AND claim.verification_status = 'confirmed'
         AND NOT (identifier.identifier_kind = 'arxiv_id' AND identifier.is_legacy_alias = 1)
       ORDER BY claim.observed_at, claim.provider, claim.provider_record_id
    `).all(literatureId).map((row) => ({
      evidence: parseJson(row.evidence_json, {}),
      identifier: {
        kind: row.identifier_kind,
        role: row.identifier_role,
        source: row.identifier_role === "candidate_alias" ? "metadata" : "public_registry",
        value: row.normalized_value
      },
      observedAt: row.observed_at,
      provider: row.provider,
      providerRecordId: row.provider_record_id,
      verificationStatus: row.verification_status
    }));
  }

  updateProfile(userId, input) {
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      const current = this.db.prepare("SELECT revision FROM community_user_profiles_v2 WHERE user_id = ?").get(userId);
      this.db.prepare(`
        INSERT INTO community_user_profiles_v2(user_id, education_stage, revision, created_at, updated_at)
        VALUES (?, ?, 1, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET education_stage = excluded.education_stage, revision = community_user_profiles_v2.revision + 1, updated_at = excluded.updated_at
      `).run(userId, input.educationStage, now, now);
      this.db.prepare("DELETE FROM community_profile_institutions_v2 WHERE user_id = ?").run(userId);
      const insert = this.db.prepare("INSERT INTO community_profile_institutions_v2(user_id, institution_name, institution_type, position) VALUES (?, ?, '', ?)");
      input.institutions.forEach((institution, index) => insert.run(userId, institution.name, index));
      return { ...this.profile(userId), revision: (current?.revision ?? 0) + 1 };
    })();
  }

  async createHandoff(ownerId, input) {
    if (input.visibility === "organization" && !(await this.#organizationAccess({ organizationId: input.organizationId, userId: ownerId })).allowed) {
      throw new AnnotationCommunityError("ORGANIZATION_ACCESS_DENIED", 403);
    }
    const id = `handoff_${randomUUID()}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 5 * 60 * 1000);
    this.db.prepare("INSERT INTO desktop_annotation_handoffs_v2(id, owner_id, payload_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, ownerId, JSON.stringify(input), now.toISOString(), expiresAt.toISOString());
    return { expiresAt: expiresAt.toISOString(), handoffId: id };
  }

  consumeHandoff(id, ownerId) {
    return this.db.transaction(() => {
      const row = this.db.prepare("SELECT * FROM desktop_annotation_handoffs_v2 WHERE id = ?").get(id);
      if (!row) throw new AnnotationCommunityError("HANDOFF_NOT_FOUND", 404);
      if (row.owner_id !== ownerId) throw new AnnotationCommunityError("HANDOFF_FORBIDDEN", 403);
      if (Date.parse(row.expires_at) <= Date.now()) throw new AnnotationCommunityError("HANDOFF_EXPIRED", 410);
      const replayed = Boolean(row.consumed_at);
      if (!replayed) this.db.prepare("UPDATE desktop_annotation_handoffs_v2 SET consumed_at = ? WHERE id = ?").run(new Date().toISOString(), id);
      return { draft: parseJson(row.payload_json, {}), replayed };
    })();
  }

  lookupDesktopAnnotations(author, queries) {
    return this.db.transaction(() => queries.map((query) => {
      const row = this.db.prepare(`SELECT s.*, a.body, a.withdrawn_at, p.source_revision,
        p.annotation_id AS publication_annotation_id, p.source_annotation_id AS publication_source_id
        FROM desktop_annotation_syncs_v2 s JOIN annotations_v2 a ON a.id = s.annotation_id AND a.author_id = s.owner_id
        LEFT JOIN desktop_annotation_publications_v2 p ON p.owner_id = s.owner_id AND p.queue_key = s.queue_key
        WHERE s.owner_id = ? AND s.queue_key = ?`).get(author.id, query.queueKey);
      if (row) row.targets = this.db.prepare("SELECT target_json,literature_id FROM annotation_targets_v2 WHERE annotation_id = ? ORDER BY position")
        .all(row.annotation_id).map((target) => ({ target: parseJson(target.target_json, {}), literatureId: target.literature_id }));
      return thinReadingPublicationLookup(query, row);
    }))();
  }

  syncDesktopAnnotations(author, items) {
    const syncedAt = new Date().toISOString();
    return this.db.transaction(() => items.map((item) => {
      const publication = this.db.prepare("SELECT state FROM desktop_annotation_publications_v2 WHERE owner_id = ? AND queue_key = ?").get(author.id, item.queueKey);
      if (publication?.state === "retracted") return { annotationId: item.annotationId, queueKey: item.queueKey,
        status: "failed", error: "ANNOTATION_PUBLICATION_RETRACTED" };
      const prior = this.db.prepare("SELECT * FROM desktop_annotation_syncs_v2 WHERE owner_id = ? AND queue_key = ?").get(author.id, item.queueKey);
      const failure = (error) => ({ annotationId: item.annotationId, queueKey: item.queueKey, status: "failed", error });
      if (prior && prior.source_annotation_id !== item.annotationId) return failure("ANNOTATION_PUBLICATION_QUEUE_CONFLICT");
      if (prior && Date.parse(item.updatedAt) < Date.parse(prior.source_updated_at)) return failure("STALE_ANNOTATION_PUBLICATION");
      if (prior && Date.parse(item.updatedAt) === Date.parse(prior.source_updated_at)) {
        const stored = this.db.prepare("SELECT body,author_profile_snapshot_json FROM annotations_v2 WHERE id = ? AND author_id = ?").get(prior.annotation_id, author.id);
        if (!stored) return failure("REMOTE_ANNOTATION_NOT_FOUND");
        if (parseJson(stored.author_profile_snapshot_json, {}).revision !== item.expectedAuthorProfileRevision) return failure("ANNOTATION_PUBLICATION_VERSION_CONFLICT");
        const targets = this.db.prepare("SELECT target_json,literature_id FROM annotation_targets_v2 WHERE annotation_id = ? ORDER BY position")
          .all(prior.annotation_id).map((row) => ({ ...parseJson(row.target_json, {}), literature: { literatureId: row.literature_id } }));
        if (thinReadingSyncPayload({ body: stored.body, targets }) !== thinReadingSyncPayload(item)) return failure("ANNOTATION_PUBLICATION_VERSION_CONFLICT");
        return { annotationId: item.annotationId, intuechoAnnotationId: prior.annotation_id, queueKey: item.queueKey,
          status: "synced", syncedAt: prior.updated_at };
      }
      const profile = this.profile(author.id);
      if (item.expectedAuthorProfileRevision !== undefined && profile.revision !== item.expectedAuthorProfileRevision) return failure("AUTHOR_PROFILE_CHANGED");
      const profileSnapshot = { educationStage: profile.educationStage, institutions: profile.institutions,
        ...(item.expectedAuthorProfileRevision === undefined ? {} : { revision: profile.revision }) };
      const id = prior?.annotation_id ?? `annotation_${randomUUID()}`;
      if (!prior) {
        this.db.prepare(`INSERT INTO annotations_v2(id, body, author_id, author_name, author_initials, author_profile_snapshot_json, visibility, organization_id, share_to_plaza, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'public', NULL, 1, 1, ?, ?)`)
          .run(id, item.body, author.id, author.name, author.initials ?? initialsFor(author.name), JSON.stringify(profileSnapshot), item.createdAt, item.updatedAt);
        this.#replaceTargets(id, item.targets, syncedAt, author.id);
        this.#assignPlatformTags(id, item.body, [], syncedAt);
        this.db.prepare("INSERT INTO desktop_annotation_syncs_v2(owner_id, queue_key, source_annotation_id, annotation_id, source_created_at, source_updated_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(author.id, item.queueKey, item.annotationId, id, item.createdAt, item.updatedAt, syncedAt);
      } else if (Date.parse(item.updatedAt) >= Date.parse(prior.source_updated_at)) {
        this.db.prepare("UPDATE annotations_v2 SET body = ?, author_name = ?, author_initials = ?, author_profile_snapshot_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?")
          .run(item.body, author.name, author.initials ?? initialsFor(author.name), JSON.stringify(profileSnapshot), item.updatedAt, id);
        this.#replaceTargets(id, item.targets, syncedAt, author.id);
        this.#assignPlatformTags(id, item.body, [], syncedAt);
        this.db.prepare("UPDATE desktop_annotation_syncs_v2 SET source_annotation_id = ?, source_updated_at = ?, updated_at = ? WHERE owner_id = ? AND queue_key = ?")
          .run(item.annotationId, item.updatedAt, syncedAt, author.id, item.queueKey);
      }
      return { annotationId: item.annotationId, intuechoAnnotationId: id, queueKey: item.queueKey, status: "synced", syncedAt };
    }))();
  }

  lookupDesktopAnnotationPublications(author, queries) {
    return queries.map((query) => {
      const row = this.db.prepare(`SELECT p.* FROM desktop_annotation_publications_v2 p
        JOIN annotations_v2 a ON a.id=p.annotation_id AND a.author_id=p.owner_id
        WHERE p.owner_id=? AND p.queue_key=? AND a.withdrawn_at IS NULL`).get(author.id, query.queueKey);
      return desktopPublicationLookup(query, row);
    });
  }

  applyDesktopAnnotationPublications(author, operations) {
    return this.db.transaction(() => operations.map((operation) => {
      const operationDigest = desktopAnnotationPublicationDigest(operation);
      const prior = this.db.prepare("SELECT * FROM desktop_annotation_publications_v2 WHERE owner_id = ? AND queue_key = ?").get(author.id, operation.queueKey);
      if (prior?.source_annotation_id !== undefined && prior.source_annotation_id !== operation.annotationId) {
        return this.#publicationFailure(operation, "ANNOTATION_PUBLICATION_QUEUE_CONFLICT");
      }
      if (prior && this.#publicationIsStale(prior, operation)) {
        return this.#publicationFailure(operation, "STALE_ANNOTATION_PUBLICATION");
      }
      if (prior && Number(prior.source_revision) === operation.revision && Date.parse(prior.source_updated_at) === Date.parse(operation.updatedAt)) {
        if (prior.operation_digest !== operationDigest) {
          return this.#publicationFailure(operation, "ANNOTATION_PUBLICATION_VERSION_CONFLICT");
        }
        return this.#publicationResult(operation, prior);
      }
      if (operation.operation === "retract") return this.#retractDesktopPublication(author, operation, operationDigest, prior);
      return this.#upsertDesktopPublication(author, operation, operationDigest, prior);
    }))();
  }

  #publicationFailure(operation, error) {
    return { annotationId: operation.annotationId, error, queueKey: operation.queueKey };
  }

  #publicationIsStale(prior, operation) {
    if (operation.revision < Number(prior.source_revision)) return true;
    if (operation.revision === Number(prior.source_revision)) return Date.parse(prior.source_updated_at) !== Date.parse(operation.updatedAt);
    return Date.parse(operation.updatedAt) < Date.parse(prior.source_updated_at);
  }

  #publicationResult(operation, row) {
    return {
      annotationId: operation.annotationId,
      queueKey: operation.queueKey,
      remoteAnnotationId: row.annotation_id,
      remoteRevision: Number(row.remote_revision),
      state: row.state,
      syncedAt: row.synced_at
    };
  }

  #publicationTarget(literatureId, sourcePassage) {
    return {
      anchorHash: sourcePassage.anchorHash,
      excerpt: sourcePassage.excerpt,
      kind: "source_passage",
      literature: { literatureId },
      ...(sourcePassage.page ? { page: sourcePassage.page } : {}),
      rects: sourcePassage.rects ?? []
    };
  }

  #upsertDesktopPublication(author, operation, operationDigest, prior) {
    const profile = this.profile(author.id);
    if (operation.expectedAuthorProfileRevision !== undefined && profile.revision !== operation.expectedAuthorProfileRevision) return this.#publicationFailure(operation, "AUTHOR_PROFILE_CHANGED");
    const profileSnapshot = { educationStage: profile.educationStage, institutions: profile.institutions };
    const confirmed = this.#literatureRecord(operation.literatureId);
    if (!confirmed) return this.#publicationFailure(operation, "LITERATURE_NOT_FOUND");
    const now = new Date().toISOString();
    const id = prior?.annotation_id ?? `annotation_${randomUUID()}`;
    let remoteRevision = 1;
    if (!prior) {
      this.db.prepare(`INSERT INTO annotations_v2(id, body, author_id, author_name, author_initials, author_profile_snapshot_json, visibility, organization_id, share_to_plaza, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'public', NULL, 1, 1, ?, ?)`)
        .run(id, operation.body, author.id, author.name, author.initials ?? initialsFor(author.name), JSON.stringify(profileSnapshot), operation.updatedAt, operation.updatedAt);
    } else {
      const annotation = this.db.prepare("SELECT revision FROM annotations_v2 WHERE id = ? AND author_id = ?").get(id, author.id);
      if (!annotation) return this.#publicationFailure(operation, "REMOTE_ANNOTATION_NOT_FOUND");
      remoteRevision = Number(annotation.revision) + 1;
      this.db.prepare("UPDATE annotations_v2 SET body = ?, author_name = ?, author_initials = ?, author_profile_snapshot_json = ?, visibility = 'public', organization_id = NULL, share_to_plaza = 1, revision = ?, updated_at = ? WHERE id = ?")
        .run(operation.body, author.name, author.initials ?? initialsFor(author.name), JSON.stringify(profileSnapshot), remoteRevision, operation.updatedAt, id);
    }
    this.#replaceTargets(id, [this.#publicationTarget(confirmed.literatureId, operation.sourcePassage)], now, author.id);
    this.#assignPlatformTags(id, operation.body, [], now);
    if (!prior) {
      this.db.prepare("INSERT INTO desktop_annotation_publications_v2(owner_id, queue_key, source_annotation_id, annotation_id, source_revision, source_updated_at, operation_digest, state, remote_revision, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'published', ?, ?)")
        .run(author.id, operation.queueKey, operation.annotationId, id, operation.revision, operation.updatedAt, operationDigest, remoteRevision, now);
    } else {
      this.db.prepare("UPDATE desktop_annotation_publications_v2 SET source_revision = ?, source_updated_at = ?, operation_digest = ?, state = 'published', remote_revision = ?, synced_at = ? WHERE owner_id = ? AND queue_key = ?")
        .run(operation.revision, operation.updatedAt, operationDigest, remoteRevision, now, author.id, operation.queueKey);
    }
    return this.#publicationResult(operation, { annotation_id: id, remote_revision: remoteRevision, state: "published", synced_at: now });
  }

  #retractDesktopPublication(author, operation, operationDigest, prior) {
    const legacy = !prior
      ? this.db.prepare("SELECT * FROM desktop_annotation_syncs_v2 WHERE owner_id = ? AND queue_key = ?").get(author.id, operation.queueKey)
      : null;
    if (!prior && (!legacy || legacy.source_annotation_id !== operation.annotationId)) {
      return this.#publicationFailure(operation, "ANNOTATION_PUBLICATION_NOT_FOUND");
    }
    if (legacy && Date.parse(operation.updatedAt) < Date.parse(legacy.source_updated_at)) {
      return this.#publicationFailure(operation, "STALE_ANNOTATION_PUBLICATION");
    }
    prior ??= legacy;
    if (prior.annotation_id !== operation.remoteAnnotationId) return this.#publicationFailure(operation, "REMOTE_ANNOTATION_MISMATCH");
    const annotation = this.db.prepare("SELECT revision FROM annotations_v2 WHERE id = ? AND author_id = ?").get(prior.annotation_id, author.id);
    if (!annotation) return this.#publicationFailure(operation, "REMOTE_ANNOTATION_NOT_FOUND");
    const now = new Date().toISOString();
    const remoteRevision = Number(annotation.revision) + 1;
    this.db.prepare("UPDATE annotations_v2 SET visibility = 'private', organization_id = NULL, share_to_plaza = 0, revision = ?, updated_at = ? WHERE id = ?")
      .run(remoteRevision, operation.updatedAt, prior.annotation_id);
    if (legacy) {
      this.db.prepare("INSERT INTO desktop_annotation_publications_v2(owner_id, queue_key, source_annotation_id, annotation_id, source_revision, source_updated_at, operation_digest, state, remote_revision, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'retracted', ?, ?)")
        .run(author.id, operation.queueKey, operation.annotationId, prior.annotation_id, operation.revision, operation.updatedAt, operationDigest, remoteRevision, now);
    } else {
      this.db.prepare("UPDATE desktop_annotation_publications_v2 SET source_revision = ?, source_updated_at = ?, operation_digest = ?, state = 'retracted', remote_revision = ?, synced_at = ? WHERE owner_id = ? AND queue_key = ?")
        .run(operation.revision, operation.updatedAt, operationDigest, remoteRevision, now, author.id, operation.queueKey);
    }
    return this.#publicationResult(operation, { annotation_id: prior.annotation_id, remote_revision: remoteRevision, state: "retracted", synced_at: now });
  }

  async communityRecommendations(scope, viewer = null) {
    const annotations = await this.plaza(viewer, {
      limit: 20,
      literatureId: scope.literatureId,
      sort: "recommended"
    });
    const viewerProfile = viewer?.id ? this.profile(viewer.id) : null;
    return annotations.map((annotation) => ({ annotation, compatibility: this.#recommendationCompatibility(annotation, scope, viewer, viewerProfile) }))
      .sort((left, right) => right.compatibility - left.compatibility || String(right.annotation.createdAt).localeCompare(String(left.annotation.createdAt)))
      .map(({ annotation, compatibility }) => ({
      compatibility,
      id: annotation.id,
      note: annotation.body,
      literatureId: scope.literatureId,
      relationship: annotation.targets.some((target) => target.kind === "source_passage" || target.kind === "derived_passage") ? "同一文献字句的共享批注" : "同一文献的共享批注",
      source: "intuecho_community"
    }));
  }

  #recommendationCompatibility(annotation, scope, viewer, viewerProfile) {
    const passageTargets = annotation.targets.filter((target) => target.kind !== "whole_document");
    const evidenceIds = new Set([...(scope.evidenceIds ?? []), ...(scope.externalSourceIds ?? [])]);
    const passageMatch = evidenceIds.size > 0 && passageTargets.some((target) => {
      const hashes = [target.anchorHash, ...(target.evidence ?? []).map((item) => item.anchorHash)].filter(Boolean);
      return hashes.some((hash) => [...evidenceIds].some((id) => hash === id || hash.endsWith(`:${id}`)));
    });
    const sameStage = Boolean(viewerProfile?.educationStage && viewerProfile.educationStage === annotation.author.profile.educationStage);
    const viewerInstitutions = new Set(viewerProfile?.institutions.map((item) => item.name) ?? []);
    const sameInstitution = annotation.author.profile.institutions.some((item) => viewerInstitutions.has(item.name));
    const mutual = viewer?.id ? this.#mutual(viewer.id, annotation.author.id) : false;
    const ratingConfidence = annotation.ratingCount ? (annotation.ratingAverage / 5) * Math.min(1, Math.log2(annotation.ratingCount + 1) / 3) : 0;
    const score = 0.45 + (passageTargets.length ? 0.08 : 0) + (passageMatch ? 0.17 : 0) + ratingConfidence * 0.15 + (sameStage ? 0.04 : 0) + (sameInstitution ? 0.04 : 0) + (mutual ? 0.07 : 0);
    return Number(Math.min(1, score).toFixed(4));
  }

  #profileSnapshot(userId) {
    const profile = this.profile(userId);
    return { educationStage: profile.educationStage, institutions: profile.institutions };
  }

  #literatureRecord(id) {
    const row = this.db.prepare("SELECT * FROM literature_records_v2 WHERE id = ?").get(id);
    if (!row || row.confirmation_status !== "confirmed") return null;
    const snapshot = this.#literatureSnapshot(id, row);
    return snapshot?.identifiers.some(isConcreteConfirmableLiteratureIdentifier) ? snapshot : null;
  }

  #literatureSnapshot(id, providedRow = null) {
    const row = providedRow ?? this.db.prepare("SELECT * FROM literature_records_v2 WHERE id = ?").get(id);
    if (!row) return null;
    const identifiers = row.confirmation_status === "confirmed" || !this.hasLegacyLiteratureIdentities
      ? this.db.prepare("SELECT identifier_kind AS kind, identifier_role AS role, CASE identifier_role WHEN 'candidate_alias' THEN 'metadata' ELSE 'public_registry' END AS source, normalized_value AS value FROM literature_identifiers_v2 WHERE literature_id = ? AND NOT (identifier_kind = 'arxiv_id' AND is_legacy_alias = 1) ORDER BY identifier_kind, normalized_value").all(id)
      : this.db.prepare("SELECT identity_kind AS kind, identity_source AS source, identity_value AS value FROM literature_identities_v2 WHERE literature_id = ? ORDER BY identity_kind, identity_value").all(id);
    if (row.confirmation_status !== "confirmed") {
      return {
        authors: parseJson(row.authors_json, []),
        ...(row.version_kind ? { documentType: row.version_kind } : {}),
        identifiers,
        literatureId: row.id,
        recordSource: row.record_source,
        status: "legacy_unverified",
        title: row.title,
        ...(row.publication_year === null || row.publication_year === undefined ? {} : { year: row.publication_year })
      };
    }
    return {
      authors: parseJson(row.authors_json, []),
      ...(row.version_kind ? { documentType: row.version_kind } : {}),
      identifiers,
      literatureId: row.id,
      provenance: {
        confirmedAt: row.confirmed_at ?? row.updated_at,
        mode: "public_registry",
        ...(row.source_provider ? { provider: row.source_provider } : {})
      },
      revision: Number(row.revision),
      status: "confirmed",
      title: row.title,
      ...(row.publication_year === null || row.publication_year === undefined ? {} : { year: row.publication_year })
    };
  }

  #confirmedLiteratureByIdentifier(identifier) {
    return this.db.prepare(`
      SELECT literature.id
        FROM literature_identifiers_v2 identifier
        JOIN literature_records_v2 literature ON literature.id = identifier.literature_id
       WHERE identifier.identifier_kind = ?
         AND identifier.normalized_value = ?
         AND identifier.identifier_role = 'confirmable'
         AND NOT (identifier.identifier_kind = 'arxiv_id' AND identifier.is_legacy_alias = 1)
         AND literature.confirmation_status = 'confirmed'
    `).get(identifier.kind, normalizeIdentity(identifier.kind, identifier.value))?.id ?? null;
  }

  #insertEvidenceRelation(fromLiteratureId, toLiteratureId, relation, provider, candidateKey, now) {
    if (!fromLiteratureId || !toLiteratureId || fromLiteratureId === toLiteratureId) return;
    this.db.prepare(`
      INSERT OR IGNORE INTO literature_relations_v2(
        id, from_literature_id, to_literature_id, relation_type,
        provider, verification_status, evidence_json, created_at
      ) VALUES (?, ?, ?, ?, ?, 'confirmed', ?, ?)
    `).run(
      `literature_relation_${randomUUID()}`,
      fromLiteratureId,
      toLiteratureId,
      relation.relationType,
      provider,
      JSON.stringify({
        candidateKey,
        ...relation.evidence,
        targetIdentifier: relation.targetIdentifier
      }),
      now
    );
  }

  #confirmEvidenceRelations(literatureId, provider, candidateKey, relations, now) {
    for (const relation of relations) {
      const targetLiteratureId = this.#confirmedLiteratureByIdentifier(relation.targetIdentifier);
      if (!targetLiteratureId) continue;
      const fromLiteratureId = relation.direction === "from_current" ? literatureId : targetLiteratureId;
      const toLiteratureId = relation.direction === "from_current" ? targetLiteratureId : literatureId;
      this.#insertEvidenceRelation(fromLiteratureId, toLiteratureId, relation, provider, candidateKey, now);
    }
  }

  #backfillEvidenceRelations(identifiers, literatureId, now) {
    const targetKeys = new Set(identifiers.map((identifier) => `${identifier.kind}:${normalizeIdentity(identifier.kind, identifier.value)}`));
    const claims = this.db.prepare(`
      SELECT claim.provider, claim.evidence_json, identifier.literature_id
        FROM literature_identity_claims_v2 claim
        JOIN literature_identifiers_v2 identifier ON identifier.id = claim.identifier_id
        JOIN literature_records_v2 literature ON literature.id = identifier.literature_id
       WHERE literature.confirmation_status = 'confirmed'
    `).all();
    for (const claim of claims) {
      const evidence = parseJson(claim.evidence_json, {});
      for (const relation of normalizeLiteratureRelations(evidence.relations)) {
        const targetKey = `${relation.targetIdentifier.kind}:${relation.targetIdentifier.value}`;
        if (!targetKeys.has(targetKey)) continue;
        const fromLiteratureId = relation.direction === "from_current" ? claim.literature_id : literatureId;
        const toLiteratureId = relation.direction === "from_current" ? literatureId : claim.literature_id;
        this.#insertEvidenceRelation(fromLiteratureId, toLiteratureId, relation, claim.provider, evidence.candidateKey, now);
      }
    }
  }

  #matchingLiteratureIds(identifiers, allowMultiple = false, includeCandidateAliases = false) {
    const keys = new Set((identifiers ?? []).map((identifier) => `${identifier.kind}:${normalizeIdentity(identifier.kind, identifier.value)}`));
    const literatureIds = new Set();
    const normalized = (identifiers ?? []).map((identifier) => [identifier.kind, normalizeIdentity(identifier.kind, identifier.value)]);
    if (!normalized.length) return literatureIds;
    const rows = this.db.prepare(`SELECT literature_id, identifier_kind, normalized_value FROM literature_identifiers_v2 WHERE (${normalized.map(() => "(identifier_kind = ? AND normalized_value = ?)").join(" OR ")}) AND (? = 1 OR identifier_role = 'confirmable') AND NOT (identifier_kind = 'arxiv_id' AND is_legacy_alias = 1)`).all(...normalized.flat(), includeCandidateAliases ? 1 : 0);
    for (const row of rows) {
      let value;
      try {
        value = normalizeIdentity(row.identifier_kind, row.normalized_value);
      } catch {
        continue;
      }
      if (keys.has(`${row.identifier_kind}:${value}`)) literatureIds.add(row.literature_id);
    }
    if (!allowMultiple && literatureIds.size > 1) throw new LiteratureIdentityConflictError("LITERATURE_IDENTITY_CONFLICT");
    return literatureIds;
  }

  #independentProviderBibliographyMatches(input, provider) {
    if (!confirmedLiteratureProviders.has(provider) || !Number.isInteger(input.year)) return new Set();
    const rows = this.db.prepare(`
      SELECT DISTINCT identifier.literature_id
        FROM literature_identity_claims_v2 claim
        JOIN literature_identifiers_v2 identifier ON identifier.id = claim.identifier_id
        JOIN literature_records_v2 literature ON literature.id = identifier.literature_id
       WHERE claim.provider <> ?
         AND (? IN ('openalex', 'semantic_scholar', 'dblp') OR claim.provider IN ('openalex', 'semantic_scholar', 'dblp'))
         AND literature.confirmation_status = 'confirmed'
         AND literature.publication_year = ?
       ORDER BY identifier.literature_id
    `).all(provider, provider, input.year);
    return new Set(rows
      .map((row) => this.#literatureRecord(row.literature_id))
      .filter((record) => record && sameLiteratureVersionBibliography(input, record))
      .map((record) => record.literatureId));
  }

  #resolveLiterature(reference, now, changedBy) {
    if (reference?.literatureId) {
      if (!this.#literatureRecord(reference.literatureId)) {
        throw new AnnotationCommunityError("LITERATURE_NOT_FOUND", 404);
      }
      return reference.literatureId;
    }
    throw new AnnotationCommunityError("LITERATURE_CONFIRMATION_REQUIRED", 409);
  }

  #replaceTargets(annotationId, targets, now, changedBy) {
    this.db.prepare("DELETE FROM annotation_target_evidence_v2 WHERE target_id IN (SELECT id FROM annotation_targets_v2 WHERE annotation_id = ?)").run(annotationId);
    this.db.prepare("DELETE FROM annotation_targets_v2 WHERE annotation_id = ?").run(annotationId);
    const insertTarget = this.db.prepare("INSERT INTO annotation_targets_v2(id, annotation_id, literature_id, target_kind, position, target_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const insertEvidence = this.db.prepare("INSERT INTO annotation_target_evidence_v2(target_id, position, literature_id, evidence_json) VALUES (?, ?, ?, ?)");
    for (const [targetPosition, target] of targets.entries()) {
      const targetId = `target_${randomUUID()}`;
      const literatureId = this.#resolveLiterature(target.literature, now, changedBy);
      insertTarget.run(targetId, annotationId, literatureId, target.kind, targetPosition, JSON.stringify(target), now);
      for (const [position, evidence] of (target.kind === "derived_passage" ? target.evidence : []).entries()) {
        insertEvidence.run(targetId, position, this.#resolveLiterature(evidence.literature, now, changedBy), JSON.stringify(evidence));
      }
    }
  }

  #replaceUserTags(annotationId, tags, now) {
    this.db.prepare("DELETE FROM annotation_tags_v2 WHERE annotation_id = ? AND origin = 'user'").run(annotationId);
    const insert = this.db.prepare("INSERT INTO annotation_tags_v2(annotation_id, tag_slug, tag_name, origin, state, assigned_at, updated_at) VALUES (?, ?, ?, 'user', 'active', ?, ?)");
    for (const tag of uniqueTags(tags)) insert.run(annotationId, tagSlug(tag), tag, now, now);
  }

  #assignPlatformTags(annotationId, body, userTags, now) {
    this.db.prepare("DELETE FROM annotation_tags_v2 WHERE annotation_id = ? AND origin = 'platform' AND state = 'active'").run(annotationId);
    const output = this.#annotationRow(annotationId);
    // Publishing is not permission to use a post as classifier training data.
    if (output.visibility === "public") return;
    const sourceScope = JSON.stringify({ visibility: output.visibility, organizationId: output.organization_id ?? null, authorId: ["public", "organization"].includes(output.visibility) ? null : output.author_id });
    const excluded = new Set(uniqueTags(userTags).map(tagSlug));
    const examples = this.db.prepare(`
      SELECT assigned.tag_slug, assigned.tag_name, annotations.body
        FROM annotation_tags_v2 assigned
        JOIN annotations_v2 annotations ON annotations.id = assigned.annotation_id
       WHERE assigned.origin = 'user' AND assigned.state = 'active'
         AND assigned.annotation_id <> ? AND annotations.withdrawn_at IS NULL
         AND annotations.visibility = ?
         AND (annotations.organization_id IS ?)
         AND (? IN ('public', 'organization') OR annotations.author_id = ?)
         AND annotations.source_reply_id IS NULL AND annotations.parent_annotation_id IS NULL
       ORDER BY annotations.updated_at DESC LIMIT 2000
    `).all(annotationId, output.visibility, output.organization_id, output.visibility, output.author_id);
    const best = new Map();
    for (const example of examples) {
      if (excluded.has(example.tag_slug)) continue;
      const score = localSemanticSimilarity(body, `${example.tag_name} ${example.body}`);
      const current = best.get(example.tag_slug);
      if (!current || score > current.score) best.set(example.tag_slug, { name: example.tag_name, score });
    }
    const insert = this.db.prepare(`INSERT OR IGNORE INTO annotation_tags_v2(annotation_id, tag_slug, tag_name, origin, state, confidence, classifier_version, source_scope_json, assigned_at, updated_at) VALUES (?, ?, ?, 'platform', 'active', ?, 'local-semantic-scope-v2', ?, ?, ?)`);
    for (const [slug, candidate] of best) if (candidate.score >= 0.48) insert.run(annotationId, slug, candidate.name, candidate.score, sourceScope, now, now);
  }

  #annotationRow(id) {
    return this.db.prepare("SELECT * FROM annotations_v2 WHERE id = ?").get(id);
  }

  #mutual(first, second) {
    if (!first || !second) return false;
    return Boolean(this.db.prepare(`
      SELECT 1 WHERE EXISTS(SELECT 1 FROM user_follows_v2 WHERE follower_id = ? AND followed_id = ?)
        AND EXISTS(SELECT 1 FROM user_follows_v2 WHERE follower_id = ? AND followed_id = ?)
    `).get(first, second, second, first));
  }

  async #organizationVisible(input) {
    if (!this.authorizeOrganizationVisibility) return false;
    try {
      return Boolean(await this.authorizeOrganizationVisibility(input));
    } catch {
      throw new AnnotationCommunityError("ORGANIZATION_AUTHORIZATION_UNAVAILABLE", 503);
    }
  }

  async #organizationAccess(input) {
    if (this.authorizeOrganizationAccess) {
      try {
        const result = await this.authorizeOrganizationAccess(input);
        return { allowed: result?.allowed === true, role: result?.role ?? null };
      } catch {
        throw new AnnotationCommunityError("ORGANIZATION_AUTHORIZATION_UNAVAILABLE", 503);
      }
    }
    return { allowed: await this.#organizationVisible(input), role: null };
  }

  async #organizationInvitation(input) {
    if (!this.authorizeOrganizationInvitation) {
      throw new AnnotationCommunityError("ORGANIZATION_AUTHORIZATION_UNAVAILABLE", 503);
    }
    try {
      return await this.authorizeOrganizationInvitation(input);
    } catch {
      throw new AnnotationCommunityError("ORGANIZATION_AUTHORIZATION_UNAVAILABLE", 503);
    }
  }

  async #canView(row, viewer) {
    const rootAudience = this.#rootAudience(row);
    if (!rootAudience) return false;
    if (row.author_id === viewer?.id || rootAudience.author_id === viewer?.id) return true;
    if (row.visibility === "public") return true;
    if (row.visibility === "mutual_followers") {
      return this.#mutual(rootAudience.author_id, viewer?.id);
    }
    if (row.visibility === "organization") {
      if (!viewer?.id) return false;
      return this.#organizationVisible({ organizationId: row.organization_id, userId: viewer.id });
    }
    return false;
  }

  #rootAudience(row) {
    const seen = new Set();
    let current = row;
    while (current) {
      if (seen.has(current.id)) return null;
      seen.add(current.id);
      let parentId = current.parent_annotation_id;
      if (current.source_reply_id) {
        const reply = this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE id = ?").get(current.source_reply_id);
        if (
          !reply ||
          reply.derived_annotation_id !== current.id ||
          reply.visibility !== current.visibility ||
          reply.organization_id !== current.organization_id
        ) {
          return null;
        }
        parentId = reply.parent_annotation_id;
      }
      if (!parentId) return current;
      const parent = this.#annotationRow(parentId);
      if (
        !parent ||
        parent.visibility !== current.visibility ||
        parent.organization_id !== current.organization_id
      ) {
        return null;
      }
      current = parent;
    }
    return null;
  }

  #sameAudienceState(first, second) {
    return Boolean(
      first &&
      second &&
      first.id === second.id &&
      first.author_id === second.author_id &&
      first.source_reply_id === second.source_reply_id &&
      first.visibility === second.visibility &&
      first.organization_id === second.organization_id &&
      Boolean(first.withdrawn_at) === Boolean(second.withdrawn_at)
    );
  }

  #commandRow(actor, type, operationId) {
    return operationId ? this.db.prepare("SELECT * FROM community_command_receipts WHERE actor_id = ? AND operation_type = ? AND operation_id = ?").get(actor.id, type, operationId) : null;
  }

  #recordCommand(actor, type, command, resourceId, targetId, now) {
    if (command) this.db.prepare("INSERT INTO community_command_receipts(actor_id, operation_type, operation_id, body_digest, resource_id, target_id, committed_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(actor.id, type, command.operationId, command.bodyDigest, resourceId, targetId, now);
  }

  async lookupCommunityCommand(actor, type, operationId) {
    const row = this.#commandRow(actor, type, operationId);
    if (!row) return { status: "not_found" };
    const receipt = commandReceipt(row);
    try {
      let result;
      if (type === "create_annotation") result = { annotation: await this.annotation(row.resource_id, actor) };
      else {
        await this.annotation(row.target_id, actor);
        const reply = this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE id = ? AND deleted_at IS NULL").get(row.resource_id);
        if (!reply || reply.moderated_at || reply.parent_deleted_at) throw new AnnotationCommunityError("REPLY_NOT_FOUND", 404);
        result = { reply: { ...this.#serializeReply(reply), viewerIsAuthor: reply.author_id === actor.id }, annotation: reply.derived_annotation_id ? await this.annotation(reply.derived_annotation_id, actor) : null };
      }
      return { status: "committed", receipt, available: true, result };
    } catch (error) {
      if (![403, 404].includes(error.status)) throw error;
      return { status: "committed", receipt, available: false };
    }
  }

  async readingSources(organizationId, viewer, query) {
    if (!await this.#organizationVisible({ organizationId, userId: viewer.id })) throw new AnnotationCommunityError("ORGANIZATION_ACCESS_DENIED", 403);
    return this.searchStoredLiterature(query, 10);
  }

  async #validateSources(metadata, viewer, organizationId) {
    for (const reference of metadata?.sourceRefs ?? []) {
      const snapshot = await this.communitySourceRevision(viewer, reference.sourceNamespace, reference.sourceId, reference.revision);
      assertSourceSnapshot(reference, snapshot, organizationId);
    }
  }

  #assertSourceRevisions(metadata) {
    for (const reference of metadata?.sourceRefs ?? []) {
      const table = { "intuecho.annotation": "annotations_v2", "intuecho.reply": "annotation_replies_v2", "intuecho.literature": "literature_records_v2" }[reference.sourceNamespace];
      const row = this.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(reference.sourceId);
      if (!row || row.withdrawn_at || row.deleted_at || row.moderated_at || row.parent_deleted_at) throw new AnnotationCommunityError("SOURCE_NOT_FOUND", 404);
      if (Number(row.revision) !== reference.revision) throw new AnnotationCommunityError("SOURCE_REVISION_CONFLICT", 409);
      if (reference.sourceNamespace === "intuecho.reply") {
        const parent = this.#annotationRow(row.parent_annotation_id);
        if (!parent || parent.withdrawn_at || !this.#rootAudience(parent)) throw new AnnotationCommunityError("SOURCE_NOT_FOUND", 404);
      }
    }
  }

  async communitySourceRevision(viewer, namespace, id, revision) {
    const version = Number(revision);
    if (!Number.isInteger(version) || version < 1) throw new AnnotationCommunityError("INVALID_SOURCE_REVISION");
    let current; let historical; let visibility; let organizationId;
    if (namespace === "intuecho.literature") {
      current = this.#literatureRecord(id);
      if (!current) throw new AnnotationCommunityError("SOURCE_NOT_FOUND", 404);
      historical = version === current.revision ? current : parseJson(this.db.prepare("SELECT snapshot_json FROM literature_record_versions_v2 WHERE literature_id = ? AND revision = ?").get(id, version)?.snapshot_json, null);
    } else if (namespace === "intuecho.annotation") {
      current = await this.annotation(id, viewer);
      visibility = current.visibility; organizationId = current.organizationId;
      historical = version === current.revision ? current : parseJson(this.db.prepare("SELECT snapshot_json FROM annotation_versions_v2 WHERE annotation_id = ? AND revision = ?").get(id, version)?.snapshot_json, null);
      if (historical && (historical.visibility !== visibility || (historical.organizationId ?? null) !== (organizationId ?? null))) throw new AnnotationCommunityError("SOURCE_NOT_FOUND", 404);
    } else if (namespace === "intuecho.reply") {
      const row = this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE id = ?").get(id);
      if (!row || row.deleted_at || row.moderated_at || row.parent_deleted_at) throw new AnnotationCommunityError("SOURCE_NOT_FOUND", 404);
      const parent = await this.annotation(row.parent_annotation_id, viewer);
      if (row.visibility !== parent.visibility || (row.organization_id ?? null) !== (parent.organizationId ?? null)) throw new AnnotationCommunityError("SOURCE_NOT_FOUND", 404);
      current = this.#serializeReply(row); visibility = row.visibility; organizationId = row.organization_id;
      historical = version === current.revision ? current : parseJson(this.db.prepare("SELECT snapshot_json FROM annotation_reply_versions_v2 WHERE reply_id = ? AND revision = ?").get(id, version)?.snapshot_json, null);
    } else throw new AnnotationCommunityError("INVALID_SOURCE_NAMESPACE");
    if (!historical) throw new AnnotationCommunityError("SOURCE_NOT_FOUND", 404);
    return { sourceNamespace: namespace, sourceId: id, revision: version, currentRevision: current.revision, historical: version !== current.revision, ...(namespace === "intuecho.literature" ? { literature: historical } : { body: historical.body, collaboration: historical.collaboration ?? null, visibility, organizationId }) };
  }

  async createAnnotation(author, input) {
    const command = validateCommunityCommand("create_annotation", null, input);
    if (command && this.#commandRow(author, "create_annotation", command.operationId)) {
      assertCommandReplay(this.#commandRow(author, "create_annotation", command.operationId), command);
      const lookup = await this.lookupCommunityCommand(author, "create_annotation", command.operationId);
      if (!lookup.available) throw new AnnotationCommunityError("COMMAND_RESULT_UNAVAILABLE", 409);
      return lookup.result.annotation;
    }
    const metadata = collaborationMetadata(input.collaboration, { actor: author, visibility: input.visibility, organizationId: input.organizationId });
    await this.#validateSources(metadata, author, input.organizationId);
    const now = new Date().toISOString();
    if (input.visibility === "organization") {
      if (!await this.#organizationVisible({ organizationId: input.organizationId, userId: author.id })) {
        throw new AnnotationCommunityError("ORGANIZATION_ACCESS_DENIED", 403);
      }
    }
    let id = `annotation_${randomUUID()}`;
    this.db.transaction(() => {
      const existing = this.#commandRow(author, "create_annotation", command?.operationId);
      if (command) assertCommandReplay(existing, command);
      if (existing) { id = existing.resource_id; return; }
      this.#assertSourceRevisions(metadata);
      const profile = this.profile(author.id);
      if (input.expectedAuthorProfileRevision !== undefined && profile.revision !== input.expectedAuthorProfileRevision) throw new AnnotationCommunityError("AUTHOR_PROFILE_CHANGED", 409);
      this.db.prepare(`
        INSERT INTO annotations_v2(id, parent_annotation_id, body, author_id, author_name, author_initials, author_profile_snapshot_json, visibility, organization_id, share_to_plaza, revision, created_at, updated_at)
        VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(id, input.body, author.id, author.name, author.initials ?? initialsFor(author.name), JSON.stringify(this.#profileSnapshot(author.id)), input.visibility, input.organizationId ?? null, input.shareToPlaza ? 1 : 0, now, now);
      this.db.prepare("UPDATE annotations_v2 SET collaboration_json = ? WHERE id = ?").run(JSON.stringify(metadata), id);
      this.#replaceTargets(id, input.targets, now, author.id);
      this.db.prepare("UPDATE annotations_v2 SET contribution_json = ? WHERE id = ?").run(JSON.stringify(annotationContribution(input.contribution)), id);
      this.#replaceUserTags(id, input.tags, now);
      this.#assignPlatformTags(id, input.body, input.tags, now);
      if (input.notificationIntent === "reading_task") recordSqliteCommunitySourceEvent(this.db, { kind: "reading_task", sourceId: id, annotationId: id, actorId: author.id });
      this.#recordCommand(author, "create_annotation", command, id, null, now);
    })();
    if (command) {
      const lookup = await this.lookupCommunityCommand(author, "create_annotation", command.operationId);
      if (!lookup.available) throw new AnnotationCommunityError("COMMAND_RESULT_UNAVAILABLE", 409);
      return lookup.result.annotation;
    }
    return this.annotation(id, author);
  }

  async updateAnnotation(id, author, update) {
    const authorizedRow = this.#annotationRow(id);
    if (!authorizedRow || authorizedRow.withdrawn_at) throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    if (authorizedRow.author_id !== author.id) throw new AnnotationCommunityError("NOT_ANNOTATION_AUTHOR", 403);
    assertExpectedRevision(authorizedRow, update.expectedRevision, "ANNOTATION");
    if (authorizedRow.source_reply_id && update.body !== undefined) throw new AnnotationCommunityError("DERIVED_BODY_READ_ONLY");
    if (authorizedRow.source_reply_id && (update.visibility !== undefined || update.organizationId !== undefined || update.shareToPlaza !== undefined)) {
      throw new AnnotationCommunityError("REPLY_VISIBILITY_MISMATCH");
    }
    const visibility = update.visibility ?? authorizedRow.visibility;
    const organizationId = update.organizationId === undefined ? authorizedRow.organization_id : update.organizationId;
    const shareToPlaza = update.shareToPlaza ?? Boolean(authorizedRow.share_to_plaza);
      const targets = update.targets ?? this.#targets(id, false);
    if (targets.length === 0) throw new AnnotationCommunityError("ANNOTATION_TARGET_REQUIRED");
    if (shareToPlaza && visibility !== "public") throw new AnnotationCommunityError("PLAZA_REQUIRES_PUBLIC_VISIBILITY");
    if ((visibility === "organization") !== Boolean(organizationId)) throw new AnnotationCommunityError("INVALID_ANNOTATION_VISIBILITY");
    if (visibility === "organization" && !await this.#organizationVisible({ organizationId, userId: author.id })) {
      throw new AnnotationCommunityError("ORGANIZATION_ACCESS_DENIED", 403);
    }
    const row = this.#annotationRow(id);
    if (!this.#sameAudienceState(authorizedRow, row) || row.withdrawn_at || row.revision !== authorizedRow.revision) {
      throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    }
    const scopeChanged = visibility !== row.visibility || organizationId !== row.organization_id;
    if (scopeChanged && this.db.prepare("SELECT 1 FROM annotation_replies_v2 WHERE parent_annotation_id = ? LIMIT 1").get(id)) {
      throw new AnnotationCommunityError("ANNOTATION_SCOPE_LOCKED_BY_REPLIES", 409);
    }
    const metadata = collaborationMetadata(update.collaboration === undefined ? parseJson(row.collaboration_json, null) : update.collaboration, { actor: author, visibility, organizationId });
    await this.#validateSources(metadata, author, organizationId);
    const now = new Date().toISOString();
    const contribution = annotationContribution(update.contribution, parseJson(row.contribution_json, {}),
      (update.body !== undefined && update.body !== row.body) || (update.targets !== undefined && JSON.stringify(update.targets) !== JSON.stringify(this.#targets(id, false))));
    this.db.transaction(() => {
      this.#assertSourceRevisions(metadata);
      if (update.expectedAuthorProfileRevision !== undefined && this.profile(author.id).revision !== update.expectedAuthorProfileRevision) throw new AnnotationCommunityError("AUTHOR_PROFILE_CHANGED", 409);
      this.db.prepare("INSERT INTO annotation_versions_v2(id, annotation_id, revision, snapshot_json, changed_by, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(`annotation_version_${randomUUID()}`, id, row.revision, JSON.stringify(this.#serialize(row, author, false)), author.id, now);
      this.db.prepare("UPDATE annotations_v2 SET collaboration_json = ? WHERE id = ?").run(JSON.stringify(metadata), id);
      this.db.prepare(`UPDATE annotations_v2 SET body = ?, author_name = ?, author_initials = ?, author_profile_snapshot_json = ?, visibility = ?, organization_id = ?, share_to_plaza = ?, revision = revision + 1, updated_at = ? WHERE id = ?`)
        .run(update.body ?? row.body, author.name, author.initials ?? initialsFor(author.name), JSON.stringify(this.#profileSnapshot(author.id)), visibility, organizationId, shareToPlaza ? 1 : 0, now, id);
      if (update.targets) this.#replaceTargets(id, update.targets, now, author.id);
      this.db.prepare("UPDATE annotations_v2 SET contribution_json = ? WHERE id = ?").run(JSON.stringify(contribution), id);
      if (update.tags) this.#replaceUserTags(id, update.tags, now);
      this.#assignPlatformTags(id, update.body ?? row.body, update.tags ?? this.#tags(id).filter((tag) => tag.origin === "user").map((tag) => tag.name), now);
    })();
    return this.annotation(id, author);
  }

  #targets(annotationId, hydrate = true) {
    const rows = this.db.prepare("SELECT id, literature_id, target_json FROM annotation_targets_v2 WHERE annotation_id = ? ORDER BY position").all(annotationId);
    return rows.map((row) => {
      const target = parseJson(row.target_json, null);
      if (!target || !hydrate) return target;
      const literatureRecord = this.#literatureRecord(row.literature_id);
      const hydrated = {
        ...target,
        literature: literatureRecord ? { ...target.literature, literatureRecord } : target.literature
      };
      if (target.kind === "derived_passage") {
        const evidence = this.db.prepare("SELECT literature_id, evidence_json FROM annotation_target_evidence_v2 WHERE target_id = ? ORDER BY position").all(row.id);
        hydrated.evidence = evidence.map((item) => {
          const value = parseJson(item.evidence_json, null);
          const record = this.#literatureRecord(item.literature_id);
          return value && record ? { ...value, literature: { ...value.literature, literatureRecord: record } } : value;
        }).filter(Boolean);
      }
      return hydrated;
    }).filter(Boolean);
  }

  #tags(annotationId) {
    return this.db.prepare("SELECT tag_name AS name, origin, state, confidence, classifier_version AS classifierVersion, source_scope_json FROM annotation_tags_v2 WHERE annotation_id = ? AND state <> 'removed' ORDER BY origin, tag_name").all(annotationId).map(({ source_scope_json, ...tag }) => ({ ...tag, sourceScope: parseJson(source_scope_json, null) }));
  }

  #serialize(row, viewer, hydrateTargets = true) {
    const rating = this.db.prepare("SELECT count(*) AS count, avg(rating) AS average FROM annotation_ratings_v2 WHERE annotation_id = ?").get(row.id);
    const viewerRating = viewer?.id ? this.db.prepare("SELECT rating FROM annotation_ratings_v2 WHERE annotation_id = ? AND user_id = ?").get(row.id, viewer.id)?.rating ?? null : null;
    const viewerSaved = viewer?.id ? Boolean(this.db.prepare("SELECT 1 FROM annotation_saves_v2 WHERE annotation_id = ? AND user_id = ?").get(row.id, viewer.id)) : false;
    const sourceReply = row.source_reply_id ? this.db.prepare("SELECT parent_deleted_at, revision FROM annotation_replies_v2 WHERE id = ?").get(row.source_reply_id) : null;
    return {
      author: { id: row.author_id, initials: row.author_initials, name: row.author_name, profile: parseJson(row.author_profile_snapshot_json, {}) },
      body: row.body,
      collaboration: parseJson(row.collaboration_json, null),
      createdAt: row.created_at,
      contribution: annotationContribution(undefined, parseJson(row.contribution_json, {})),
      id: row.id,
      organizationId: row.organization_id,
      originalReply: row.source_reply_id ? { replyId: row.source_reply_id, revision: Number(sourceReply?.revision ?? 1), status: sourceReply?.parent_deleted_at ? "parent_deleted" : "available" } : null,
      ratingAverage: rating.average === null ? null : Number(Number(rating.average).toFixed(2)),
      ratingCount: Number(rating.count),
      revision: row.revision,
      shareToPlaza: Boolean(row.share_to_plaza),
      tags: scopedPlatformTags(this.#tags(row.id), row),
      targets: this.#targets(row.id, hydrateTargets),
      updatedAt: row.updated_at,
      viewerCanModerate: false,
      viewerIsAuthor: Boolean(viewer?.id && row.author_id === viewer.id),
      viewerSaved,
      viewerRating,
      visibility: row.visibility,
      withdrawnAt: row.withdrawn_at ?? null
    };
  }

  async annotation(id, viewer) {
    const authorizedRow = this.#annotationRow(id);
    if (!authorizedRow || authorizedRow.withdrawn_at || !await this.#canView(authorizedRow, viewer)) throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    const row = this.#annotationRow(id);
    if (!this.#sameAudienceState(authorizedRow, row) || row.withdrawn_at || !this.#rootAudience(row)) {
      throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    }
    return this.#serialize(row, viewer);
  }

  #serializeReply(row) {
    const derived = row.derived_annotation_id ? this.#annotationRow(row.derived_annotation_id) : null;
    return {
      author: { id: row.author_id, initials: row.author_initials, name: row.author_name, profile: parseJson(row.author_profile_snapshot_json, {}) },
      body: row.body,
      collaboration: parseJson(row.collaboration_json, null),
      createdAt: row.created_at,
      derivedAnnotationId: row.derived_annotation_id,
      derivedAnnotationState: !row.derived_annotation_id ? "none" : derived?.withdrawn_at ? "withdrawn" : "published",
      id: row.id,
      parentAnnotationId: row.parent_annotation_id,
      revision: row.revision,
      updatedAt: row.updated_at,
      viewerIsAuthor: false
    };
  }

  async createReply(parentAnnotationId, author, input) {
    const command = validateCommunityCommand("create_reply", parentAnnotationId, input);
    const existing = this.#commandRow(author, "create_reply", command?.operationId);
    if (existing) {
      assertCommandReplay(existing, command);
      const lookup = await this.lookupCommunityCommand(author, "create_reply", command.operationId);
      if (!lookup.available) throw new AnnotationCommunityError("COMMAND_RESULT_UNAVAILABLE", 409);
      return lookup.result;
    }
    const authorizedParent = this.#annotationRow(parentAnnotationId);
    if (!authorizedParent || authorizedParent.withdrawn_at || !await this.#canView(authorizedParent, author)) throw new AnnotationCommunityError("PARENT_ANNOTATION_NOT_FOUND", 404);
    if (authorizedParent.visibility === "organization" && !await this.#organizationVisible({ organizationId: authorizedParent.organization_id, userId: author.id })) {
      throw new AnnotationCommunityError("ORGANIZATION_ACCESS_DENIED", 403);
    }
    const parent = this.#annotationRow(parentAnnotationId);
    if (
      !parent ||
      parent.withdrawn_at ||
      parent.visibility !== authorizedParent.visibility ||
      parent.organization_id !== authorizedParent.organization_id ||
      parent.revision !== authorizedParent.revision ||
      !this.#rootAudience(parent)
    ) {
      throw new AnnotationCommunityError("PARENT_ANNOTATION_NOT_FOUND", 404);
    }
    const metadata = collaborationMetadata(input.collaboration, { actor: author, visibility: parent.visibility, organizationId: parent.organization_id, parent: parent });
    await this.#validateSources(metadata, author, parent.organization_id);
    const now = new Date().toISOString();
    let replyId = `reply_${randomUUID()}`;
    let derivedAnnotationId = input.publishAsAnnotation ? `annotation_${randomUUID()}` : null;
    const profile = JSON.stringify(this.#profileSnapshot(author.id));
    this.db.transaction(() => {
      if (input.expectedAuthorProfileRevision !== undefined && this.profile(author.id).revision !== input.expectedAuthorProfileRevision) throw new AnnotationCommunityError("AUTHOR_PROFILE_CHANGED", 409);
      const existing = this.#commandRow(author, "create_reply", command?.operationId);
      if (command) assertCommandReplay(existing, command);
      if (existing) { replyId = existing.resource_id; derivedAnnotationId = this.db.prepare("SELECT derived_annotation_id FROM annotation_replies_v2 WHERE id = ?").get(replyId)?.derived_annotation_id; return; }
      this.#assertSourceRevisions(metadata);
      const currentParent = this.#annotationRow(parentAnnotationId);
      if (!currentParent || currentParent.withdrawn_at) throw new AnnotationCommunityError("PARENT_ANNOTATION_NOT_FOUND", 404);
      assertExpectedReplyParent(currentParent, input.expectedParent);
      if (currentParent.visibility !== parent.visibility || currentParent.organization_id !== parent.organization_id ||
        currentParent.revision !== parent.revision) throw new AnnotationCommunityError("PARENT_ANNOTATION_NOT_FOUND", 404);
      this.db.prepare(`INSERT INTO annotation_replies_v2(id, parent_annotation_id, derived_annotation_id, body, author_id, author_name, author_initials, author_profile_snapshot_json, visibility, organization_id, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
        .run(replyId, parentAnnotationId, null, input.body, author.id, author.name, author.initials ?? initialsFor(author.name), profile, parent.visibility, parent.organization_id, now, now);
      this.db.prepare("UPDATE annotation_replies_v2 SET collaboration_json = ? WHERE id = ?").run(JSON.stringify(metadata), replyId);
      if (derivedAnnotationId) {
        this.db.prepare(`INSERT INTO annotations_v2(id, parent_annotation_id, source_reply_id, body, author_id, author_name, author_initials, author_profile_snapshot_json, visibility, organization_id, share_to_plaza, revision, created_at, updated_at) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
          .run(derivedAnnotationId, replyId, input.body, author.id, author.name, author.initials ?? initialsFor(author.name), profile, parent.visibility, parent.organization_id, parent.visibility === "public" ? 1 : 0, now, now);
        this.#replaceTargets(derivedAnnotationId, input.targets, now, author.id);
        this.#replaceUserTags(derivedAnnotationId, input.tags, now);
        this.#assignPlatformTags(derivedAnnotationId, input.body, input.tags, now);
        this.db.prepare("UPDATE annotation_replies_v2 SET derived_annotation_id = ? WHERE id = ?").run(derivedAnnotationId, replyId);
      }
      recordSqliteCommunityReplyEvent(this.db, { replyId, annotationId: parentAnnotationId, actorId: author.id, mentionedUserIds: input.mentionedUserIds });
      this.#recordCommand(author, "create_reply", command, replyId, parentAnnotationId, now);
    })();
    const row = this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE id = ?").get(replyId);
    return { annotation: derivedAnnotationId ? await this.annotation(derivedAnnotationId, author) : null, reply: { ...this.#serializeReply(row), viewerIsAuthor: true } };
  }

  async updateReply(replyId, author, input) {
    const authorizedRow = this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE id = ?").get(replyId);
    if (!authorizedRow || authorizedRow.deleted_at) throw new AnnotationCommunityError("REPLY_NOT_FOUND", 404);
    if (authorizedRow.author_id !== author.id) throw new AnnotationCommunityError("NOT_REPLY_AUTHOR", 403);
    assertExpectedRevision(authorizedRow, input.expectedRevision, "REPLY");
    if (authorizedRow.visibility === "organization" && !await this.#organizationVisible({ organizationId: authorizedRow.organization_id, userId: author.id })) {
      throw new AnnotationCommunityError("ORGANIZATION_ACCESS_DENIED", 403);
    }
    const row = this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE id = ?").get(replyId);
    if (
      !row ||
      row.deleted_at ||
      row.author_id !== authorizedRow.author_id ||
      row.visibility !== authorizedRow.visibility ||
      row.organization_id !== authorizedRow.organization_id ||
      row.revision !== authorizedRow.revision
    ) {
      throw new AnnotationCommunityError("REPLY_NOT_FOUND", 404);
    }
    const metadata = collaborationMetadata(input.collaboration === undefined ? parseJson(row.collaboration_json, null) : input.collaboration, { actor: author, visibility: row.visibility, organizationId: row.organization_id, parent: this.#annotationRow(row.parent_annotation_id) });
    await this.#validateSources(metadata, author, row.organization_id);
    const now = new Date().toISOString();
    const profile = JSON.stringify(this.#profileSnapshot(author.id));
    this.db.transaction(() => {
      this.#assertSourceRevisions(metadata);
      if (input.expectedAuthorProfileRevision !== undefined && this.profile(author.id).revision !== input.expectedAuthorProfileRevision) throw new AnnotationCommunityError("AUTHOR_PROFILE_CHANGED", 409);
      this.db.prepare("INSERT INTO annotation_reply_versions_v2(id, reply_id, revision, snapshot_json, changed_by, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(`reply_version_${randomUUID()}`, replyId, row.revision, JSON.stringify(this.#serializeReply(row)), author.id, now);
      this.db.prepare("UPDATE annotation_replies_v2 SET collaboration_json = ? WHERE id = ?").run(JSON.stringify(metadata), replyId);
      this.db.prepare("UPDATE annotation_replies_v2 SET body = ?, author_name = ?, author_initials = ?, author_profile_snapshot_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?")
        .run(input.body, author.name, author.initials ?? initialsFor(author.name), profile, now, replyId);
      if (row.derived_annotation_id) {
        const derived = this.#annotationRow(row.derived_annotation_id);
        this.db.prepare("INSERT INTO annotation_versions_v2(id, annotation_id, revision, snapshot_json, changed_by, created_at) VALUES (?, ?, ?, ?, ?, ?)")
          .run(`annotation_version_${randomUUID()}`, derived.id, derived.revision, JSON.stringify(this.#serialize(derived, author, false)), author.id, now);
        this.db.prepare("UPDATE annotations_v2 SET body = ?, author_name = ?, author_initials = ?, author_profile_snapshot_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?")
          .run(input.body, author.name, author.initials ?? initialsFor(author.name), profile, now, derived.id);
        this.db.prepare("UPDATE annotations_v2 SET contribution_json = ? WHERE id = ?").run(JSON.stringify(annotationContribution(undefined, parseJson(derived.contribution_json, {}), derived.body !== input.body)), derived.id);
      }
    })();
    return { ...this.#serializeReply(this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE id = ?").get(replyId)), viewerIsAuthor: true };
  }

  async updateReplyPublication(replyId, author, input) {
    const authorizedRow = this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE id = ?").get(replyId);
    if (!authorizedRow || authorizedRow.deleted_at) throw new AnnotationCommunityError("REPLY_NOT_FOUND", 404);
    if (authorizedRow.author_id !== author.id) throw new AnnotationCommunityError("NOT_REPLY_AUTHOR", 403);
    assertExpectedRevision(authorizedRow, input.expectedRevision, "REPLY");
    const authorizedParent = this.#annotationRow(authorizedRow.parent_annotation_id);
    if (authorizedRow.visibility === "organization" && !await this.#organizationVisible({ organizationId: authorizedRow.organization_id, userId: author.id })) {
      throw new AnnotationCommunityError("ORGANIZATION_ACCESS_DENIED", 403);
    }
    const row = this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE id = ?").get(replyId);
    if (
      !row ||
      row.deleted_at ||
      row.author_id !== authorizedRow.author_id ||
      row.visibility !== authorizedRow.visibility ||
      row.organization_id !== authorizedRow.organization_id ||
      row.revision !== authorizedRow.revision
    ) {
      throw new AnnotationCommunityError("REPLY_NOT_FOUND", 404);
    }
    if (input.published && row.moderated_at) throw new AnnotationCommunityError("REPLY_NOT_FOUND", 404);
    const parent = this.#annotationRow(row.parent_annotation_id);
    if (parent) assertExpectedReplyParent(parent, input.expectedParent);
    if (
      !parent ||
      parent.withdrawn_at ||
      parent.visibility !== row.visibility ||
      parent.organization_id !== row.organization_id ||
      !this.#sameAudienceState(authorizedParent, parent) ||
      parent.revision !== authorizedParent?.revision ||
      !this.#rootAudience(parent)
    ) {
      throw new AnnotationCommunityError("REPLY_VISIBILITY_MISMATCH");
    }
    const now = new Date().toISOString();
    let derivedAnnotationId = row.derived_annotation_id;
    this.db.transaction(() => {
      if (input.expectedAuthorProfileRevision !== undefined && this.profile(author.id).revision !== input.expectedAuthorProfileRevision) throw new AnnotationCommunityError("AUTHOR_PROFILE_CHANGED", 409);
      if (!input.published) {
        if (row.moderated_at) {
          this.db.prepare("UPDATE annotation_replies_v2 SET moderated_at = ?, moderation_reason = ?, moderated_by = ?, updated_at = ? WHERE id = ?")
            .run(now, "Projection withdrawal superseded platform or organization restore authority.", `author:${author.id}`.slice(0, 200), now, replyId);
        }
        if (derivedAnnotationId) {
          this.db.prepare("UPDATE annotations_v2 SET withdrawn_at = ?, updated_at = ? WHERE id = ?")
            .run(now, now, derivedAnnotationId);
        }
        return;
      }
      if (!derivedAnnotationId) {
        derivedAnnotationId = `annotation_${randomUUID()}`;
        this.db.prepare(`INSERT INTO annotations_v2(id, parent_annotation_id, source_reply_id, body, author_id, author_name, author_initials, author_profile_snapshot_json, visibility, organization_id, share_to_plaza, revision, created_at, updated_at) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(derivedAnnotationId, replyId, row.body, row.author_id, row.author_name, row.author_initials, row.author_profile_snapshot_json, row.visibility, row.organization_id, row.visibility === "public" ? 1 : 0, 1, now, now);
        this.db.prepare("UPDATE annotation_replies_v2 SET derived_annotation_id = ? WHERE id = ?").run(derivedAnnotationId, replyId);
      } else {
        const derived = this.#annotationRow(derivedAnnotationId);
        this.db.prepare("INSERT INTO annotation_versions_v2(id, annotation_id, revision, snapshot_json, changed_by, created_at) VALUES (?, ?, ?, ?, ?, ?)")
          .run(`annotation_version_${randomUUID()}`, derived.id, derived.revision, JSON.stringify(this.#serialize(derived, author, false)), author.id, now);
        this.db.prepare(`UPDATE annotations_v2 SET body = ?, author_name = ?, author_initials = ?, author_profile_snapshot_json = ?, visibility = ?, organization_id = ?, share_to_plaza = ?, revision = ?, withdrawn_at = NULL, updated_at = ? WHERE id = ?`)
          .run(row.body, row.author_name, row.author_initials, row.author_profile_snapshot_json, row.visibility, row.organization_id, row.visibility === "public" ? 1 : 0, derived.revision + 1, now, derivedAnnotationId);
        this.db.prepare("UPDATE annotations_v2 SET contribution_json = ? WHERE id = ?").run(JSON.stringify(annotationContribution(undefined, parseJson(derived.contribution_json, {}), true)), derived.id);
      }
      this.#replaceTargets(derivedAnnotationId, input.targets, now, author.id);
      this.#replaceUserTags(derivedAnnotationId, input.tags, now);
      this.#assignPlatformTags(derivedAnnotationId, row.body, input.tags, now);
    })();
    const reply = { ...this.#serializeReply(this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE id = ?").get(replyId)), viewerIsAuthor: true };
    return { annotation: input.published ? await this.annotation(derivedAnnotationId, author) : null, reply };
  }

  async deleteReply(replyId, author) {
    const row = this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE id = ?").get(replyId);
    if (!row || row.deleted_at) throw new AnnotationCommunityError("REPLY_NOT_FOUND", 404);
    if (row.author_id !== author.id) throw new AnnotationCommunityError("NOT_REPLY_AUTHOR", 403);
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.prepare("UPDATE annotation_replies_v2 SET body = '[deleted]', deleted_at = ?, updated_at = ? WHERE id = ?")
        .run(now, now, replyId);
      if (row.derived_annotation_id) {
        this.db.prepare("UPDATE annotations_v2 SET withdrawn_at = ?, updated_at = ? WHERE id = ?")
          .run(now, now, row.derived_annotation_id);
      }
    })();
    return { ok: true, replyId };
  }

  async replies(id, viewer) {
    await this.annotation(id, viewer);
    const rows = this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE parent_annotation_id = ? AND deleted_at IS NULL AND moderated_at IS NULL ORDER BY created_at, id").all(id);
    return rows.map((row) => ({ ...this.#serializeReply(row), viewerIsAuthor: Boolean(viewer?.id && row.author_id === viewer.id) }));
  }

  async countPublicPosts() {
    return Number(this.db.prepare(`
      WITH RECURSIVE public_tree(id) AS (
        SELECT id FROM annotations_v2 WHERE visibility = 'public' AND parent_annotation_id IS NULL AND source_reply_id IS NULL
        UNION
        SELECT child.id FROM public_tree parent JOIN annotations_v2 child ON child.visibility = 'public'
        LEFT JOIN annotation_replies_v2 reply ON reply.id = child.source_reply_id
          AND reply.derived_annotation_id = child.id AND reply.visibility = 'public'
          AND reply.organization_id IS child.organization_id
        JOIN annotations_v2 ancestor ON ancestor.id = parent.id
          AND ancestor.organization_id IS child.organization_id
          AND ancestor.id = CASE WHEN child.source_reply_id IS NOT NULL THEN reply.parent_annotation_id ELSE child.parent_annotation_id END
      )
      SELECT count(*) AS count FROM public_tree JOIN annotations_v2 USING (id)
      WHERE share_to_plaza = 1 AND withdrawn_at IS NULL
    `).get().count);
  }

  async plazaPage(viewer, options = {}) {
    const { limit, after } = communityPageOptions(options);
    let cursor = after;
    const visible = [];
    while (visible.length <= limit) {
      const rows = this.db.prepare(`SELECT * FROM annotations_v2
        WHERE share_to_plaza = 1 AND visibility = 'public' AND withdrawn_at IS NULL
          AND (? IS NULL OR (created_at, id) < (?, ?))
          AND (? IS NULL OR EXISTS(SELECT 1 FROM annotation_targets_v2 target WHERE target.annotation_id = annotations_v2.id AND target.literature_id = ?)
            OR EXISTS(SELECT 1 FROM annotation_targets_v2 target JOIN annotation_target_evidence_v2 evidence ON evidence.target_id = target.id WHERE target.annotation_id = annotations_v2.id AND evidence.literature_id = ?))
        ORDER BY created_at DESC, id DESC LIMIT 200`).all(cursor?.[0] ?? null, cursor?.[0] ?? null, cursor?.[1] ?? null, options.literatureId || null, options.literatureId || null, options.literatureId || null);
      for (const row of rows) {
        if (this.#rootAudience(row)) visible.push(row);
        if (visible.length > limit) break;
      }
      if (visible.length > limit || rows.length < 200) break;
      const last = rows.at(-1); cursor = [last.created_at, last.id];
    }
    const selected = visible.slice(0, limit);
    return { annotations: selected.map((row) => this.#serialize(row, viewer)), nextCursor: visible.length > limit ? communityPageCursor(selected.at(-1)) : null };
  }

  async plaza(viewer, filters = {}) {
    if (!filters.query && filters.sort !== "recommended" && !filters.institution && !filters.educationStage && !filters.documentType && !filters.literatureIdentityValue) return (await this.plazaPage(viewer, filters)).annotations;
    let rows = this.db.prepare("SELECT * FROM annotations_v2 WHERE share_to_plaza = 1 AND visibility = 'public' AND withdrawn_at IS NULL ORDER BY created_at DESC, id DESC").all();
    if (filters.literatureId) {
      rows = rows.filter((row) => Boolean(this.db.prepare(`
        SELECT 1 FROM annotation_targets_v2 target
         WHERE target.annotation_id = ? AND target.literature_id = ?
        UNION SELECT 1 FROM annotation_targets_v2 target JOIN annotation_target_evidence_v2 evidence ON evidence.target_id = target.id
         WHERE target.annotation_id = ? AND evidence.literature_id = ?
      `).get(row.id, filters.literatureId, row.id, filters.literatureId)));
    }
    const identityValue = filters.literatureIdentityValue ? normalizeIdentity(filters.literatureIdentityKind, filters.literatureIdentityValue) : null;
    if (identityValue) {
      const literatureIds = this.#matchingLiteratureIds([{ kind: filters.literatureIdentityKind, value: identityValue }]);
      rows = rows.filter((row) => Boolean(this.db.prepare(`
        SELECT 1 FROM annotation_targets_v2 target
         WHERE target.annotation_id = ? AND target.literature_id IN (${[...literatureIds].map(() => "?").join(",") || "NULL"})
        UNION SELECT 1 FROM annotation_targets_v2 target JOIN annotation_target_evidence_v2 evidence ON evidence.target_id = target.id
         WHERE target.annotation_id = ? AND evidence.literature_id IN (${[...literatureIds].map(() => "?").join(",") || "NULL"})
      `).get(row.id, ...literatureIds, row.id, ...literatureIds)));
    }
    if (filters.documentType) rows = rows.filter((row) => Boolean(this.db.prepare("SELECT 1 FROM annotation_targets_v2 target JOIN literature_records_v2 literature ON literature.id = target.literature_id WHERE target.annotation_id = ? AND literature.version_kind = ?").get(row.id, filters.documentType)));
    if (filters.institution) rows = rows.filter((row) => parseJson(row.author_profile_snapshot_json, {}).institutions?.some((item) => item.name === filters.institution));
    if (filters.educationStage) rows = rows.filter((row) => parseJson(row.author_profile_snapshot_json, {}).educationStage === filters.educationStage);
    const query = String(filters.query ?? "").trim();
    const dynamicCriterion = query.startsWith("/") ? query.slice(1).trim() : "";
    if (query && !dynamicCriterion) {
      rows = rows.map((row) => ({ row, score: localSemanticSimilarity(query, this.#searchText(row)) })).filter((item) => item.score > 0).sort((a, b) => b.score - a.score).map((item) => item.row);
    }
    if (dynamicCriterion) {
      const scored = rows.map((row) => ({ row, score: localSemanticSimilarity(dynamicCriterion, this.#searchText(row)) }));
      const positive = scored.filter((item) => item.score >= Math.max(0.16, Math.min(0.45, scored[0]?.score ?? 0))).sort((a, b) => b.score - a.score);
      rows = positive.map((item) => item.row);
    }
    if (filters.sort === "recommended") rows.sort((a, b) => this.#ratingScore(b.id) - this.#ratingScore(a.id) || b.created_at.localeCompare(a.created_at));
    const annotations = [];
    for (const authorizedRow of rows) {
      const row = this.#annotationRow(authorizedRow.id);
      if (!this.#sameAudienceState(authorizedRow, row) || row.withdrawn_at || !this.#rootAudience(row)) continue;
      annotations.push(this.#serialize(row, viewer));
      if (annotations.length >= Math.min(Number(filters.limit) || 30, 100)) break;
    }
    return annotations;
  }

  mine(viewer) {
    const rows = this.db.prepare("SELECT * FROM annotations_v2 WHERE author_id = ? AND withdrawn_at IS NULL ORDER BY updated_at DESC, id DESC").all(viewer.id);
    return rows.flatMap((authorizedRow) => {
      const row = this.#annotationRow(authorizedRow.id);
      return this.#sameAudienceState(authorizedRow, row) && !row.withdrawn_at && this.#rootAudience(row)
        ? [this.#serialize(row, viewer)]
        : [];
    });
  }

  async followingFeed(viewer) {
    const rows = this.db.prepare(`
      SELECT annotation.*
        FROM annotations_v2 annotation
        JOIN user_follows_v2 follow ON follow.followed_id = annotation.author_id
       WHERE follow.follower_id = ?
         AND annotation.withdrawn_at IS NULL
         AND (
           (annotation.visibility = 'public' AND annotation.share_to_plaza = 1) OR
           (annotation.visibility = 'mutual_followers' AND EXISTS (SELECT 1 FROM user_follows_v2 reciprocal WHERE reciprocal.follower_id = annotation.author_id AND reciprocal.followed_id = ?))
         )
       ORDER BY annotation.updated_at DESC, annotation.id DESC

    `).all(viewer.id, viewer.id);
    const annotations = [];
    for (const authorizedRow of rows) {
      if (!await this.#canView(authorizedRow, viewer)) continue;
      const row = this.#annotationRow(authorizedRow.id);
      if (!this.#sameAudienceState(authorizedRow, row) || row.withdrawn_at || !this.#rootAudience(row)) continue;
      annotations.push(this.#serialize(row, viewer));
      if (annotations.length >= 100) break;
    }
    return annotations;
  }

  async organizationChoices(viewer) {
    return currentOrganizationChoices(this.listOrganizations, viewer.id);
  }

  async organizationFeed(viewer) {
    if (!this.listOrganizations) throw new AnnotationCommunityError("ORGANIZATION_AUTHORIZATION_UNAVAILABLE", 503);
    let memberships;
    try {
      memberships = await this.listOrganizations(viewer.id);
    } catch {
      throw new AnnotationCommunityError("ORGANIZATION_AUTHORIZATION_UNAVAILABLE", 503);
    }
    const organizations = [];
    for (const membership of memberships) {
      const access = await this.#organizationAccess({ organizationId: membership.organizationId, userId: viewer.id });
      if (!access.allowed) continue;
      const canModerate = new Set(["owner", "admin"]).has(access.role);
      const rows = this.db.prepare(`SELECT * FROM annotations_v2 WHERE organization_id = ? AND visibility = 'organization' AND (? = 1 OR withdrawn_at IS NULL) ORDER BY updated_at DESC, id DESC`).all(membership.organizationId, canModerate ? 1 : 0);
      organizations.push({
        ...membership,
        annotations: rows.flatMap((authorizedRow) => {
          const row = this.#annotationRow(authorizedRow.id);
          return this.#sameAudienceState(authorizedRow, row) && this.#rootAudience(row)
            ? [{ ...this.#serialize(row, viewer), viewerCanModerate: canModerate }]
            : [];
        })
      });
    }
    return organizations;
  }

  async rateAnnotation(annotationId, viewer, rating) {
    const authorizedRow = this.#annotationRow(annotationId);
    if (!authorizedRow || authorizedRow.withdrawn_at || !await this.#canView(authorizedRow, viewer)) throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    const row = this.#annotationRow(annotationId);
    if (!this.#sameAudienceState(authorizedRow, row) || row.withdrawn_at || !this.#rootAudience(row)) throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    if (row.author_id === viewer.id) throw new AnnotationCommunityError("SELF_RATING_FORBIDDEN", 403);
    const now = new Date().toISOString();
    this.db.prepare(`INSERT INTO annotation_ratings_v2(annotation_id, user_id, rating, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(annotation_id, user_id) DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at`).run(annotationId, viewer.id, rating, now, now);
    const aggregate = this.db.prepare("SELECT count(*) AS count, avg(rating) AS average FROM annotation_ratings_v2 WHERE annotation_id = ?").get(annotationId);
    return { ratingAverage: Number(Number(aggregate.average).toFixed(2)), ratingCount: Number(aggregate.count), viewerRating: rating };
  }

  async toggleSave(annotationId, viewer) {
    const authorizedRow = this.#annotationRow(annotationId);
    if (!authorizedRow || authorizedRow.withdrawn_at || !await this.#canView(authorizedRow, viewer)) throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    const row = this.#annotationRow(annotationId);
    if (!this.#sameAudienceState(authorizedRow, row) || row.withdrawn_at || !this.#rootAudience(row)) throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    const existing = this.db.prepare("SELECT 1 FROM annotation_saves_v2 WHERE annotation_id = ? AND user_id = ?").get(annotationId, viewer.id);
    if (existing) this.db.prepare("DELETE FROM annotation_saves_v2 WHERE annotation_id = ? AND user_id = ?").run(annotationId, viewer.id);
    else this.db.prepare("INSERT INTO annotation_saves_v2(annotation_id, user_id, created_at) VALUES (?, ?, ?)").run(annotationId, viewer.id, new Date().toISOString());
    return { saved: !existing };
  }

  withdraw(annotationId, viewer) {
    const row = this.#annotationRow(annotationId);
    if (!row) throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    if (row.author_id !== viewer.id) throw new AnnotationCommunityError("NOT_ANNOTATION_AUTHOR", 403);
    if (!this.#rootAudience(row)) throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    const now = new Date().toISOString();
    if (row.withdrawn_at) {
      const linkedReply = row.source_reply_id
        ? this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE id = ?").get(row.source_reply_id)
        : null;
      if (
        !linkedReply?.moderated_at ||
        linkedReply.derived_annotation_id !== row.id
      ) {
        throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
      }
      this.db.prepare("UPDATE annotation_replies_v2 SET moderated_at = ?, moderation_reason = ?, moderated_by = ?, updated_at = ? WHERE id = ?")
        .run(now, "Projection withdrawal superseded platform or organization restore authority.", `author:${viewer.id}`.slice(0, 200), now, linkedReply.id);
      return { annotationId, ok: true };
    }
    this.db.transaction(() => {
      this.db.prepare("UPDATE annotations_v2 SET withdrawn_at = ?, updated_at = ? WHERE id = ?").run(now, now, annotationId);
      this.db.prepare("UPDATE annotation_replies_v2 SET body = '[deleted]', deleted_at = ?, parent_deleted_at = ?, updated_at = ? WHERE parent_annotation_id = ? AND deleted_at IS NULL").run(now, now, now, annotationId);
    })();
    return { annotationId, ok: true };
  }

  async moderateOrganizationAnnotation({ action, annotationId, reason, traceId, userId }) {
    const authorizedRow = this.#annotationRow(annotationId);
    if (!authorizedRow || authorizedRow.visibility !== "organization") throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    const access = await this.#organizationAccess({ organizationId: authorizedRow.organization_id, userId });
    if (!access.allowed || !new Set(["owner", "admin"]).has(access.role)) throw new AnnotationCommunityError("ORGANIZATION_MODERATION_DENIED", 403);
    const row = this.#annotationRow(annotationId);
    if (!this.#sameAudienceState(authorizedRow, row) || row.visibility !== "organization") {
      throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    }
    if (row.revision !== authorizedRow.revision) {
      throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    }
    return this.#moderateAnnotation({
      action,
      annotation: row,
      authority: "organization",
      moderatorId: userId,
      reason,
      traceId
    });
  }

  #moderateAnnotation({ action, annotation, authority, moderatorId, reason, traceId }) {
    const linkedReply = annotation.source_reply_id
      ? this.db.prepare("SELECT * FROM annotation_replies_v2 WHERE id = ?").get(annotation.source_reply_id)
      : null;
    if (
      !this.#rootAudience(annotation) ||
      (annotation.source_reply_id && linkedReply?.derived_annotation_id !== annotation.id)
    ) {
      throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    }
    if (
      action === "restore" &&
      annotation.source_reply_id &&
      (
        !linkedReply?.moderated_at ||
        !linkedReply.moderated_by?.startsWith(`${authority}:`) ||
        (linkedReply.deleted_at && !linkedReply.parent_deleted_at)
      )
    ) {
      throw new AnnotationCommunityError("ANNOTATION_MODERATION_CONFLICT", 409);
    }
    const withdrawn = Boolean(annotation.withdrawn_at);
    if ((action === "withdraw" && withdrawn) || (action === "restore" && !withdrawn)) throw new AnnotationCommunityError("ANNOTATION_MODERATION_CONFLICT", 409);
    const now = new Date().toISOString();
    const linkedReplyId = annotation.source_reply_id ?? null;
    this.db.transaction(() => {
      this.db.prepare("UPDATE annotations_v2 SET withdrawn_at = ?, updated_at = ? WHERE id = ?").run(action === "withdraw" ? now : null, now, annotation.id);
      if (linkedReplyId) {
        this.db.prepare("UPDATE annotation_replies_v2 SET moderated_at = ?, moderation_reason = ?, moderated_by = ?, updated_at = ? WHERE id = ?")
          .run(action === "withdraw" ? now : null, action === "withdraw" ? reason : null, action === "withdraw" ? `${authority}:${moderatorId}`.slice(0, 200) : null, now, linkedReplyId);
      }
      const auditId = `annotationaudit_${randomUUID()}`;
      this.db.prepare("INSERT INTO annotation_moderation_audit_v2(id, annotation_id, linked_reply_id, action, reason, admin_user_id, trace_id, created_at, platform_public) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(auditId, annotation.id, linkedReplyId, action, reason, moderatorId, traceId, now, Number(authority === "platform" && annotation.visibility === "public"));
      recordSqliteCommunitySourceEvent(this.db, { kind: "moderation", sourceId: auditId, annotationId: annotation.id, actorId: moderatorId });
    })();
    return { action, annotationId: annotation.id, ok: true };
  }

  #ratingScore(annotationId) {
    const value = this.db.prepare("SELECT avg(rating) AS average, count(*) AS count FROM annotation_ratings_v2 WHERE annotation_id = ?").get(annotationId);
    return (Number(value.average) || 0) * Math.log2(Number(value.count) + 1);
  }

  #searchText(row) {
    const targets = this.#targets(row.id);
    const tags = scopedPlatformTags(this.#tags(row.id), row).map((tag) => tag.name);
    return [row.body, ...tags, ...targets.flatMap((target) => [target.literature?.literatureRecord?.title, target.literature?.metadata?.title, target.literature?.title, target.excerpt, target.derivedContent?.excerpt, ...(target.evidence ?? []).map((evidence) => evidence.literature?.literatureRecord?.title)])].filter(Boolean).join(" ");
  }

  toggleFollow(userId, targetUserId) {
    if (userId === targetUserId) throw new AnnotationCommunityError("CANNOT_FOLLOW_SELF");
    const existing = this.db.prepare("SELECT 1 FROM user_follows_v2 WHERE follower_id = ? AND followed_id = ?").get(userId, targetUserId);
    if (existing) this.db.prepare("DELETE FROM user_follows_v2 WHERE follower_id = ? AND followed_id = ?").run(userId, targetUserId);
    else this.db.prepare("INSERT INTO user_follows_v2(follower_id, followed_id, created_at) VALUES (?, ?, ?)").run(userId, targetUserId, new Date().toISOString());
    return { following: !existing, mutual: !existing && this.#mutual(userId, targetUserId) };
  }

  #conversationParticipant(userId) {
    const snapshot = this.db.prepare(`
      SELECT author_name, author_initials, author_profile_snapshot_json
        FROM (
          SELECT author_name, author_initials, author_profile_snapshot_json, updated_at
            FROM annotations_v2 WHERE author_id = ?
          UNION ALL
          SELECT author_name, author_initials, author_profile_snapshot_json, updated_at
            FROM annotation_replies_v2 WHERE author_id = ?
        ) snapshots
       ORDER BY updated_at DESC
       LIMIT 1
    `).get(userId, userId);
    return {
      id: userId,
      initials: snapshot?.author_initials ?? "研",
      name: snapshot?.author_name ?? "研究成员",
      profile: parseJson(snapshot?.author_profile_snapshot_json, { educationStage: null, institutions: [] })
    };
  }

  conversations(viewerId) {
    return this.db.prepare(`
      SELECT * FROM direct_conversations_v2
       WHERE first_user_id = ? OR second_user_id = ?
       ORDER BY COALESCE((
         SELECT message.created_at FROM direct_messages_v2 message
          WHERE message.conversation_id = direct_conversations_v2.id
          ORDER BY message.created_at DESC, message.id DESC LIMIT 1
       ), created_at) DESC, id DESC
    `).all(viewerId, viewerId).map((conversation) => {
      const participantId = conversation.first_user_id === viewerId ? conversation.second_user_id : conversation.first_user_id;
      const lastMessage = this.db.prepare("SELECT * FROM direct_messages_v2 WHERE conversation_id = ? ORDER BY created_at DESC, id DESC LIMIT 1").get(conversation.id);
      const read = this.db.prepare("SELECT * FROM direct_conversation_reads_v2 WHERE conversation_id = ? AND user_id = ?").get(conversation.id, viewerId);
      const unreadCount = this.db.prepare(`
        SELECT count(*) AS count FROM direct_messages_v2
         WHERE conversation_id = ? AND sender_id <> ?
           AND (? IS NULL OR created_at > ? OR (created_at = ? AND id > ?))
      `).get(conversation.id, viewerId, read?.last_read_at ?? null, read?.last_read_at ?? null, read?.last_read_at ?? null, read?.last_read_message_id ?? null);
      return {
        canSend: this.#mutual(viewerId, participantId),
        createdAt: conversation.created_at,
        id: conversation.id,
        lastMessage: lastMessage ? {
          body: lastMessage.body,
          createdAt: lastMessage.created_at,
          invitation: lastMessage.invitation_json ? parseJson(lastMessage.invitation_json, null) : null,
          kind: lastMessage.message_kind,
          senderId: lastMessage.sender_id
        } : null,
        participant: this.#conversationParticipant(participantId),
        unreadCount: Number(unreadCount.count)
      };
    });
  }

  createConversation(userId, participantId) {
    if (!this.#mutual(userId, participantId)) throw new AnnotationCommunityError("MUTUAL_FOLLOW_REQUIRED", 403);
    const [first, second] = [userId, participantId].sort();
    const existing = this.db.prepare("SELECT id FROM direct_conversations_v2 WHERE first_user_id = ? AND second_user_id = ?").get(first, second);
    if (existing) return existing;
    const id = `conversation_${randomUUID()}`;
    this.db.prepare("INSERT INTO direct_conversations_v2(id, first_user_id, second_user_id, created_at) VALUES (?, ?, ?, ?)").run(id, first, second, new Date().toISOString());
    return { id };
  }

  async sendMessage(conversationId, senderId, input) {
    const conversation = this.db.prepare("SELECT * FROM direct_conversations_v2 WHERE id = ?").get(conversationId);
    if (!conversation || !new Set([conversation.first_user_id, conversation.second_user_id]).has(senderId)) throw new AnnotationCommunityError("CONVERSATION_NOT_FOUND", 404);
    const recipientId = conversation.first_user_id === senderId ? conversation.second_user_id : conversation.first_user_id;
    if (!this.#mutual(senderId, recipientId)) throw new AnnotationCommunityError("MUTUAL_FOLLOW_REQUIRED", 403);
    const id = `message_${randomUUID()}`;
    if (input.kind === "organization_invitation") {
      const invitation = await this.#organizationInvitation({
        ...input.invitation,
        idempotencyKey: `intuecho-${id}`,
        invitedUserId: recipientId,
        inviterId: senderId
      });
      if (!invitation?.invitationId) throw new AnnotationCommunityError("ORGANIZATION_INVITATION_DENIED", 403);
      input = { ...input, invitation: { ...input.invitation, ...invitation } };
    }
    const now = new Date().toISOString();
    this.db.prepare("INSERT INTO direct_messages_v2(id, conversation_id, sender_id, message_kind, body, invitation_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, conversationId, senderId, input.kind, input.body, input.kind === "organization_invitation" ? JSON.stringify(input.invitation) : null, now);
    return { body: input.body, createdAt: now, id, invitation: input.kind === "organization_invitation" ? input.invitation : null, kind: input.kind, senderId };
  }

  messages(conversationId, viewerId) {
    const conversation = this.db.prepare("SELECT * FROM direct_conversations_v2 WHERE id = ?").get(conversationId);
    if (!conversation || !new Set([conversation.first_user_id, conversation.second_user_id]).has(viewerId)) throw new AnnotationCommunityError("CONVERSATION_NOT_FOUND", 404);
    return this.db.prepare("SELECT * FROM direct_messages_v2 WHERE conversation_id = ? ORDER BY created_at, id").all(conversationId).map((row) => ({ body: row.body, createdAt: row.created_at, id: row.id, invitation: row.invitation_json ? parseJson(row.invitation_json, null) : null, kind: row.message_kind, senderId: row.sender_id }));
  }

  markConversationRead(conversationId, viewerId, messageId) {
    const conversation = this.db.prepare("SELECT * FROM direct_conversations_v2 WHERE id = ?").get(conversationId);
    if (!conversation || !new Set([conversation.first_user_id, conversation.second_user_id]).has(viewerId)) throw new AnnotationCommunityError("CONVERSATION_NOT_FOUND", 404);
    const latest = this.db.prepare("SELECT id, created_at FROM direct_messages_v2 WHERE conversation_id = ? AND id = ?").get(conversationId, messageId);
    if (!latest) throw new AnnotationCommunityError("INVALID_READ_STATE");
    const current = this.db.prepare("SELECT * FROM direct_conversation_reads_v2 WHERE conversation_id = ? AND user_id = ?").get(conversationId, viewerId);
    if (!current || latest.created_at > current.last_read_at || (latest.created_at === current.last_read_at && latest.id > current.last_read_message_id)) {
      this.db.prepare(`
        INSERT INTO direct_conversation_reads_v2(conversation_id, user_id, last_read_message_id, last_read_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(conversation_id, user_id) DO UPDATE SET
          last_read_message_id = excluded.last_read_message_id,
          last_read_at = excluded.last_read_at
      `).run(conversationId, viewerId, latest.id, latest.created_at);
    }
    const unread = this.db.prepare(`
      SELECT count(*) AS count FROM direct_messages_v2
       WHERE conversation_id = ? AND sender_id <> ?
         AND (created_at > ? OR (created_at = ? AND id > ?))
    `).get(conversationId, viewerId, latest.created_at, latest.created_at, latest.id);
    return { lastReadMessageId: latest.id, unreadCount: Number(unread.count) };
  }

  appealPlatformTag(annotationId, tag, userId, reason) {
    const row = this.#annotationRow(annotationId);
    if (!row) throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    if (row.author_id !== userId) throw new AnnotationCommunityError("NOT_ANNOTATION_AUTHOR", 403);
    const slug = tagSlug(tag);
    const assigned = this.db.prepare("SELECT state FROM annotation_tags_v2 WHERE annotation_id = ? AND tag_slug = ? AND origin = 'platform'").get(annotationId, slug);
    if (!assigned) throw new AnnotationCommunityError("PLATFORM_TAG_NOT_FOUND", 404);
    const pending = this.db.prepare("SELECT * FROM annotation_tag_appeals_v2 WHERE annotation_id = ? AND tag_slug = ? AND submitted_by = ? AND status = 'pending'").get(annotationId, slug, userId);
    if (assigned.state !== "active" && !(assigned.state === "appealed" && pending)) throw new AnnotationCommunityError("PLATFORM_TAG_APPEAL_NOT_ALLOWED", 409);
    const id = pending?.id ?? `appeal_${randomUUID()}`;
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.prepare("UPDATE annotation_tags_v2 SET state = 'appealed', updated_at = ? WHERE annotation_id = ? AND tag_slug = ? AND origin = 'platform'").run(now, annotationId, slug);
      if (pending) this.db.prepare("UPDATE annotation_tag_appeals_v2 SET reason = ?, submitted_visibility = ?, submitted_organization_id = ?, submitted_revision = ? WHERE id = ? AND status = 'pending'").run(reason, row.visibility, row.organization_id, row.revision, id);
      else this.db.prepare("INSERT INTO annotation_tag_appeals_v2(id, annotation_id, tag_slug, submitted_by, reason, status, created_at, submitted_visibility, submitted_organization_id, submitted_revision) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)").run(id, annotationId, slug, userId, reason, now, row.visibility, row.organization_id, row.revision);
    })();
    return { appealId: id, status: "pending" };
  }


  async listPlatformForum(query) {
    if (query.kind === "audit" && query.page !== undefined) {
      const rows = this.db.prepare(platformNumberedAuditSql({ sqlite: true })).all(platformNumberedAuditParams(query, { sqlite: true }));
      return platformNumberedAuditResult(rows);
    }
    const parts = {
      annotations: {
        select: "item.*", table: "annotations_v2 item", time: "item.updated_at", subject: "item.author_id",
        scope: "item.visibility = 'public'",
        status: "(@status IS NULL OR (item.withdrawn_at IS NOT NULL) = (@status = 'withdrawn'))"
      },
      appeals: {
        select: "item.*, annotation.body AS annotation_body, annotation.author_name, annotation.author_id, tags.tag_name",
        table: "annotation_tag_appeals_v2 item JOIN annotations_v2 annotation ON annotation.id = item.annotation_id JOIN annotation_tags_v2 tags ON tags.annotation_id = item.annotation_id AND tags.tag_slug = item.tag_slug AND tags.origin = 'platform'",
        time: "item.created_at", subject: "CASE WHEN item.submitted_visibility = 'public' AND item.submitted_revision IS NOT NULL THEN item.submitted_by END",
        scope: "annotation.visibility = 'public' AND (item.submitted_visibility = 'public' OR item.submitted_visibility IS NULL)",
        status: "(@status IS NULL OR item.status = @status)"
      },
      audit: {
        select: "item.*",
        table: `(SELECT id, annotation_id, NULL AS appeal_id, action, reason, admin_user_id, trace_id, created_at
                   FROM annotation_moderation_audit_v2 WHERE platform_public
                 UNION ALL
                 SELECT id, annotation_id, appeal_id, decision, reason, admin_user_id, trace_id, created_at
                   FROM annotation_tag_appeal_audit_v2 WHERE platform_public) item`,
        time: "item.created_at", subject: "item.admin_user_id",
        scope: "(@traceId IS NULL OR item.trace_id = @traceId) AND (@resourceId IS NULL OR coalesce(item.appeal_id, item.annotation_id) = @resourceId)", status: "(@status IS NULL OR item.action = @status)"
      }
    }[query.kind];
    const scan = (after) => this.db.prepare(`
      SELECT ${parts.select}, ${parts.time} AS page_time
        FROM ${parts.table}
       WHERE ${parts.scope} AND ${parts.status}
         AND (@subject IS NULL OR ${parts.subject} = @subject)
         AND (@from IS NULL OR ${parts.time} >= @from)
         AND (@to IS NULL OR ${parts.time} < @to)
         AND (@time IS NULL OR (${parts.time}, item.id) < (@time, @cursorId))
         AND (@id IS NULL OR item.id = @id)
         ${query.kind === "audit" ? "" : "AND @traceId IS NULL AND @resourceId IS NULL"}
       ORDER BY ${parts.time} DESC, item.id DESC LIMIT 50
    `).all({
      subject: query.subjectId ?? null, status: query.status ?? null, from: query.from ?? null, to: query.to ?? null,
      time: after?.time ?? null, cursorId: after?.id ?? null, id: query.id ?? null, traceId: query.traceId ?? null, resourceId: query.resourceId ?? null
    });
    return platformForumPage(query, scan, async (row) => {
      const annotation = query.kind === "annotations" ? row : this.#annotationRow(row.annotation_id);
      if (!annotation && query.kind === "audit" && this.db.prepare(
        "SELECT 1 FROM annotation_moderation_audit_v2 WHERE annotation_id = ? AND action = 'delete' AND platform_public"
      ).get(row.annotation_id)) return platformAuditSummary(row);
      if (annotation?.visibility !== "public" || this.#rootAudience(annotation)?.visibility !== "public") return null;
      if (query.kind === "audit") return platformAuditSummary(row);
      if (query.kind === "annotations") return platformAnnotationSummary(row);
      const appeal = platformAppealSummary(row);
      return { ...appeal, authorId: appeal.detailsAvailable ? row.author_id : null,
        reviewVersion: appeal.detailsAvailable ? platformAppealVersion(row, annotation) : null };
    });
  }

  listTagAppeals(status = "pending") {
    return this.db.prepare(`
      SELECT appeal.*, annotation.body AS annotation_body,
             annotation.author_name, tag.tag_name
        FROM annotation_tag_appeals_v2 appeal
        JOIN annotations_v2 annotation ON annotation.id = appeal.annotation_id
        JOIN annotation_tags_v2 tag
          ON tag.annotation_id = appeal.annotation_id
         AND tag.tag_slug = appeal.tag_slug
         AND tag.origin = 'platform'
       WHERE appeal.status = ? AND annotation.visibility = 'public'
         AND (appeal.submitted_visibility = 'public' OR appeal.submitted_visibility IS NULL)
       ORDER BY appeal.created_at, appeal.id
    `).all(status).filter((row) => this.#rootAudience(this.#annotationRow(row.annotation_id))?.visibility === "public").map(platformAppealSummary);
  }

  resolveTagAppeal(appealId, adminUserId, input, traceId) {
    const appeal = this.db.prepare("SELECT * FROM annotation_tag_appeals_v2 WHERE id = ?").get(appealId);
    if (!appeal) throw new AnnotationCommunityError("TAG_APPEAL_NOT_FOUND", 404);
    const annotation = this.#annotationRow(appeal.annotation_id);
    if (appeal.submitted_visibility !== "public" || annotation?.visibility !== "public" || this.#rootAudience(annotation)?.visibility !== "public") throw new AnnotationCommunityError("TAG_APPEAL_NOT_FOUND", 404);
    if (appeal.status !== "pending") throw new AnnotationCommunityError("TAG_APPEAL_ALREADY_RESOLVED", 409);
    if (input.expectedVersion !== undefined && input.expectedVersion !== platformAppealVersion(appeal, annotation)) {
      throw new AnnotationCommunityError("TAG_APPEAL_REVIEW_CONFLICT", 409);
    }
    const now = new Date().toISOString();
    const tagState = input.decision === "accepted" ? "removed" : "upheld";
    this.db.transaction(() => {
      this.db.prepare("UPDATE annotation_tag_appeals_v2 SET status = ?, resolved_by = ?, resolution_reason = ?, resolved_at = ? WHERE id = ? AND status = 'pending'")
        .run(input.decision, adminUserId, input.reason, now, appealId);
      this.db.prepare("UPDATE annotation_tags_v2 SET state = ?, updated_at = ? WHERE annotation_id = ? AND tag_slug = ? AND origin = 'platform'")
        .run(tagState, now, appeal.annotation_id, appeal.tag_slug);
      this.db.prepare("INSERT INTO annotation_tag_appeal_audit_v2(id, appeal_id, annotation_id, tag_slug, decision, admin_user_id, reason, trace_id, created_at, platform_public) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(`appealaudit_${randomUUID()}`, appealId, appeal.annotation_id, appeal.tag_slug, input.decision, adminUserId, input.reason, traceId, now, Number(appeal.submitted_revision != null));
      recordSqliteCommunitySourceEvent(this.db, { kind: "tag_appeal_result", sourceId: appealId, annotationId: appeal.annotation_id, actorId: adminUserId });
    })();
    return { appealId, decision: input.decision, resolvedAt: now };
  }

  listAdminAnnotations() {
    return this.db.prepare("SELECT * FROM annotations_v2 WHERE visibility = 'public' ORDER BY updated_at DESC, id DESC").all().filter((row) => this.#rootAudience(row)?.visibility === "public").map((row) => ({
      authorId: row.author_id,
      authorName: row.author_name,
      body: row.body,
      id: row.id,
      parentAnnotationId: row.parent_annotation_id,
      updatedAt: row.updated_at,
      visibility: row.visibility,
      withdrawnAt: row.withdrawn_at ?? null
    }));
  }

  deleteWithdrawnAnnotation({ annotationId, expectedUpdatedAt, adminId, reason, traceId }) {
    return this.db.transaction(() => {
      const annotation = this.#annotationRow(annotationId);
      if (annotation?.visibility !== "public" || this.#rootAudience(annotation)?.visibility !== "public") {
        throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
      }
      if (!annotation.withdrawn_at || annotation.updated_at !== expectedUpdatedAt) {
        throw new AnnotationCommunityError("ANNOTATION_DELETE_CONFLICT", 409);
      }
      const child = this.db.prepare(`
        SELECT 1 FROM annotations_v2 WHERE parent_annotation_id = @id
        UNION ALL SELECT 1 FROM annotation_replies_v2 WHERE parent_annotation_id = @id AND derived_annotation_id IS NOT NULL
        LIMIT 1
      `).get({ id: annotationId });
      if (child) throw new AnnotationCommunityError("ANNOTATION_DELETE_HAS_CHILDREN", 409);

      this.db.prepare(`
        INSERT INTO annotation_moderation_audit_v2(id, annotation_id, linked_reply_id, action, reason, admin_user_id, trace_id, created_at, platform_public)
        VALUES (?, ?, ?, 'delete', ?, ?, ?, ?, 1)
      `).run(`annotationaudit_${randomUUID()}`, annotationId, annotation.source_reply_id, reason, adminId, traceId, new Date().toISOString());
      this.db.prepare("DELETE FROM community_preferences WHERE target_kind = 'thread' AND target_id = ?").run(annotationId);
      this.db.prepare("DELETE FROM community_reports WHERE annotation_id = ?").run(annotationId);
      this.db.prepare(`
        DELETE FROM community_notification_events WHERE annotation_id = @id OR reply_id = @source
           OR reply_id IN (SELECT id FROM annotation_replies_v2 WHERE parent_annotation_id = @id)
      `).run({ id: annotationId, source: annotation.source_reply_id });
      this.db.prepare(`
        DELETE FROM annotation_reply_versions_v2 WHERE reply_id IN (
          SELECT id FROM annotation_replies_v2 WHERE parent_annotation_id = @id OR id = @source
        )
      `).run({ id: annotationId, source: annotation.source_reply_id });
      this.db.prepare("DELETE FROM annotation_replies_v2 WHERE parent_annotation_id = ? OR id = ?").run(annotationId, annotation.source_reply_id);
      this.db.prepare(`
        DELETE FROM annotation_target_evidence_v2 WHERE target_id IN (
          SELECT id FROM annotation_targets_v2 WHERE annotation_id = ?
        )
      `).run(annotationId);
      for (const table of ["annotation_tag_appeals_v2", "annotation_tags_v2", "annotation_targets_v2",
        "annotation_signals_v2", "annotation_saves_v2", "annotation_ratings_v2", "annotation_versions_v2",
        "desktop_annotation_syncs_v2", "desktop_annotation_publications_v2"]) {
        this.db.prepare(`DELETE FROM ${table} WHERE annotation_id = ?`).run(annotationId);
      }
      this.db.prepare("DELETE FROM annotations_v2 WHERE id = ?").run(annotationId);
      return { action: "delete", annotationId, ok: true };
    })();
  }

  moderateAnnotation(input) {
    const annotation = this.#annotationRow(input.annotationId);
    if (!annotation || (input.expectedUpdatedAt !== undefined && annotation.visibility !== "public")) {
      throw new AnnotationCommunityError("ANNOTATION_NOT_FOUND", 404);
    }
    if (input.expectedUpdatedAt !== undefined && annotation.updated_at !== input.expectedUpdatedAt) {
      throw new AnnotationCommunityError("ANNOTATION_MODERATION_CONFLICT", 409);
    }
    return this.#moderateAnnotation({
      action: input.action,
      annotation,
      authority: "platform",
      moderatorId: input.adminId,
      reason: input.reason,
      traceId: input.traceId
    });
  }
}
