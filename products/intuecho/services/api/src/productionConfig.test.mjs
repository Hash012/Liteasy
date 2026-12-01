import assert from "node:assert/strict";
import test from "node:test";
import {
  loadIntuechoMigrationConfig,
  loadIntuechoProductionConfig,
  publicIntuechoIdentityConfig
} from "./productionConfig.mjs";

function environment(overrides = {}) {
  return {
    INTUECHO_ADMIN_API_URL: "http://admin.test",
    INTUECHO_ALLOWED_ORIGINS: "http://web.test",
    INTUECHO_DATABASE_SSL_MODE: "require",
    INTUECHO_DATABASE_URL: "postgresql://intuecho_app:secret@postgres.test/intuecho",
    INTUECHO_IDP_CLIENT_ID: "intuecho-api",
    INTUECHO_IDP_CLIENT_SECRET: "secret",
    INTUECHO_IDP_DISCOVERY_URL: "http://identity.test/.well-known/openid-configuration",
    INTUECHO_IDP_INTROSPECTION_URL: "http://identity.test/introspect",
    INTUECHO_IDP_ISSUER: "http://identity.test",
    INTUECHO_IDP_JWKS_URL: "http://identity.test/jwks",
    INTUECHO_IDP_TOKEN_URL: "http://identity.test/token",
    INTUECHO_IDP_WEB_CLIENT_ID: "intuecho-web",
    INTUECHO_LITEASY_LITERATURE_SERVICE_CLIENT_ID: "liteasy-literature-service",
    INTUECHO_MIGRATION_DATABASE_URL: "postgresql://intuecho_migrator:secret@postgres.test/intuecho",
    INTUECHO_ORGANIZATION_API_URL: "http://liteasy.test",
    INTUECHO_ORGANIZATION_SERVICE_CLIENT_ID: "intuecho-organization-service",
    INTUECHO_ORGANIZATION_SERVICE_CLIENT_SECRET: "service-secret",
    NODE_ENV: "test",
    ...overrides
  };
}

test("loads a separate PostgreSQL, IdP and administration boundary", () => {
  const config = loadIntuechoProductionConfig(environment());
  assert.equal(config.database.connectionString.includes("intuecho_app"), true);
  assert.equal(config.identity.webClientId, "intuecho-web");
  assert.equal(config.organizationAuthorization.audience, "liteasy-internal");
  assert.equal(config.organizationAuthorization.clientId, "intuecho-organization-service");
  assert.equal(config.literatureProjection.clientId, "liteasy-literature-service");
  assert.deepEqual(publicIntuechoIdentityConfig(config), {
    audience: "intuecho-web",
    authorizationFlow: "authorization_code_pkce",
    clientId: "intuecho-web",
    issuer: "http://identity.test"
  });
  assert.equal(loadIntuechoMigrationConfig(environment()).applicationRole, "intuecho_app");
});

test("keeps optional literature provider keys in the runtime-only configuration", () => {
  const config = loadIntuechoProductionConfig(environment({
    INTUECHO_OPENALEX_API_KEY: "openalex-secret",
    INTUECHO_SEMANTIC_SCHOLAR_API_KEY: "semantic-scholar-secret"
  }));
  assert.deepEqual(config.literatureProviders, {
    arxivEndpoint: "https://export.arxiv.org/api/query",
    crossrefEndpoint: "https://api.crossref.org/works",
    dblpRecordEndpoint: "https://dblp.org/rec",
    dblpSearchEndpoint: "https://dblp.org/search/publ/api",
    openAlexApiKey: "openalex-secret",
    openAlexEndpoint: "https://api.openalex.org/works",
    openReviewEndpoint: "https://api2.openreview.net/notes",
    openReviewSearchEndpoint: "https://api2.openreview.net/notes/search",
    pmlrEndpoint: "https://proceedings.mlr.press",
    semanticScholarApiKey: "semantic-scholar-secret",
    semanticScholarEndpoint: "https://api.semanticscholar.org/graph/v1/paper"
  });
  assert.equal(JSON.stringify(publicIntuechoIdentityConfig(config)).includes("secret"), false);
});

test("requires HTTPS and non-loopback services outside tests", () => {
  assert.throws(
    () => loadIntuechoProductionConfig(environment({ NODE_ENV: "production" })),
    /must use HTTPS/
  );
  assert.throws(
    () => loadIntuechoProductionConfig(environment({
      INTUECHO_ADMIN_API_URL: "https://127.0.0.1",
      NODE_ENV: "production"
    })),
    /cannot use loopback/
  );
});

test("accepts the exact Windows and macOS Tauri origins alongside HTTPS browser origins in staging", () => {
  const config = loadIntuechoProductionConfig(environment({
    INTUECHO_ADMIN_API_URL: "https://api.staging.liteasyclaw.com",
    INTUECHO_ALLOWED_ORIGINS: "https://community.staging.liteasyclaw.com,http://tauri.localhost,tauri://localhost",
    INTUECHO_IDP_DISCOVERY_URL: "https://auth.staging.liteasyclaw.com/realms/liteasy/.well-known/openid-configuration",
    INTUECHO_IDP_INTROSPECTION_URL: "https://auth.staging.liteasyclaw.com/realms/liteasy/protocol/openid-connect/token/introspect",
    INTUECHO_IDP_ISSUER: "https://auth.staging.liteasyclaw.com/realms/liteasy",
    INTUECHO_IDP_JWKS_URL: "https://auth.staging.liteasyclaw.com/realms/liteasy/protocol/openid-connect/certs",
    INTUECHO_IDP_TOKEN_URL: "https://auth.staging.liteasyclaw.com/realms/liteasy/protocol/openid-connect/token",
    INTUECHO_ORGANIZATION_API_URL: "https://api.staging.liteasyclaw.com",
    NODE_ENV: "staging"
  }));

  assert.deepEqual(config.allowedOrigins, [
    "https://community.staging.liteasyclaw.com",
    "http://tauri.localhost",
    "tauri://localhost"
  ]);
  assert.throws(
    () => loadIntuechoProductionConfig(environment({
      INTUECHO_ADMIN_API_URL: "https://api.staging.liteasyclaw.com",
      INTUECHO_ALLOWED_ORIGINS: "http://community.staging.liteasyclaw.com",
      NODE_ENV: "staging"
    })),
    /must use HTTPS/
  );
  assert.throws(
    () => loadIntuechoProductionConfig(environment({
      INTUECHO_ALLOWED_ORIGINS: "http://tauri.localhost:1420",
      NODE_ENV: "staging"
    })),
    /must use HTTPS/
  );
  for (const origin of ["null", "tauri://localhost/", "tauri://localhost:1420", "tauri://untrusted", "http://tauri.localhost/"]) {
    assert.throws(() => loadIntuechoProductionConfig(environment({ INTUECHO_ALLOWED_ORIGINS: origin })),
      /INTUECHO_ALLOWED_ORIGINS/);
  }
});

test("pins the production PMLR adapter to the official origin", () => {
  assert.throws(
    () => loadIntuechoProductionConfig(environment({
      INTUECHO_PMLR_ENDPOINT: "https://mirror.example.test"
    })),
    /must use the official PMLR origin/
  );
});

test("rejects wildcard origins and shared database or identity roles", () => {
  assert.throws(
    () => loadIntuechoProductionConfig(environment({ INTUECHO_ALLOWED_ORIGINS: "*" })),
    /cannot use a wildcard/
  );
  assert.throws(
    () => loadIntuechoProductionConfig(environment({ INTUECHO_IDP_WEB_CLIENT_ID: "intuecho-api" })),
    /must be distinct/
  );
  assert.throws(
    () => loadIntuechoProductionConfig(environment({ INTUECHO_ORGANIZATION_SERVICE_CLIENT_ID: "intuecho-api" })),
    /must be distinct/
  );
  assert.throws(
    () => loadIntuechoProductionConfig(environment({ INTUECHO_LITEASY_LITERATURE_SERVICE_CLIENT_ID: "intuecho-organization-service" })),
    /must be distinct/
  );
  assert.throws(
    () => loadIntuechoMigrationConfig(environment({
      INTUECHO_MIGRATION_DATABASE_URL: "postgresql://intuecho_app:other@postgres.test/intuecho"
    })),
    /must be distinct identifiers/
  );
});
