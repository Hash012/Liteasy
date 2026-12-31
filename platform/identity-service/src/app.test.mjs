import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { createIdentityManagementHandler } from "./app.mjs";
import { IdentityManagementError } from "./keycloakClient.mjs";

const config = {
  authorization: {
    audience: "liteasy-identity-management",
    callerClientId: "liteasy-account-lifecycle",
    issuer: "https://identity.test/realms/liteasy"
  }
};

function sendRaw(port, method, path, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        headers: {
          authorization: "Bearer caller-token",
          ...headers
        },
        hostname: "127.0.0.1",
        method,
        path,
        port
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          resolve({
            body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
            headers: response.headers,
            status: response.statusCode
          });
        });
      }
    );
    request.once("error", reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

async function withTestServer(keycloakOverrides = {}, dependencies = {}, run) {
  const calls = [];
  const keycloak = {
    async countAccounts() {
      calls.push({ method: "countAccounts" });
      return 42;
    },
    async defaultNoticeEmailVerification() {
      calls.push({ method: "defaultNoticeEmailVerification" });
      return true;
    },
    async defaultNoticeRegistrationEvents(params) {
      calls.push({ method: "defaultNoticeRegistrationEvents", params });
      return ["user-1"];
    },
    async getAccount(subjectId) {
      calls.push({ method: "getAccount", subjectId });
      return subjectId === "org:user-1" ? { enabled: true, subjectId } : null;
    },
    async listAccounts(query) {
      calls.push({ method: "listAccounts", query });
      return [{ enabled: true, subjectId: "user-1" }];
    },
    async setStatus(subjectId, status) {
      calls.push({ method: "setStatus", status, subjectId });
      return { allSessionsRevoked: status !== "active", status, subjectId };
    },
    async verifyReadiness() {
      calls.push({ method: "verifyReadiness" });
      return { adminApi: true };
    },
    ...keycloakOverrides
  };
  const authorize = dependencies.authorize ?? (async () => ({ clientId: "liteasy-account-lifecycle" }));
  const server = http.createServer(createIdentityManagementHandler(config, keycloak, { authorize }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await run({ calls, port });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const statusHeaders = {
  "content-type": "application/json",
  "x-idempotency-key": "idem-key-12345678",
  "x-trace-id": "trace-123"
};

test("serves health, readiness, directory reads, and 404 for unknown routes", async () => {
  await withTestServer({}, {}, async ({ calls, port }) => {
    const health = await sendRaw(port, "GET", "/healthz");
    assert.equal(health.status, 200);
    assert.equal(health.headers["cache-control"], "no-store");
    assert.deepEqual(health.body, { status: "ok" });

    const ready = await sendRaw(port, "GET", "/readyz");
    assert.equal(ready.status, 200);
    assert.deepEqual(ready.body, { dependencies: { keycloakAdminApi: true }, status: "ready" });

    const eligibility = await sendRaw(port, "GET", "/v1/default-notice/eligibility");
    assert.equal(eligibility.status, 200);
    assert.deepEqual(eligibility.body, { requireVerified: true });

    const count = await sendRaw(port, "GET", "/v1/account-directory/count");
    assert.equal(count.status, 200);
    assert.deepEqual(count.body, { count: 42 });

    const found = await sendRaw(port, "GET", "/v1/accounts/org%3Auser-1");
    assert.equal(found.status, 200);
    assert.deepEqual(found.body, { account: { enabled: true, subjectId: "org:user-1" } });

    const missing = await sendRaw(port, "GET", "/v1/accounts/missing-user");
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { code: "identity_subject_not_found" });

    const unknown = await sendRaw(port, "GET", "/v1/unknown");
    assert.equal(unknown.status, 404);
    assert.deepEqual(unknown.body, { code: "route_not_found" });

    assert.equal(calls.filter((entry) => entry.method === "getAccount")[0].subjectId, "org:user-1");
  });
});

test("rejects non-object JSON request bodies with 400 request_body_invalid instead of 500", async () => {
  await withTestServer({}, {}, async ({ calls, port }) => {
    for (const rawBody of ["null", "[]", "123", '"disabled"', "true", "false", "{invalid"]) {
      const response = await sendRaw(port, "POST", "/v1/accounts/user-1/status", {
        body: rawBody,
        headers: statusHeaders
      });
      assert.equal(response.status, 400, rawBody);
      assert.deepEqual(response.body, { code: "request_body_invalid" }, rawBody);
    }

    const tooLarge = await sendRaw(port, "POST", "/v1/accounts/user-1/status", {
      body: JSON.stringify({ reason: "x".repeat(17 * 1024), status: "disabled" }),
      headers: statusHeaders
    });
    assert.equal(tooLarge.status, 413);
    assert.deepEqual(tooLarge.body, { code: "request_too_large" });
    assert.equal(calls.length, 0);
  });
});

test("rejects malformed percent-encoded subject paths with 400 identity_subject_invalid instead of 500", async () => {
  await withTestServer({}, {}, async ({ calls, port }) => {
    for (const path of [
      "/v1/accounts/%ZZ/status",
      "/v1/accounts/%E0%A4%A/status",
      "/v1/accounts/user%20space/status"
    ]) {
      const response = await sendRaw(port, "POST", path, {
        body: JSON.stringify({ reason: "Administrative account suspension", status: "disabled" }),
        headers: statusHeaders
      });
      assert.equal(response.status, 400, path);
      assert.deepEqual(response.body, { code: "identity_subject_invalid" }, path);
    }
    assert.equal(calls.length, 0);

    const valid = await sendRaw(port, "POST", "/v1/accounts/org%3Auser-1/status", {
      body: JSON.stringify({ reason: "Administrative account suspension", status: "disabled" }),
      headers: statusHeaders
    });
    assert.equal(valid.status, 200);
    assert.deepEqual(valid.body, { allSessionsRevoked: true, status: "disabled", subjectId: "org:user-1" });
    assert.deepEqual(calls, [{ method: "setStatus", status: "disabled", subjectId: "org:user-1" }]);
  });
});

test("rejects empty, whitespace, and non-digit integer query parameters on events and directory routes", async () => {
  await withTestServer({}, {}, async ({ calls, port }) => {
    for (const query of [
      "",
      "from=&to=&first=&max=10",
      "from=%20&to=10&first=0&max=10",
      "from=1e2&to=200&first=0&max=10",
      "from=0x1&to=10&first=0&max=10",
      "from=1.5&to=10&first=0&max=10",
      "from=20&to=10&first=0&max=10",
      "from=0&to=10&first=0&max=0",
      "from=0&to=10&first=0&max=101"
    ]) {
      const response = await sendRaw(port, "GET", `/v1/default-notice/events${query ? `?${query}` : ""}`);
      assert.equal(response.status, 400, query);
      assert.deepEqual(response.body, { code: "account_event_query_invalid" }, query);
    }

    for (const query of [
      "first=",
      "first=%20",
      "max=",
      "max=%20",
      "first=1e2",
      "first=1.5",
      "first=-1",
      "max=0",
      "max=101",
      `email=${"a".repeat(321)}`
    ]) {
      const response = await sendRaw(port, "GET", `/v1/accounts?${query}`);
      assert.equal(response.status, 400, query);
      assert.deepEqual(response.body, { code: "account_directory_query_invalid" }, query);
    }
    assert.equal(calls.length, 0);

    const validEvents = await sendRaw(port, "GET", "/v1/default-notice/events?from=100&to=200&first=0&max=25");
    assert.equal(validEvents.status, 200);
    assert.deepEqual(validEvents.body, { subjects: ["user-1"] });

    const defaultDirectory = await sendRaw(port, "GET", "/v1/accounts");
    assert.equal(defaultDirectory.status, 200);
    assert.deepEqual(calls[1], {
      method: "listAccounts",
      query: { email: "", exact: false, first: 0, max: 50 }
    });

    const filteredDirectory = await sendRaw(port, "GET", "/v1/accounts?first=10&max=20&email=user%40example.test&exact=true");
    assert.equal(filteredDirectory.status, 200);
    assert.deepEqual(calls[2], {
      method: "listAccounts",
      query: { email: "user@example.test", exact: true, first: 10, max: 20 }
    });
  });
});

test("enforces status headers, status enum, reason length, and authorization errors", async () => {
  await withTestServer({}, {}, async ({ calls, port }) => {
    const missingIdempotency = await sendRaw(port, "POST", "/v1/accounts/user-1/status", {
      body: JSON.stringify({ reason: "Administrative account suspension", status: "disabled" }),
      headers: { "content-type": "application/json", "x-trace-id": "trace-123" }
    });
    assert.equal(missingIdempotency.status, 400);
    assert.deepEqual(missingIdempotency.body, { code: "idempotency_key_invalid" });

    const invalidStatus = await sendRaw(port, "POST", "/v1/accounts/user-1/status", {
      body: JSON.stringify({ reason: "Administrative account suspension", status: "suspended" }),
      headers: statusHeaders
    });
    assert.equal(invalidStatus.status, 400);
    assert.deepEqual(invalidStatus.body, { code: "account_status_invalid" });

    const shortReason = await sendRaw(port, "POST", "/v1/accounts/user-1/status", {
      body: JSON.stringify({ reason: "short", status: "disabled" }),
      headers: statusHeaders
    });
    assert.equal(shortReason.status, 400);
    assert.deepEqual(shortReason.body, { code: "account_reason_invalid" });
    assert.equal(calls.length, 0);
  });

  await withTestServer({}, {
    authorize: async () => { throw new IdentityManagementError("management_authorization_denied", 403); }
  }, async ({ calls, port }) => {
    const denied = await sendRaw(port, "GET", "/v1/accounts");
    assert.equal(denied.status, 403);
    assert.deepEqual(denied.body, { code: "management_authorization_denied" });
    assert.equal(calls.length, 0);
  });
});
