import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { loadIdentityManagementConfig } from "../../platform/identity-service/src/config.mjs";
import {
  loadCloudConfig,
  loadMigrationDatabaseConfig
} from "../../products/liteasy/services/api/src/config.mjs";
import {
  loadIntuechoMigrationConfig,
  loadIntuechoProductionConfig
} from "../../products/intuecho/services/api/src/productionConfig.mjs";
import { parseEnvFile } from "./verify-config.mjs";

const directory = new URL("./", import.meta.url);

function environment(name) {
  return parseEnvFile(fs.readFileSync(new URL(`templates/${name}.env.example`, directory), "utf8"));
}

test("service templates satisfy the production configuration parsers", () => {
  const liteasy = environment("liteasy-api");
  const intuecho = environment("intuecho-api");
  const cloudConfig = loadCloudConfig(liteasy);
  assert.ok(cloudConfig.allowedOrigins.includes("http://tauri.localhost"));
  assert.ok(cloudConfig.allowedOrigins.includes("tauri://localhost"));
  loadMigrationDatabaseConfig(liteasy);
  const forumConfig = loadIntuechoProductionConfig(intuecho);
  assert.ok(forumConfig.allowedOrigins.includes("http://tauri.localhost"));
  assert.ok(forumConfig.allowedOrigins.includes("tauri://localhost"));
  loadIntuechoMigrationConfig(intuecho);
  loadIdentityManagementConfig(environment("identity-management"));
});

test("the staging realm has four PKCE clients and separated service identities", () => {
  const source = fs.readFileSync(new URL("keycloak/liteasy-staging-realm.json", directory), "utf8");
  const realm = JSON.parse(source);
  const publicClients = realm.clients.filter((client) => client.publicClient);
  assert.deepEqual(publicClients.map((client) => client.clientId).sort(), [
    "intuecho-web",
    "liteasy-admin-public",
    "liteasy-desktop-public",
    "liteasy-mobile-public"
  ]);
  assert.equal(publicClients.every((client) =>
    client.attributes?.["pkce.code.challenge.method"] === "S256" &&
    client.directAccessGrantsEnabled === false
  ), true);
  assert.equal(realm.accessTokenLifespan, 300);
  assert.equal(realm.emailTheme, "liteasy-zh");
  assert.deepEqual(realm.clients
    .filter((client) => client.attributes?.["access.token.lifespan"] !== undefined)
    .map((client) => [client.clientId, client.attributes["access.token.lifespan"]]), [["liteasy-admin-public", "1800"]]);
  assert.equal(new Set(realm.clients.map((client) => client.clientId)).size, realm.clients.length);
  assert.equal(realm.users.length, 1);
  assert.equal(realm.users[0].serviceAccountClientId, "liteasy-keycloak-admin");

  const configured = environment("keycloak");
  const referencedVariables = [...source.matchAll(/\$\{([A-Z0-9_]+)\}/g)].map((match) => match[1]);
  assert.equal(referencedVariables.every((name) => configured[name]), true);
});

test("the staging Chinese email theme overrides verification subject and both message bodies", () => {
  const themeDirectory = new URL("keycloak/themes/liteasy-zh/email/", directory);
  const properties = fs.readFileSync(new URL("messages/messages_en.properties", themeDirectory), "utf8");
  assert.match(fs.readFileSync(new URL("theme.properties", themeDirectory), "utf8"), /^parent=keycloak$/m);
  assert.match(properties, /^emailVerificationSubject=.*验证.*$/m);
  assert.match(properties, /^emailVerificationBody=.*\{0\}.*\{3\}.*$/m);
  assert.match(properties, /^emailVerificationBodyHtml=.*href=\\?"\{0\}\\?".*\{3\}.*$/m);
  assert.doesNotMatch(properties, /Verify email|Someone has created|This link will expire/);
  const compose = fs.readFileSync(new URL("compose.yaml", directory), "utf8");
  assert.match(compose, /\.\/keycloak\/themes\/liteasy-zh:\/opt\/keycloak\/themes\/liteasy-zh:ro/);
});

test("the gateway restricts Keycloak administration to explicit operator CIDRs", () => {
  const gateway = environment("gateway");
  assert.equal(
    gateway.ACME_EMAIL,
    "replace-with-monitored-certificate-email@example.invalid"
  );
  assert.equal(
    gateway.KEYCLOAK_ADMIN_ALLOWED_CIDRS,
    "replace-with-space-separated-operator-public-cidrs"
  );

  const caddyfile = fs.readFileSync(new URL("Caddyfile", directory), "utf8");
  assert.match(
    caddyfile,
    /not remote_ip private_ranges \{\$KEYCLOAK_ADMIN_ALLOWED_CIDRS\}/
  );
  assert.equal(caddyfile.match(/KEYCLOAK_ADMIN_ALLOWED_CIDRS/g)?.length, 1);
});

test("staging containers rotate local Docker logs", () => {
  const compose = fs.readFileSync(new URL("compose.yaml", directory), "utf8");
  assert.match(compose, /x-json-logging: &json-logging/);
  assert.match(compose, /max-file: "5"/);
  assert.match(compose, /max-size: "10m"/);
  assert.equal(compose.match(/logging: \*json-logging/g)?.length, 3);
});

test("marketing submissions use the API and gateway replaces spoofable client IP headers", () => {
  const caddy = fs.readFileSync(new URL("Caddyfile", directory), "utf8");
  const paths = caddy.match(/^[ \t]*@marketing_forms path (.+)$/m)?.[1].split(/[ \t]+/);
  assert.deepEqual(paths?.sort(), ["/api/contact-applications", "/api/waitlist"]);
  assert.match(caddy, /handle @marketing_forms\s*\{\s*reverse_proxy liteasy-api:8787\s*\{\s*header_up X-Liteasy-Client-IP \{remote_host\}/);
  assert.equal(caddy.match(/header_up X-Liteasy-Client-IP \{remote_host\}/g)?.length, 2);
});

test("maintenance scheduling reports success and failure to the system log", () => {
  const script = fs.readFileSync(new URL("scripts/run-maintenance.sh", directory), "utf8");
  const service = fs.readFileSync(
    new URL("systemd/liteasy-staging-maintenance.service", directory),
    "utf8"
  );
  const timer = fs.readFileSync(
    new URL("systemd/liteasy-staging-maintenance.timer", directory),
    "utf8"
  );
  assert.match(script, /readonly repository=\/opt\/liteasy\/repository/);
  assert.match(script, /result=success/);
  assert.match(script, /result=failure exit_code=/);
  assert.match(service, /ExecStart=\/bin\/bash \/usr\/local\/sbin\/liteasy-staging-maintenance/);
  assert.match(timer, /OnCalendar=\*-\*-\* 03:20:00 Asia\/Shanghai/);
  assert.match(timer, /Persistent=true/);
});

test("the staging runbook keeps deployment, migrations and recovery tied to the running project", () => {
  const runbook = fs.readFileSync(new URL("README.md", directory), "utf8");
  for (const expected of [
    "COMPOSE_PROJECT=liteasy-staging",
    "COMPOSE_FILE=/opt/liteasy/deploy/compose.yaml",
    "CONFIG_ENV=/etc/liteasy/staging/config.env",
    'sudo docker compose -p "$COMPOSE_PROJECT" --env-file "$CONFIG_ENV" -f "$COMPOSE_FILE"',
    "dc config --quiet",
    "SELECT name, checksum_sha256 FROM schema_migrations ORDER BY name;",
    "在迁移前为受影响的数据库建立可恢复备份",
    "dc --profile migration run --rm --no-deps liteasy-migrate",
    "dc --profile migration run --rm --no-deps intuecho-migrate",
    "liteasy-staging-maintenance.timer",
    "没有新迁移时的应用回滚",
    "用迁移前备份或 PITR 恢复到隔离实例",
    "禁止删除 `schema_migrations` 记录或改写已应用的 SQL"
  ]) {
    assert.ok(runbook.includes(expected), `missing runbook requirement: ${expected}`);
  }
  for (const [service, roles] of [
    ["liteasy-api", ["liteasy_app", "liteasy_migrator"]],
    ["intuecho-api", ["intuecho_app", "intuecho_migrator"]],
    ["keycloak", ["keycloak_app"]]
  ]) {
    assert.ok(runbook.includes(`(templates/${service}.env.example)`));
    const template = fs.readFileSync(new URL(`templates/${service}.env.example`, directory), "utf8");
    for (const role of roles) assert.ok(template.includes(role), `missing RDS role: ${role}`);
  }
  assert.doesNotMatch(runbook, /git clone <你的只读仓库地址>/);
});

test("runtime templates require a real monitored research contact", () => {
  const liteasy = fs.readFileSync(new URL("templates/liteasy-api.env.example", directory), "utf8");
  assert.doesNotMatch(liteasy, /operations@liteasyclaw\.com/);
  assert.equal(
    liteasy.match(/replace-with-monitored-research-contact@example\.invalid/g)?.length,
    2
  );
});
