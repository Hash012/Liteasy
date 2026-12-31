import assert from "node:assert/strict";
import test from "node:test";
import {
  OrganizationAuthorizationClient,
  OrganizationAuthorizationError
} from "./organizationAuthorizationClient.mjs";

function response(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; }
  };
}

function config() {
  return {
    apiUrl: "https://liteasy.internal",
    audience: "liteasy-internal",
    clientId: "intuecho-organization-service",
    clientSecret: "service-secret",
    scope: "organization:authorize",
    tokenUrl: "https://identity.internal/token"
  };
}

test("uses one client-credentials token for authoritative access and invitation calls", async () => {
  const requests = [];
  const client = new OrganizationAuthorizationClient(config(), {
    fetchImpl: async (url, init) => {
      requests.push({ body: String(init.body), headers: init.headers, url });
      if (url === config().tokenUrl) return response(200, {
        access_token: "service-token",
        expires_in: 300,
        token_type: "Bearer"
      });
      if (url.endsWith("/access")) return response(200, { allowed: true, role: "member" });
      if (url.endsWith("/memberships")) return response(200, { organizations: [{
        myRole: "admin",
        name: "Evidence Lab",
        organizationId: "org_1"
      }] });
      return response(201, { invitation: {
        invitationId: "orginvite_1",
        invitationToken: "orginv_token",
        organizationId: "org_1",
        revision: 0,
        role: "member",
        targetSubject: "user_2"
      } });
    },
    now: () => 1_000
  });

  assert.equal(await client.authorizeVisibility({ organizationId: "org_1", userId: "user_1" }), true);
  assert.deepEqual(await client.listMemberships("user_1"), [{
    name: "Evidence Lab",
    organizationId: "org_1",
    role: "admin"
  }]);
  const invitation = await client.authorizeInvitation({
    idempotencyKey: "intuecho-message_1",
    invitedUserId: "user_2",
    inviterId: "user_1",
    organizationId: "org_1",
    role: "member"
  });
  assert.equal(invitation.invitationId, "orginvite_1");
  assert.equal(requests.filter((item) => item.url === config().tokenUrl).length, 1);
  assert.match(requests[0].body, /grant_type=client_credentials/);
  assert.match(requests[0].body, /audience=liteasy-internal/);
  assert.equal(requests[1].headers.authorization, "Bearer service-token");
  assert.equal(JSON.parse(requests[3].body).actorSubject, "user_1");
});

test("fails closed on unavailable, denied, and malformed organization authority responses", async () => {
  const token = response(200, { access_token: "service-token", expires_in: 300, token_type: "Bearer" });
  const denied = new OrganizationAuthorizationClient(config(), {
    fetchImpl: async (url) => url === config().tokenUrl ? token : response(403, {})
  });
  assert.equal(await denied.authorizeVisibility({ organizationId: "org_1", userId: "user_1" }), false);
  assert.equal(await denied.authorizeInvitation({
    idempotencyKey: "intuecho-message_1",
    invitedUserId: "user_2",
    inviterId: "user_1",
    organizationId: "org_1",
    role: "member"
  }), null);

  const malformed = new OrganizationAuthorizationClient(config(), {
    fetchImpl: async (url) => url === config().tokenUrl ? token : response(201, { invitation: { invitationId: "forged" } })
  });
  await assert.rejects(() => malformed.authorizeInvitation({
    idempotencyKey: "intuecho-message_2",
    invitedUserId: "user_2",
    inviterId: "user_1",
    organizationId: "org_1",
    role: "member"
  }), OrganizationAuthorizationError);
});

test("coalesces concurrent token fetches and recovers cleanly after a refresh failure", async () => {
  let tokenCalls = 0;
  let releaseToken;
  const tokenGate = new Promise((resolve) => { releaseToken = resolve; });
  const client = new OrganizationAuthorizationClient(config(), {
    fetchImpl: async (url) => {
      if (url === config().tokenUrl) {
        tokenCalls += 1;
        await tokenGate;
        return response(200, {
          access_token: "shared-token",
          expires_in: 300,
          token_type: "Bearer"
        });
      }
      return response(200, { allowed: true, role: "member" });
    },
    now: () => 1_000
  });

  const pending = Promise.all([
    client.authorizeVisibility({ organizationId: "org_1", userId: "user_1" }),
    client.authorizeVisibility({ organizationId: "org_1", userId: "user_2" }),
    client.authorizeVisibility({ organizationId: "org_1", userId: "user_3" }),
    client.authorizeVisibility({ organizationId: "org_1", userId: "user_4" })
  ]);
  await Promise.resolve();
  assert.equal(tokenCalls, 1);
  releaseToken();
  assert.deepEqual(await pending, [true, true, true, true]);
  assert.equal(tokenCalls, 1);

  let recoveryCalls = 0;
  const recovering = new OrganizationAuthorizationClient(config(), {
    fetchImpl: async (url) => {
      if (url === config().tokenUrl) {
        recoveryCalls += 1;
        if (recoveryCalls === 1) return response(503, {});
        return response(200, {
          access_token: "recovered-token",
          expires_in: 300,
          token_type: "Bearer"
        });
      }
      return response(200, { allowed: true, role: "member" });
    },
    now: () => 1_000
  });

  const failedBatch = await Promise.allSettled([
    recovering.authorizeVisibility({ organizationId: "org_1", userId: "user_1" }),
    recovering.authorizeVisibility({ organizationId: "org_1", userId: "user_2" })
  ]);
  assert.equal(recoveryCalls, 1);
  assert.ok(failedBatch.every((item) => item.status === "rejected" && item.reason instanceof OrganizationAuthorizationError));
  assert.equal(await recovering.authorizeVisibility({ organizationId: "org_1", userId: "user_3" }), true);
  assert.equal(recoveryCalls, 2);
});

test("does not invalidate a newly refreshed token when a stale concurrent request receives 401", async () => {
  let tokenCalls = 0;
  let releaseSecondStale401;
  const secondStale401Gate = new Promise((resolve) => { releaseSecondStale401 = resolve; });
  let firstRequestRefreshed;
  const firstRefreshedGate = new Promise((resolve) => { firstRequestRefreshed = resolve; });
  const observedAuth = [];

  const client = new OrganizationAuthorizationClient(config(), {
    fetchImpl: async (url, init) => {
      if (url === config().tokenUrl) {
        tokenCalls += 1;
        return response(200, {
          access_token: `service-token-${tokenCalls}`,
          expires_in: 300,
          token_type: "Bearer"
        });
      }
      const payload = JSON.parse(init.body);
      observedAuth.push({ authorization: init.headers.authorization, userSubject: payload.userSubject });
      if (payload.userSubject !== "user_warm" && init.headers.authorization === "Bearer service-token-1") {
        if (payload.userSubject === "user_b") {
          await secondStale401Gate;
        }
        return response(401, {});
      }
      if (payload.userSubject === "user_a") {
        firstRequestRefreshed();
      }
      return response(200, { allowed: true, role: "member" });
    },
    now: () => 1_000
  });

  // Warm the initial cached token so both concurrent requests send service-token-1.
  assert.equal(await client.authorizeVisibility({ organizationId: "org_1", userId: "user_warm" }), true);
  assert.equal(tokenCalls, 1);

  const requestA = client.authorizeVisibility({ organizationId: "org_1", userId: "user_a" });
  const requestB = client.authorizeVisibility({ organizationId: "org_1", userId: "user_b" });

  await firstRefreshedGate;
  assert.equal(await requestA, true);
  assert.equal(tokenCalls, 2);

  releaseSecondStale401();
  assert.equal(await requestB, true);
  assert.equal(tokenCalls, 2);

  assert.equal(await client.authorizeVisibility({ organizationId: "org_1", userId: "user_c" }), true);
  assert.equal(tokenCalls, 2);
  assert.deepEqual(
    observedAuth.filter((entry) => entry.userSubject === "user_b").map((entry) => entry.authorization),
    ["Bearer service-token-1", "Bearer service-token-2"]
  );
  assert.deepEqual(
    observedAuth.filter((entry) => entry.userSubject === "user_c").map((entry) => entry.authorization),
    ["Bearer service-token-2"]
  );
});

test("fails closed with OrganizationAuthorizationError on null or non-object membership entries", async () => {
  for (const organizations of [[null], [[]], ["invalid"]]) {
    const client = new OrganizationAuthorizationClient(config(), {
      fetchImpl: async (url) => url === config().tokenUrl
        ? response(200, { access_token: "service-token", expires_in: 300, token_type: "Bearer" })
        : response(200, { organizations })
    });
    await assert.rejects(
      () => client.listMemberships("user_1"),
      (error) => error instanceof OrganizationAuthorizationError &&
        error.code === "organization_authorization_response_invalid"
    );
  }
});
