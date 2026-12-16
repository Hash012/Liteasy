import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createProviderSecretCipher } from "./providerSecretCipher.mjs";
import { PostgresProviderCredentialRepository, providerEndpoint } from "./providerCredentialRepository.mjs";

test("legacy configuration is never read after import; a second master key fails before serving requests", async () => {
  let keyCheck;
  const client = {
    async query(sql, params = []) {
      if (sql.includes("SELECT key_check") && keyCheck) return { rows: [{ key_check: keyCheck }] };
      if (sql.includes("INSERT INTO provider_credential_imports")) keyCheck = params[1];
      return { rows: [] };
    },
    release() {}
  };
  const pool = { connect: async () => client };
  const masterKey = randomBytes(32).toString("base64");
  const repository = new PostgresProviderCredentialRepository(pool, createProviderSecretCipher(masterKey));
  assert.deepEqual(await repository.importLegacy(() => ({})), { imported: true });
  assert.deepEqual(await repository.importLegacy(() => assert.fail("read old settings")), { imported: false });
  const other = new PostgresProviderCredentialRepository(pool, createProviderSecretCipher(randomBytes(32).toString("base64")));
  await assert.rejects(() => other.importLegacy(() => assert.fail("read old settings")), /provider_secret_master_key_mismatch/);
});

test("connection approval requires a named HTTPS origin without embedded credentials", () => {
  assert.equal(providerEndpoint("https://provider.example/v1").origin, "https://provider.example");
  for (const endpoint of ["http://provider.example", "https://127.0.0.1", "https://localhost",
    "https://key@provider.example", "https://provider.example/?token=key", "https://provider.example/#key"]) {
    assert.throws(() => providerEndpoint(endpoint), /provider_endpoint_invalid/);
  }
});

test("migrates every existing chat model to high reasoning by default", async () => {
  const { readMigrations } = await import("./migrations.mjs");
  const migration = readMigrations().find(({ name }) => name === "041_chat_model_reasoning_effort.sql");
  assert.ok(migration);
  assert.match(migration.sql, /ADD COLUMN reasoning_effort text NOT NULL DEFAULT 'high'/);
  assert.match(migration.sql, /CHECK \(reasoning_effort IN \('low', 'medium', 'high'\)\)/);
});

test("rejects the same key across purposes while allowing separate keys at the same origin", async () => {
  const cipher = createProviderSecretCipher(randomBytes(32).toString("base64"));
  const saved = cipher.encrypt("shared-key", "viz-secret:old");
  const insertions = [];
  const client = {
    async query(sql, params = []) {
      if (sql.includes("SELECT DISTINCT c.reference")) return { rows: [{
        reference: "viz-secret:old", ciphertext: saved.ciphertext, nonce: saved.iv,
        auth_tag: saved.tag, encryption_version: saved.version
      }] };
      if (sql.includes("INSERT INTO provider_connections")) insertions.push(params);
      return { rows: [] };
    },
    release() {}
  };
  const repository = new PostgresProviderCredentialRepository({ connect: async () => client }, cipher);
  const transport = { validateEndpoint: async () => {} };
  const input = { name: "Images", baseUrl: "https://provider.example/v1", purpose: "image",
    apiKey: "shared-key", reason: "Configure image provider", idempotencyKey: "image-purpose-key-001" };
  await assert.rejects(() => repository.mutate("connection_create", input, "admin-1", transport), /provider_secret_purpose_conflict/);
  assert.equal(insertions.length, 0);
  await repository.mutate("connection_create", { ...input, apiKey: "image-key", idempotencyKey: "image-purpose-key-002" }, "admin-1", transport);
  assert.equal(insertions[0][1], "https://provider.example");
  assert.equal(insertions[0][4], "image");
});

test("legacy connections remain LLM credentials while image routes are disabled", async () => {
  const { readMigrations } = await import("./migrations.mjs");
  const sql = readMigrations().find(({ name }) => name === "048_provider_credential_purposes.sql").sql;
  assert.match(sql, /purpose text NOT NULL DEFAULT 'llm'/);
  assert.match(sql, /SET enabled = false[\s\S]*operations \? 'image_generation'/);
});
