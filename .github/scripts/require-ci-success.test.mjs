import assert from "node:assert/strict";
import { test } from "node:test";
import { requireCiSuccess } from "./require-ci-success.mjs";
import { selectChecks } from "./ci-scope.mjs";

function results(plan) {
  const run = {
    policy: { result: "success", outputs: { plan: JSON.stringify(plan) } },
    ...Object.fromEntries(Object.keys(plan.jobs).map(name => [name, { result: "success" }])),
  };
  if (run.frontend) run.frontend.outputs = {
    contracts: "success", unit: plan.desktop.browserOnly ? "skipped" : "success", browser: plan.desktop.ui ? "success" : "skipped",
  };
  return run;
}

for (const plan of [selectChecks([], { all:true }), selectChecks(["products/intuecho/apps/web/src/index.tsx"]), selectChecks(["README.md"])]) {
  const passed = results(plan);
  test("accept only a complete plan for " + Object.keys(passed).join(", "), () => {
    assert.doesNotThrow(() => requireCiSuccess(passed));
    for (const job of Object.keys(passed)) {
      for (const result of ["failure", "cancelled", "skipped", "timed_out", ""]) {
        assert.throws(() => requireCiSuccess({ ...passed, [job]: { result } }), undefined, job + " " + result);
      }
      const incomplete = { ...passed };
      delete incomplete[job];
      assert.throws(() => requireCiSuccess(incomplete));
    }
  });
}

test("missing plan and unexpected jobs cannot masquerade as documentation success", () => {
  for (const value of [undefined, {}, {policy:{result:"success"}}, results({ jobs: {} }), results({jobs:{unknown:"unknown"},desktop:{}})]) {
    assert.throws(() => requireCiSuccess(value));
  }
  const doc = results(selectChecks(["README.md"]));
  assert.doesNotThrow(() => requireCiSuccess({ ...doc, windows: { result: "skipped" } }));
  assert.throws(() => requireCiSuccess({ ...doc, windows: { result: "failure" } }));
  assert.throws(() => requireCiSuccess({ ...doc, windows: { result: "success" } }));
});

test("a green reusable workflow cannot hide a missing desktop test or browser layer", () => {
  const ui = results(selectChecks(["products/liteasy/apps/desktop/src/app/layout/AppShell.tsx"]));
  assert.doesNotThrow(() => requireCiSuccess(ui));
  for (const layer of ["contracts", "unit", "browser"]) {
    for (const value of ["skipped", undefined, "cancelled", "failure"]) {
      ui.frontend.outputs[layer] = value;
      assert.throws(() => requireCiSuccess(ui), new RegExp("frontend/" + layer));
    }
    ui.frontend.outputs[layer] = "success";
  }
  for (const input of ["src/tests/browser/quickAsk.browser.spec.ts", "src/app/features/search/sort.ts"]) {
    assert.doesNotThrow(() => requireCiSuccess(results(selectChecks(["products/liteasy/apps/desktop/" + input]))));
  }
});

test("failure guidance follows the selected module and never prints untrusted filenames", () => {
  for (const [file, name, command] of [
    ["deployment/staging/templates.test.mjs", "tools", "node --test deployment/local/"],
    ["products/liteasy/services/review-mcp/src/reviewServer.test.mjs", "tools", "npm test --prefix products/liteasy/services/review-mcp"],
    ["products/liteasy/apps/admin/src/theme.css", "account", "run-account-boundary-suite.mjs admin"],
    ["products/liteasy/services/api/src/config.mjs", "account", "account-postgres-cases.mjs"],
    ["products/liteasy/apps/desktop/src/app/features/search/$(unsafe).ts", "frontend", "run-desktop-tests.mjs unit 0"],
  ]) {
    const report = results(selectChecks([file]));
    report[name] = { result: "failure" };
    const lines = [];
    assert.throws(() => requireCiSuccess(report, line => lines.push(line)));
    assert.ok(lines.some(line => line.includes(command)), command);
    assert.doesNotMatch(lines.join("\n"), /unsafe/);
  }
});
