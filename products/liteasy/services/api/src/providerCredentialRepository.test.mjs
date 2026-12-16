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
