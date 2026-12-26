import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { collectPostgresCases, postgresCases, requireDatabaseConfig } from "./account-postgres-cases.mjs";
import { assertAccountGate, requiredAccountSuites } from "./account-boundary-policy.mjs";
import { accountCommands, evidenceSummary, requireClientTests, runCommands, verifyClientReport } from "./run-account-boundary-suite.mjs";

test("Desktop-only publication, account, and organization changes require service regression", () => {
  for (const file of ["features/pdf/pdfAnnotationPublicationClient.ts", "features/account/useAccountSession.ts", "controllers/useOrganizationActions.ts", "features/agent/runtime/assetSourceReferences.ts", "features/models/externalSourcePolicy.ts", "features/local-mcp/localAssetMcp.ts", "features/objects/objectRepository.ts"]) {
    assert.deepEqual(requiredAccountSuites([`products/liteasy/apps/desktop/src/app/${file}`]), { services: true, clients: ["desktop"] });
  }
  assert.deepEqual(requiredAccountSuites(["docs/example.md", "products/liteasy/apps/desktop/src/app/styles/pdf.css"]), { services: false, clients: [] });
});

test("local workspace UI is distinct from account spaces and workspace agents", () => {
  const plan = file => requiredAccountSuites(["products/liteasy/apps/desktop/src/app/" + file]);
  assert.deepEqual(plan("features/notes/WorkspaceTrashDialog.tsx"), { services: false, clients: [] });
  assert.deepEqual(plan("features/workspace/WorkspacePageSwitcher.tsx"), { services: false, clients: [] });
  for (const file of ["controllers/useSpaceOperationsController.ts", "features/spaces/SpaceOperationsPanel.tsx",
    "features/organization/useOrganizationWorkspace.ts", "controllers/agent/runWorkspaceAgent.ts"]) {
    assert.deepEqual(plan(file), { services: true, clients: ["desktop"] });
  }
});

test("authority and shared-contract changes include every client, without installers", () => {
  for (const file of ["products/liteasy/services/api/src/server.mjs", "products/liteasy/packages/shared/contextRef.v1.schema.json", "products/intuecho/packages/contracts/src/index.ts", "platform/identity-service/src/server.mjs", ".github/scripts/account-boundary-policy.mjs"]) {
    assert.deepEqual(requiredAccountSuites([file]), { services: true, clients: ["desktop", "admin", "mobile"] });
  }
  for (const client of ["admin", "mobile"]) assert.deepEqual(requiredAccountSuites([`products/liteasy/apps/${client}/src/App.tsx`]), { services: true, clients: [client] });
});

test("cloud storage, identity, Agent and references select their actual Desktop tests", () => {
  const base = "products/liteasy/apps/desktop";
  const names = ["desktopIdentityClient.test.ts", "cloudLibraryStorageClient.test.ts", "useCloudLibraryTree.test.ts", "workspaceAgentSafety.test.ts", "resourceReferences.test.tsx", "agentApplicationService.test.ts", "durableWorkflows.test.ts"];
  for (const relative of ["features/library/cloudLibraryStorageClient.ts", "controllers/useCloudLibraryTree.ts", "controllers/agent/agentApplicationService.ts"]) {
    assert.deepEqual(requiredAccountSuites([`${base}/src/app/${relative}`]), { services: true, clients: ["desktop"] });
  }
  const command = accountCommands("desktop", names.map((name) => `${base}/src/tests/${name}`)).at(-1);
  for (const name of names) assert.ok(command.args.includes(`src/tests/${name}`), name);
});

test("failed real PG process is a failing suite and stops later commands", () => {
  let count = 0;
  const results = runCommands(accountCommands("services-postgres"), () => ({ status: ++count === 2 ? 1 : 0 }));
  assert.equal(count, 2);
  assert.equal(results.at(-1).status, "fail");
  const policy = { services: true, clients: [] };
  assert.throws(() => assertAccountGate(policy, { policy: { result: "success" }, "isolated-services": { result: "failure" }, "client-contracts": { result: "skipped" } }));
  assert.throws(() => assertAccountGate(policy, { policy: { result: "success" }, "isolated-services": { result: "skipped" }, "client-contracts": { result: "skipped" } }));
});

test("portable evidence excludes arbitrary outputs and labels untested native layers", () => {
  const result = evidenceSummary({ suite: "services-postgres", commit: "a".repeat(40), tree: "b".repeat(40), dirtyDiffHash: null,
    environment: { os: "linux", architecture: "x64", node: "22", secret: "DO_NOT_EXPORT" },
    files: [{ path: "fixture.json", sha256: "c".repeat(64), content: "DO_NOT_EXPORT" }],
    results: [{ cwd: ".", command: ["node", "test.mjs"], exitCode: 0, status: "pass", stdout: "DO_NOT_EXPORT" }] });
  assert.equal(result.testedCommit, "a".repeat(40));
  assert.equal(result.status, "pass");
  assert.ok(result.excluded.every((item) => item.status === "not_run"));
  assert.ok(!JSON.stringify(result).includes("DO_NOT_EXPORT"));
});

test("workflow consumes a single caller plan, runs every selected client and publishes only mandatory same-checkout evidence", () => {
  const workflow = readFileSync(new URL("../workflows/account-cloud-community.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_call:/);
  assert.doesNotMatch(workflow, /^  (?:push|pull_request|workflow_dispatch):/m);
  assert.match(workflow, /client: .*fromJSON\(inputs\.clients\)/);
  assert.match(workflow, /if: inputs\.services/);
  assert.match(workflow, /run: node \.github\/scripts\/account-postgres-cases\.mjs/);
  assert.equal(workflow.match(/if-no-files-found: error/g)?.length, 2);
  assert.match(workflow, /actions\/download-artifact@[a-f0-9]{40}/);
  assert.match(workflow, /merge-multiple: true/);
  assert.match(workflow, /run-account-boundary-suite\.mjs services-postgres/);
  for (const suite of ["services-unit", "services-postgres", "postgres-cases", "${{ matrix.client }}"]) {
    assert.ok(workflow.includes(`test-results/account-boundaries/${suite}.json`));
  }
  assert.doesNotMatch(workflow, /continue-on-error|pull_request_target|path:.*(?:dump|\.log|\.env)/);
  assert.match(workflow, /account-boundary-policy\.mjs --gate/);
});

test("renderer, device control, reading publication and application input changes include their actual consumers", () => {
  const plans = [
    ["apps/desktop/src/app/features/visualization/renderers/functionPlotRenderer.tsx", false, ["admin"]],
    ["apps/desktop/src/app/features/visualization/kernels/functionPlotKernel.ts", false, ["admin"]],
    ["apps/admin/src/VisualizationSamplePreview.tsx", false, ["admin"]],
    ["apps/admin/src/styles.css", false, ["admin"]],
    ["apps/admin/src/auth.ts", true, ["admin"]],
    ["apps/mobile/src/app/features/pdf/PdfReader.tsx", false, ["mobile"]],
    ["apps/desktop/src/app/features/assistant/AssistantDialog.tsx", false, []],
    ["apps/desktop/src/app/features/agent/styles.css", false, []],
    ["apps/desktop/package-lock.json", true, ["desktop", "admin"]],
    ["apps/desktop/.nvmrc", true, ["desktop", "admin", "mobile"]],
    ["packages/device-control/src/service.mjs", true, ["desktop"]],
    ["packages/reading-core/src/annotationPublication.ts", true, ["desktop"]]
  ];
  for (const [file, services, clients] of plans) {
    assert.deepEqual(requiredAccountSuites(["products/liteasy/" + file]), { services, clients }, file);
  }
  assert.deepEqual(requiredAccountSuites(["products/intuecho/apps/web/src/App.tsx"]), { services: false, clients: [] });
  const file = "products/liteasy/apps/desktop/src/tests/deviceExecutor.test.ts";
  assert.ok(accountCommands("desktop", [file]).at(-1).args.includes("src/tests/deviceExecutor.test.ts"));
});

test("a client command cannot pass with empty, skipped-only or failed test results", () => {
  const valid = { success: true, numPassedTests: 1, numFailedTests: 0, testResults: [{ name:"file", assertionResults:[{status:"passed"}] }] };
  assert.equal(requireClientTests(valid), 1);
  for (const invalid of [undefined, {}, { ...valid, numPassedTests: 0, numPendingTests: 4 }, { ...valid, numFailedTests: 1 }, { ...valid, success: false }]) {
    assert.throws(() => requireClientTests(invalid));
  }
});

function successfulCommands(suite) {
  return accountCommands(suite).map(({cwd, executable, args}) => {
    const clientTest = cwd.includes("/apps/") && args[0] === "test";
    const flags = clientTest ? ["--", "--allowOnly=false", "--reporter=default", "--reporter=json", "--outputFile.json=test-results/account-contracts.json"] : [];
    return { cwd, command:[executable === "npm" ? "npm" : "node", ...args, ...flags], status:"pass", exitCode:0, passed:clientTest ? 8 : undefined };
  });
}

test("each selected client and required service suite needs its own successful report for this checkout", () => {
  const plan = { services: true, clients: ["admin", "mobile"] };
  const results = { "isolated-services": { result: "success" }, "client-contracts": { result: "success" } };
  const checkout = { commit: "a".repeat(40), tree: "b".repeat(40) };
  const report = (suite) => ({ status: "pass", suite, testedCommit: checkout.commit, tree: checkout.tree, dirtyDiffHash: null,
    results: suite === "postgres-cases" ? [] : successfulCommands(suite) });
  const reports = Object.fromEntries(["services-unit", "services-postgres", "postgres-cases", "admin", "mobile"].map((k) => [k, report(k)]));
  reports["postgres-cases"].passed = Object.keys(postgresCases);
  assert.doesNotThrow(() => assertAccountGate(plan, results, reports, checkout));
  for (const [suite, {results: steps}] of Object.entries(reports)) {
    if (suite === "postgres-cases") continue;
    for (const bad of [steps.slice(0,1), steps.toReversed(), [...steps,steps[0]], steps.map(step => ({...step,cwd:"." + step.cwd})),
      steps.map(step => ({...step,command:["true"]})), steps.map(() => steps[0])]) {
      assert.throws(() => assertAccountGate(plan, results, {...reports,[suite]:{...reports[suite],results:bad}}, checkout), /report/);
    }
  }
  for (const bad of [[], [{ status: "pass", exitCode: 0, passed: 0 }], [{ status: "fail", exitCode: 1, passed: 8 }]]) {
    assert.throws(() => assertAccountGate(plan, results, { ...reports, admin: { ...reports.admin, results: bad } }, checkout), /report/);
  }
  for (const suite of Object.keys(reports)) {
    for (const bad of [undefined, { status: "fail" }, { testedCommit: "c".repeat(40) }, { tree: "d".repeat(40) }, { dirtyDiffHash: "changed" }, { suite: "other" }]) {
      const wrong = { ...reports, [suite]: bad && { ...reports[suite], ...bad } };
      assert.throws(() => assertAccountGate(plan, results, wrong, checkout), /report/);
    }
  }
  for (const result of ["cancelled", "failure", "skipped", undefined]) {
    assert.throws(() => assertAccountGate(plan, { ...results, "client-contracts": { result } }, reports, checkout), /client-contracts/);
  }
  for (const clients of [[], ["untrusted"], ["admin", "admin"]]) {
    assert.throws(() => assertAccountGate({ services: false, clients }, results, reports, checkout), /plan/);
  }
  reports["postgres-cases"].passed.pop();
  assert.throws(() => assertAccountGate(plan, results, reports, checkout), /PostgreSQL/);
});

test("the seven expected database cases must actually execute, exactly once and in the intended files", async () => {
  const events = Object.values(postgresCases).map(([file, name]) => ({
    type: "test:pass", data: { file: fileURLToPath(new URL("../../products/liteasy/services/api/src/" + file, import.meta.url)), name }
  }));
  assert.equal(events.length, 7);
  const summary = { type: "test:summary", data: { success: true } };
  assert.deepEqual(await collectPostgresCases([...events, summary]), Object.keys(postgresCases));
  for (const bad of [[], events, [events[0], ...events, summary], [...events.slice(1), summary],
    ...[{ skip: true }, { todo: true }, { name: "wrong test" }, { file: "wrong.test.mjs" }].map((data) =>
      [{ type: "test:pass", data: { ...events[0].data, ...data } }, ...events.slice(1), summary])]) {
    await assert.rejects(collectPostgresCases(bad), /PostgreSQL/);
  }
});

test("one downloaded admin report is sufficient only for an admin-only job", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "account-reports-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const rev = (ref) => execFileSync("git", ["rev-parse", ref], { encoding: "utf8" }).trim();
  const file = fileURLToPath(new URL("./account-boundary-policy.mjs", import.meta.url));
  const verify = (clients) => spawnSync(process.execPath, [file, "--gate"], { encoding: "utf8", env: {
    ...process.env, REPORTS: folder, ACCOUNT_SERVICES: "false", ACCOUNT_CLIENTS: JSON.stringify(clients),
    CI_RESULTS: JSON.stringify({ "isolated-services": { result: "skipped" }, "client-contracts": { result: "success" } })
  } });
  writeFileSync(join(folder, "admin.json"), JSON.stringify({
    suite: "admin", status: "pass", testedCommit: rev("HEAD"), tree: rev("HEAD^{tree}"),
    results: successfulCommands("admin")
  }));
  const result = verify(["admin"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(verify(["admin", "mobile"]).stderr, /account report: mobile/);
});

test("required database cases refuse missing connections and remote or non-test databases", () => {
  const env = {
    LITEASY_TEST_DATABASE_URL: "postgresql://liteasy_ci_app:temporary@127.0.0.1:5432/liteasy_ci_test",
    LITEASY_MODEL_TEST_DATABASE_URL: "postgresql://liteasy_ci_model:temporary@127.0.0.1:5432/liteasy_model_test",
    LITEASY_DEVICE_CONTROL_TEST_DATABASE_URL: "postgresql://liteasy_ci_device:temporary@127.0.0.1:5432/liteasy_device_test"
  };
  assert.doesNotThrow(() => requireDatabaseConfig(env));
  for (const [key, value] of Object.entries(env)) {
    for (const bad of [undefined, value.replace("127.0.0.1", "other.invalid"), value.replace("_test", ""), value + "?host=other.invalid", value.replace("liteasy_ci_", "root_")]) {
      assert.throws(() => requireDatabaseConfig({ ...env, [key]: bad }), (e) => e.message.includes(key) && !e.message.includes("temporary"));
    }
  }
});

test("a client report must prove every individual assertion ran", () => {
  const report = {success:true, numPassedTests:1, numFailedTests:0, testResults:[{name:"example",assertionResults:[{status:"passed"}]}]};
  requireClientTests(report);
  report.testResults[0].assertionResults.push({status:"skipped"});
  assert.throws(() => requireClientTests(report));
});

test("client evidence requires each selected host test file and rejects a skipped mobile case", () => {
  const files = ["src/tests/window.test.ts", "src/tests/platform.test.ts"];
  const report = {
    success: true, numPassedTests: 2, numFailedTests: 0,
    testResults: files.map(file => ({ name: "D:\\app\\" + file.replaceAll("/", "\\"), assertionResults: [{ status: "passed" }] }))
  };
  verifyClientReport(report, files, "D:\\app");
  const backup = structuredClone(report);
  backup.testResults[0].name = "D:\\app\\backup\\src\\tests\\window.test.ts";
  assert.throws(() => verifyClientReport(backup, files, "D:\\app"), /Missing src\/tests\/window/);
  assert.throws(() => verifyClientReport(report, [...files, "src/tests/permissions.test.ts"], "D:\\app"), /Missing/);
  report.testResults[1].assertionResults.push({ status: "skipped", fullName: "required" });
  assert.throws(() => verifyClientReport(report, []), /required/);
});
