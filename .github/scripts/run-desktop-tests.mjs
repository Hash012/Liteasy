import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { basename, dirname, join, relative, resolve } from "node:path";
import { accountCommands, clientTestPath, requireClientTests } from "./run-account-boundary-suite.mjs";
import { browserEntries, browserCases } from "./browser-report.mjs";
import { browserSupport, snapshotOwner } from "./ci-scope.mjs";
import { requireScenarios } from "../../products/liteasy/apps/desktop/scripts/ui-scenarios.mjs";
export { browserCases };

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

// An opt-in test is exempt only while its own prerequisites are missing.
// Case names are Vitest's fullName, including the parent suite if present.
function optionalCases(env) {
  const endpoint = env.LITEASY_THIN_READING_LIVE_EVAL_ENDPOINT;
  const mode = env.LITEASY_THIN_READING_LIVE_EVAL_MODE;
  const id = env.LITEASY_THIN_READING_LIVE_EVAL_CASE ?? "colbert";
  const cases = [
    ["researchAblationLabels", "scores only completed independent annotations bound to their original run", env.LITEASY_RESEARCH_ABLATION_LABELS],
    ["quickAskLive", "live restricted Quick Ask: five synthetic tasks, three independent attempts each",
      env.LITEASY_QUICKASK_LIVE_ALLOW_PAID === "explicitly-authorized" && env.LITEASY_QUICKASK_LIVE_CONFIG],
    ["recommendationEnrichedLive", "actual abstracts and introductions guide live AI ranking and survive reopening the feed",
      env.LITEASY_RECOMMENDATION_LIVE_ENV && env.LITEASY_RECOMMENDATION_ENRICHED_INPUT],
    ["recommendationResearchLive", "configured real model ranks public abstract excerpts and returns verifiable reasons", env.LITEASY_RECOMMENDATION_LIVE_ENV],
    ["researchLoopLiveEval", "records direct/fixed-retrieval/production-loop ablations without invented quality scores",
      env.LITEASY_RESEARCH_LOOP_LIVE_EVAL === "1" && endpoint],
    ["researchSkillsLive", "configured live model generates a bounded research card", env.LITEASY_RESEARCH_LIVE_ENV],
    ["retrievalGateWorksheet", "labeled retrieval sample clears the precision gate", env.LITEASY_RETRIEVAL_GATE_WORKSHEET],
    ["thinReadingLiveModelEval", "meets a live thin-reading quality gate through the desktop model path",
      endpoint && !mode && ["bert","colbert","glue-benchmark","squad-dataset","colbert-zh"].includes(id)],
    ["thinReadingLiveModelEval", "keeps a live beyond-paper branch traceable through the unified retrieval service", endpoint && !mode && id === "bert-external"],
    ["thinReadingLiveModelEval", "keeps Chinese terminology and parent continuity in a live in-paper branch", endpoint && !mode && id === "bert-zh-branch"],
    ["thinReadingLiveModelEval", "records real public PDF evidence through the selected adaptive production path", endpoint && ["fast","rigorous"].includes(mode)],
  ];
  return cases.filter(([, , enabled]) => !enabled).map(([name, title]) => ["src/tests/" + name + ".test.ts", title]);
}

// Only store decisions and public case identifiers. Never persist live URLs, keys or paths.
export function unitConditions(env) {
  const mode = env.LITEASY_THIN_READING_LIVE_EVAL_MODE || "";
  const id = env.LITEASY_THIN_READING_LIVE_EVAL_CASE ?? "colbert";
  return {
    disabled: optionalCases(env),
    mode: ["", "fast", "rigorous"].includes(mode) ? mode : "other",
    case: ["bert","colbert","glue-benchmark","squad-dataset","colbert-zh","bert-external","bert-zh-branch"].includes(id) ? id : "other"
  };
}

export function requireReplayConditions(plan, env) {
  if (JSON.stringify(plan.conditions) !== JSON.stringify(unitConditions(env))) {
    throw new Error("Optional test conditions changed or missing. Stopped before test discovery. " +
      "Restore the original conditions to replay, or use node development/scripts/agent-check.mjs ci --run for a fresh local check without live opt-ins.");
  }
}

function skippedUnits(report) {
  return report.testResults.flatMap(suite => suite.assertionResults
    .filter(test => test.status === "skipped")
    .map(test => JSON.stringify([clientTestPath(suite.name, desktop), test.fullName]))).sort();
}

// Vitest tracks imports, but these tests also read source files directly.
const sourceReaders = new Map([
  ["src/app/controllers/assistant/AssistantSessionController.tsx", ["generativeUiBoundary"]],
  ["src/app/styles/app.css", ["associationGraphStyle", "layoutStyleContract"]],
  ["src/app/features/artifacts/artifactLibrary.css", ["layoutStyleContract"]],
  ["src/app/features/import/paperResource.css", ["paperResourceStyleContract"]],
  ["src/app/features/thin-reading/thinReading.css", ["layoutStyleContract", "paperResourceStyleContract", "thinReadingStyleContract"]],
]);

export async function relatedUnits(sources, lookup) {
  const selected = new Set();
  for (const file of sources) {
    const matches = await lookup(file);
    if (/^src\/app\/features\/(agent-runtime|generative-ui)\//.test(file)) matches.push("src/tests/generativeUiBoundary.test.ts");
    for (const name of sourceReaders.get(file) ?? []) matches.push("src/tests/" + name + ".test.ts");
    if (!matches.length) return []; // [] means full suite, even in a mixed change.
    for (const test of matches) selected.add(test);
  }
  return [...selected];
}

export async function unitFiles(scope) {
  if (scope.allUnits) return [];
  const sources = scope.related.filter(file => !file.startsWith("src/tests/browser/") && !sharedData(file));
  const tests = new Set();
  if (sources.length) {
    if (sources.length > 8 || sources.some(file => !existsSync(resolve(desktop, file)))) return [];
    const { createVitest } = await import(pathToFileURL(requireDesktop.resolve("vitest/node")).href);
    const ctx = await createVitest("test", { root: desktop, watch: false });
    try {
      const files = await relatedUnits(sources, async file => {
        ctx.config.related = [resolve(desktop, file)];
        const specs = await ctx.getRelevantTestSpecifications();
        return specs.map(spec => slash(relative(desktop, spec.moduleId)));
      });
      if (!files.length) return [];
      for (const file of files) tests.add(file);
    } finally {
      await ctx.close();
    }
  }
  if (scope.account) {
    const tracked = execFileSync("git", ["ls-files", "--full-name", "-z", "src/tests"], { cwd: desktop, encoding: "utf8" });
    const [command] = accountCommands("desktop", tracked.split("\0"));
    for (const file of command.args.slice(2)) tests.add(slash(file));
  }
  // researchAblationLabels also contains ordinary tests that run offline.
  const optional = new Set(optionalCases(process.env).map(([file]) => file).filter(file => file !== "src/tests/researchAblationLabels.test.ts"));
  return [...tests].every(file => optional.has(file)) ? [] : [...tests].sort();
}

const browserRoot = "src/tests/browser/";
const sharedData = file => file.startsWith("development/test-data/");
const specFile = file => file.startsWith(browserRoot) && !file.split("/").some(part => !part || part === "." || part === "..") &&
  !/[\\\0\r\n]/.test(file) && /\.(?:spec|test)\.[cm]?[jt]sx?$/i.test(file);

// Follow relative imports, Vite HTML entry points and page.goto paths. Matching
// by basename also covers fixtures shared between directories and omitted extensions.
function fixtureConsumers(inputs, explain) {
  if (!inputs.length) return [];
  const sources = new Map();
  const root = join(desktop, "src/tests");
  if (existsSync(root)) {
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(?:[cm]?[jt]sx?|html|css)$/.test(entry.name)) continue;
      const file = join(entry.parentPath, entry.name);
      const name = slash(relative(desktop, file));
      if (browserSupport(name)) sources.set(name, readFileSync(file, "utf8"));
    }
  }
  // App.tsx exposes lazy browser fixtures through query strings, without a
  // direct import in the spec. Read the same route/component pairs the app uses.
  const app = join(desktop, "src/App.tsx");
  const routes = new Map();
  if (existsSync(app)) {
    for (const [, query, component] of readFileSync(app, "utf8").matchAll(/["'](\?[\w-]+-fixture)["']\s*&&\s*(\w+)/g)) {
      routes.set(component.toLowerCase(), query);
    }
  }
  // Only avoid the conservative fallback when a unit import accounts for
  // the fixture and no static or computed browser path reaches it.
  let unitImports;
  function importedByUnit(file) {
    if (!file.startsWith("src/tests/fixtures/")) return false;
    unitImports ??= new Set(readdirSync(root).filter(name => /\.test\.tsx?$/.test(name)).flatMap(name =>
      [...readFileSync(join(root, name), "utf8").matchAll(/(?:from\s*|import\s*\(\s*)["']\.\/(fixtures\/[^"']+)["']/g)]
        .map(match => "src/tests/" + match[1].replace(/\.tsx?$/, ""))));
    return unitImports.has(file.replace(/\.tsx?$/, ""));
  }
  const specs = new Set();
  for (const input of inputs) {
    const affected = new Set([input]);
    let found = false;
    for (const source of affected) {
      const key = sharedData(source) ? source : "/" + basename(source).replace(/\.[cm]?[jt]sx?$/, "");
      const directory = sharedData(source) ? dirname(source).replaceAll("\\", "/") : basename(dirname(source));
      const route = routes.get(key.slice(1).toLowerCase());
      for (const [file, text] of sources) {
        if (!text.includes(key) && !text.includes(directory + "/${") && !(route && text.includes(route))) continue;
        if (specFile(file)) {
          specs.add(file);
          found = true;
        } else affected.add(file);
      }
    }
    // A computed path may hide the specific consumer. Retain the fixture suite.
    if (!found && (affected.size > 1 || !importedByUnit(input))) {
      explain("未找到确定的夹具或资源使用方，扩大到所有读取夹具的浏览器用例。");
      for (const [file, text] of sources) if (specFile(file) && /fixture/i.test(text)) specs.add(file);
    }
  }
  return [...specs].sort();
}

export function browserFiles(scope, present = file => existsSync(join(desktop, file)), explain = () => {}) {
  const changed = scope.related.map(file => snapshotOwner(file) ?? file).filter(specFile);
  const manifest = json(join(desktop, "package.json")).scripts["ci:ui-browser"].split(/\s+/).filter(file => file.startsWith(browserRoot));
  if (!manifest.length || manifest.some(file => !specFile(file) || !present(file))) throw new Error("Missing browser manifest or referenced file");
  const deleted = changed.filter(file => !present(file));
  const selected = new Set(scope.browser === "all" || deleted.length ? manifest : []);
  if (scope.allSpecs) {
    for (const path of readdirSync(join(desktop, browserRoot), { recursive:true }).sort()) {
      const file = browserRoot + slash(path);
      if (specFile(file)) selected.add(file);
    }
  }
  for (const name of scope.browser === "all" ? scope.focused ?? [] : scope.browser) {
    if (!/^[\w-]+$/.test(name) || name.startsWith("-")) throw new Error("Invalid browser name");
    const file = browserRoot + name + ".browser.spec.ts";
    if (!deleted.includes(file)) selected.add(file);
  }
  for (const file of changed) if (present(file)) selected.add(file);
  const fixtures = scope.related.filter(file => browserSupport(file) && !specFile(file) && !snapshotOwner(file));
  for (const file of fixtureConsumers(fixtures, explain)) selected.add(file);
  if (!selected.size || [...selected].some(file => !present(file))) throw new Error("Invalid or missing browser selection");
  return [...selected];
}

// Capture identities even when the runner fails. A global discovery list and
// shard number cannot detect a change in locale or other local test files.
export function replayMembers(type, report, replay) {
  const members = type === "browser"
    ? Array.from(browserEntries(report), entry => entry.key)
    : report.testResults.flatMap(suite => {
        const file = clientTestPath(suite.name, desktop);
        // A top-level import error can leave a failed suite with no assertions.
        if (!suite.assertionResults.length) return [JSON.stringify([file])];
        return suite.assertionResults.map(test => JSON.stringify([file, test.fullName]));
      });
  members.sort();
  if (replay) {
    if (!replay.members?.length) throw new Error("Missing replay members");
    sameSelection(members, replay.members);
    if (type === "unit" && replay.skipped) sameSelection(skippedUnits(report), replay.skipped);
  }
  return members;
}

function sameSelection(actual, expected) {
  if (actual.length === expected.length && actual.every((value, i) => value === expected[i])) return;
  const index = actual.findIndex((value, i) => value !== expected[i]);
  const at = index < 0 ? actual.length : index;
  throw new Error("Test selection mismatch at " + at + ". Expected " + (expected[at] ?? "end") + ", found " + (actual[at] ?? "end"));
}

export function verifyBrowserShards(parts, files, commit) {
  if (parts.length !== 2) throw new Error("Expected both browser shards");
  const actual = [];
  for (const [i, {plan, report}] of parts.entries()) {
    const shard = report.config?.shard;
    if (plan.type !== "browser" || plan.commit !== commit || plan.index !== String(i + 1) || shard?.current !== i + 1 || shard.total !== 2) {
      throw new Error("Wrong browser shard or commit");
    }
    sameSelection(plan.files, files);
    sameSelection(plan.cases, parts[0].plan.cases);
    const members = browserCases(report);
    if (!Array.isArray(plan.members)) throw new Error("Missing recorded browser shard members");
    sameSelection(members, plan.members);
    actual.push(...members);
  }
  sameSelection(actual.sort(), parts[0].plan.cases);
  const covered = new Set(actual.map(key => browserRoot + JSON.parse(key)[0]));
  if (covered.size !== files.length || files.some(file => !covered.has(file))) throw new Error("Incomplete browser file coverage");
  console.log("Verified", actual.length, "browser tests from", files.length, "files");
}

export function verifyUnitShards(parts, commit) {
  if (parts.length !== 2 || !parts[0].plan.discovered?.length) throw new Error("Expected both unit shards and discovery");
  const files = [];
  for (const [i, {plan, report}] of parts.entries()) {
    if (plan.type !== "unit" || plan.commit !== commit || plan.index !== String(i + 1)) throw new Error("Wrong unit shard or commit");
    sameSelection(plan.discovered, parts[0].plan.discovered);
    if (!Array.isArray(plan.skipped)) throw new Error("Missing unit skip list");
    requireReplayConditions(plan, {});
    checkReport("unit", report, [], {});
    sameSelection(replayMembers("unit", report, plan), plan.cases);
    for (const suite of report.testResults) files.push(clientTestPath(suite.name, desktop));
  }
  sameSelection(files.sort(), parts[0].plan.discovered);
  if (new Set(files).size !== files.length) throw new Error("Duplicate unit file");
  console.log("Verified both unit shards from", files.length, "files");
}

export function latestArtifact(names, group, index, run, attempt) {
  const prefix = group + "-" + index + "-" + run + "-";
  const attempts = names.filter(name => name.startsWith(prefix)).map(name => name.slice(prefix.length));
  if (!attempts.length || !attempts.every(value => /^[1-9][0-9]*$/.test(value) && Number(value) <= Number(attempt))) {
    throw new Error("Missing or invalid artifact for " + prefix);
  }
  return prefix + Math.max(...attempts.map(Number));
}

function readShards(reports, suite) {
  const names = readdirSync(reports);
  const group = suite === "unit" ? "desktop-tests" : "desktop-ui-browser";
  const { GITHUB_RUN_ID:run, GITHUB_RUN_ATTEMPT:attempt } = process.env;
  return ["1","2"].map(index => {
    const name = latestArtifact(names, group, index, run, attempt);
    const dir = join(reports, name);
    const plan = json(join(dir, suite + "-plan-" + index + ".json"));
    if (plan.run !== run || plan.attempt !== name.split("-").at(-1)) throw new Error("Artifact run or attempt mismatch");
    return { plan, report:json(join(dir, suite + "-" + index + ".json")) };
  });
}

export function checkReport(type, report, expected = [], env = process.env) {
  if (type === "browser") return browserCases(report, expected);
  const optional = optionalCases(env);
  requireClientTests(report, (name, title) => optional.some(([file, label]) => clientTestPath(name, desktop) === file && title === label));
  for (const file of expected) {
    if (!report.testResults.some(suite => clientTestPath(suite.name, desktop) === file)) throw new Error("Missing unit tests for " + file);
  }
}

function replayable(plan, type, index, commit) {
  return commit && plan?.commit === commit && plan.type === type && plan.index === index &&
    plan.scope && Array.isArray(plan.files) && Array.isArray(plan.members) && plan.members.length > 0 &&
    (type !== "unit" || (plan.conditions && Array.isArray(plan.skipped))) &&
    (type !== "browser" || (Array.isArray(plan.cases) && plan.cases.length > 0));
}

export function shardGuidance(type, index, upload, plan, commit) {
  const command = "node .github/scripts/run-desktop-tests.mjs " + type + " " + index;
  if (upload !== "success" || !replayable(plan, type, index, commit)) {
    return "没有可精确重放的本次计划。用 `" + command + "` 根据本地改动预览。";
  }
  const file = type + "-plan-" + index + ".json";
  return "下载本分片的 `" + file + "` 到 `tmp/ci/`，在同一提交的仓库根执行 `" + command + " --plan tmp/ci/" + file + "`";
}

async function main() {
  const [type, index = "0", base, saved] = process.argv.slice(2);
  if (type === "summarize-failure") {
    const [suite, shard, upload] = process.argv.slice(3);
    if (!["unit", "browser"].includes(suite) || !["0", "1", "2"].includes(shard)) throw new Error("Invalid shard");
    const path = join(desktop, "test-results", suite + "-plan-" + shard + ".json");
    const plan = existsSync(path) ? json(path) : null;
    const message = shardGuidance(suite, shard, upload, plan, process.env.GITHUB_SHA);
    console.log(message);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + "\n");
    return;
  }
  const replay = base === "--plan" ? json(saved) : null;
  const reports = resolve(index);
  process.chdir(desktop);
  const commit = execFileSync("git", ["rev-parse","HEAD"], { encoding:"utf8" }).trim();
  if (process.env.GITHUB_ACTIONS === "true" && commit !== process.env.GITHUB_SHA) throw new Error("Unexpected desktop checkout");
  if (type === "verify-unit") {
    verifyUnitShards(readShards(reports, "unit"), commit);
    return;
  }
  if (type === "verify-browser") {
    const scope = await desktopScope(process.env.DESKTOP_SCOPE);
    verifyBrowserShards(readShards(reports, "browser"), browserFiles(scope), commit);
    return;
  }
  if (!["unit", "browser"].includes(type) || !["0", "1", "2"].includes(index)) throw new Error("Expected unit|browser [0|1|2] [base|--plan file]");
  if (base === "--plan" && (process.env.GITHUB_ACTIONS === "true" || !replayable(replay, type, index, commit))) {
    throw new Error("Replay requires the same checkout, suite and shard outside CI, with a plan that recorded the executed tests.");
  }
  if (type === "unit" && replay) requireReplayConditions(replay, process.env);
  const shard = index !== "0";
  const scope = replay?.scope ?? await desktopScope(process.env.DESKTOP_SCOPE, base);
  if (shard && type === "browser" && !scope.twoShards && scope.browser !== "all") {
    scope.focused = scope.browser;
    scope.browser = "all";
  }
  let dir = "test-results";
  if (process.env.GITHUB_ACTIONS !== "true") {
    const root = process.env.LITEASY_CI_RESULTS_DIR || resolve(desktop, "../../../../tmp/ci/runs");
    mkdirSync(root, { recursive:true });
    dir = mkdtempSync(join(root, type + "-" + index + "-"));
    console.log("Local test evidence:", dir);
  } else {
    mkdirSync(dir, { recursive:true });
  }
  const result = join(dir, type + "-" + (shard ? index : "affected") + ".json");
  const planPath = join(dir, type + "-plan-" + index + ".json");
  const plan = {type, index, commit, base:scope.base ?? (replay ? replay.base : base) ?? null, scope};
  if (process.env.GITHUB_ACTIONS === "true") {
    plan.run = process.env.GITHUB_RUN_ID;
    plan.attempt = process.env.GITHUB_RUN_ATTEMPT;
  }
  if (type === "unit") plan.conditions = unitConditions(process.env);
  function savePlan() {
    writeFileSync(planPath, JSON.stringify(plan));
  }
  function execute(args, env = {}) {
    savePlan();
    console.log("Running", process.execPath, ...args.map(arg => JSON.stringify(arg)));
    const child = spawnSync(process.execPath, args, { stdio: "inherit", env: { ...process.env, ...env } });
    if (child.error) throw child.error;
    if (!existsSync(result)) throw new Error("Test runner produced no report: " + result);
    const report = json(result);
    plan.members = replayMembers(type, report);
    if (type === "unit") {
      plan.skipped = skippedUnits(report);
      const collected = readFileSync(env.LITEASY_CI_COLLECTION, "utf8").trim().split("\n");
      plan.cases = collected.flatMap(line => JSON.parse(line).map(test => JSON.stringify(test))).sort();
    }
    savePlan();
    if (replay) {
      sameSelection(plan.members, replay.members);
      if (type === "unit") sameSelection(plan.skipped, replay.skipped);
    }
    if (plan.skipped?.length && process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, "缺少外部输入或授权，未验证 " + plan.skipped.length + " 项。详见本片计划的 skipped 字段。\n");
    }
    if (child.status !== 0) throw new Error(type + " tests failed, see " + result);
    return report;
  }
  rmSync(result, { force: true });
  savePlan();
  if (type === "browser") {
    const reasons = new Set();
    const files = browserFiles(scope, undefined, text => reasons.add(text));
    if (reasons.size) plan.reasons = [...reasons];
    for (const reason of reasons) {
      console.log(reason);
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, reason + "\n");
    }
    if (replay?.files) sameSelection(files, replay.files);
    plan.files = files;
    const args = [cli("playwright"), "test", "--forbid-only", "--update-snapshots=none",
      ...files.map(file => file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$")];
    const listing = spawnSync(process.execPath, [...args, "--list", "--reporter=json"], {
      encoding:"utf8", maxBuffer:32 * 1024 * 1024, env:{...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE:"", PLAYWRIGHT_JSON_OUTPUT_NAME:""}
    });
    if (listing.error) throw listing.error;
    if (listing.stderr) process.stderr.write(listing.stderr);
    const discovered = JSON.parse(listing.stdout);
    if (listing.status !== 0 || discovered.errors?.length) {
      throw new Error(discovered.errors?.map(error => error.message).join("\n") || "Playwright discovery failed");
    }
    const cases = browserCases(discovered, files, true);
    requireScenarios(discovered, files, "discovery");
    if (replay?.cases) sameSelection(cases, replay.cases);
    plan.cases = cases;
    args.push("--workers=1", "--reporter=line,json", "--output=" + join(dir,"ui-browser-ci",index));
    if (shard) args.push("--shard=" + index + "/2");
    const report = execute(args, { PLAYWRIGHT_JSON_OUTPUT_FILE: resolve(result) });
    const actual = browserCases(report, shard ? [] : files);
    requireScenarios(report, files, shard ? "shard" : "complete");
    if (!shard) sameSelection(actual, cases);
  } else {
    const files = shard ? [] : await unitFiles(scope);
    if (replay?.files) sameSelection(files, replay.files);
    plan.files = files;
    const args = ["run", ...files, "--allowOnly=false", "--reporter=default", "--reporter=json", "--outputFile.json=" + result];
    if (shard) args.push("--shard=" + index + "/2", "--reporter=junit", "--outputFile.junit=" + join(dir,"unit-" + index + ".xml"));
    const collected = join(dir, "unit-collected-" + index + ".jsonl");
    rmSync(collected, { force:true });
    plan.discovered = JSON.parse(execFileSync(process.execPath, [cli("vitest"), "list", ...files, "--filesOnly", "--json"],
      { encoding:"utf8", maxBuffer:32 * 1024 * 1024 })).map(test => clientTestPath(test.file, desktop)).sort();
    if (!plan.discovered.length) throw new Error("Empty unit discovery");
    args.push("--reporter=" + "./scripts/ci-unit-reporter.mjs");
    const report = execute([cli("vitest"), ...args], { LITEASY_CI_COLLECTION:collected });
    checkReport(type, report, files);
    sameSelection(plan.members, plan.cases);
    if (!shard) sameSelection(report.testResults.map(suite => clientTestPath(suite.name, desktop)).sort(), plan.discovered);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
