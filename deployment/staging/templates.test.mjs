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

test("the beginner runbook keeps critical deployment and recovery steps explicit", () => {
  const runbook = fs.readFileSync(new URL("README.md", directory), "utf8");
  for (const expected of [
    "本文当前是否完整",
    "先确认公网 IP 不会在停机后变化",
    "/opt/liteasy/repository",
    "Settings -> Deploy keys -> Add deploy key",
    "git checkout --detach <git-sha>",
    "迁移前不能跳过手工备份",
    "liteasy-staging-maintenance.timer",
    "result=failure test=true",
    "执行一次隔离的 RDS 时间点恢复演练",
    "后续版本如何更新部署",
    "没有新迁移时的仅应用回滚",
    "已应用新迁移时如何处理",
    "Authenticode 是当前强制停止点",
    "公开下载路径是当前强制停止点"
  ]) {
    assert.ok(runbook.includes(expected), `missing runbook requirement: ${expected}`);
  }
  for (const databaseUser of [
    "user=liteasy_app",
    "user=liteasy_migrator",
    "user=intuecho_app",
    "user=intuecho_migrator",
    "user=keycloak_app"
  ]) {
    assert.ok(runbook.includes(databaseUser), `missing RDS connection check: ${databaseUser}`);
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
