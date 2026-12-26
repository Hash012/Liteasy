import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { run } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const apiSource = path.join(root, "products/liteasy/services/api/src");

// Stable report IDs. A renamed, filtered, skipped or missing test needs an explicit review.
export const postgresCases = {
  inbox: ["inboxRepository.test.mjs", "PostgreSQL inbox isolates recipients, serializes retries, and removes private account data"],
  governance: ["visualizationPostgres.integration.test.mjs", "visualization governance is atomic in PostgreSQL"],
  publication: ["visualizationPostgres.integration.test.mjs", "visualization publication and provider accounting are atomic in PostgreSQL"],
  generation: ["visualizationPostgres.integration.test.mjs", "visualization generation requests are durable in PostgreSQL"],
  usage: ["cloudModelUsageRepository.test.mjs", "PostgreSQL enforces cloud token holds, adjustments, settlement and seven Beijing usage days"],
  upgrade: ["cloudModelUsageRepository.test.mjs", "upgrades existing accounts and keeps new usage, old pending holds and long-term totals consistent"],
  device: ["deviceControlPostgres.integration.test.mjs", "PostgreSQL serializes concurrent claims and retains idempotency/results across service restarts"]
};

export function requireDatabaseConfig(env) {
  for (const [name, user, db] of [
    ["LITEASY_TEST_DATABASE_URL", "liteasy_ci_app", "liteasy_ci_test"],
    ["LITEASY_MODEL_TEST_DATABASE_URL", "liteasy_ci_model", "liteasy_model_test"],
    ["LITEASY_DEVICE_CONTROL_TEST_DATABASE_URL", "liteasy_ci_device", "liteasy_device_test"]
  ]) {
    const url = URL.canParse(env[name]) && new URL(env[name]);
    if (!url || !["postgres:", "postgresql:"].includes(url.protocol) || url.hostname !== "127.0.0.1" ||
      url.search || url.hash || !url.password || url.username !== user || url.pathname !== `/${db}`) {
      throw new Error(`Missing or unsafe isolated PostgreSQL configuration: ${name}`);
    }
  }
}

export async function collectPostgresCases(events) {
  const passed = new Set();
  let failure;
  let complete = false;
  for await (const { type, data } of events) {
    if (type === "test:summary" && !data.file) complete = data.success;
    if (type === "test:fail") {
      failure ??= new Error(`PostgreSQL failure at ${path.basename(data.file)}:${data.line} (${data.name})`, { cause: data.details.error });
    }
    if (type !== "test:pass" || data.skip || data.todo) continue;
    for (const [id, [file, name]] of Object.entries(postgresCases)) {
      if (data.name !== name || data.file !== path.join(apiSource, file)) continue;
      if (passed.has(id)) failure ??= new Error(`Duplicate PostgreSQL case: ${id}`);
      passed.add(id);
    }
  }
  if (failure) throw failure;
  const missing = Object.keys(postgresCases).filter((id) => !passed.has(id));
  if (missing.length) throw new Error(`Required PostgreSQL cases missing or skipped: ${missing.join(", ")}`);
  if (!complete) throw new Error("PostgreSQL test run did not complete successfully");
  return [...passed];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  requireDatabaseConfig(process.env);
  const files = [...new Set(Object.values(postgresCases).map(([file]) => path.join(apiSource, file)))];
  const passed = await collectPostgresCases(run({ files, concurrency: 1 }));
  const rev = (ref) => execFileSync("git", ["rev-parse", ref], { cwd: root, encoding: "utf8" }).trim();
  const report = { suite: "postgres-cases", status: "pass", testedCommit: rev("HEAD"), tree: rev("HEAD^{tree}"), passed };
  const output = path.join(root, "test-results/account-boundaries");
  mkdirSync(output, { recursive: true });
  writeFileSync(path.join(output, "postgres-cases.json"), JSON.stringify(report) + "\n");
  console.log(`Verified PostgreSQL cases: ${passed.join(", ")}`);
}
