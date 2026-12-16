import { publishCloudModelQuotaNotice } from "./inboxRepository.mjs";
import { createHash, randomUUID } from "node:crypto";
import { IdentityError } from "./identityVerifier.mjs";
import { withPostgresTransaction } from "./postgres.mjs";
import { withAccountWriteTransaction } from "./accountDeletionFence.mjs";
import { maxDailyTokenOverride, maxPlatformDailyTokens } from "./cloudModelUsageRepository.mjs";
import { inboxRoles } from "../../../packages/shared/inbox.mjs";

const roles = new Set(["platform_admin", "developer_diagnostics", ...Object.values(inboxRoles)]);
const scopeTypes = new Set(["user", "organization"]);
const directModelProviderHosts = new Set([
  "api.deepseek.com",
  "api.mosshubs.com",
  "api.openai.com",
  "nowcoding.ai"
]);
const retrievalConnectorEndpoints = Object.freeze({
  crossref: "https://api.crossref.org/works",
  openalex: "https://api.openalex.org/works",
  semantic_scholar: "https://api.semanticscholar.org/graph/v1/paper/search"
});
const secretFieldPattern = /(?:api.?key|credential|password|secret|token)/i;

function identifier(value, code) {
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,300}$/.test(value)) {
    throw new PlatformAdminError(code);
  }
  return value;
}

function requiredText(value, minimum, maximum, code) {
  if (typeof value !== "string") throw new PlatformAdminError(code);
  const normalized = value.normalize("NFKC").trim();
  if (normalized.length < minimum || normalized.length > maximum) throw new PlatformAdminError(code);
  return normalized;
}

function operationKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{8,200}$/.test(value)) {
    throw new PlatformAdminError("idempotency_key_invalid");
  }
  return value;
}

function role(value, environment) {
  if (!roles.has(value)) throw new PlatformAdminError("platform_role_invalid");
  if (value === "developer_diagnostics" && environment === "production") {
    throw new PlatformAdminError("production_diagnostics_forbidden", 403);
  }
  return value;
}

function auditId() {
  return `audit_${randomUUID()}`;
}

function mapRoleGrant(row) {
  return {
    activatedAt: row.activated_at?.toISOString() ?? null,
    bootstrap: row.bootstrap,
    grantId: row.grant_id,
    grantedAt: row.granted_at.toISOString(),
    grantedBy: row.granted_by,
    reason: row.reason,
    ...(row.state === "revoked" ? {
      revokedAt: row.revoked_at?.toISOString() ?? null,
      revokedReason: row.revoked_reason ?? null
    } : null),
    role: row.role,
    state: row.state,
    subjectId: row.subject_id
  };
}

function mapSupportGrant(row) {
  return {
    documentId: row.document_id,
    expiresAt: row.expires_at.toISOString(),
    grantId: row.grant_id,
    grantedAt: row.granted_at.toISOString(),
    grantedBy: row.granted_by,
    granteeSubject: row.grantee_subject,
    reason: row.reason,
    revokedAt: row.revoked_at?.toISOString() ?? null,
    scopeId: row.scope_id,
    scopeType: row.scope_type
  };
}

function adminPageOffset(params) {
  const offset = Number(params.get("offset") ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2_147_483_500) {
    throw new PlatformAdminError("admin_page_invalid");
  }
  return offset;
}

function quotaScope(input) {
  const scopeType = scopeTypes.has(input.scopeType) ? input.scopeType : null;
  if (!scopeType) throw new PlatformAdminError("quota_scope_invalid");
  return {
    scopeId: identifier(input.scopeId, "quota_scope_invalid"),
    scopeType
  };
}

function quotaLimit(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new PlatformAdminError("quota_limit_invalid");
  }
  return value;
}

function quotaRevision(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new PlatformAdminError("quota_revision_invalid");
  }
  return value;
}

function mapQuota(row, scope) {
  return {
    configured: row.limit_bytes !== null && row.limit_bytes !== undefined,
    limitBytes: row.limit_bytes === null || row.limit_bytes === undefined
      ? null
      : Number(row.limit_bytes),
    revision: row.revision === null || row.revision === undefined ? 0 : Number(row.revision),
    scopeId: scope.scopeId,
    scopeType: scope.scopeType,
    updatedAt: row.updated_at?.toISOString() ?? null,
    updatedBy: row.updated_by ?? null,
    usedBytes: Number(row.used_bytes ?? 0)
  };
}

function exactFields(input, allowed, code) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new PlatformAdminError(code);
  }
  for (const key of Object.keys(input)) {
    if (allowed.has(key)) continue;
    if (secretFieldPattern.test(key)) {
      throw new PlatformAdminError("admin_secret_material_forbidden");
    }
    throw new PlatformAdminError(code);
  }
}

function nonNegativeRevision(value, code) {
  if (!Number.isSafeInteger(value) || value < 0) throw new PlatformAdminError(code);
  return value;
}

function isPrivateHostname(value) {
  const hostname = value.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    hostname === "localhost" || hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") || hostname === "::1" ||
    hostname.startsWith("fc") || hostname.startsWith("fd") ||
    hostname.startsWith("fe8") || hostname.startsWith("fe9") ||
    hostname.startsWith("fea") || hostname.startsWith("feb")
  ) {
    return true;
  }
  const octets = hostname.split(".").map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  return octets[0] === 0 || octets[0] === 10 || octets[0] === 127 ||
    (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127) ||
    (octets[0] === 169 && octets[1] === 254) ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168) ||
    (octets[0] === 198 && (octets[1] === 18 || octets[1] === 19)) ||
    octets[0] >= 224;
}

function publicEndpoint(value, environment, code, { modelProxy = false } = {}) {
  if (typeof value !== "string" || value.length > 2048) throw new PlatformAdminError(code);
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new PlatformAdminError(code);
  }
  const testLoopback = environment === "test" && parsed.protocol === "http:" &&
    new Set(["127.0.0.1", "[::1]", "localhost"]).has(parsed.hostname.toLowerCase());
  if (parsed.protocol !== "https:" && !testLoopback) throw new PlatformAdminError(code);
  if (
    parsed.username || parsed.password || parsed.search || parsed.hash ||
    (!testLoopback && isPrivateHostname(parsed.hostname)) ||
    (modelProxy && directModelProviderHosts.has(parsed.hostname.toLowerCase()))
  ) {
    throw new PlatformAdminError(code);
  }
  return parsed.toString().replace(/\/$/, "");
}

function mapModelPolicy(row) {
  const revision = Number(row.revision);
  return {
    cloudProxyEndpoint: row.cloud_proxy_endpoint,
    defaultProvider: row.default_provider,
    policyVersion: `policy-${revision}`,
    revision,
    syncedAt: row.updated_at.toISOString(),
    updatedBy: row.updated_by
  };
}

function mapRetrievalSource(row) {
  return {
    baseUrl: row.base_url,
    connectorType: row.connector_type,
    enabled: row.enabled,
    name: row.name,
    revision: Number(row.revision),
    sourceId: row.source_id,
    sourceKind: row.source_kind,
    updatedAt: row.updated_at.toISOString(),
    updatedBy: row.updated_by
  };
}

function retrievalConnectorEndpoint(connectorType, value) {
  const expected = retrievalConnectorEndpoints[connectorType];
  if (!expected) throw new PlatformAdminError("retrieval_source_connector_invalid");
  if (value !== expected) throw new PlatformAdminError("retrieval_source_url_invalid");
  return expected;
}

function mapOrganization(row) {
  return {
    createdAt: row.created_at.toISOString(),
    limitBytes: row.limit_bytes === null || row.limit_bytes === undefined
      ? null
      : Number(row.limit_bytes),
    memberCount: Number(row.member_count ?? 0),
    name: row.name,
    organizationId: row.organization_id,
    ownerSubject: row.owner_subject,
    revision: Number(row.revision),
    status: row.status,
    updatedAt: row.updated_at.toISOString(),
    usedBytes: Number(row.used_bytes ?? 0)
  };
}

function mapAccountStatus(row) {
  return {
    identityUpdatedAt: row.identity_updated_at.toISOString(),
    reason: row.reason,
    status: row.status,
    subjectId: row.subject_id,
    updatedAt: row.updated_at.toISOString(),
    updatedBy: row.updated_by
  };
}

export async function appendAudit(client, input) {
  await client.query(`
    INSERT INTO audit_events(
      audit_id, actor_id, actor_audience, action, resource_type, resource_id,
      scope_type, scope_id, reason, trace_id, detail
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
  `, [
    auditId(), input.actorId, input.actorAudience, input.action, input.resourceType,
    input.resourceId ?? null, input.scopeType ?? null, input.scopeId ?? null,
    input.reason ?? null, input.traceId, JSON.stringify(input.detail ?? {})
  ]);
}

export async function idempotentMutation(client, actorId, input, operation, requestBody, mutate) {
  const key = operationKey(input.idempotencyKey);
  const requestHash = createHash("sha256").update(JSON.stringify(requestBody)).digest("hex");
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `${actorId}:${operation}:${key}`
  ]);
  const prior = await client.query(`
    SELECT request_hash, response_body FROM idempotency_records
     WHERE actor_id = $1 AND operation = $2 AND idempotency_key = $3 AND expires_at > now()
  `, [actorId, operation, key]);
  if (prior.rows[0]) {
    if (prior.rows[0].request_hash !== requestHash) {
      throw new PlatformAdminError("idempotency_key_reused", 409);
    }
    return prior.rows[0].response_body;
  }
  const response = await mutate();
  await client.query(`
    INSERT INTO idempotency_records(
      actor_id, operation, idempotency_key, request_hash, response_status,
      response_body, expires_at
    ) VALUES ($1, $2, $3, $4, 200, $5::jsonb, now() + interval '24 hours')
  `, [actorId, operation, key, requestHash, JSON.stringify(response)]);
  return response;
}

export class PlatformAdminError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export class PostgresPlatformAdminRepository {
  constructor(pool, { environment, identityDirectory }) {
    this.pool = pool;
    this.environment = environment;
    this.identityDirectory = identityDirectory;
  }

  async hasRole(subjectInput, requestedRole) {
    const subjectId = identifier(subjectInput, "identity_subject_invalid");
    if (!roles.has(requestedRole)) throw new PlatformAdminError("platform_role_invalid");
    if (requestedRole === "developer_diagnostics" && this.environment === "production") {
      return false;
    }
    const result = await this.pool.query(`
      SELECT 1 FROM platform_role_grants
       WHERE subject_id = $1 AND role = $2 AND state = 'active'
       LIMIT 1
    `, [subjectId, requestedRole]);
    return Boolean(result.rows[0]);
  }

  async bootstrap(subjectInput, input) {
    const subjectId = identifier(subjectInput, "identity_subject_invalid");
    const reason = requiredText(input.reason, 8, 1000, "admin_reason_invalid");
    const traceId = identifier(input.traceId, "trace_id_invalid");
    return withPostgresTransaction(this.pool, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('liteasy-platform-admin-bootstrap-v1'))");
      const existing = await client.query(`
        SELECT 1 FROM platform_role_grants
         WHERE role = 'platform_admin' AND state IN ('pending_activation', 'active')
         LIMIT 1
      `);
      if (existing.rows[0]) throw new PlatformAdminError("platform_admin_already_bootstrapped", 409);
      const grantId = `rolegrant_${randomUUID()}`;
      const result = await client.query(`
        INSERT INTO platform_role_grants(
          grant_id, subject_id, role, state, bootstrap, granted_by, reason
        ) VALUES ($1, $2, 'platform_admin', 'pending_activation', true, 'bootstrap', $3)
        RETURNING *
      `, [grantId, subjectId, reason]);
      await appendAudit(client, {
        action: "platform_admin_bootstrapped",
        actorAudience: "service",
        actorId: "bootstrap",
        detail: { state: "pending_activation", subjectId },
        reason,
        resourceId: grantId,
        resourceType: "platform_role_grant",
        traceId
      });
      return { grant: mapRoleGrant(result.rows[0]) };
    });
  }

  async principal(identity, { activatePending = false, traceId } = {}) {
    if (identity?.audience !== "liteasy-admin") throw new IdentityError("admin_audience_required", 403);
    const subjectId = identifier(identity.subject, "identity_subject_invalid");
    if (activatePending) {
      return withPostgresTransaction(this.pool, async (client) => {
        const pending = await client.query(`
          UPDATE platform_role_grants
             SET state = 'active', activated_at = now()
           WHERE subject_id = $1 AND role = 'platform_admin'
             AND state = 'pending_activation' AND bootstrap = true
           RETURNING *
        `, [subjectId]);
        if (pending.rows[0]) {
          await appendAudit(client, {
            action: "platform_admin_activated",
            actorAudience: "liteasy-admin",
            actorId: subjectId,
            detail: { grantId: pending.rows[0].grant_id },
            resourceId: subjectId,
            resourceType: "platform_principal",
            traceId: identifier(traceId, "trace_id_invalid")
          });
        }
        return this.#loadPrincipal(client, subjectId);
      });
    }
    return this.#loadPrincipal(this.pool, subjectId);
  }

  async #directoryDetails(accounts, { history = false, recipients = false } = {}) {
    if (!accounts.length) return [];
    const subjects = accounts.map((account) => account.subjectId);
    const [states, grants] = await Promise.all([
      this.pool.query(`
        SELECT ids.subject_id, s.status, s.reason, s.updated_at, j.state AS deletion_state, j.reason AS deletion_reason
        FROM unnest($1::text[]) AS ids(subject_id)
        LEFT JOIN account_status_projections s USING (subject_id)
        LEFT JOIN account_deletion_jobs j USING (subject_id)
      `, [subjects]),
      recipients ? { rows: [] } : this.pool.query(`
        SELECT * FROM platform_role_grants WHERE subject_id = ANY($1)
          AND ($2::boolean OR state <> 'revoked')
        ORDER BY role, granted_at DESC, grant_id
      `, [subjects, history])
    ]);
    const stateById = new Map(states.rows.map((row) => [row.subject_id, row]));
    const grantsById = new Map();
    for (const row of grants.rows) {
      const subjectGrants = grantsById.get(row.subject_id) ?? [];
      subjectGrants.push(mapRoleGrant(row));
      grantsById.set(row.subject_id, subjectGrants);
    }
    return accounts.map(({ subjectId, email, emailVerified, nickname, enabled, createdAt }) => {
      const projection = stateById.get(subjectId);
      const deletionState = projection?.deletion_state ?? null;
      const status = deletionState === "completed" || projection?.status === "deleted" ? "deleted"
        : deletionState ? "deletion_pending"
        : !enabled || projection?.status === "disabled" ? "disabled" : "active";
      const record = { subjectId, email, emailVerified, nickname, status,
        ...(!recipients && createdAt ? { createdAt } : {}) };
      if (recipients) return record;
      return {
        ...record,
        ...(status === "deleted" ? { email: null, nickname: null, createdAt: undefined } : {}),
        grants: grantsById.get(subjectId) ?? [],
        ...(history ? {
          statusReason: projection?.reason ?? null,
          statusUpdatedAt: projection?.updated_at?.toISOString() ?? null,
          deletionReason: status === "deletion_pending" ? projection.deletion_reason : null,
          availableRoles: [...roles].filter((item) => item !== "developer_diagnostics" || this.environment !== "production")
        } : null)
      };
    });
  }

  async #directoryAccountsForSubject(subjectId, { recipients = false } = {}) {
    const account = await this.identityDirectory.getAccount(subjectId);
    if (account) return [account];
    if (recipients) return [];
    const result = await this.pool.query(`
      SELECT 1 FROM account_status_projections WHERE subject_id = $1 AND status = 'deleted'
      UNION ALL SELECT 1 FROM account_deletion_jobs WHERE subject_id = $1 LIMIT 1
    `, [subjectId]);
    return result.rows.length ? [{ subjectId, email: null, emailVerified: false, nickname: null, enabled: false }] : [];
  }

  async getDirectoryAccount(principal, subjectInput) {
    this.#requirePlatformAdmin(principal);
    const subjectId = identifier(subjectInput, "identity_subject_invalid");
    const accounts = await this.#directoryAccountsForSubject(subjectId);
    if (!accounts.length) throw new PlatformAdminError("identity_subject_not_found", 404);
    const [account] = await this.#directoryDetails(accounts, { history: true });
    return { account };
  }

  async resolveDirectoryAccounts(principal, input) {
    this.#requirePlatformAdmin(principal);
    if (!Array.isArray(input?.subjectIds) || input.subjectIds.length > 100) {
      throw new PlatformAdminError("account_directory_query_invalid");
    }
    const subjects = [...new Set(input.subjectIds.map((subject) => identifier(subject, "identity_subject_invalid")))];
    const accounts = [];
    let partial = false;
    for (let offset = 0; offset < subjects.length; offset += 8) {
      const page = await Promise.allSettled(subjects.slice(offset, offset + 8)
        .map((subject) => this.identityDirectory.getAccount(subject)));
      for (const result of page) {
        if (result.status === "rejected") partial = true;
        else if (result.value) {
          const { subjectId, email, nickname } = result.value;
          accounts.push({ subjectId, email, nickname });
        }
      }
    }
    return { accounts, partial };
  }

  async listDirectoryAccounts(principal, params, { recipients = false } = {}) {
    if (!recipients || !principal?.roles?.includes(inboxRoles.notices)) this.#requirePlatformAdmin(principal);
    const q = (params.get("q") ?? "").trim();
    const status = recipients ? "" : params.get("status") ?? "";
    const roleFilter = recipients ? "" : params.get("role") ?? "";
    const offset = Number(params.get("offset") ?? 0);
    const pageSize = recipients ? 15 : 25;
    if (q.length > 320 || !Number.isSafeInteger(offset) || offset < 0 || offset > 2_147_483_500 ||
        (status && !["active", "disabled", "deleted", "deletion_pending"].includes(status)) ||
        (roleFilter && !roles.has(roleFilter)) || (recipients && q.length < 3)) {
      throw new PlatformAdminError("account_directory_query_invalid");
    }
    const filter = (account) => (!status || account.status === status) &&
      (!recipients || !["deleted", "deletion_pending"].includes(account.status)) &&
      (!roleFilter || account.grants.some((grant) => grant.role === roleFilter));
    if (offset === 0 && /^[A-Za-z0-9._:-]{1,300}$/.test(q)) {
      const exact = await this.#directoryAccountsForSubject(q, { recipients });
      if (exact.length) return { accounts: (await this.#directoryDetails(exact, { recipients })).filter(filter), next: null };
    }
    if (offset === 0 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(q)) {
      const exact = await this.identityDirectory.listAccounts({ email: q, exact: true, first: 0, max: pageSize });
      if (exact.length) return { accounts: (await this.#directoryDetails(exact, { recipients })).filter(filter), next: null };
    }
    const historyOnly = status === "deleted" || (status === "deletion_pending" && !q);
    if (historyOnly && q) return { accounts: [], next: null };
    if (!recipients && !historyOnly) {
      const { rows: candidates } = await this.pool.query(`
          SELECT subject_id AS "subjectId", email, email_verified AS "emailVerified", nickname, enabled,
            created_at AS "createdAt"
          FROM identity_directory_accounts
          WHERE NOT EXISTS (SELECT 1 FROM account_deletion_jobs d WHERE d.subject_id = identity_directory_accounts.subject_id AND d.state = 'completed')
            AND ($1 = '' OR strpos(lower(COALESCE(email, '')), lower($1)) > 0 OR strpos(lower(subject_id), lower($1)) > 0)
            AND ($4 = '' OR EXISTS (SELECT 1 FROM platform_role_grants g WHERE g.subject_id = identity_directory_accounts.subject_id
              AND g.role = $4 AND g.state <> 'revoked'))
            AND ($5 = '' OR CASE
              WHEN EXISTS (SELECT 1 FROM account_deletion_jobs d WHERE d.subject_id = identity_directory_accounts.subject_id AND d.state <> 'completed') THEN 'deletion_pending'
              WHEN EXISTS (SELECT 1 FROM account_status_projections s WHERE s.subject_id = identity_directory_accounts.subject_id AND s.status = 'disabled') THEN 'disabled'
              WHEN EXISTS (SELECT 1 FROM account_deletion_jobs d WHERE d.subject_id = identity_directory_accounts.subject_id AND d.state = 'completed')
                OR EXISTS (SELECT 1 FROM account_status_projections s WHERE s.subject_id = identity_directory_accounts.subject_id AND s.status = 'deleted') THEN 'deleted'
              WHEN NOT enabled THEN 'disabled'
              ELSE 'active' END = $5)
          ORDER BY created_at DESC NULLS LAST, subject_id ASC OFFSET $2 LIMIT $3
        `, [q, offset, pageSize + 1, roleFilter, status]);
      const records = await this.#directoryDetails(candidates.slice(0, pageSize).map((item) => ({ ...item,
        createdAt: item.createdAt?.toISOString?.() ?? item.createdAt })), {});
      return { accounts: records, next: candidates.length > pageSize ? offset + pageSize : null };
    }
    const batchSize = 50;
    const accounts = [];
    let first = offset;
    // Bound upstream work and advance over every candidate, even when the filter yields an empty page.
    for (let batch = 0; batch < 2; batch += 1) {
      let candidates;
      if (historyOnly) {
        const result = await this.pool.query(`
          SELECT subject_id FROM account_deletion_jobs WHERE ($1 = 'deleted') = (state = 'completed')
          UNION
          SELECT subject_id FROM account_status_projections WHERE $1 = 'deleted' AND status = 'deleted'
          ORDER BY subject_id OFFSET $2 LIMIT $3
        `, [status, first, batchSize]);
        candidates = result.rows.map((row) => ({ subjectId: row.subject_id, email: null, emailVerified: false, nickname: null, enabled: false }));
      } else {
        candidates = await this.identityDirectory.listAccounts({ email: q, first, max: batchSize });
      }
      const records = await this.#directoryDetails(candidates, { recipients });
      const end = first + candidates.length;
      for (const account of records) {
        first += 1;
        if (filter(account)) accounts.push(account);
        if (accounts.length === pageSize) {
          const more = first < end || candidates.length === batchSize;
          return { accounts, next: more ? first : null };
        }
      }
      if (candidates.length < batchSize) return { accounts, next: null };
    }
    return { accounts, next: first };
  }

  async grantRole(principal, input) {
    this.#requirePlatformAdmin(principal);
    const subjectId = identifier(input.subjectId, "identity_subject_invalid");
    const grantedRole = role(input.role, this.environment);
    const reason = requiredText(input.reason, 8, 1000, "admin_reason_invalid");
    return withPostgresTransaction(this.pool, (client) => idempotentMutation(
      client,
      principal.subjectId,
      input,
      "grant_platform_role",
      { reason, role: grantedRole, subjectId },
      async () => {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`account-deletion:${subjectId}`]);
        const deletion = await client.query("SELECT 1 FROM account_deletion_jobs WHERE subject_id = $1", [subjectId]);
        if (deletion.rows.length) throw new PlatformAdminError("account_deletion_started", 409);
        if (this.identityDirectory && !await this.identityDirectory.getAccount(subjectId)) {
          throw new PlatformAdminError("identity_subject_not_found", 404);
        }
        const existing = await client.query(`
          SELECT * FROM platform_role_grants
           WHERE subject_id = $1 AND role = $2 AND state IN ('pending_activation', 'active')
           FOR UPDATE
        `, [subjectId, grantedRole]);
        if (existing.rows[0]) throw new PlatformAdminError("platform_role_already_granted", 409);
        const grantId = `rolegrant_${randomUUID()}`;
        const result = await client.query(`
          INSERT INTO platform_role_grants(
            grant_id, subject_id, role, state, bootstrap, granted_by, reason, activated_at
          ) VALUES ($1, $2, $3, 'active', false, $4, $5, now())
          RETURNING *
        `, [grantId, subjectId, grantedRole, principal.subjectId, reason]);
        await appendAudit(client, {
          action: "platform_role_granted",
          actorAudience: "liteasy-admin",
          actorId: principal.subjectId,
          detail: { role: grantedRole, subjectId },
          reason,
          resourceId: grantId,
          resourceType: "platform_role_grant",
          traceId: identifier(input.traceId, "trace_id_invalid")
        });
        return { grant: mapRoleGrant(result.rows[0]) };
      }
    ), { isolation: "READ COMMITTED" });
  }

  async #lockAdminChanges(client) {
    const result = await client.query("SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked", [
      "platform-admin-access-change"
    ]);
    if (!result.rows[0].locked) throw new PlatformAdminError("platform_admin_change_in_progress", 409);
  }

  async #requireOtherActiveAdmin(client, excludedSubject) {
    const remaining = await client.query(`
      SELECT g.subject_id FROM platform_role_grants g
      LEFT JOIN account_status_projections s USING (subject_id)
      LEFT JOIN account_deletion_jobs d USING (subject_id)
      WHERE g.role = 'platform_admin' AND g.state = 'active' AND g.subject_id <> $1
        AND COALESCE(s.status, 'active') = 'active' AND d.subject_id IS NULL
      ORDER BY g.subject_id
    `, [excludedSubject]);
    for (const row of remaining.rows) {
      if (!this.identityDirectory || (await this.identityDirectory.getAccount(row.subject_id))?.enabled) return;
    }
    throw new PlatformAdminError("last_platform_admin_required", 409);
  }

  async guardAccountStatus(operation, change) {
    return withPostgresTransaction(this.pool, async (client) => {
      await this.#lockAdminChanges(client);
      const principal = await this.#loadPrincipal(client, operation.actorId);
      this.#requirePlatformAdmin(principal);
      if (operation.status === "active") {
        const deletion = await client.query("SELECT 1 FROM account_deletion_jobs WHERE subject_id = $1", [operation.subjectId]);
        if (deletion.rows.length) throw new PlatformAdminError("account_deletion_started", 409);
      } else {
        const grant = await client.query(`
          SELECT 1 FROM platform_role_grants WHERE subject_id = $1 AND role = 'platform_admin' AND state = 'active'
        `, [operation.subjectId]);
        if (grant.rows.length) await this.#requireOtherActiveAdmin(client, operation.subjectId);
      }
      return change();
    }, { isolation: "READ COMMITTED" });
  }

  async revokeRole(principal, input) {
    this.#requirePlatformAdmin(principal);
    const grantId = identifier(input.grantId, "platform_role_grant_invalid");
    const subjectId = input.subjectId === undefined ? undefined : identifier(input.subjectId, "identity_subject_invalid");
    const reason = requiredText(input.reason, 8, 1000, "admin_reason_invalid");
    return withPostgresTransaction(this.pool, (client) => idempotentMutation(
      client,
      principal.subjectId,
      input,
      "revoke_platform_role",
      { grantId, reason, subjectId },
      async () => {
        await this.#lockAdminChanges(client);
        const currentPrincipal = await this.#loadPrincipal(client, principal.subjectId);
        this.#requirePlatformAdmin(currentPrincipal);
        const current = await client.query(`
          SELECT * FROM platform_role_grants WHERE grant_id = $1 FOR UPDATE
        `, [grantId]);
        const row = current.rows[0];
        if (!row || row.state === "revoked" || (subjectId && row.subject_id !== subjectId)) {
          throw new PlatformAdminError("platform_role_grant_not_found", 404);
        }
        if (row.role === "platform_admin") await this.#requireOtherActiveAdmin(client, row.subject_id);
        const result = await client.query(`
          UPDATE platform_role_grants
             SET state = 'revoked', revoked_by = $2, revoked_reason = $3, revoked_at = now()
           WHERE grant_id = $1 RETURNING *
        `, [grantId, principal.subjectId, reason]);
        await appendAudit(client, {
          action: "platform_role_revoked",
          actorAudience: "liteasy-admin",
          actorId: principal.subjectId,
          detail: { role: row.role, subjectId: row.subject_id },
          reason,
          resourceId: grantId,
          resourceType: "platform_role_grant",
          traceId: identifier(input.traceId, "trace_id_invalid")
        });
        return { grantId, revoked: true, revokedAt: result.rows[0].revoked_at.toISOString() };
      }
    ), { isolation: "READ COMMITTED" });
  }

  async searchOrganizations(principal, params) {
    this.#requirePlatformAdmin(principal);
    const search = (params.get("q") ?? "").trim();
    const offset = adminPageOffset(params);
    if (!search || search.length > 300) throw new PlatformAdminError("organization_query_invalid");
    const result = await this.pool.query(`
      SELECT organization_id, name, status
        FROM organizations
       WHERE organization_id = $1 OR strpos(lower(name), lower($1)) > 0
       ORDER BY (organization_id = $1) DESC, lower(name), organization_id
       LIMIT 21 OFFSET $2
    `, [search, offset]);
    return {
      organizations: result.rows.slice(0, 20).map((row) => ({
        organizationId: row.organization_id, name: row.name, status: row.status
      })),
      next: result.rows.length > 20 ? offset + 20 : null
    };
  }

  async listSupportGrants(principal, params) {
    this.#requirePlatformAdmin(principal);
    const status = params.get("status") ?? "active";
    const mine = params.get("mine") === "true";
    const offset = adminPageOffset(params);
    if (!["active", "expired", "revoked", "all"].includes(status)) {
      throw new PlatformAdminError("support_status_invalid");
    }
    const result = await this.pool.query(`
      SELECT access.*, entry.file_name, organization.name AS organization_name
        FROM platform_support_access_grants AS access
        LEFT JOIN library_entries entry ON entry.document_id = access.document_id
          AND entry.scope_type = access.scope_type AND entry.scope_id = access.scope_id
        LEFT JOIN organizations organization ON access.scope_type = 'organization'
          AND organization.organization_id = access.scope_id
       WHERE ($1::text IS NULL OR access.grantee_subject = $1)
         AND ($2 = 'all'
           OR ($2 = 'active' AND access.revoked_at IS NULL AND access.expires_at > now())
           OR ($2 = 'expired' AND access.revoked_at IS NULL AND access.expires_at <= now())
           OR ($2 = 'revoked' AND access.revoked_at IS NOT NULL))
       ORDER BY access.granted_at DESC, access.grant_id DESC
       LIMIT 16 OFFSET $3
    `, [mine ? principal.subjectId : null, status, offset]);
    const rows = result.rows.slice(0, 15);
    const subjects = [...new Set(rows.flatMap((row) => [
      row.grantee_subject, row.granted_by, ...(row.scope_type === "user" ? [row.scope_id] : [])
    ]))];
    const emailBySubject = new Map();
    if (this.identityDirectory) {
      // Keep the authorization history available if the identity directory is unavailable.
      for (let index = 0; index < subjects.length; index += 8) {
        await Promise.all(subjects.slice(index, index + 8).map(async (subject) => {
          const profile = await this.identityDirectory.getAccount(subject).catch(() => null);
          if (profile?.email) emailBySubject.set(subject, profile.email);
        }));
      }
    }
    return {
      grants: rows.map((row) => ({
        ...mapSupportGrant(row),
        documentName: row.file_name ?? null,
        granteeEmail: emailBySubject.get(row.grantee_subject) ?? null,
        grantedByEmail: emailBySubject.get(row.granted_by) ?? null,
        scopeName: row.organization_name ?? (row.scope_type === "user" ? emailBySubject.get(row.scope_id) : null) ?? null,
        revokedBy: row.revoked_by ?? null,
        revokedReason: row.revoked_reason ?? null
      })),
      next: result.rows.length > 15 ? offset + 15 : null
    };
  }

  async inspectSupportDocument(principal, input, libraryRepository, client) {
    this.#requirePlatformAdmin(principal);
    const { scopeType, scopeId } = quotaScope(input);
    const documentId = identifier(input.documentId, "library_document_invalid");
    const document = await libraryRepository.getDownloadablePdf({
      actorId: principal.subjectId, role: "support", scopeId, scopeType
    }, documentId, client);
    return { document: { documentId: document.documentId, fileName: document.fileName } };
  }

  async grantSupportAccess(principal, input, libraryRepository) {
    this.#requirePlatformAdmin(principal);
    const granteeSubject = identifier(input.granteeSubject, "identity_subject_invalid");
    const documentId = identifier(input.documentId, "library_document_invalid");
    const scopeType = scopeTypes.has(input.scopeType) ? input.scopeType : null;
    if (!scopeType) throw new PlatformAdminError("support_scope_invalid");
    const scopeId = identifier(input.scopeId, "support_scope_invalid");
    const reason = requiredText(input.reason, 12, 1000, "support_reason_invalid");
    if (!Number.isSafeInteger(input.durationMinutes) || input.durationMinutes < 1 || input.durationMinutes > 60) {
      throw new PlatformAdminError("support_duration_invalid");
    }
    return withPostgresTransaction(this.pool, (client) => idempotentMutation(
      client,
      principal.subjectId,
      input,
      "grant_support_access",
      { documentId, durationMinutes: input.durationMinutes, granteeSubject, reason, scopeId, scopeType },
      async () => {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`account-deletion:${granteeSubject}`]);
        const deletion = await client.query("SELECT 1 FROM account_deletion_jobs WHERE subject_id = $1", [granteeSubject]);
        const grantee = await client.query(`
          SELECT 1 FROM platform_role_grants
           WHERE subject_id = $1 AND role = 'platform_admin' AND state = 'active'
           FOR SHARE
        `, [granteeSubject]);
        if (deletion.rows.length || !grantee.rows[0] || (this.identityDirectory && !(await this.identityDirectory.getAccount(granteeSubject))?.enabled)) {
          throw new PlatformAdminError("support_grantee_not_admin", 409);
        }
        await this.inspectSupportDocument(principal, { documentId, scopeType, scopeId }, libraryRepository, client);
        const grantId = `supportgrant_${randomUUID()}`;
        const result = await client.query(`
          INSERT INTO platform_support_access_grants(
            grant_id, grantee_subject, scope_type, scope_id, document_id, reason,
            granted_by, expires_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, now() + ($8 * interval '1 minute'))
          RETURNING *
        `, [
          grantId, granteeSubject, scopeType, scopeId, documentId, reason,
          principal.subjectId, input.durationMinutes
        ]).catch((error) => {
          if (error.code === "23514" && error.message === "support_access_document_scope_invalid") {
            throw new PlatformAdminError("library_document_not_found", 404);
          }
          throw error;
        });
        await appendAudit(client, {
          action: "support_access_granted",
          actorAudience: "liteasy-admin",
          actorId: principal.subjectId,
          detail: { documentId, expiresAt: result.rows[0].expires_at.toISOString(), granteeSubject },
          reason,
          resourceId: grantId,
          resourceType: "support_access_grant",
          scopeId,
          scopeType,
          traceId: identifier(input.traceId, "trace_id_invalid")
        });
        return { grant: mapSupportGrant(result.rows[0]) };
      }
    ), { isolation: "READ COMMITTED" });
  }

  async revokeSupportAccess(principal, input) {
    this.#requirePlatformAdmin(principal);
    const grantId = identifier(input.grantId, "support_grant_invalid");
    const reason = requiredText(input.reason, 8, 1000, "support_reason_invalid");
    return withPostgresTransaction(this.pool, (client) => idempotentMutation(
      client,
      principal.subjectId,
      input,
      "revoke_support_access",
      { grantId, reason },
      async () => {
        const result = await client.query(`
          UPDATE platform_support_access_grants
             SET revoked_by = $2, revoked_reason = $3, revoked_at = now()
           WHERE grant_id = $1 AND revoked_at IS NULL
           RETURNING *
        `, [grantId, principal.subjectId, reason]);
        if (!result.rows[0]) throw new PlatformAdminError("support_grant_not_found", 404);
        await appendAudit(client, {
          action: "support_access_revoked",
          actorAudience: "liteasy-admin",
          actorId: principal.subjectId,
          reason,
          resourceId: grantId,
          resourceType: "support_access_grant",
          scopeId: result.rows[0].scope_id,
          scopeType: result.rows[0].scope_type,
          traceId: identifier(input.traceId, "trace_id_invalid")
        });
        return { grantId, revoked: true, revokedAt: result.rows[0].revoked_at.toISOString() };
      }
    ), { isolation: "READ COMMITTED" });
  }

  async resolveSupportScope(principal, input) {
    this.#requirePlatformAdmin(principal);
    const grantId = identifier(input.grantId, "support_grant_invalid");
    const documentId = identifier(input.documentId, "library_document_invalid");
    const result = await this.pool.query(`
      SELECT * FROM platform_support_access_grants
       WHERE grant_id = $1 AND grantee_subject = $2
         AND document_id = $3
         AND revoked_at IS NULL AND expires_at > now()
    `, [grantId, principal.subjectId, documentId]);
    const grant = result.rows[0];
    if (!grant) throw new PlatformAdminError("support_access_required", 403);
    return {
      actorId: principal.subjectId,
      grant: mapSupportGrant(grant),
      role: "support",
      scopeId: grant.scope_id,
      scopeType: grant.scope_type
    };
  }

  async listAudit(principal, input = {}) {
    this.#requirePlatformAdmin(principal);
    const limit = input.limit === undefined ? 50 : input.limit;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
      throw new PlatformAdminError("audit_limit_invalid");
    }
    const before = input.before === undefined ? null : new Date(input.before);
    if (before && !Number.isFinite(before.getTime())) throw new PlatformAdminError("audit_cursor_invalid");
    const action = input.action === undefined ? null : requiredText(input.action, 1, 120, "audit_filter_invalid");
    const actor = input.actorId === undefined ? null : identifier(input.actorId, "audit_filter_invalid");
    const resourceId = input.resourceId === undefined ? null : identifier(input.resourceId, "audit_filter_invalid");
    const traceId = input.traceId === undefined ? null : identifier(input.traceId, "audit_filter_invalid");
    const from = input.from === undefined ? null : new Date(input.from);
    const to = input.to === undefined ? null : new Date(input.to);
    if ([from, to].some((date) => date && !Number.isFinite(date.getTime())) || (from && to && from >= to)) {
      throw new PlatformAdminError("audit_filter_invalid");
    }
    const cursor = input.cursor;
    let after;
    if (cursor !== undefined) {
      if (typeof cursor !== "string" || !/^[A-Za-z0-9_-]{1,600}$/.test(cursor)) throw new PlatformAdminError("audit_cursor_invalid");
      try { after = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); }
      catch { throw new PlatformAdminError("audit_cursor_invalid"); }
      if (typeof after?.time !== "string" || !Number.isFinite(Date.parse(after.time)) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(after.time)) {
        throw new PlatformAdminError("audit_cursor_invalid");
      }
      identifier(after.id, "audit_cursor_invalid");
    }
    const supportGrantId = input.supportGrantId === undefined ? null : identifier(input.supportGrantId, "support_grant_invalid");
    const pageNumber = input.page;
    if (pageNumber !== undefined && (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || cursor !== undefined)) {
      throw new PlatformAdminError("audit_page_invalid");
    }
    const filter = `
        FROM audit_events
       WHERE ($1::timestamptz IS NULL OR occurred_at < $1)
         AND ($2::text IS NULL OR action = $2)
         AND ($3::text IS NULL
           OR (resource_type = 'support_access_grant' AND resource_id = $3)
           OR (action = 'support_document_accessed' AND detail->>'supportGrantId' = $3))
         AND ($4::text IS NULL OR actor_id = $4)
         AND ($5::text IS NULL OR resource_id = $5)
         AND ($6::text IS NULL OR trace_id = $6)
         AND ($7::timestamptz IS NULL OR occurred_at >= $7)
         AND ($8::timestamptz IS NULL OR occurred_at < $8)
    `;
    const params = [before?.toISOString() ?? null, action, supportGrantId, actor, resourceId, traceId,
      from?.toISOString(), to?.toISOString()];
    const fields = `audit_id, occurred_at, actor_id, actor_audience, action, resource_type, resource_id, scope_type,
                    scope_id, reason, trace_id, detail`;
    const result = pageNumber === undefined ? await this.pool.query(`
      SELECT ${fields}, to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time
      ${filter}
        AND ($10::timestamptz IS NULL OR (occurred_at, audit_id) < ($10, $11::text))
      ORDER BY occurred_at DESC, audit_id DESC LIMIT $9
    `, [...params, limit + 1, after?.time, after?.id]) : await this.pool.query(`
      WITH matching AS NOT MATERIALIZED (SELECT ${fields} ${filter}),
      totals AS (SELECT greatest(1, (count(*) + $9::bigint - 1) / $9) AS total_pages FROM matching),
      bounds AS (SELECT total_pages, least($10::bigint, total_pages) AS page FROM totals)
      SELECT bounds.*, selected.*
        FROM bounds LEFT JOIN LATERAL (
          SELECT * FROM matching ORDER BY occurred_at DESC, audit_id DESC
          LIMIT $9 OFFSET (bounds.page - 1) * $9
        ) selected ON true
       ORDER BY selected.occurred_at DESC, selected.audit_id DESC
    `, [...params, limit, pageNumber]);
    const page = result.rows.filter((row) => row.audit_id != null).slice(0, limit);
    const last = page.at(-1);
    return {
      events: page.map((row) => ({
        action: row.action,
        actorAudience: row.actor_audience,
        actorId: row.actor_id,
        auditId: row.audit_id,
        detail: row.detail,
        occurredAt: row.occurred_at.toISOString(),
        reason: row.reason,
        resourceId: row.resource_id,
        resourceType: row.resource_type,
        scopeId: row.scope_id,
        scopeType: row.scope_type,
        traceId: row.trace_id
      })),
      ...(pageNumber === undefined ? {} : {
        page: Number(result.rows[0].page),
        totalPages: Number(result.rows[0].total_pages)
      }),
      nextBefore: pageNumber === undefined && page.length === limit ? last.occurred_at.toISOString() : null,
      nextCursor: result.rows.length > limit
        ? Buffer.from(JSON.stringify({ time: last.cursor_time, id: last.audit_id })).toString("base64url") : null
    };
  }

  async getQuota(principal, input) {
    this.#requirePlatformAdmin(principal);
    const scope = quotaScope(input);
    await this.#requireQuotaScope(this.pool, scope);
    const result = await this.pool.query(`
      SELECT quota.limit_bytes, quota.revision, quota.updated_at, quota.updated_by,
             COALESCE(SUM(entry.logical_bytes), 0) AS used_bytes
        FROM (VALUES ($1::text, $2::text)) AS target(scope_type, scope_id)
        LEFT JOIN storage_quotas quota
          ON quota.scope_type = target.scope_type AND quota.scope_id = target.scope_id
        LEFT JOIN library_entries entry
          ON entry.scope_type = target.scope_type AND entry.scope_id = target.scope_id
       GROUP BY quota.limit_bytes, quota.revision, quota.updated_at, quota.updated_by
    `, [scope.scopeType, scope.scopeId]);
    return { quota: mapQuota(result.rows[0] ?? {}, scope) };
  }

  async listGovernance(principal) {
    this.#requirePlatformAdmin(principal);
    const [organizations, rolesResult, supportResult, accountsResult] = await Promise.all([
      this.pool.query(`
        SELECT organization.organization_id, organization.owner_subject,
               organization.name, organization.status, organization.revision,
               organization.created_at, organization.updated_at,
               quota.limit_bytes,
               COALESCE(member.member_count, 0) AS member_count,
               COALESCE(entry.used_bytes, 0) AS used_bytes
          FROM organizations organization
          LEFT JOIN LATERAL (
            SELECT count(*)::integer AS member_count
              FROM organization_members
             WHERE organization_id = organization.organization_id AND status = 'active'
          ) member ON true
          LEFT JOIN storage_quotas quota
            ON quota.scope_type = 'organization' AND quota.scope_id = organization.organization_id
          LEFT JOIN LATERAL (
            SELECT COALESCE(sum(logical_bytes), 0) AS used_bytes
              FROM library_entries
             WHERE scope_type = 'organization' AND scope_id = organization.organization_id
          ) entry ON true
         ORDER BY organization.created_at DESC, organization.organization_id
         LIMIT 500
      `),
      this.pool.query(`
        SELECT * FROM platform_role_grants
         ORDER BY granted_at DESC, grant_id DESC
         LIMIT 200
      `),
      this.pool.query(`
        SELECT * FROM platform_support_access_grants
         ORDER BY granted_at DESC, grant_id DESC
         LIMIT 200
      `),
      this.pool.query(`
        SELECT * FROM account_status_projections
         ORDER BY updated_at DESC, subject_id
         LIMIT 200
      `)
    ]);
    return {
      accountStatuses: accountsResult.rows.map(mapAccountStatus),
      organizations: organizations.rows.map(mapOrganization),
      roleGrants: rolesResult.rows.map(mapRoleGrant),
      supportGrants: supportResult.rows.map(mapSupportGrant)
    };
  }

  async setOrganizationStatus(principal, input) {
    this.#requirePlatformAdmin(principal);
    exactFields(input, new Set([
      "expectedRevision", "idempotencyKey", "organizationId", "reason", "status", "traceId"
    ]), "organization_status_input_invalid");
    const organizationId = identifier(input.organizationId, "organization_id_invalid");
    const expectedRevision = nonNegativeRevision(
      input.expectedRevision,
      "organization_revision_invalid"
    );
    if (!new Set(["active", "suspended"]).has(input.status)) {
      throw new PlatformAdminError("organization_status_invalid");
    }
    const reason = requiredText(input.reason, 8, 1000, "admin_reason_invalid");
    return withPostgresTransaction(this.pool, (client) => idempotentMutation(
      client,
      principal.subjectId,
      input,
      "set_organization_status",
      { expectedRevision, organizationId, reason, status: input.status },
      async () => {
        const current = await client.query(`
          SELECT * FROM organizations WHERE organization_id = $1 FOR UPDATE
        `, [organizationId]);
        if (!current.rows[0] || current.rows[0].status === "deleted") {
          throw new PlatformAdminError("organization_not_found", 404);
        }
        if (Number(current.rows[0].revision) !== expectedRevision) {
          throw new PlatformAdminError("organization_revision_conflict", 409);
        }
        const changed = await client.query(`
          UPDATE organizations
             SET status = $2, revision = revision + 1, updated_at = now()
           WHERE organization_id = $1 AND revision = $3
           RETURNING *
        `, [organizationId, input.status, expectedRevision]);
        if (!changed.rows[0]) throw new PlatformAdminError("organization_revision_conflict", 409);
        await appendAudit(client, {
          action: "organization_status_updated",
          actorAudience: "liteasy-admin",
          actorId: principal.subjectId,
          detail: {
            previousStatus: current.rows[0].status,
            revision: Number(changed.rows[0].revision),
            status: input.status
          },
          reason,
          resourceId: organizationId,
          resourceType: "organization",
          scopeId: organizationId,
          scopeType: "organization",
          traceId: identifier(input.traceId, "trace_id_invalid")
        });
        const projection = await client.query(`
          SELECT organization.organization_id, organization.owner_subject,
                 organization.name, organization.status, organization.revision,
                 organization.created_at, organization.updated_at,
                 quota.limit_bytes,
                 COALESCE(member.member_count, 0) AS member_count,
                 COALESCE(entry.used_bytes, 0) AS used_bytes
            FROM organizations organization
            LEFT JOIN LATERAL (
              SELECT count(*)::integer AS member_count
                FROM organization_members
               WHERE organization_id = organization.organization_id AND status = 'active'
            ) member ON true
            LEFT JOIN storage_quotas quota
              ON quota.scope_type = 'organization' AND quota.scope_id = organization.organization_id
            LEFT JOIN LATERAL (
              SELECT COALESCE(sum(logical_bytes), 0) AS used_bytes
                FROM library_entries
               WHERE scope_type = 'organization' AND scope_id = organization.organization_id
            ) entry ON true
           WHERE organization.organization_id = $1
        `, [organizationId]);
        return { organization: mapOrganization(projection.rows[0]) };
      }
    ));
  }

  async setQuota(principal, input) {
    this.#requirePlatformAdmin(principal);
    const scope = quotaScope(input);
    const limitBytes = quotaLimit(input.limitBytes);
    const expectedRevision = quotaRevision(input.expectedRevision);
    const reason = requiredText(input.reason, 8, 1000, "admin_reason_invalid");
    return withPostgresTransaction(this.pool, (client) => idempotentMutation(
      client,
      principal.subjectId,
      input,
      "set_storage_quota",
      { expectedRevision, limitBytes, reason, ...scope },
      async () => {
        if (scope.scopeType === "user") {
          await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`account-deletion:${scope.scopeId}`]);
          const deletion = await client.query("SELECT 1 FROM account_deletion_jobs WHERE subject_id = $1", [scope.scopeId]);
          if (deletion.rows.length || (this.identityDirectory && !await this.identityDirectory.getAccount(scope.scopeId))) {
            throw new PlatformAdminError("quota_scope_not_found", 404);
          }
        }
        await this.#requireQuotaScope(client, scope, { lock: true });
        const current = await client.query(`
          SELECT limit_bytes, revision FROM storage_quotas
           WHERE scope_type = $1 AND scope_id = $2
           FOR UPDATE
        `, [scope.scopeType, scope.scopeId]);
        const currentRevision = current.rows[0] ? Number(current.rows[0].revision) : 0;
        if (currentRevision !== expectedRevision) {
          throw new PlatformAdminError("quota_revision_conflict", 409);
        }
        const changed = current.rows[0]
          ? await client.query(`
              UPDATE storage_quotas
                 SET limit_bytes = $3, revision = revision + 1,
                     updated_by = $4, updated_at = now()
               WHERE scope_type = $1 AND scope_id = $2 AND revision = $5
               RETURNING *
            `, [scope.scopeType, scope.scopeId, limitBytes, principal.subjectId, expectedRevision])
          : await client.query(`
              INSERT INTO storage_quotas(
                scope_type, scope_id, limit_bytes, revision, updated_by
              ) VALUES ($1, $2, $3, 1, $4)
              RETURNING *
            `, [scope.scopeType, scope.scopeId, limitBytes, principal.subjectId]);
        if (!changed.rows[0]) throw new PlatformAdminError("quota_revision_conflict", 409);
        const usage = await client.query(`
          SELECT COALESCE(SUM(logical_bytes), 0) AS used_bytes
            FROM library_entries
           WHERE scope_type = $1 AND scope_id = $2
        `, [scope.scopeType, scope.scopeId]);
        const quota = mapQuota({
          ...changed.rows[0],
          used_bytes: usage.rows[0]?.used_bytes ?? 0
        }, scope);
        await appendAudit(client, {
          action: "storage_quota_updated",
          actorAudience: "liteasy-admin",
          actorId: principal.subjectId,
          detail: {
            limitBytes,
            previousLimitBytes: current.rows[0] ? Number(current.rows[0].limit_bytes) : null,
            revision: quota.revision,
            usedBytes: quota.usedBytes
          },
          reason,
          resourceId: `${scope.scopeType}:${scope.scopeId}`,
          resourceType: "storage_quota",
          scopeId: scope.scopeId,
          scopeType: scope.scopeType,
          traceId: identifier(input.traceId, "trace_id_invalid")
        });
        return { quota };
      }
    ), { isolation: "READ COMMITTED" });
  }

  async loadModelPolicy() {
    const result = await this.pool.query(`
      SELECT * FROM platform_model_policies WHERE policy_id = 'active'
    `);
    if (!result.rows[0]) throw new PlatformAdminError("model_policy_not_configured", 503);
    return mapModelPolicy(result.rows[0]);
  }

  async getCloudModelUsage(principal, usage, input) {
    this.#requirePlatformAdmin(principal);
    if (input === undefined) return usage.overview();
    exactFields(input, new Set(["subject"]), "model_quota_invalid");
    const subject = identifier(input.subject, "identity_subject_invalid");
    await this.#requireQuotaScope(this.pool, { scopeId: subject, scopeType: "user" });
    return usage.overview(subject);
  }

  async setCloudModelPlatformQuota(principal, usage, input) {
    this.#requirePlatformAdmin(principal);
    exactFields(input, new Set(["limitTokens", "expectedRevision", "reason", "idempotencyKey", "traceId"]), "model_platform_quota_invalid");
    const { limitTokens, expectedRevision } = input;
    if (!Number.isSafeInteger(limitTokens) || limitTokens < 0 || limitTokens > maxPlatformDailyTokens ||
        !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
      throw new PlatformAdminError("model_platform_quota_invalid");
    }
    const reason = requiredText(input.reason, 8, 1000, "admin_reason_invalid");
    return withPostgresTransaction(this.pool, (client) => idempotentMutation(
      client, principal.subjectId, input, "set_cloud_model_platform_quota", { limitTokens, expectedRevision, reason },
      async () => {
        const result = await usage.setPlatformLimit(client, { limitTokens, expectedRevision });
        await appendAudit(client, {
          action: "cloud_model_platform_quota_updated", actorAudience: "liteasy-admin", actorId: principal.subjectId,
          detail: result, reason, resourceId: "platform", resourceType: "cloud_model_quota",
          traceId: identifier(input.traceId, "trace_id_invalid")
        });
        return { limitTokens: result.limitTokens, revision: result.revision };
      }
    ), { isolation: "READ COMMITTED" });
  }

  async setCloudModelQuota(principal, usage, input) {
    this.#requirePlatformAdmin(principal);
    exactFields(input, new Set(["subject", "day", "limitTokens", "expectedRevision", "reason", "idempotencyKey", "traceId"]), "model_quota_invalid");
    const subject = identifier(input.subject, "identity_subject_invalid");
    const { day, limitTokens, expectedRevision } = input;
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isSafeInteger(limitTokens) ||
        limitTokens < 0 || limitTokens > maxDailyTokenOverride || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
      throw new PlatformAdminError("model_quota_invalid", 400);
    }
    const reason = requiredText(input.reason, 8, 1000, "admin_reason_invalid");
    const adjustment = { subject, day, limitTokens, expectedRevision };
    return withAccountWriteTransaction(this.pool, subject, (client) => idempotentMutation(
      client, principal.subjectId, input, "set_cloud_model_quota", { ...adjustment, reason }, async () => {
        await this.#requireQuotaScope(client, { scopeId: subject, scopeType: "user" }, { lock: true });
        const { previousLimitTokens, resetsAt, ...today } = await usage.setLimit(client, adjustment);
        await appendAudit(client, {
          action: "cloud_model_quota_updated", actorAudience: "liteasy-admin", actorId: principal.subjectId,
          detail: { day, limitTokens, previousLimitTokens, revision: today.revision }, reason,
          resourceType: "cloud_model_quota", traceId: identifier(input.traceId, "trace_id_invalid"),
          scopeId: subject, scopeType: "user"
        });
        if (previousLimitTokens !== limitTokens) {
          await publishCloudModelQuotaNotice(client, { subject, day, expiresAt: resetsAt, previousLimitTokens, limitTokens });
        }
        return { today };
      }
    ));
  }

  async getModelPolicy(principal) {
    this.#requirePlatformAdmin(principal);
    return this.loadModelPolicy();
  }

  async setModelPolicy(principal, input) {
    this.#requirePlatformAdmin(principal);
    exactFields(input, new Set([
      "cloudProxyEndpoint", "defaultProvider", "expectedRevision",
      "idempotencyKey", "reason", "traceId"
    ]), "model_policy_input_invalid");
    const cloudProxyEndpoint = publicEndpoint(
      input.cloudProxyEndpoint,
      this.environment,
      "model_proxy_endpoint_invalid",
      { modelProxy: true }
    );
    const defaultProvider = requiredText(
      input.defaultProvider,
      1,
      80,
      "model_provider_invalid"
    ).toLowerCase();
    if (defaultProvider !== "openai") {
      throw new PlatformAdminError("model_provider_invalid");
    }
    const expectedRevision = nonNegativeRevision(
      input.expectedRevision,
      "model_policy_revision_invalid"
    );
    const reason = requiredText(input.reason, 8, 1000, "admin_reason_invalid");
    return withPostgresTransaction(this.pool, (client) => idempotentMutation(
      client,
      principal.subjectId,
      input,
      "set_model_policy",
      { cloudProxyEndpoint, defaultProvider, expectedRevision, reason },
      async () => {
        const current = await client.query(`
          SELECT * FROM platform_model_policies WHERE policy_id = 'active' FOR UPDATE
        `);
        const currentRevision = current.rows[0] ? Number(current.rows[0].revision) : 0;
        if (currentRevision !== expectedRevision) {
          throw new PlatformAdminError("model_policy_revision_conflict", 409);
        }
        const changed = current.rows[0]
          ? await client.query(`
              UPDATE platform_model_policies
                 SET cloud_proxy_endpoint = $1, default_provider = $2,
                     revision = revision + 1, updated_by = $3, updated_at = now()
               WHERE policy_id = 'active' AND revision = $4
               RETURNING *
            `, [cloudProxyEndpoint, defaultProvider, principal.subjectId, expectedRevision])
          : await client.query(`
              INSERT INTO platform_model_policies(
                policy_id, cloud_proxy_endpoint, default_provider, revision, updated_by
              ) VALUES ('active', $1, $2, 1, $3)
              RETURNING *
            `, [cloudProxyEndpoint, defaultProvider, principal.subjectId]);
        if (!changed.rows[0]) throw new PlatformAdminError("model_policy_revision_conflict", 409);
        const policy = mapModelPolicy(changed.rows[0]);
        await appendAudit(client, {
          action: "model_policy_updated",
          actorAudience: "liteasy-admin",
          actorId: principal.subjectId,
          detail: {
            cloudProxyEndpoint,
            defaultProvider,
            previousRevision: currentRevision,
            revision: policy.revision
          },
          reason,
          resourceId: "active",
          resourceType: "model_policy",
          traceId: identifier(input.traceId, "trace_id_invalid")
        });
        return { policy };
      }
    ));
  }

  async listRetrievalSources(principal) {
    this.#requirePlatformAdmin(principal);
    const result = await this.pool.query(`
      SELECT * FROM platform_retrieval_sources
       ORDER BY lower(name), source_id
    `);
    return { sources: result.rows.map(mapRetrievalSource) };
  }

  async saveRetrievalSource(principal, input) {
    this.#requirePlatformAdmin(principal);
    exactFields(input, new Set([
      "baseUrl", "connectorType", "enabled", "expectedRevision", "idempotencyKey",
      "name", "reason", "sourceId", "sourceKind", "traceId"
    ]), "retrieval_source_input_invalid");
    const requestedSourceId = input.sourceId === undefined
      ? null
      : identifier(input.sourceId, "retrieval_source_id_invalid");
    const name = requiredText(input.name, 1, 120, "retrieval_source_name_invalid");
    if (!new Set(["website", "database"]).has(input.sourceKind)) {
      throw new PlatformAdminError("retrieval_source_kind_invalid");
    }
    if (typeof input.enabled !== "boolean") {
      throw new PlatformAdminError("retrieval_source_enabled_invalid");
    }
    const connectorType = identifier(input.connectorType, "retrieval_source_connector_invalid");
    const baseUrl = retrievalConnectorEndpoint(connectorType, input.baseUrl);
    const expectedRevision = nonNegativeRevision(
      input.expectedRevision,
      "retrieval_source_revision_invalid"
    );
    const reason = requiredText(input.reason, 8, 1000, "admin_reason_invalid");
    return withPostgresTransaction(this.pool, (client) => idempotentMutation(
      client,
      principal.subjectId,
      input,
      "save_retrieval_source",
      {
        baseUrl,
        connectorType,
        enabled: input.enabled,
        expectedRevision,
        name,
        reason,
        sourceId: requestedSourceId,
        sourceKind: input.sourceKind
      },
      async () => {
        const sourceId = requestedSourceId ?? `source_${randomUUID()}`;
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
          `retrieval-source-name:${name.toLocaleLowerCase("en-US")}`
        ]);
        const duplicate = await client.query(`
          SELECT source_id FROM platform_retrieval_sources
           WHERE lower(name) = lower($1) AND source_id <> $2
        `, [name, sourceId]);
        if (duplicate.rows[0]) throw new PlatformAdminError("retrieval_source_name_exists", 409);
        const connectorDuplicate = await client.query(`
          SELECT source_id FROM platform_retrieval_sources
           WHERE connector_type = $1 AND source_id <> $2
        `, [connectorType, sourceId]);
        if (connectorDuplicate.rows[0]) {
          throw new PlatformAdminError("retrieval_source_connector_exists", 409);
        }
        const current = await client.query(`
          SELECT * FROM platform_retrieval_sources WHERE source_id = $1 FOR UPDATE
        `, [sourceId]);
        const currentRevision = current.rows[0] ? Number(current.rows[0].revision) : 0;
        if (currentRevision !== expectedRevision) {
          throw new PlatformAdminError("retrieval_source_revision_conflict", 409);
        }
        const changed = current.rows[0]
          ? await client.query(`
              UPDATE platform_retrieval_sources
                 SET name = $2, source_kind = $3, base_url = $4, enabled = $5,
                     connector_type = $6, revision = revision + 1,
                     updated_by = $7, updated_at = now()
               WHERE source_id = $1 AND revision = $8
               RETURNING *
            `, [
              sourceId, name, input.sourceKind, baseUrl, input.enabled, connectorType,
              principal.subjectId, expectedRevision
            ])
          : await client.query(`
              INSERT INTO platform_retrieval_sources(
                source_id, name, source_kind, base_url, enabled, connector_type,
                revision, created_by, updated_by
              ) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $7)
              RETURNING *
            `, [
              sourceId, name, input.sourceKind, baseUrl, input.enabled, connectorType,
              principal.subjectId
            ]);
        if (!changed.rows[0]) {
          throw new PlatformAdminError("retrieval_source_revision_conflict", 409);
        }
        const source = mapRetrievalSource(changed.rows[0]);
        await appendAudit(client, {
          action: "retrieval_source_saved",
          actorAudience: "liteasy-admin",
          actorId: principal.subjectId,
          detail: {
            baseUrl,
            connectorType,
            enabled: input.enabled,
            revision: source.revision,
            sourceKind: input.sourceKind
          },
          reason,
          resourceId: sourceId,
          resourceType: "retrieval_source",
          traceId: identifier(input.traceId, "trace_id_invalid")
        });
        return { source };
      }
    ));
  }

  async removeRetrievalSource(principal, input) {
    this.#requirePlatformAdmin(principal);
    exactFields(input, new Set([
      "expectedRevision", "idempotencyKey", "reason", "sourceId", "traceId"
    ]), "retrieval_source_input_invalid");
    const sourceId = identifier(input.sourceId, "retrieval_source_id_invalid");
    const expectedRevision = nonNegativeRevision(
      input.expectedRevision,
      "retrieval_source_revision_invalid"
    );
    const reason = requiredText(input.reason, 8, 1000, "admin_reason_invalid");
    return withPostgresTransaction(this.pool, (client) => idempotentMutation(
      client,
      principal.subjectId,
      input,
      "remove_retrieval_source",
      { expectedRevision, reason, sourceId },
      async () => {
        const current = await client.query(`
          SELECT * FROM platform_retrieval_sources WHERE source_id = $1 FOR UPDATE
        `, [sourceId]);
        if (!current.rows[0]) throw new PlatformAdminError("retrieval_source_not_found", 404);
        if (Number(current.rows[0].revision) !== expectedRevision) {
          throw new PlatformAdminError("retrieval_source_revision_conflict", 409);
        }
        const removed = await client.query(`
          DELETE FROM platform_retrieval_sources
           WHERE source_id = $1 AND revision = $2
           RETURNING source_id
        `, [sourceId, expectedRevision]);
        if (!removed.rows[0]) {
          throw new PlatformAdminError("retrieval_source_revision_conflict", 409);
        }
        await appendAudit(client, {
          action: "retrieval_source_removed",
          actorAudience: "liteasy-admin",
          actorId: principal.subjectId,
          detail: {
            baseUrl: current.rows[0].base_url,
            revision: expectedRevision,
            sourceKind: current.rows[0].source_kind
          },
          reason,
          resourceId: sourceId,
          resourceType: "retrieval_source",
          traceId: identifier(input.traceId, "trace_id_invalid")
        });
        return { removed: true, sourceId };
      }
    ));
  }

  async #loadPrincipal(client, subjectId) {
    const result = await client.query(`
      SELECT grant_id, role, state, bootstrap, granted_by, reason,
             granted_at, activated_at
        FROM platform_role_grants
       WHERE subject_id = $1 AND state = 'active'
       ORDER BY role, granted_at
    `, [subjectId]);
    const activeRoles = result.rows
      .map((row) => row.role)
      .filter((item) => item !== "developer_diagnostics" || this.environment !== "production");
    if (activeRoles.length === 0) throw new PlatformAdminError("platform_role_required", 403);
    return {
      grants: result.rows.map(mapRoleGrant),
      roles: activeRoles,
      subjectId
    };
  }

  async #requireQuotaScope(client, scope, { lock = false } = {}) {
    if (scope.scopeType === "organization") {
      const result = await client.query(`
        SELECT status FROM organizations
         WHERE organization_id = $1
         ${lock ? "FOR UPDATE" : ""}
      `, [scope.scopeId]);
      if (!result.rows[0] || result.rows[0].status !== "active") {
        throw new PlatformAdminError("quota_scope_not_found", 404);
      }
      return;
    }
    const result = await client.query(`
      SELECT status FROM account_status_projections
       WHERE subject_id = $1
       ${lock ? "FOR UPDATE" : ""}
    `, [scope.scopeId]);
    if (result.rows[0]?.status === "deleted") {
      throw new PlatformAdminError("quota_scope_not_found", 404);
    }
  }

  #requirePlatformAdmin(principal) {
    if (!principal?.roles?.includes("platform_admin")) {
      throw new PlatformAdminError("platform_admin_required", 403);
    }
  }
}
