import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createProviderSecretCipher } from "./providerSecretCipher.mjs";

test("provider secrets are encrypted with authenticated reference binding", () => {
  const cipher = createProviderSecretCipher(randomBytes(32).toString("base64"));
  const first = cipher.encrypt("example-api-key", "provider:one");
  const second = cipher.encrypt("example-api-key", "provider:one");
  assert.notDeepEqual(first.iv, second.iv);
  assert.equal(cipher.decrypt(first, "provider:one"), "example-api-key");
  assert.throws(() => cipher.decrypt(first, "provider:two"), /provider_secret_decryption_failed/);
  first.ciphertext[0] ^= 1;
  assert.throws(() => cipher.decrypt(first, "provider:one"), /provider_secret_decryption_failed/);
});

test("invalid keys and secrets are rejected", () => {
  assert.throws(() => createProviderSecretCipher("short"), /provider_secret_master_key_invalid/);
  const cipher = createProviderSecretCipher(randomBytes(32).toString("base64"));
  assert.throws(() => cipher.encrypt("key\nvalue", "provider:one"), /provider_secret_invalid/);
});
