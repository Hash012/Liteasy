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
    ["products/liteasy/apps/desktop/src-tauri/tauri.conf.json", "windows", "node .github/scripts/run-client-tests.mjs windows"],
    ["products/liteasy/apps/mobile/src/app/features/pdf/pdfEngine.ts", "mobile", "node .github/scripts/run-client-tests.mjs mobile && node .github/scripts/run-client-tests.mjs mobile-browser"],
    ["development/test-data/thin-reading-multimodal/static-science-conformance.v1.json", "tools", "staticScienceVisualizationCompilers.test.mjs"],
    ["development/test-data/thin-reading-multimodal/process-raster-conformance.v1.json", "tools", "visualizationProviderProposal.test.mjs"],
    ["deployment/staging/templates.test.mjs", "tools", "node --test deployment/local/"],
    ["products/liteasy/services/review-mcp/src/reviewServer.test.mjs", "tools", "npm test --prefix products/liteasy/services/review-mcp"],
    ["products/liteasy/apps/admin/src/theme.css", "account", "run-account-boundary-suite.mjs admin"],
    ["products/liteasy/services/api/src/config.mjs", "account", "account-postgres-cases.mjs"],
    ["products/liteasy/apps/desktop/src/app/features/search/$(unsafe).ts", "frontend", "run-desktop-tests.mjs unit 0"],
  ]) {
    const report = results(selectChecks([file]));
    report[name].result = "failure";
    if (name === "frontend") report.frontend.outputs.unit = "failure";
    const lines = [];
    assert.throws(() => requireCiSuccess(report, line => lines.push(line)));
    assert.ok(lines.some(line => line.includes(command)), command);
    assert.doesNotMatch(lines.join("\n"), /unsafe/);
  }
});

test("upstream failures only advertise contracts, never downstream reports", () => {
  for (const contracts of ["skipped", "failure", undefined]) {
    const report = results(selectChecks([], { all: true }));
    report.frontend = { result: "failure", outputs: { contracts, unit: "skipped", browser: "skipped" } };
    const lines = [];
    assert.throws(() => requireCiSuccess(report, line => lines.push(line)), /contracts/);
    assert.match(lines.join("\n"), /npm run ci:contracts/);
    assert.doesNotMatch(lines.join("\n"), /--plan|run-desktop-tests|frontend\/(unit|browser)/);
  }
});

test("the aggregate does not guess which failed shard uploaded a plan", () => {
  const report = results(selectChecks([], { all: true }));
  report.frontend = { result: "failure", outputs: { contracts: "success", unit: "failure", browser: "skipped" } };
  const lines = [];
  assert.throws(() => requireCiSuccess(report, line => lines.push(line)), /unit/);
  assert.match(lines.join("\n"), /分片/);
  assert.doesNotMatch(lines.join("\n"), /--plan|npm run ci:contracts/);
});

test("unrecoverable history cannot establish a trusted push baseline", () => {
  assert.throws(() => requireCiSuccess(results({...selectChecks([], {all:true}), incomplete:true})), /baseline/);
});

test("a failure after both shards points to the combined coverage log and both reports", () => {
  const report = results(selectChecks(["products/liteasy/apps/desktop/src/app/layout/AppShell.tsx"]));
  report.frontend = { result: "failure", outputs: { contracts: "success", unit: "success", browser: "failure" } };
  const lines = [];
  assert.throws(() => requireCiSuccess(report, line => lines.push(line)), /browser/);
  const text = lines.join("\n");
  assert.match(text, /Verify combined browser coverage/);
  assert.match(text, /同一提交.*两份/);
  assert.doesNotMatch(text, /--plan|查看失败分片/);
});

test("local API reproduction installs dependencies once before fixture tests when required", () => {
  const shared = "development/test-data/thin-reading-multimodal/";
  const install = "npm ci --prefix products/liteasy/services/api --no-audit --no-fund";
  const command = paths => {
    const report = results(selectChecks(paths));
    report.tools.result = "failure";
    const lines = [];
    assert.throws(() => requireCiSuccess(report, line => lines.push(line)), /tools/);
    return lines.join("\n");
  };
  const paths = ["interactive-math", "static-science", "process-raster"].map(name => shared + name + "-conformance.v1.json");
  for (const files of [...paths.map(path => [path]), paths, ["deployment/staging/templates.test.mjs"]]) {
    const text = command(files);
    assert.equal(text.split(install).length, 2);
    assert.ok(text.indexOf(install) < text.indexOf("node --test"));
  }
  assert.ok(!command(["development/test-data/literature-identity/conformance.json"]).includes(install));
});

test("setup failures point to the job log even when no validation summary was written", () => {
  for (const file of ["src/tests/browser/quickAsk.browser.spec.ts", "src/app/layout/AppShell.tsx"]) {
    const report = results(selectChecks(["products/liteasy/apps/desktop/" + file]));
    report.frontend.result = "failure";
    for (const outcome of ["skipped", "failure"]) {
      report.frontend.outputs.browser = outcome;
      const lines = [];
      assert.throws(() => requireCiSuccess(report, line => lines.push(line)), /browser/);
      assert.match(lines.join("\n"), /安装.*日志/);
      assert.doesNotMatch(lines.join("\n"), /见失败分片摘要/);
    }
  }
});

test("Review MCP guidance includes installation on a fresh checkout", () => {
  const report = results(selectChecks(["products/liteasy/services/review-mcp/src/reviewServer.test.mjs"]));
  report.tools.result = "failure";
  const lines = [];
  assert.throws(() => requireCiSuccess(report, line => lines.push(line)), /tools/);
  assert.ok(lines.join("\n").includes("npm ci --prefix products/liteasy/services/review-mcp --no-audit --no-fund && npm test --prefix products/liteasy/services/review-mcp"));
});
