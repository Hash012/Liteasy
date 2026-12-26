import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { browserFiles, checkReport, desktopScope, replayMembers } from "./run-desktop-tests.mjs";
import { selectChecks } from "./ci-scope.mjs";

const desktop = fileURLToPath(new URL("../../products/liteasy/apps/desktop/", import.meta.url));

test("the local reproducer uses the preview unless CI provided an explicit scope", async t => {
  const { changes, comparison } = await import("../../development/scripts/agent-check/repository.mjs");
  const scope = selectChecks(changes(comparison("HEAD").base).keys()).desktop;
  const original = process.env.GITHUB_ACTIONS;
  t.after(() => {
    if (original === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = original;
  });
  delete process.env.GITHUB_ACTIONS;
  assert.deepEqual(await desktopScope(undefined, "HEAD"), scope);
  process.env.GITHUB_ACTIONS = "true";
  await assert.rejects(desktopScope(undefined), /DESKTOP_SCOPE/);
  assert.deepEqual(await desktopScope(JSON.stringify(scope)), scope);
});

test("the full browser selection tracks the existing list, focused selections cannot be empty", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../products/liteasy/apps/desktop/package.json", import.meta.url))).scripts["ci:ui-browser"];
  const files = browserFiles({ browser:"all", related:[] });
  assert.deepEqual(files, manifest.split(" ").filter(arg => arg.endsWith(".spec.ts")));
  assert.throws(() => browserFiles({ browser:[], related:[] }));
  assert.throws(() => browserFiles({ browser:["--grep"], related:[] }));
  const focused = browserFiles(selectChecks(["products/liteasy/apps/desktop/src/app/features/assistant/AssistantComposer.tsx"]).desktop);
  assert.ok(focused.length < files.length);
  for (const f of focused) assert.ok(files.includes(f));
});

test("missing, empty, skipped, flaky or unexpected browser reports fail", () => {
  const report = browserReport(["a"]);
  checkReport("browser", report, ["src/tests/browser/a.spec.ts"]);
  assert.throws(() => checkReport("browser", report, ["src/tests/browser/b.spec.ts"]));
  for (const stats of [undefined, {expected:0}, {expected:1,skipped:1}, {expected:1,flaky:1}, {expected:1,unexpected:1}]) {
    assert.throws(() => checkReport("browser", {...report,stats}));
  }
});

test("a successful unit command is insufficient if a required file never passed", () => {
  const report = {success:true,numPassedTests:1,numFailedTests:0,testResults:[{name:desktop + "src/a",assertionResults:[{status:"passed"}]}]};
  checkReport("unit", report, ["src/a"]);
  assert.throws(() => checkReport("unit", report, ["src/b"]));
  assert.throws(() => checkReport("unit", {...report,numPassedTests:0}));
  assert.throws(() => checkReport("unit", {...report,testResults:[]}));
});

test("renaming a focused browser file includes the new file and still verifies the static list", () => {
  const before = "src/tests/browser/artifactExport.browser.spec.ts";
  const after = "src/tests/browser/new-export.browser.spec.ts";
  const scope = selectChecks([before, after].map(file => "products/liteasy/apps/desktop/" + file)).desktop;
  assert.equal(scope.browserOnly, true);
  const files = browserFiles(scope, file => file !== before);
  assert.ok(files.includes(after));
  assert.ok(!files.includes(before));
  assert.ok(files.includes("src/tests/browser/quickAsk.browser.spec.ts"));
  assert.throws(() => browserFiles(scope, file => !file.endsWith("/quickAsk.browser.spec.ts")));
});

test("conditional live checks need a report and do not stand in for ordinary passing tests", () => {
  const manual = "src/tests/quickAskLive.test.ts";
  const normal = "src/tests/modelPolicy.test.ts";
  const report = {success:true,numPassedTests:1,numFailedTests:0,testResults:[
    { name:desktop + manual, assertionResults:[{status:"skipped",fullName:"live restricted Quick Ask: five synthetic tasks, three independent attempts each"}] },
    { name:desktop + normal, assertionResults:[{status:"passed"}] },
  ]};
  assert.doesNotThrow(() => checkReport("unit", report, [manual, normal]));
  assert.throws(() => checkReport("unit", {...report, numPassedTests:0}, [manual]));
  assert.throws(() => checkReport("unit", {...report, testResults:report.testResults.slice(1)}, [manual,normal]));
  report.testResults[1].assertionResults[0].status = "skipped";
  assert.throws(() => checkReport("unit", report, [normal]));
  assert.throws(() => checkReport("unit", report));
});

test("browser selection is additive for broad changes, fixture consumers and Playwright filenames", () => {
  const select = (...paths) => selectChecks(paths.map(p => "products/liteasy/apps/desktop/src/" + p)).desktop;
  for (const feature of ["assistant","context-picker","quick-ask-presets","settings","recommendations","selection-lookup","research-skills"]) {
    const file = "app/features/" + feature + "/Panel.tsx";
    const combined = browserFiles(select("app/layout/AppShell.tsx",file));
    for (const required of browserFiles(select(file))) assert.ok(combined.includes(required), required);
  }
  const settings = "app/features/settings/GenerationPromptSettingsPanel.tsx";
  const mixed = browserFiles(select(settings, "app/layout/AppShell.tsx"));
  for (const file of browserFiles(select(settings))) assert.ok(mixed.includes(file), file);
  assert.ok(browserFiles(select("tests/browser/fixtures/slidesRenderingFixture.tsx")).includes("src/tests/browser/slidesRendering.browser.spec.ts"));
  for (const file of ["MyFeature.SPEC.ts", "Another.Test.tsx", "阅读 1.spec.ts", "test[1].test.ts", "nested/one.spec.mjs"]) {
    assert.ok(browserFiles(select("tests/browser/" + file), () => true).includes("src/tests/browser/" + file));
  }
});

test("ordinary skipped or todo assertions fail even next to a pass or in a live file", () => {
  const unit = (name, status, fullName) => ({ success:true, numPassedTests:1, numFailedTests:0, testResults:[
    { name:desktop + "src/tests/" + name + ".test.ts", assertionResults:[{status:"passed"},{status,fullName}] }
  ] });
  for (const status of ["skipped","pending","todo"]) {
    for (const name of ["ordinary", "quickAskLive"]) assert.throws(() => checkReport("unit", unit(name, status, "unexpected")));
  }
  const conditional = unit("researchAblationLabels", "skipped", "scores only completed independent annotations bound to their original run");
  checkReport("unit", conditional, [], {});
  assert.throws(() => checkReport("unit", conditional, [], { LITEASY_RESEARCH_ABLATION_LABELS:"configured" }));
});

function browserReport(ids) {
  return { stats:{ expected:ids.length }, suites:ids.map(id => ({
    file:id.split(":")[0] + ".spec.ts", specs:[{ id, ok:true, tests:[{projectId:"", status:"expected",
      expectedStatus:"passed", results:[{status:"passed"}]}] }]
  })) };
}

test("both browser shards together must execute the entire discovery exactly once", async () => {
  const { browserCases, verifyBrowserShards } = await import("./run-desktop-tests.mjs");
  const ids = Array.from({length:45}, (_, i) => String(i));
  const files = ids.map(id => "src/tests/browser/" + id + ".spec.ts");
  const all = [...ids, "44:second"];
  const cases = browserCases(browserReport(all), files, true);
  const shard = (index, selected) => ({ plan:{type:"browser", index, files, cases, members:browserCases(browserReport(selected)), commit:"abc"}, report:{ ...browserReport(selected), config:{shard:{current:Number(index),total:2}} } });
  const a = shard("1", ids.slice(0,22));
  const b = shard("2", all.slice(22));
  const verify = (...parts) => verifyBrowserShards(parts, files, "abc");
  verify(a, b);
  for (const bad of [[a], [a,a], [a,{...a,plan:b.plan}], [a, {...b,report:{...b.report,config:a.report.config}}], [a, shard("2", ids.slice(22))],
    [shard("1", ["0"]), shard("2", ["1"])], [a, shard("2", ids.slice(22,-1))],
    [a, shard("2", [...all.slice(22,-1), "0"])], // same count, one case replaced by a member of shard 1
    [a, {...b,plan:{...b.plan,members:a.plan.members}}], [a, {...b,plan:{...b.plan,commit:"stale"}}], [a, {...b,plan:{...b.plan,cases:cases.slice(1)}}]]) {
    assert.throws(() => verify(...bad));
  }
  const subset = [shard("1", ["0"]), shard("2", ["1"])];
  for (const part of subset) part.plan.cases = cases.slice(0,2);
  assert.throws(() => verify(...subset));
  assert.throws(() => browserCases(browserReport(ids.slice(1)), files, true));
  b.report.suites[0].specs[0].tests[0].results[0].status = "skipped";
  assert.throws(() => verify(a,b));
});

test("a second changed source cannot hide unresolved inputs or direct filesystem readers", async () => {
  const { relatedUnits } = await import("./run-desktop-tests.mjs");
  const lookup = file => Promise.resolve(file.endsWith(".css") || file.endsWith("unknown.ts") ? [] :
    file.endsWith("planExecutor.ts") ? ["src/tests/agentRuntimePlanExecutor.test.ts"] : ["src/tests/AppShell.test.tsx"]);
  const mixed = await relatedUnits(["src/app/styles/app.css","src/tests/AppShell.test.tsx","src/app/features/agent-runtime/planExecutor.ts"], lookup);
  for (const file of ["AppShell.test.tsx","layoutStyleContract.test.ts","generativeUiBoundary.test.ts","agentRuntimePlanExecutor.test.ts"]) assert.ok(mixed.includes("src/tests/" + file));
  for (const other of ["src/unknown.ts","src/unknown.css"]) {
    assert.deepEqual(await relatedUnits(["src/tests/AppShell.test.tsx",other], lookup), []);
  }
});

test("browser helpers reach their consumers both directly and through HTML or CSS", () => {
  for (const [file, names] of [
    ["openBoardWorkspace.ts", ["objectWorkbenchInteractions","resourceContextDrop","canvasNotesHierarchy"]],
    ["literatureServicesFixture.ts", ["literatureServices"]],
    ["pdfLifecycleFixture.tsx", ["pdfLifecycleBudget"]],
    ["fixtures/slidesRenderingFixture.css", ["slidesRendering"]]
  ]) {
    const scope = selectChecks(["products/liteasy/apps/desktop/src/tests/browser/" + file]).desktop;
    const selected = browserFiles(scope);
    for (const name of names) assert.ok(selected.includes("src/tests/browser/" + name + ".browser.spec.ts"), name);
  }
});

test("the assistant controller includes its filesystem boundary test even alongside a test edit", async () => {
  const { relatedUnits } = await import("./run-desktop-tests.mjs");
  const file = "src/app/controllers/assistant/AssistantSessionController.tsx";
  const ordinary = "src/tests/AppShell.test.tsx";
  for (const inputs of [[file], [file, ordinary]]) {
    const selected = await relatedUnits(inputs, async () => [ordinary]);
    assert.ok(selected.includes("src/tests/generativeUiBoundary.test.ts"));
    assert.ok(selected.includes(ordinary));
  }
});

test("browser selection follows multiple shared fixture imports outside the browser directory", () => {
  const plan = selectChecks(["products/liteasy/apps/desktop/src/tests/fixtures/thinReadingFixtures.ts"]);
  const selected = browserFiles(plan.desktop);
  for (const name of ["thinReading", "thinReadingVisualizationOrchestration"]) {
    assert.ok(selected.includes("src/tests/browser/" + name + ".browser.spec.ts"), name);
  }
});

test("compaction at 16000 characters preserves changed specs and indirect browser consumers", () => {
  const root = "products/liteasy/apps/desktop/";
  const fixture = "src/tests/fixtures/generatedMindmapBrowserFixture.tsx";
  const spec = "src/tests/browser/new.browser.spec.ts";
  const inputs = [fixture, spec, "src/app/features/example.ts"];
  const padding = 16000 - JSON.stringify(inputs).length;
  for (const all of [false, true]) {
    for (const n of [padding - 1, padding, padding + 1]) {
      const paths = inputs.map(file => root + file.replace("example", "example" + "x".repeat(n)));
      const { desktop } = selectChecks(paths, { all });
      assert.equal(desktop.related.length, n > padding ? 2 : 3);
      const files = browserFiles(desktop, () => true);
      for (const expected of [spec, "src/tests/browser/generatedMindmap.browser.spec.ts",
        "src/tests/browser/generatedMindmapVisual.browser.spec.ts"]) assert.ok(files.includes(expected), expected);
    }
  }
});

test("shard recovery only advertises a plan after a successful upload of its own revision", async () => {
  const { shardGuidance } = await import("./run-desktop-tests.mjs");
  const commit = "a".repeat(40);
  for (const type of ["unit", "browser"]) for (const index of ["0", "1", "2"]) {
    const plan = { type, index, commit, scope: {}, conditions: {}, skipped: [], files: [], cases: ["case"], members: ["case"] };
    const guide = (outcome, evidence) => shardGuidance(type, index, outcome, evidence, commit);
    for (const outcome of ["skipped", "failure", "cancelled"]) assert.doesNotMatch(guide(outcome, plan), /--plan/);
    for (const invalid of [null, {}, { ...plan, scope: null }, { ...plan, files: null }, { ...plan, members: [] }, { ...plan, index: "3" }, { ...plan, commit: "b".repeat(40) }]) {
      assert.doesNotMatch(guide("success", invalid), /--plan/);
    }
    const command = "run-desktop-tests.mjs " + type + " " + index + " --plan tmp/ci/" + type + "-plan-" + index + ".json";
    assert.ok(guide("success", plan).includes(command), command);
  }
});

test("shared data reaches browser specs through direct, helper and computed paths", () => {
  for (const [path, names] of [
    ["unified-content/mixed-content.md", ["unifiedContent"]],
    ["document-export/mixed-research.md", ["artifactExport"]],
    ["document-export/orientation.jpg", ["artifactExport"]],
    ["literature/larimar-pmlr.bib", ["literatureServices", "libraryWorkspace"]],
    ["context-preview/valid.jpg", ["contextCatalog", "contextPreview"]]
  ]) {
    const input = "development/test-data/" + path;
    for (const files of [[input], [input, "products/liteasy/apps/desktop/src/" + "x".repeat(16000)]]) {
      const selected = browserFiles(selectChecks(files).desktop);
      for (const name of names) assert.ok(selected.includes("src/tests/browser/" + name + ".browser.spec.ts"), name);
    }
  }
});

test("unit-only fixtures keep their unit selection without adding unrelated browser specs", () => {
  const manifest = browserFiles({ browser: "all", related: [] });
  for (const name of ["thinReadingGoldFixtures", "mockFocusLayout"]) {
    const file = "src/tests/fixtures/" + name + ".ts";
    const scope = selectChecks(["products/liteasy/apps/desktop/" + file]).desktop;
    assert.ok(scope.related.includes(file) && !scope.browserOnly);
    assert.deepEqual(browserFiles(scope), manifest);
  }
  const unknown = selectChecks(["products/liteasy/apps/desktop/src/tests/fixtures/unknown.ts"]).desktop;
  assert.ok(browserFiles(unknown).length > manifest.length);
});

test("a backup path cannot satisfy a required test or inherit an opt-in exemption", () => {
  const file = "src/tests/researchAblationLabels.test.ts";
  const report = { success: true, numPassedTests: 1, numFailedTests: 0, testResults: [
    { name: desktop + "backup/" + file, assertionResults: [{ status: "passed" }] }
  ] };
  assert.throws(() => checkReport("unit", report, [file]), /Missing/);
  report.testResults[0].assertionResults.push({
    status: "skipped", fullName: "scores only completed independent annotations bound to their original run"
  });
  assert.throws(() => checkReport("unit", report, [], {}), /did not pass/);
});

test("shard replay checks actual case identities, including failed cases", async () => {
  const { replayMembers } = await import("./run-desktop-tests.mjs");
  const failed = browserReport(["failed"]);
  failed.suites[0].specs[0].ok = false;
  failed.suites[0].specs[0].tests[0].results[0].status = "failed";
  const unit = name => ({ testResults: [
    { name: desktop + name, assertionResults: [{ fullName: "same title", status: "failed" }] }
  ] });
  for (const [type, original, other] of [
    ["browser", failed, browserReport(["different"])],
    ["unit", unit("src/tests/a.test.ts"), unit("src/tests/b.test.ts")]
  ]) {
    const members = replayMembers(type, original);
    assert.equal(members.length, 1);
    assert.deepEqual(replayMembers(type, original, { members }), members);
    for (const plan of [{}, { members: [] }, { members }]) {
      assert.throws(() => replayMembers(type, other, plan), /mismatch|members/);
    }
  }
});

test("a file that failed before registering its first assertion cannot disappear on replay", async () => {
  const { replayMembers } = await import("./run-desktop-tests.mjs");
  const passed = { name: desktop + "src/tests/pass.test.ts", assertionResults: [{ fullName: "test" }] };
  const failed = { name: desktop + "src/tests/config.test.ts", status: "failed", assertionResults: [] };
  const members = replayMembers("unit", { testResults: [passed, failed] });
  assert.throws(() => replayMembers("unit", { testResults: [passed] }, { members }), /mismatch/);
});

test("single mobile and desktop Playwright reports require every discovered test to pass once", async () => {
  const { browserCases } = await import("./browser-report.mjs");
  const report = browserReport(["reading", "annotations"]);
  assert.equal(browserCases(report).length, 2);
  for (const count of [1, 2]) {
    const skipped = structuredClone(report);
    skipped.stats = { expected: 2 - count, skipped: count };
    for (const suite of skipped.suites.slice(0, count)) {
      const test = suite.specs[0].tests[0];
      test.status = test.expectedStatus = test.results[0].status = "skipped";
    }
    assert.throws(() => browserCases(skipped), /did not pass/);
  }
});

test("top-level picker fixtures select their real HTML consumers, alone and alongside other tests", () => {
  for (const [fixture, consumer] of [["contextPickerScaleFixture", "contextPickerScale"], ["contextPickerFixture", "contextPicker"], ["contextPickerSourceFixture", "contextPickerV3"]]) {
    const input = "products/liteasy/apps/desktop/src/tests/" + fixture + ".ts";
    for (const extra of [[], ["products/liteasy/apps/desktop/src/tests/browser/pdfReadingStatus.browser.spec.ts"]]) {
      const { desktop: scope } = selectChecks([input, ...extra]);
      assert.ok(scope.ui && !scope.browserOnly, fixture);
      assert.deepEqual(browserFiles(scope).sort(), [
        "src/tests/browser/" + consumer + ".browser.spec.ts", ...extra.map(path => path.slice(path.indexOf("src/")))
      ].sort());
    }
  }
});

test("a screenshot selects its owner without unrelated fixtures, shared PDF selects all its readers", () => {
  const root = "products/liteasy/apps/desktop/";
  const owner = "src/tests/browser/thinReading.browser.spec.ts";
  const image = root + owner + "-snapshots/thin-reading-desktop-linux.png";
  const photo = selectChecks([image]).desktop;
  assert.ok(photo.ui && photo.browserOnly && !photo.twoShards);
  assert.deepEqual(browserFiles(photo), [owner]);
  assert.deepEqual(browserFiles(selectChecks([image, root + owner]).desktop), [owner]);
  const pdf = "development/test-data/pdf-selection/glyph-boundaries.pdf";
  const { desktop: selected, jobs } = selectChecks([pdf]);
  const readers = browserFiles(selected);
  assert.deepEqual(Object.keys(jobs), ["frontend"]);
  assert.ok(selected.ui && selected.browserOnly);
  assert.ok(readers.includes("src/tests/browser/pdfReadingStatus.browser.spec.ts"));
  assert.ok(readers.includes("src/tests/browser/libraryWorkspace.browser.spec.ts"));
  assert.ok(readers.every(file => readFileSync(desktop + file, "utf8").includes(pdf)));
  assert.deepEqual(new Set(browserFiles(selectChecks([pdf, image]).desktop)), new Set([owner, ...readers]));
  assert.equal(selectChecks([pdf, root + "src/tests/AppShell.test.tsx"]).desktop.browserOnly, false);
});

test("the PDF sample and its shared fixture both exercise the library and paper workflows", () => {
  for (const input of ["development/test-data/pdf-selection/glyph-boundaries.pdf",
    "products/liteasy/apps/desktop/src/tests/fixtures/pdfHighlightBrowserFixture.tsx"]) {
    const scope = selectChecks([input]).desktop;
    assert.ok(scope.ui && scope.twoShards);
    const files = browserFiles(scope);
    for (const name of ["bibliographicMetadata", "paperProjectContext", "paperReading", "pdfReadingStatus"]) {
      assert.ok(files.includes("src/tests/browser/" + name + ".browser.spec.ts"), input + " → " + name);
    }
  }
});

test("Vite asset imports and public fixture routes reach consumers outside the daily manifest", () => {
  const root = "products/liteasy/apps/desktop/";
  const extra = "src/tests/browser/artifactExport.browser.spec.ts";
  for (const [file, spec] of [
    ["src/tests/assets/papers/bert-pretraining-arxiv.pdf", "thinReading"],
    ["src/tests/assets/papers/liteasy-ocr-scanned-fixture.pdf", "thinReading"],
    ["public/manual-preview/das24a.pdf", "pdfReadingStatus"],
    ["public/manual-preview/das24a.pdf", "literatureServices"],
  ]) {
    for (const other of [[], [root + extra], [root + "src/tests/AppShell.test.tsx"]]) {
      const scope = selectChecks([root + file, ...other]).desktop;
      assert.ok(scope.ui && !scope.browserOnly);
      const files = browserFiles(scope);
      assert.ok(files.includes("src/tests/browser/" + spec + ".browser.spec.ts"));
      if (other.includes(root + extra)) assert.ok(files.includes(extra));
    }
  }
});

test("large shared fixture batches fit both Actions environments without dropping browser consumers", () => {
  const pdf = "development/test-data/pdf-selection/glyph-boundaries.pdf";
  const readers = browserFiles(selectChecks([pdf]).desktop);
  for (const [count, stem] of [[1600, "machine-readable-paper-passage-block-"], [500, "共享文献样本".repeat(4)]]) {
    const inputs = Array.from({ length: count }, (_, i) =>
      "development/test-data/literature/" + stem + String(i).padStart(4, "0") + ".json");
    const plan = selectChecks([...inputs, pdf]);
    plan.candidate = "a".repeat(40);
    plan.desktop.base = "b".repeat(40);
    assert.ok(plan.desktop.allUnits && plan.desktop.allSpecs && plan.desktop.twoShards);
    const files = browserFiles(plan.desktop);
    for (const file of readers) assert.ok(files.includes(file), file);
    const needs = { policy: { result: "success", outputs: { plan: JSON.stringify(plan) } } };
    const env = { DESKTOP_SCOPE: JSON.stringify(plan.desktop, null, 2), CI_RESULTS: JSON.stringify(needs, null, 2) };
    for (const value of Object.values(env)) assert.ok(Buffer.byteLength(value) < 128 * 1024);
    execFileSync(process.execPath, ["-e", "JSON.parse(process.env.DESKTOP_SCOPE); JSON.parse(process.env.CI_RESULTS)"],
      { env: { ...process.env, ...env } });
  }
});

test("replay refuses changed optional decisions before discovery and records no URLs, paths or keys", async () => {
  const { unitConditions, requireReplayConditions } = await import("./run-desktop-tests.mjs");
  const offline = unitConditions({});
  assert.doesNotThrow(() => requireReplayConditions({ conditions: offline }, {}));
  const inputs = [
    { LITEASY_RESEARCH_LIVE_ENV: "/secret-file" },
    { LITEASY_THIN_READING_LIVE_EVAL_ENDPOINT: "https://secret.example" },
    { LITEASY_RESEARCH_ABLATION_LABELS: "/secret-file" },
    { LITEASY_QUICKASK_LIVE_CONFIG: "/secret-file", LITEASY_QUICKASK_LIVE_ALLOW_PAID: "explicitly-authorized" }
  ];
  for (const env of inputs) {
    const conditions = unitConditions(env);
    assert.doesNotMatch(JSON.stringify(conditions), /secret/);
    assert.doesNotThrow(() => requireReplayConditions({ conditions }, env));
    const guidance = /conditions.*before test discovery.*node development\/scripts\/agent-check\.mjs ci --run/;
    assert.throws(() => requireReplayConditions({ conditions: offline }, env), guidance);
    assert.throws(() => requireReplayConditions({ conditions }, {}), guidance);
  }
  assert.throws(() => requireReplayConditions({}, {}), /conditions/);
  const env = { ...inputs[1], LITEASY_THIN_READING_LIVE_EVAL_CASE: "bert" };
  assert.throws(() => requireReplayConditions({ conditions:unitConditions(env) }, inputs[1]), /conditions/);
});

test("replay distinguishes an actual skip from a pass in the same named unit case", async () => {
  const { replayMembers } = await import("./run-desktop-tests.mjs");
  const unit = status => ({ testResults: [{ name:desktop+"src/tests/one.test.ts", assertionResults:[{fullName:"one",status}] }] });
  const members = replayMembers("unit",unit("passed"));
  assert.throws(() => replayMembers("unit", unit("skipped"), {members, skipped:[]}), /mismatch/);
});

// The workflow self-tests run before npm ci. Exercise the real runners with
// small local executables that report deterministic case identities.
function runnerFixture(t) {
  const parent = fileURLToPath(new URL("../../tmp/ci/", import.meta.url));
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "runner-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL(".", import.meta.url), join(root, ".github/scripts"), { recursive: true });
  cpSync(join(desktop, "scripts"), join(root, "products/liteasy/apps/desktop/scripts"), { recursive: true });
  return root;
}

test("desktop and mobile Playwright checks forbid snapshot writes during execution", t => {
  const root = runnerFixture(t);
  const app = join(root, "products/liteasy/apps/desktop");
  const cli = join(root, "node_modules/playwright");
  mkdirSync(cli, { recursive: true });
  mkdirSync(join(root, "products/liteasy/apps/mobile"), { recursive: true });
  mkdirSync(join(app, "src/tests/browser"), { recursive: true });
  const file = "src/tests/browser/sample.browser.spec.ts";
  writeFileSync(join(app, file), "");
  writeFileSync(join(app, "package.json"), JSON.stringify({ scripts: { "ci:ui-browser": "playwright test " + file } }));
  writeFileSync(join(cli, "package.json"), JSON.stringify({ bin: { playwright: "test.mjs" } }));
  writeFileSync(join(cli, "test.mjs"), `
    import { writeFileSync } from "node:fs";
    const report = JSON.stringify(${JSON.stringify(browserReport(["sample.browser"]))});
    if (process.argv.includes("--list")) console.log(report);
    else {
      writeFileSync("execution.json", JSON.stringify(process.argv.slice(2)));
      writeFileSync(process.env.PLAYWRIGHT_JSON_OUTPUT_FILE, report);
    }
  `);
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, SystemRoot: process.env.SystemRoot,
    DESKTOP_SCOPE: JSON.stringify({ browser: "all", related: [] }) };
  for (const [product, args] of [["desktop", ["run-desktop-tests.mjs", "browser", "0"]], ["mobile", ["run-client-tests.mjs", "mobile-browser"]]]) {
    execFileSync(process.execPath, [".github/scripts/" + args[0], ...args.slice(1)], { cwd: root, env });
    const flags = JSON.parse(readFileSync(join(root, "products/liteasy/apps", product, "execution.json")));
    assert.deepEqual(flags.filter(flag => flag.startsWith("--update-snapshots")), ["--update-snapshots=none"], product);
  }
});

test("local CLI keeps normal, replayed and failed reports paired with their own plans", t => {
  const root = runnerFixture(t);
  const app = join(root, "products/liteasy/apps/desktop");
  const vitest = join(app, "node_modules/vitest");
  const results = join(root, "results");
  mkdirSync(vitest, { recursive: true });
  writeFileSync(join(vitest, "package.json"), JSON.stringify({ bin: { vitest: "test.mjs" } }));
  writeFileSync(join(vitest, "test.mjs"), `
    import { appendFileSync, writeFileSync } from "node:fs";
    const name = "src/tests/sample.test.ts";
    if (process.argv[2] === "list") {
      appendFileSync("discovery", "1");
      console.log(JSON.stringify([{ file: name }]));
    } else {
      const cases = Array.from({ length: Number(process.env.COUNT) }, (_, i) => [name, String(i)]);
      const assertionResults = cases.map(([, fullName]) => ({ fullName, status: "passed" }));
      writeFileSync(process.env.LITEASY_CI_COLLECTION, JSON.stringify(cases));
      const report = { success: true, numFailedTests: 0, numPassedTests: cases.length, testResults: [{ name, assertionResults }] };
      writeFileSync(process.argv.find(arg => arg.startsWith("--outputFile.json=")).slice("--outputFile.json=".length), JSON.stringify(report));
    }
  `);
  const runs = new Map();
  function run(count, plan, error, extra = {}) {
    const args = [".github/scripts/run-desktop-tests.mjs", "unit", "0", ...(plan ? ["--plan", plan] : [])];
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, SystemRoot: process.env.SystemRoot,
      DESKTOP_SCOPE: JSON.stringify({ allUnits: true }), LITEASY_CI_RESULTS_DIR: results, COUNT: String(count), ...extra };
    const child = spawnSync(process.execPath, args, { cwd: root, env, encoding: "utf8" });
    assert.equal(child.status, error ? 1 : 0, child.stderr);
    if (error) assert.match(child.stderr, error);
    const added = readdirSync(results).filter(dir => !runs.has(dir));
    assert.equal(added.length, count ? 1 : 0);
    if (count) {
      runs.set(added[0], count);
      return join(results, added[0], "unit-plan-0.json");
    }
  }
  const first = run(2);
  run(3);
  run(2, first);
  run(3, first, /Test selection mismatch/);
  const enabled = { LITEASY_RESEARCH_LIVE_ENV: "marker-only" };
  run(0, first, /before test discovery/, enabled);
  const live = run(2, undefined, undefined, enabled);
  run(0, live, /before test discovery/);
  assert.equal(readFileSync(join(app, "discovery"), "utf8").length, runs.size);
  for (const [dir, count] of runs) {
    const load = file => JSON.parse(readFileSync(join(results, dir, file), "utf8"));
    const report = load("unit-affected.json");
    assert.equal(report.numPassedTests, count);
    assert.deepEqual(load("unit-plan-0.json").members, replayMembers("unit", report));
  }
});

test("large multibyte plans stay below the environment limit without dropping non-daily browser specs", () => {
  const { desktop: scope } = selectChecks(Array.from({ length: 850 }, (_, i) =>
    "products/liteasy/apps/desktop/src/tests/browser/" + "夹具".repeat(20) + i + ".browser.spec.ts"));
  assert.ok(Buffer.byteLength(JSON.stringify(scope)) < 50000);
  assert.ok(scope.twoShards && scope.allUnits);
  assert.ok(browserFiles(scope).includes("src/tests/browser/pdfReadingStatus.browser.spec.ts"));
});

test("unit shard coverage requires both reports, disjoint files and the collected case multiset", async () => {
  const { verifyUnitShards, replayMembers, unitConditions } = await import("./run-desktop-tests.mjs");
  const files = ["src/tests/a.test.ts", "src/tests/b.test.ts"];
  const shard = (index, name) => {
    const report = { success:true, numFailedTests:0, numPassedTests:1, testResults:[
      { name, assertionResults:[{ title:"required", ancestorTitles:[], fullName:"required", status:"passed" }] }
    ] };
    const members = replayMembers("unit", report);
    return { plan:{ index, type:"unit", commit:"abc", discovered:files, conditions:unitConditions({}), skipped:[], members, cases:members }, report };
  };
  const a = shard("1", files[0]), b = shard("2", files[1]);
  const verify = (...parts) => verifyUnitShards(parts, "abc");
  verify(a,b);
  for (const bad of [[a], [a,shard("2",files[0])], [a,shard("2","extra")],
    [a,{...b,plan:{ ...b.plan, commit:"other" }}], [a,{...b,plan:{ ...b.plan, cases:["different"] }}],
    [a,{...b,plan:{ ...b.plan, discovered:files.slice(1) }}], [a,{...b,report:a.report}]]) assert.throws(() => verify(...bad));
  b.report.testResults[0].assertionResults[0].status = "skipped";
  assert.throws(() => verify(a,b));
});

test("retry keeps both attempts, selects the latest available sibling and rejects foreign evidence", async () => {
  const { latestArtifact } = await import("./run-desktop-tests.mjs");
  const names = ["desktop-ui-browser-1-66-1","desktop-ui-browser-1-66-2","desktop-ui-browser-2-66-1","desktop-ui-browser-2-77-2"];
  const choose = (n, attempt) => latestArtifact(names, "desktop-ui-browser", n, "66", attempt);
  assert.equal(choose("1","2"), names[1]);
  assert.equal(choose("2","2"), names[2]);
  assert.throws(() => choose("1","1"));
  assert.throws(() => choose("3","2"));
});

test("unit evidence without the recorded optional skip set cannot be replayed as a complete shard", async () => {
  const { verifyUnitShards, unitConditions, replayMembers, shardGuidance } = await import("./run-desktop-tests.mjs");
  const files = ["a", "b"];
  const parts = files.map((name, i) => {
    const report = { success:true,numFailedTests:0,numPassedTests:1,testResults:[{ name, assertionResults:[{ fullName:"case", status:"passed" }] }] };
    const members = replayMembers("unit", report);
    return { report, plan:{ scope:{}, files:[], index:String(i+1), type:"unit", commit:"rev", conditions:unitConditions({}), discovered:files, members, cases:members } };
  });
  assert.doesNotMatch(shardGuidance("unit","1","success",parts[0].plan,"rev"), /--plan/);
  assert.throws(() => verifyUnitShards(parts, "rev"), /skip/);
});

test("a single successful retry without its first result is still not a browser first pass", () => {
  const report = browserReport(["reading"]);
  report.suites[0].specs[0].tests[0].results[0].retry = 1;
  assert.throws(() => checkReport("browser", report), /did not pass/);
});
