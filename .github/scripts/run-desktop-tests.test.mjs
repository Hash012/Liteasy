import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { browserFiles, checkReport, desktopScope } from "./run-desktop-tests.mjs";
import { selectChecks } from "./ci-scope.mjs";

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
  const report = { stats: { expected:1 }, suites:[{ file:"a.spec.ts" }] };
  checkReport("browser", report, ["tests/a.spec.ts"]);
  assert.throws(() => checkReport("browser", report, ["tests/b.spec.ts"]));
  for (const stats of [undefined, {expected:0}, {expected:1,skipped:1}, {expected:1,flaky:1}, {expected:1,unexpected:1}]) {
    assert.throws(() => checkReport("browser", {...report,stats}));
  }
});

test("a successful unit command is insufficient if a required file never passed", () => {
  const report = {success:true,numPassedTests:1,testResults:[{name:"/src/a",assertionResults:[{status:"passed"}]}]};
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
  const report = {success:true,numPassedTests:1,testResults:[
    { name:"/" + manual, assertionResults:[{status:"skipped"}] },
    { name:"/" + normal, assertionResults:[{status:"passed"}] },
  ]};
  assert.doesNotThrow(() => checkReport("unit", report, [manual, normal]));
  assert.throws(() => checkReport("unit", {...report, numPassedTests:0}, [manual]));
  assert.throws(() => checkReport("unit", {...report, testResults:report.testResults.slice(1)}, [manual,normal]));
  report.testResults[1].assertionResults[0].status = "skipped";
  assert.throws(() => checkReport("unit", report, [normal]));
  assert.throws(() => checkReport("unit", report));
});
