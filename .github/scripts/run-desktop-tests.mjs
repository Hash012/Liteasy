import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, relative, resolve } from "node:path";
import { accountCommands } from "./run-account-boundary-suite.mjs";

const desktop = fileURLToPath(new URL("../../products/liteasy/apps/desktop/", import.meta.url));
const requireDesktop = createRequire(join(desktop, "package.json"));
const json = file => JSON.parse(readFileSync(file, "utf8"));
const slash = file => file.replaceAll("\\", "/");
function cli(name) {
  const manifest = requireDesktop.resolve(name + "/package.json");
  return join(dirname(manifest), json(manifest).bin[name]);
}

export async function desktopScope(serialized, base) {
  if (serialized !== undefined) return JSON.parse(serialized);
  if (process.env.GITHUB_ACTIONS === "true") throw new Error("Missing DESKTOP_SCOPE input");
  const { changes, comparison } = await import("../../development/scripts/agent-check/repository.mjs");
  const { selectChecks } = await import("./ci-scope.mjs");
  return selectChecks(changes(comparison(base).base).keys()).desktop;
}

const run = (binary, args, env = {}) => {
  console.log("Running", binary, ...args.map(arg => JSON.stringify(arg)));
  execFileSync(binary, args, { stdio: "inherit", env: { ...process.env, ...env } });
};

// These existing tests need separate human data or authorized model access.
// They still run through Vitest. A conditional skip cannot satisfy a required test.
const externalFixtures = new Set([
  "quickAskLive", "recommendationEnrichedLive", "recommendationResearchLive", "researchLoopLiveEval",
  "researchSkillsLive", "retrievalGateWorksheet", "thinReadingLiveModelEval",
].map(name => "src/tests/" + name + ".test.ts"));

// Let the locked Vitest/Vite version resolve actual imports, aliases and lazy dependencies.
export async function unitFiles(scope) {
  if (scope.allUnits) return [];
  const sources = scope.related.filter(file => !file.startsWith("src/tests/browser/")).map(file => resolve(desktop, file));
  const tests = new Set();
  if (sources.length) {
    if (sources.some(file => !existsSync(file))) return []; // deletion, run the full suite
    const { createVitest } = await import(pathToFileURL(requireDesktop.resolve("vitest/node")).href);
    const ctx = await createVitest("test", { root: desktop, watch: false, related: sources });
    try {
      for (const spec of await ctx.getRelevantTestSpecifications()) tests.add(slash(relative(desktop, spec.moduleId)));
    } finally {
      await ctx.close();
    }
    if (!tests.size) return [];
  }
  if (scope.account) {
    const tracked = execFileSync("git", ["ls-files", "--full-name", "-z", "src/tests"], { cwd: desktop, encoding: "utf8" });
    const [command] = accountCommands("desktop", tracked.split("\0"));
    for (const file of command.args.slice(2)) tests.add(slash(file));
  }
  return [...tests].every(file => externalFixtures.has(file)) ? [] : [...tests].sort();
}

export function browserFiles(scope, present = file => existsSync(join(desktop, file))) {
  const pattern = /^src\/tests\/browser\/(?:[\w-]+\/)*[\w.-]+\.spec\.tsx?$/;
  const changed = scope.related.filter(file => pattern.test(file));
  const manifest = json(join(desktop, "package.json")).scripts["ci:ui-browser"].split(/\s+/).filter(file => pattern.test(file));
  if (!manifest.length || manifest.some(file => !present(file))) throw new Error("Missing browser manifest or referenced file");
  const deleted = changed.some(file => !present(file));
  const selected = scope.browser === "all" || deleted ? manifest
    : scope.browser.map(name => "src/tests/browser/" + name + ".browser.spec.ts");
  const files = [...new Set([...selected, ...changed.filter(present)])];
  if (!files.length || files.some(file => !pattern.test(file) || !present(file))) throw new Error("Invalid or missing browser selection");
  return files;
}

export function checkReport(type, report, expected = []) {
  if (type === "browser") {
    const stats = report.stats;
    if (!report.suites?.length || !stats?.expected || stats.unexpected || stats.skipped || stats.flaky || report.errors?.length) throw new Error("Browser tests missing, skipped or unstable");
    for (const file of expected) {
      if (!report.suites.some(suite => file === slash(suite.file) || file.endsWith("/" + slash(suite.file)))) throw new Error("Missing browser spec " + file);
    }
  } else {
    if (!report.success || !report.numPassedTests || report.numFailedTests || !report.testResults?.length) throw new Error("No successful unit test report");
    for (const file of expected) {
      if (!report.testResults.some(suite => slash(suite.name).endsWith("/" + file))) throw new Error("Missing unit tests for " + file);
    }
    // Apply the same nonempty-file requirement to each full shard and any fallback.
    for (const row of report.testResults) {
      const file = slash(row.name);
      if (!row.assertionResults?.length) throw new Error("Missing unit tests for " + row.name);
      if (row.assertionResults.some(test => test.status === "passed")) continue;
      if (![...externalFixtures].some(path => file.endsWith("/" + path)) || !row.assertionResults.every(test => test.status === "skipped")) {
        throw new Error("No required tests passed in " + row.name);
      }
      console.log("Not verified without external data or authorization:", file);
    }
  }
}

async function main() {
  process.chdir(desktop);
  const [type, index = "0", base] = process.argv.slice(2);
  if (!["unit", "browser"].includes(type) || !["0", "1", "2"].includes(index)) {
    throw new Error("Expected unit|browser [0|1|2] [base]");
  }
  const shard = index === "0" ? null : index;
  const scope = await desktopScope(process.env.DESKTOP_SCOPE, base);
  const dir = "test-results";
  mkdirSync(dir, { recursive: true });
  const result = join(dir, type + "-" + (shard || "affected") + ".json");
  rmSync(result, { force: true });
  if (type === "browser") {
    const files = browserFiles(scope);
    const args = ["test", ...files, "--workers=1", "--reporter=line,json", "--output=test-results/ui-browser-ci/" + index];
    if (shard) args.push("--shard=" + shard + "/2");
    run(process.execPath, [cli("playwright"), ...args], { PLAYWRIGHT_JSON_OUTPUT_FILE: resolve(result) });
    checkReport(type, json(result), shard ? [] : files);
  } else if (type === "unit") {
    const files = shard ? [] : await unitFiles(scope);
    const args = ["run", ...files, "--reporter=default", "--reporter=json", "--outputFile.json=" + result];
    if (shard) args.push("--shard=" + shard + "/2", "--reporter=junit", "--outputFile.junit=test-results/unit-" + shard + ".xml");
    run(process.execPath, [cli("vitest"), ...args]);
    checkReport(type, json(result), files);
  } else throw new Error("Expected unit or browser");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
