import { readingOutputs } from "./fixtures/reading.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { requireCiSuccess } from "./require-ci-success.mjs";
import { selectChecks } from "./ci-scope.mjs";

function results(plan) {
  const candidate = plan.candidate ?? "1".repeat(40);
  const run = {
    policy: { result: "success", outputs: { plan: JSON.stringify({ ...plan, candidate }) } },
    ...Object.fromEntries(Object.keys(plan.jobs).map(name => [name, { result: "success" }])),
  };
  if (run.windows) run.windows.outputs = { host:candidate, installer:"" };
  if (run.mobile) run.mobile.outputs = { unit: candidate, browser: plan.browser ? candidate : "skipped" };
  if (run.frontend) run.frontend.outputs = {
    contracts: "success", unit: plan.desktop.browserOnly ? "skipped" : "success", browser: plan.desktop.ui ? "success" : "skipped",
  };
  const job = plan.desktop?.reading?.job;
  if (job) Object.assign(run[job].outputs, readingOutputs(candidate, job));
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

test("UI capture guidance prepares the locked desktop dependencies and browser before running the root test", () => {
  const file = ".agents/skills/adversarial-audit/scripts/workbench-search.mjs";
  const report = results(selectChecks([file]));
  report.tools.result = "failure";
  const lines = [];
  assert.throws(() => requireCiSuccess(report, line => lines.push(line)), /tools/);
  const message = lines.join("\n");
  assert.match(message, /\(cd products\/liteasy\/apps\/desktop && npm ci[^)]* && npx playwright install[^)]* chromium\) && node --test \.agents\/skills\/adversarial-audit\/scripts\/capture-ui\.test\.mjs/);
  assert.ok(message.includes("workbench-search.test.mjs"));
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

test("mobile success must include distinct unit and requested browser evidence from this candidate", () => {
  const candidate = "a".repeat(40);
  for (const name of ["simple.ts","navigation.ts"]) {
    const plan = selectChecks(["products/liteasy/apps/mobile/src/" + name]);
    plan.candidate = candidate;
    const run = results(plan);
    delete run.mobile.outputs;
    assert.throws(() => requireCiSuccess(run), /mobile/);
    run.mobile.outputs = { unit: candidate, browser: plan.browser ? candidate : "skipped" };
    assert.doesNotThrow(() => requireCiSuccess(run));
    for (const key of ["unit","browser"]) {
      for (const bad of [undefined,"", "b".repeat(40), "failure", plan.browser || key === "unit" ? "skipped" : candidate]) {
        const wrong = structuredClone(run);
        wrong.mobile.outputs[key] = bad;
        assert.throws(() => requireCiSuccess(wrong), /mobile/);
      }
    }
  }
});

test("Windows PR requires current host tests and never accepts a package", () => {
  const run = results(selectChecks(["products/liteasy/apps/desktop/src-tauri/src/main.rs"]));
  requireCiSuccess(run);
  for (const outputs of [{}, {host:"a".repeat(40)}, {host:"1".repeat(40), installer:"1".repeat(40)}]) {
    assert.throws(() => requireCiSuccess({...run, windows:{result:"success",outputs}}), /windows/);
  }
});

test("failure diagnostics identify the first failing step in this attempt, separate setup, blocked jobs and cancellation", async () => {
  const { describeFailure } = await import("./require-ci-success.mjs");
  const failed = (id, name, step, time, attempt = 2) => ({
    id, name, run_id:12, run_attempt:attempt, conclusion:"failure", steps:[
      { number:1, name:step, completed_at:"2026-12-26T10:00:0" + time + "Z", conclusion:"failure" }
    ]
  });
  const jobs = [
    failed(3, "CI ready", "Require each selected job", 1), failed(4, "other", "Broken", 0, 1),
    failed(5, "frontend / UI", "Exercise real UI components and Dock", 6),
    failed(6, "windows", "Run actions/checkout@v5", 2),
    { id:7, name:"cancelled", run_id:12, run_attempt:2, conclusion:"cancelled" }
  ];
  const env = { GITHUB_RUN_ID:"12", GITHUB_RUN_ATTEMPT:"2", GITHUB_SERVER_URL:"https://github.com", GITHUB_REPOSITORY:"a/b" };
  const result = describeFailure(jobs, env);
  assert.match(result, /准备.*checkout.*runs\/12\/job\/6/);
  assert.match(result, /取消.*1/);
  assert.doesNotMatch(result, /Broken|Exercise/);
  assert.match(describeFailure(jobs.slice(2,3), env), /验证.*Exercise/);
  assert.doesNotMatch(describeFailure(jobs.slice(0,2), env), /Broken|checkout/);
});

test("CI summary keeps checkout failure, later PDF failure, cancellation and eventual recovery distinct", async () => {
  const { attemptSummary } = await import("./require-ci-success.mjs");
  const env = { GITHUB_RUN_ID:"12", GITHUB_RUN_ATTEMPT:"4", GITHUB_SERVER_URL:"https://github.com", GITHUB_REPOSITORY:"a/b" };
  const entry = (attempt, name, outcome) => ({
    id:10 + attempt, name:"frontend", run_id:12, run_attempt:attempt, conclusion:outcome,
    started_at:"2026-12-26T14:00:00Z", completed_at:"2026-12-26T14:00:12Z",
    steps:[{ name, conclusion:outcome, completed_at:"2026-12-26T14:00:11Z" }]
  });
  const jobs = [entry(1,"Run actions/checkout@v5","failure"),entry(2,"Read and highlight Chinese in the production PDF viewer","failure"),
    entry(3,"Unstarted step","cancelled"),entry(4,"Read and highlight Chinese in the production PDF viewer","success"),
    {...entry(4,"another run","failure"),run_id:42}];
  const lines = attemptSummary(jobs, env, true);
  assert.match(lines[0], /#1.*准备.*checkout/);
  assert.match(lines[1], /#2.*阅读.*PDF/);
  assert.match(lines[2], /#3.*取消/);
  assert.match(lines[3], /#4.*重跑恢复.*12 s/);
  assert.doesNotMatch(lines.join(" "), /another run|Unstarted step/);
  assert.match(attemptSummary([jobs[3]], env, false).at(-1), /未通过/);
  assert.doesNotMatch(attemptSummary([jobs[3]], env, true).at(-1), /重跑恢复/);
});
