import assert from "node:assert/strict";
import test from "node:test";
import { KeycloakClient } from "./keycloakClient.mjs";

const config = {
  apiUrl: "https://identity.test/admin/realms/liteasy",
  clientId: "liteasy-keycloak-admin",
  clientSecret: "admin-secret-value",
  tokenUrl: "https://identity.test/realms/liteasy/protocol/openid-connect/token"
};

function mockFetch(responses, calls) {
  return async (url, options) => {
    calls.push({ options, url });
    const response = responses.shift();
    if (!response) throw new Error("unexpected fetch");
    return response;
  };
}

test("disables a user, logs out every Keycloak session, and confirms the state", async () => {
  const calls = [];
  const client = new KeycloakClient(config, { fetchImpl: mockFetch([
    new Response(JSON.stringify({ access_token: "admin-token" })),
    new Response(JSON.stringify({ enabled: true, id: "subject-1" })),
    new Response(null, { status: 204 }),
    new Response(null, { status: 204 }),
    new Response(JSON.stringify({ enabled: false, id: "subject-1" }))
  ], calls) });
  const result = await client.setStatus("subject-1", "disabled");
  assert.equal(result.allSessionsRevoked, true);
  assert.deepEqual(result.revokedAudiences, ["intuecho-web", "liteasy-admin", "liteasy-desktop", "liteasy-mobile"]);
  assert.equal(calls[3].url, `${config.apiUrl}/users/subject-1/logout`);
  assert.equal(calls[3].options.method, "POST");
});

test("treats an already absent subject as the idempotent deleted state", async () => {
  const calls = [];
  const client = new KeycloakClient(config, { fetchImpl: mockFetch([
    new Response(JSON.stringify({ access_token: "admin-token" })),
    new Response(null, { status: 404 }),
    new Response(null, { status: 404 })
  ], calls) });
  const result = await client.setStatus("subject-2", "deleted");
  assert.equal(result.status, "deleted");
  assert.equal(result.allSessionsRevoked, true);
  assert.equal(calls.some((call) => call.options.method === "DELETE"), false);
});

test("does not claim revocation when activating an account", async () => {
  const client = new KeycloakClient(config, { fetchImpl: mockFetch([
    new Response(JSON.stringify({ access_token: "admin-token" })),
    new Response(JSON.stringify({ enabled: false, id: "subject-3" })),
    new Response(null, { status: 204 }),
    new Response(JSON.stringify({ enabled: true, id: "subject-3" }))
  ], []) });
  const result = await client.setStatus("subject-3", "active");
  assert.equal(result.allSessionsRevoked, false);
  assert.deepEqual(result.revokedAudiences, []);
});

test("queries Keycloak email pagination and returns only directory attributes", async () => {
  const calls = [];
  const client = new KeycloakClient(config, { fetchImpl: mockFetch([
    Response.json({ access_token: "admin-token" }),
    Response.json([
      { id: "reader-1", enabled: false, createdTimestamp: 1770000000000, email: "reader@example.test", emailVerified: true,
        lastName: " 王 ", firstName: " 小明 ", username: "different",
        attributes: { nickname: ["Reader"], private: ["unused"] } },
      { id: "reader-2", enabled: true, firstName: "Ada" },
      { id: "reader-3", enabled: true, lastName: "Curie", firstName: "  " },
      { id: "reader-4", enabled: true, attributes: { nickname: ["Legacy Reader"] } },
      { id: "reader-5", enabled: true, username: "no-display-name" }
    ])
  ], calls) });
  const accounts = await client.listAccounts({ email: "reader@example.test", exact: true, first: 5, max: 25 });
  assert.deepEqual(accounts, [
    { subjectId: "reader-1", enabled: false, email: "reader@example.test", emailVerified: true, nickname: "王 小明", createdAt: "2026-02-02T02:40:00.000Z" },
    { subjectId: "reader-2", enabled: true, email: null, emailVerified: false, nickname: "Ada" },
    { subjectId: "reader-3", enabled: true, email: null, emailVerified: false, nickname: "Curie" },
    { subjectId: "reader-4", enabled: true, email: null, emailVerified: false, nickname: "Legacy Reader" },
    { subjectId: "reader-5", enabled: true, email: null, emailVerified: false, nickname: null }
  ]);
  const url = new URL(calls[1].url);
  assert.match(url.pathname, /\/users$/);
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    first: "5", max: "25", briefRepresentation: "false", email: "reader@example.test", exact: "true"
  });
});

test("reads registration and email verification events using bounded Keycloak pagination", async () => {
  const calls = [];
  const client = new KeycloakClient(config, { fetchImpl: mockFetch([
    Response.json({ access_token: "admin-token" }),
    Response.json([{ type: "REGISTER", userId: "member-a" }, { type: "VERIFY_EMAIL", userId: "member-a" }]),
    Response.json({ access_token: "admin-token" }),
    Response.json({ verifyEmail: true })
  ], calls) });
  assert.deepEqual(await client.defaultNoticeRegistrationEvents({ from: 1000, to: 2000, first: 10, max: 50 }),
    ["member-a", "member-a"]);
  const url = new URL(calls[1].url);
  assert.equal(url.pathname, "/admin/realms/liteasy/events");
  assert.deepEqual(url.searchParams.getAll("type"), ["REGISTER", "VERIFY_EMAIL"]);
  assert.equal(url.searchParams.get("dateFrom"), "1000");
  assert.equal(url.searchParams.get("dateTo"), "2000");
  assert.equal(url.searchParams.get("first"), "10");
  assert.equal(url.searchParams.get("max"), "50");
  assert.equal(await client.defaultNoticeEmailVerification(), true);
});
