import assert from "node:assert/strict";
import test from "node:test";
import { IdentityAdminClient } from "./identityAdminClient.mjs";

const config = {
  managementClientId: "account-lifecycle",
  managementClientSecret: "secret",
  managementUrl: "https://identity-admin.test",
  tokenUrl: "https://identity.test/token"
};

function response(body, ok = true) {
  return { ok, async json() { return body; } };
}

test("requires explicit revocation confirmation for every product audience", async () => {
  const calls = [];
  const client = new IdentityAdminClient(config, { fetchImpl: async (url, request) => {
    calls.push({ request, url });
    if (url === config.tokenUrl) return response({ access_token: "service-token", token_type: "Bearer" });
    return response({
      allSessionsRevoked: true,
      revokedAudiences: ["liteasy-admin", "liteasy-desktop", "intuecho-web", "liteasy-mobile"],
      status: "disabled",
      subjectId: "user_1",
      updatedAt: "2026-08-07T00:00:00.000Z"
    });
  } });
  const result = await client.setAccountStatus({
    idempotencyKey: "disable-user-0001",
    reason: "Approved security suspension",
    status: "disabled",
    subjectId: "user_1",
    traceId: "trace_1"
  });
  assert.deepEqual(result.revokedAudiences, ["intuecho-web", "liteasy-admin", "liteasy-desktop", "liteasy-mobile"]);
  assert.match(calls[0].request.headers.authorization, /^Basic /);
  assert.equal(calls[1].request.headers["x-idempotency-key"], "disable-user-0001");
  assert.equal(JSON.parse(calls[1].request.body).status, "disabled");
});

test("fails closed when the identity provider omits one audience", async () => {
  const client = new IdentityAdminClient(config, { fetchImpl: async (url) => (
    url === config.tokenUrl
      ? response({ access_token: "service-token", token_type: "Bearer" })
      : response({
        allSessionsRevoked: true,
        revokedAudiences: ["liteasy-desktop", "liteasy-admin"],
        status: "deleted",
        subjectId: "user_1",
        updatedAt: "2026-08-07T00:00:00.000Z"
      })
  ) });
  await assert.rejects(() => client.setAccountStatus({
    idempotencyKey: "delete-user-0001",
    reason: "Approved account deletion",
    status: "deleted",
    subjectId: "user_1",
    traceId: "trace_1"
  }), /identity_session_revocation_unconfirmed/);
});

test("uses the directory scope and distinguishes an absent subject from a missing directory endpoint", async () => {
  const calls = [];
  const client = new IdentityAdminClient(config, { fetchImpl: async (url, request) => {
    calls.push({ url, request });
    if (url === config.tokenUrl) return Response.json({ access_token: "service-token", token_type: "Bearer" });
    if (url.includes("?")) {
      return Response.json({ accounts: [
        { subjectId: "reader:1", email: "reader@example.test", emailVerified: true, nickname: null, enabled: true }
      ] });
    }
    const code = url.endsWith("reader%3A1") ? "identity_subject_not_found" : "route_not_found";
    return Response.json({ code }, { status: 404 });
  } });
  const accounts = await client.listAccounts({ email: "reader@example.test", exact: true, first: 0, max: 25 });
  assert.equal(accounts[0].subjectId, "reader:1");
  assert.equal(calls[0].request.body.get("scope"), "accounts:read");
  assert.equal(new URL(calls[1].url).searchParams.get("email"), "reader@example.test");
  assert.equal(await client.getAccount("reader:1"), null);
  await assert.rejects(client.getAccount("other"), { code: "account_directory_unavailable", status: 503 });
});
