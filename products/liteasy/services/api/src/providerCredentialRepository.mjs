import { randomUUID } from "node:crypto";
import { withPostgresTransaction } from "./postgres.mjs";
import { appendAudit, idempotentMutation, PlatformAdminError } from "./platformAdminRepository.mjs";
import { isIP } from "node:net";

export const retrievalCredentialRef = "retrieval:semantic-scholar";
const upstreamModelPattern = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;
const reasoningEfforts = new Set(["low", "medium", "high"]);

function invalid(code, status = 400) {
  return new PlatformAdminError(code, status);
}

export function providerEndpoint(value) {
  let url;
  try {
    if (typeof value !== "string" || value.length > 2048) throw new Error();
    url = new URL(value);
  } catch {
    throw invalid("provider_endpoint_invalid");
  }
  if (url.protocol !== "https:" || url.username || url.password || /[?#]/.test(url.href) ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(url.hostname) ||
      isIP(url.hostname)) throw invalid("provider_endpoint_invalid");
  return url;
}

function nonEmpty(value, maximum) {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= maximum;
}

function connectionView(row) {
  return {
    reference: row.reference, origin: row.origin, baseUrl: row.base_url, name: row.name,
    purpose: row.purpose, configured: row.configured, revision: Number(row.revision)
  };
}

function modelView(row) {
  return {
    id: row.model_id, reference: row.reference, origin: row.origin, model: row.model,
    enabled: row.enabled, reasoningEffort: row.reasoning_effort ?? "high",
    revision: Number(row.revision), tested: row.tested === true
  };
}

const connectionSelect = "SELECT p.*, c.revision, c.ciphertext IS NOT NULL AS configured FROM provider_connections p JOIN provider_credentials c USING(reference)";
const modelSource = " FROM provider_chat_models m JOIN provider_connections p USING(reference, origin)" +
  " JOIN provider_credentials c USING(reference)";
const modelTested = "(m.tested_credential_revision = c.revision AND c.ciphertext IS NOT NULL) AS tested";
const modelSelect = "SELECT m.*, p.base_url, c.revision AS credential_revision, c.ciphertext, c.nonce, c.auth_tag, c.encryption_version, " +
  modelTested + modelSource;
const importLock = "liteasy-provider-credential-import-v1";

export class PostgresProviderCredentialRepository {
  constructor(pool, cipher) {
    this.pool = pool;
    this.cipher = cipher;
  }

  #decrypt(row, reference) {
    if (!row?.ciphertext) throw invalid("provider_credential_not_found", 503);
    try {
      return this.cipher.decrypt({ ciphertext: row.ciphertext, iv: row.nonce, tag: row.auth_tag, version: row.encryption_version }, reference);
    } catch {
      throw invalid("provider_credential_unavailable", 503);
    }
  }

  async resolve(reference, endpoint, purpose) {
    const { rows: [row] } = await this.pool.query(
      "SELECT c.ciphertext, c.nonce, c.auth_tag, c.encryption_version FROM provider_connections p JOIN provider_credentials c USING(reference) WHERE p.reference = $1 AND p.origin = $2 AND p.purpose = $3",
      [reference, providerEndpoint(endpoint).origin, purpose]
    );
    return this.#decrypt(row, reference);
  }

  async resolveOptionalRetrieval() {
    const { rows: [row] } = await this.pool.query("SELECT * FROM provider_credentials WHERE reference = $1", [retrievalCredentialRef]);
    return row?.ciphertext ? this.#decrypt(row, retrievalCredentialRef) : undefined;
  }

  async resolveChat() {
    const { rows: [row] } = await this.pool.query(modelSelect + " WHERE m.enabled AND p.purpose = 'llm'");
    if (!row?.ciphertext) return null;
    return { baseUrl: row.base_url, model: row.model, apiKey: this.#decrypt(row, row.reference),
      chatModelId: row.model_id, reasoningEffort: row.reasoning_effort ?? "high" };
  }

  async hasActiveChat() {
    const { rows: [row] } = await this.pool.query(
      "SELECT EXISTS(SELECT 1 FROM provider_chat_models m JOIN provider_connections p USING(reference, origin) JOIN provider_credentials c USING(reference) WHERE m.enabled AND p.purpose = 'llm' AND c.ciphertext IS NOT NULL) AS active"
    );
    return row.active;
  }

  async list() {
    const [connections, models, retrieval] = await Promise.all([
      this.pool.query(connectionSelect + " ORDER BY name, reference, origin"),
      this.pool.query("SELECT m.*, " + modelTested + modelSource + " ORDER BY m.enabled DESC, m.model_id"),
      this.pool.query("SELECT revision, ciphertext IS NOT NULL AS configured FROM provider_credentials WHERE reference = $1", [retrievalCredentialRef])
    ]);
    const row = retrieval.rows[0];
    return {
      available: true,
      connections: connections.rows.map(connectionView),
      chatModels: models.rows.map(modelView),
      retrieval: { configured: row?.configured === true, revision: Number(row?.revision ?? 0) }
    };
  }

  async #insertCredential(client, reference, secret) {
    // A null ciphertext is a permanent reference without a usable key.
    const record = secret === null
      ? { ciphertext: null, iv: Buffer.alloc(12), tag: Buffer.alloc(16), version: 1 }
      : this.cipher.encrypt(secret, reference);
    await client.query(
      "INSERT INTO provider_credentials(reference, ciphertext, nonce, auth_tag, encryption_version) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (reference) DO NOTHING",
      [reference, record.ciphertext, record.iv, record.tag, record.version]
    );
  }

  async #assertDistinctPurposeKey(client, purpose, secret) {
    if (secret === null) return;
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["provider-purpose-credential"]);
    const { rows } = await client.query(`
      SELECT DISTINCT c.reference, c.ciphertext, c.nonce, c.auth_tag, c.encryption_version
        FROM provider_credentials c JOIN provider_connections p USING(reference)
       WHERE p.purpose <> $1 AND c.ciphertext IS NOT NULL
    `, [purpose]);
    const digest = this.cipher.fingerprint("provider-purpose-key", secret.trim());
    for (const row of rows) {
      if (this.cipher.fingerprint("provider-purpose-key", this.#decrypt(row, row.reference)) === digest) {
        throw invalid("provider_secret_purpose_conflict", 409);
      }
    }
  }

  async importLegacy(loadLegacy) {
    return withPostgresTransaction(this.pool, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [importLock]);
      const keyCheck = this.cipher.fingerprint(importLock, "check");
      const { rows: [prior] } = await client.query("SELECT key_check FROM provider_credential_imports WHERE import_id = $1", ["legacy-v1"]);
      if (prior) {
        if (prior.key_check !== keyCheck) throw new Error("provider_secret_master_key_mismatch");
        return { imported: false };
      }
      const { visualization = {}, chat, retrieval, allowedHostnames = [] } = loadLegacy();

      const routes = await client.query("SELECT route_id, endpoint, secret_ref, operations FROM visualization_provider_configs ORDER BY route_id");
      for (const route of routes.rows) {
        if (route.operations?.includes("image_generation")) continue;
        let url;
        try { url = providerEndpoint(route.endpoint); } catch { continue; }
        if (!allowedHostnames.some((host) => host === url.hostname || (host.startsWith("*.") && url.hostname.endsWith(host.slice(1))))) continue;
        const key = Object.hasOwn(visualization, route.secret_ref) ? visualization[route.secret_ref] : null;
        if (!validSecret(key, 1)) continue;
        await this.#insertCredential(client, route.secret_ref, key?.trim() ?? null);
        const baseUrl = url.href.replace(/\/(?:responses|images\/generations)\/?$/, "").replace(/\/$/, "");
        await client.query(
          "INSERT INTO provider_connections(reference, origin, base_url, name) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
          [route.secret_ref, url.origin, baseUrl, url.hostname]
        );
      }
      if (chat && validSecret(chat.apiKey, 1) && upstreamModelPattern.test(chat.model)) {
        let url;
        try { url = providerEndpoint(chat.baseUrl); } catch { /* Leave invalid legacy integrations unconfigured. */ }
        if (url) {
          const reference = "viz-secret:" + randomUUID();
          await this.#insertCredential(client, reference, chat.apiKey.trim());
          await client.query(
            "INSERT INTO provider_connections(reference, origin, base_url, name) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
            [reference, url.origin, url.href.replace(/\/$/, ""), url.hostname]
          );
          await client.query(
            "INSERT INTO provider_chat_models(model_id, reference, origin, model, enabled) VALUES ($1, $2, $3, $4, true) ON CONFLICT DO NOTHING",
            ["imported-cloud-model", reference, url.origin, chat.model]
          );
        }
      }
      if (retrieval && validSecret(retrieval, 8)) await this.#insertCredential(client, retrievalCredentialRef, retrieval.trim());
      await client.query("INSERT INTO provider_credential_imports(import_id, key_check) VALUES ($1, $2)", ["legacy-v1", keyCheck]);
      return { imported: true };
    }, { isolation: "READ COMMITTED" });
  }

  async mutate(action, input, actorId, { validateEndpoint, probeChat }) {
    const reason = typeof input?.reason === "string" ? input.reason.trim() : "";
    if (reason.length < 8 || reason.length > 1000) throw invalid("admin_reason_invalid");
    const hasKey = Object.hasOwn(input, "apiKey");
    const { apiKey, idempotencyKey, traceId, ...fields } = input;
    if (hasKey && !validSecret(apiKey, fields.reference === retrievalCredentialRef ? 8 : 1)) {
      throw invalid("provider_secret_invalid");
    }
    const digest = hasKey ? this.cipher.fingerprint("provider-admin-mutation", apiKey) : undefined;
    return withPostgresTransaction(this.pool, (client) => idempotentMutation(
      client, actorId, { idempotencyKey }, "provider-" + action, { ...fields, reason, keyDigest: digest },
      async () => {
        const { resourceId, result, audit } = await this.#apply(client, action, fields, apiKey, { validateEndpoint, probeChat });
        await appendAudit(client, {
          actorId, actorAudience: "liteasy-admin", action: "provider_" + action,
          resourceType: "provider_configuration", resourceId, reason, traceId, detail: audit ?? {}
        });
        return result;
      }
    ), { isolation: "READ COMMITTED" });
  }

  async #apply(client, action, input, apiKey, transport) {
    if (action === "connection_create") {
      if (!nonEmpty(input.name, 120) || typeof apiKey !== "string") throw invalid("provider_connection_invalid");
      if (!["llm", "image"].includes(input.purpose)) throw invalid("provider_purpose_invalid");
      const url = providerEndpoint(input.baseUrl);
      await transport.validateEndpoint(url);
      await this.#assertDistinctPurposeKey(client, input.purpose, apiKey);
      const reference = "viz-secret:" + randomUUID();
      await this.#insertCredential(client, reference, apiKey.trim());
      await client.query(
        "INSERT INTO provider_connections(reference, origin, base_url, name, purpose) VALUES ($1, $2, $3, $4, $5)",
        [reference, url.origin, url.href.replace(/\/$/, ""), input.name.trim(), input.purpose]
      );
      return { resourceId: reference, result: { saved: true }, audit: { origin: url.origin } };
    }
    if (action === "credential_set") {
      return this.#setCredential(client, input, apiKey);
    }
    if (action === "chat_create") {
      if (typeof input.model !== "string" || !upstreamModelPattern.test(input.model)) throw invalid("provider_model_invalid");
      const reasoningEffort = input.reasoningEffort ?? "high";
      if (!reasoningEfforts.has(reasoningEffort)) throw invalid("provider_reasoning_effort_invalid");
      if (typeof input.reference !== "string" || typeof input.origin !== "string") throw invalid("provider_connection_invalid");
      const { rows: [connection] } = await client.query(connectionSelect + " WHERE p.reference = $1 AND p.origin = $2", [input.reference, input.origin]);
      if (!connection?.configured || connection.purpose !== "llm") throw invalid("provider_credential_not_found", 409);
      const id = randomUUID();
      await client.query("INSERT INTO provider_chat_models(model_id, reference, origin, model, reasoning_effort) VALUES ($1, $2, $3, $4, $5)", [id, input.reference, input.origin, input.model, reasoningEffort]);
      return { resourceId: id, result: { saved: true }, audit: { reference: input.reference, model: input.model, reasoningEffort } };
    }
    return this.#manageChat(client, action, input, transport.probeChat);
  }

  async #setCredential(client, { reference, expectedRevision }, apiKey) {
    if (apiKey === undefined || typeof reference !== "string") throw invalid("provider_secret_invalid");
    if (reference !== retrievalCredentialRef) {
      const { rows: [connection] } = await client.query("SELECT purpose FROM provider_connections WHERE reference = $1 LIMIT 1", [reference]);
      if (!connection) throw invalid("provider_credential_not_found", 404);
      await this.#assertDistinctPurposeKey(client, connection.purpose, apiKey);
    }
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["provider-credential:" + reference]);
    const { rows: [row] } = await client.query(
      "SELECT revision FROM provider_credentials WHERE reference = $1 FOR UPDATE", [reference]
    );
    if (!row && reference !== retrievalCredentialRef) throw invalid("provider_credential_not_found", 404);
    if (Number(row?.revision ?? 0) !== expectedRevision) throw invalid("provider_revision_conflict", 409);
    if (!row) {
      await this.#insertCredential(client, reference, apiKey?.trim() ?? null);
    } else {
      const record = typeof apiKey === "string" ? this.cipher.encrypt(apiKey.trim(), reference) : null;
      await client.query(
        "UPDATE provider_credentials SET ciphertext=$2, nonce=COALESCE($3, nonce), auth_tag=COALESCE($4, auth_tag), revision=revision+1, updated_at=now() WHERE reference=$1",
        [reference, record?.ciphertext ?? null, record?.iv ?? null, record?.tag ?? null]
      );
    }
    return { resourceId: reference, result: { saved: true }, audit: { configured: apiKey !== null } };
  }

  async #manageChat(client, action, { id, expectedRevision, reasoningEffort }, probeChat) {
    if (typeof id !== "string" || !["chat_test", "chat_enable", "chat_disable", "chat_delete", "chat_reasoning_set"].includes(action)) {
      throw invalid("provider_model_invalid");
    }
    // Serialize activation of the single platform default before taking row locks.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["provider-chat-model"]);
    const { rows: [row] } = await client.query(modelSelect + " WHERE m.model_id = $1 FOR UPDATE OF m, c", [id]);
    if (!row || Number(row.revision) !== expectedRevision) throw invalid("provider_revision_conflict", 409);
    if (action === "chat_reasoning_set") {
      if (!reasoningEfforts.has(reasoningEffort)) throw invalid("provider_reasoning_effort_invalid");
      if (row.reasoning_effort === reasoningEffort) return { resourceId: id, result: { saved: true }, audit: { reasoningEffort } };
      await client.query("UPDATE provider_chat_models SET reasoning_effort=$2, revision=revision+1 WHERE model_id=$1", [id, reasoningEffort]);
      return { resourceId: id, result: { saved: true }, audit: { model: row.model, reasoningEffort } };
    }
    if (action === "chat_delete") {
      const { rows: [active] } = await client.query(`
        SELECT 1 FROM cloud_model_requests
        WHERE chat_model_id = $1 AND state IN ('preflight', 'submitted') LIMIT 1
      `, [id]);
      if (row.enabled || active) throw invalid("provider_model_in_use", 409);
      await client.query("DELETE FROM provider_chat_models WHERE model_id=$1", [id]);
      return { resourceId: id, result: { saved: true }, audit: { model: row.model } };
    }
    if (action === "chat_test") {
      const apiKey = this.#decrypt(row, row.reference);
      const passed = await probeChat({ baseUrl: row.base_url, model: row.model, apiKey });
      await client.query("UPDATE provider_chat_models SET tested_credential_revision=$2, revision=revision+1 WHERE model_id=$1", [id, passed ? row.credential_revision : null]);
      return { resourceId: id, result: { passed }, audit: { passed } };
    }
    const enable = action === "chat_enable";
    if (enable && row.tested !== true) throw invalid("provider_model_test_required", 409);
    if (enable) await client.query("UPDATE provider_chat_models SET enabled=false, revision=revision+1 WHERE enabled AND model_id<>$1", [id]);
    await client.query("UPDATE provider_chat_models SET enabled=$2, revision=revision+1 WHERE model_id=$1", [id, enable]);
    return { resourceId: id, result: { saved: true }, audit: { enabled: enable } };
  }
}

function validSecret(value, minLength) {
  return value === null || (typeof value === "string" && value.trim().length >= minLength &&
    value.trim().length <= 4096 && !/[\x00-\x1f\x7f]/.test(value));
}
