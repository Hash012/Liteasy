import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { browserFiles, checkReport, desktopScope } from "./run-desktop-tests.mjs";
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
    const plan = { type, index, commit, scope: {}, files: [], cases: ["case"], members: ["case"] };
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
