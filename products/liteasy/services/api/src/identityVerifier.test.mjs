import assert from "node:assert/strict";
import test from "node:test";
import {
  createIdentityVerifier,
  IdentityError,
  requireFreshMfa,
  verifyIdentityProviderReadiness
} from "./identityVerifier.mjs";

function identityConfig() {
  return {
    clientId: "liteasy-cloud",
    clientSecret: "secret",
    discoveryUrl: "https://identity.example/.well-known/openid-configuration",
    introspectionUrl: "https://identity.example/introspect",
    issuer: "https://identity.example",
    jwksUrl: "https://identity.example/jwks",
    revocationUrl: "https://identity.example/revoke",
    tokenUrl: "https://identity.example/token"
  };
}

function verifier(overrides = {}) {
  return createIdentityVerifier(identityConfig(), {
    fetchImpl: async (_url, request) => {
      assert.match(request.headers.authorization, /^Basic /);
      return { ok: true, async json() { return { active: true, aud: "liteasy-desktop", sub: "user_1" }; } };
    },
    jwks: {},
    verifyJwt: async () => ({ payload: {
      amr: ["pwd"], aud: "liteasy-desktop", auth_time: 100, exp: 200, iat: 100,
      iss: "https://identity.example", roles: ["user"], scope: "library:read library:write",
      sid: "session_1", sub: "user_1"
    } }),
    ...overrides
  });
}

test("derives the user identity from a signed, active audience-bound token", async () => {
  assert.deepEqual(await verifier().verifyAuthorizationHeader("Bearer signed-token", "liteasy-desktop"), {
    audience: "liteasy-desktop",
    authTime: 100,
    authenticationMethods: ["pwd"],
    roles: ["user"],
    scopes: ["library:read", "library:write"],
    sessionId: "session_1",
    subject: "user_1",
    token: "signed-token"
  });
});

test("mobile sessions require both their audience and the configured public client", async () => {
  const mobile = verifier({ fetchImpl: async () => ({ ok: true, async json() {
    return { active: true, aud: "liteasy-mobile", sub: "user_1", client_id: "mobile-public" };
  } }), verifyJwt: async (_token, _jwks, options) => {
    assert.equal(options.audience, "liteasy-mobile");
    return { payload: { aud: "liteasy-mobile", sub: "user_1", iss: "https://identity.example" } };
  } });
  assert.equal((await mobile.verifyAuthorizationHeader("Bearer token", "liteasy-mobile", "mobile-public")).subject, "user_1");
  await assert.rejects(() => mobile.verifyAuthorizationHeader("Bearer token", "liteasy-mobile", "different-client"), /public_client_mismatch/);
});

test("rejects missing, invalid, revoked and cross-audience tokens", async () => {
  await assert.rejects(() => verifier().verifyAuthorizationHeader(undefined, "liteasy-desktop"), /authentication_required/);
  await assert.rejects(
    () => verifier({ verifyJwt: async () => { throw new Error("bad signature"); } })
      .verifyAuthorizationHeader("Bearer bad", "liteasy-desktop"),
    /access_token_invalid/
  );
  await assert.rejects(
    () => verifier({ fetchImpl: async () => ({ ok: true, async json() { return { active: false }; } }) })
      .verifyAuthorizationHeader("Bearer revoked", "liteasy-desktop"),
    /session_revoked/
  );
  await assert.rejects(
    () => verifier({ fetchImpl: async () => ({ ok: true, async json() { return { active: true, aud: "liteasy-admin", sub: "user_1" }; } }) })
      .verifyAuthorizationHeader("Bearer wrong-audience", "liteasy-desktop"),
    /access_token_audience_mismatch/
  );
});

test("requires a dedicated client and scope for Intuecho service authorization", async () => {
  const serviceVerifier = verifier({
    fetchImpl: async () => ({ ok: true, async json() { return {
      active: true,
      aud: "liteasy-internal",
      client_id: "intuecho-organization-service",
      scope: "organization:authorize",
      sub: "intuecho-service"
    }; } }),
    verifyJwt: async () => ({ payload: {
      aud: "liteasy-internal",
      exp: 200,
      iat: 100,
      iss: "https://identity.example",
      sub: "intuecho-service"
    } })
  });
  const identity = await serviceVerifier.verifyServiceAuthorizationHeader("Bearer service-token", {
    clientId: "intuecho-organization-service",
    requiredScope: "organization:authorize"
  });
  assert.equal(identity.audience, "liteasy-internal");
  assert.equal(identity.clientId, "intuecho-organization-service");
  await assert.rejects(
    () => serviceVerifier.verifyServiceAuthorizationHeader("Bearer service-token", {
      clientId: "another-client",
      requiredScope: "organization:authorize"
    }),
    /service_client_mismatch/
  );
  await assert.rejects(
    () => serviceVerifier.verifyServiceAuthorizationHeader("Bearer service-token", {
      clientId: "intuecho-organization-service",
      requiredScope: "organization:write"
    }),
    /service_scope_required/
  );
});

test("requires recent MFA for high-risk administrator operations", () => {
  const identity = { audience: "liteasy-admin", authTime: 1_000, authenticationMethods: ["pwd", "mfa"] };
  assert.equal(requireFreshMfa(identity, { nowSeconds: 1_100 }), identity);
  assert.throws(() => requireFreshMfa({ ...identity, authenticationMethods: ["pwd"] }, { nowSeconds: 1_100 }), IdentityError);
  assert.throws(() => requireFreshMfa(identity, { nowSeconds: 1_400 }), /fresh_authentication_required/);
  assert.throws(() => requireFreshMfa({ ...identity, audience: "liteasy-desktop" }, { nowSeconds: 1_100 }), /admin_audience_required/);
});

test("accepts administrator MFA up to 30 minutes only in staging", () => {
  const identity = { audience: "liteasy-admin", authTime: 1_000, authenticationMethods: ["pwd", "mfa"] };
  const staging = { environment: "staging", nowSeconds: 2_800 };
  assert.equal(requireFreshMfa(identity, staging), identity);
  assert.throws(() => requireFreshMfa(identity, { ...staging, nowSeconds: 2_801 }), /fresh_authentication_required/);
  assert.throws(() => requireFreshMfa(identity, { environment: "production", nowSeconds: 1_301 }), /fresh_authentication_required/);
  assert.throws(() => requireFreshMfa({ ...identity, authenticationMethods: ["pwd"] }, staging), /mfa_required/);
});

test("verifies OIDC discovery, introspection authentication and signing keys before readiness", async () => {
  const config = identityConfig();
  const result = await verifyIdentityProviderReadiness(config, async (url) => {
    if (url === config.discoveryUrl) return { ok: true, async json() { return {
      id_token_signing_alg_values_supported: ["RS256"],
      introspection_endpoint: config.introspectionUrl,
      introspection_endpoint_auth_methods_supported: ["client_secret_basic"],
      issuer: config.issuer,
      jwks_uri: config.jwksUrl,
      revocation_endpoint: config.revocationUrl,
      token_endpoint: config.tokenUrl,
      token_endpoint_auth_methods_supported: ["client_secret_basic"]
    }; } };
    return { ok: true, async json() { return { keys: [{ kid: "key-1", kty: "RSA", use: "sig" }] }; } };
  });
  assert.deepEqual(result, { discovery: true, jwks: true });
  await assert.rejects(
    () => verifyIdentityProviderReadiness(config, async () => ({ ok: true, async json() { return {}; } })),
    /identity_discovery_mismatch/
  );
});
