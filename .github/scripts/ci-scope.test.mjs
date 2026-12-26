import assert from "node:assert/strict";
import test from "node:test";
import { selectChecks } from "./ci-scope.mjs";

const desktop = "products/liteasy/apps/desktop/";
const pkg = "products/liteasy/packages/";
const scope = (...paths) => selectChecks(paths);
const jobs = (...paths) => Object.keys(scope(...paths).jobs).sort();

test("documentation ends in preflight, runtime Markdown reaches the consumer", () => {
  assert.deepEqual(jobs("README.md", "docs/engineering/desktop-ci.md"), []);
  assert.ok(scope(desktop + "src/app/features/help/manual/guide.md").jobs.frontend);
  assert.ok(scope(pkg + "research-skills/skill/SKILL.md").jobs.frontend);
  assert.ok(scope("development/test-data/reading/test.md").jobs.mobile);
  assert.ok(scope(".agents/skills/liteasy-verify-changes/SKILL.md").jobs.tools);
});

test("desktop logic stays off native runners, local dialogs select real interactions", () => {
  const pure = scope(desktop + "src/app/features/search/sort.ts");
  assert.deepEqual(Object.keys(pure.jobs), ["frontend"]);
  assert.deepEqual(pure.desktop.browser, []);
  const dialog = scope(desktop + "src/app/features/assistant/AssistantComposer.tsx");
  assert.ok(dialog.desktop.browser.includes("assistantViewTruth"));
  assert.equal(dialog.desktop.ui, true);
  assert.ok(!dialog.jobs.windows && !dialog.jobs.mobile);
  assert.equal(scope(desktop + "src/app/layout/AppShell.tsx").desktop.browser, "all");
  assert.equal(scope(desktop + "src/app/styles/controls.css").desktop.browser, "all");
  assert.equal(scope(desktop + "src/app/features/assistant/useFocus.ts").desktop.ui, true);
  assert.ok(scope(desktop + "src/tests/browser/artifactExport.browser.spec.ts").desktop.browser.includes("artifactExport"));
});

test("editing a Vitest file alone cannot schedule Chromium or broaden a focused browser change", () => {
  const componentTest = desktop + "src/tests/AppShell.test.tsx";
  const unit = scope(componentTest);
  assert.deepEqual(Object.keys(unit.jobs), ["frontend"]);
  assert.deepEqual(unit.desktop.related, ["src/tests/AppShell.test.tsx"]);
  assert.equal(unit.desktop.allUnits, false);
  assert.equal(unit.desktop.ui, false);
  const both = scope(componentTest, desktop + "src/tests/browser/pdfSelection.browser.spec.ts");
  assert.deepEqual(both.desktop.browser, ["pdfSelection"]);
  assert.equal(both.desktop.browserOnly, false);
  assert.equal(scope(componentTest, desktop + "src/app/layout/AppShell.tsx").desktop.browser, "all");
  assert.equal(scope(desktop + "src/tests/fixtures/pdfHighlightBrowserFixture.tsx").desktop.browser, "all");
});

test("account, admin and shared packages follow actual consumers", () => {
  const renderer = scope(desktop + "src/app/features/visualization/renderers/functionPlotRenderer.tsx");
  assert.ok(renderer.clients.includes("admin"));
  assert.equal(renderer.services, false);
  const api = scope("products/liteasy/services/api/migrations/031_inbox.sql");
  assert.ok(api.services && api.desktop.account && api.jobs.mobile && api.clients.includes("admin"));
  const devices = scope(pkg + "device-control/src/service.mjs");
  assert.ok(devices.services && devices.desktop.account);
  const forum = scope(pkg + "reading-core/src/annotationPublication.ts");
  assert.ok(forum.services && forum.desktop.account);
  const annotation = scope(pkg + "annotation-sync/src/lib.rs");
  assert.ok(annotation.jobs.mobile && annotation.native && annotation.jobs.windows);
  assert.equal(scope("products/liteasy/apps/mobile/src/app.css").native, false);
  assert.ok(scope("products/liteasy/apps/mobile/src-tauri/src/lib.rs").native);
  assert.ok(scope(desktop + "src-tauri/src/local_library.rs").jobs.windows);
});

test("independent products, CI tooling and combined scopes don't require an installer", () => {
  assert.deepEqual(jobs("products/marketing/release-media.json"), ["site"]);
  assert.ok(scope("products/marketing/index.html").controls);
  assert.ok(scope("products/intuecho/apps/web/src/App.tsx").jobs.forum);
  assert.ok(scope("development/scripts/agent-check.mjs").jobs.tools);
  for (const file of ["run-client-tests.mjs", "browser-report.mjs"]) {
    assert.ok(selectChecks([".github/scripts/" + file]).browser);
  }
  assert.deepEqual(jobs(".github/scripts/browser-report.mjs"), ["frontend", "mobile", "tools"]);
  assert.deepEqual(jobs(".github/scripts/run-client-tests.mjs"), ["mobile", "tools", "windows"]);
  const paths = ["products/marketing/index.html", desktop+"src/app/features/assistant/AssistantPane.tsx"];
  assert.deepEqual(jobs(...paths,...paths), jobs(...paths));
  for (const p of ["unknown-thing", ".github/scripts/ci-scope.mjs", desktop + ".nvmrc"]) {
    const plan = scope(p);
    for (const job of ["windows","frontend","mobile","account","site","tools"]) assert.ok(plan.jobs[job], job);
    assert.equal(plan.desktop.browser, "all");
    assert.doesNotMatch(JSON.stringify(plan), /installer|build-apk/);
  }
  assert.deepEqual(selectChecks([], { all:true }), scope("unknown-thing"));
});

test("small modules only verify their consumers and reuse an existing scanner install", () => {
  assert.deepEqual(jobs("products/marketing/index.html"), ["site"]);
  assert.equal(scope("products/marketing/index.html").controlJob, "site");
  assert.equal(scope("products/marketing/index.html", desktop + "src/app/features/search/sort.ts").controlJob, "frontend");
  assert.equal(scope("products/intuecho/apps/web/src/App.tsx").controlJob, "tools");
  const grouped = scope(desktop + "src/app/features/assistant/AssistantComposer.tsx", desktop + "scripts/ui-control-decisions.json");
  assert.equal(grouped.desktop.allUnits, false);
  assert.equal(grouped.controlJob, "frontend");
  for (const file of ["deployment/staging/Caddyfile", "deployment/staging/README.md", "deployment/scripts/verify-local-foundation.mjs"]) {
    assert.deepEqual(jobs(file), ["tools"]);
    assert.ok(scope(file).deployment);
  }
  assert.ok(scope("products/liteasy/services/api/src/config.mjs").deployment);
  const mcp = "products/liteasy/services/review-mcp/src/reviewServer.test.mjs";
  assert.deepEqual(jobs(mcp), ["tools"]);
  assert.ok(scope(mcp).reviewMcp);
  assert.ok(scope("deployment/local/config.mjs").services);
});

test("broad or oversized changes preserve extra browser specs and expand unit coverage", () => {
  const extra = "src/tests/browser/artifactExport.browser.spec.ts";
  const many = Array.from({ length: 450 }, (_, i) => desktop + "src/app/features/account/longer-name-" + i + ".ts");
  for (const files of [many, [".github/scripts/ci-plan.mjs"]]) {
    const plan = scope(...files, desktop + extra);
    assert.ok(plan.desktop.account && plan.desktop.allUnits);
    assert.ok(plan.desktop.related.includes(extra));
    assert.ok(!plan.desktop.browserOnly);
  }
});

test("content, mobile navigation and shared input consumers follow changed sources", () => {
  for (const file of ["evidence/evidenceAdapters.ts","markdown/ContentView.tsx","search/sort.ts"]) {
    const plan = scope(desktop + "src/app/features/" + file);
    assert.ok(plan.desktop.scanContent, file);
  }
  for (const name of ["features/pdf/pdfEngine.ts","controllers/usePdfController.ts","controllers/useBackNavigation.ts"]) {
    const plan = scope("products/liteasy/apps/mobile/src/app/" + name);
    assert.ok(plan.browser && !plan.native, name);
  }
  for (const [file, name, test] of [
    ["thin-reading-multimodal/interactive-math-conformance.v1.json","math","interactiveMathConformance"],
    ["thin-reading-multimodal/static-science-conformance.v1.json","static-science","staticScienceConformance"],
    ["thin-reading-multimodal/process-raster-conformance.v1.json","process-raster","processRasterConformance"],
    ["literature-identity/conformance.json","literature","literatureIdentityConformance"],
    ["quick-ask/receipt-v1.json","receipt","quickAskArchive"]
  ]) {
    const plan = scope("development/test-data/" + file);
    assert.ok(plan.desktop.related.includes("src/tests/" + test + ".test.ts"));
    assert.ok(!plan.services && !plan.desktop.allUnits && !plan.desktop.ui && !plan.jobs.mobile);
    if (name === "receipt") assert.ok(plan.jobs.windows);
    else assert.ok(plan.jobs.tools && plan.fixtures.includes(name));
  }
  for (const file of ["tauri.conf.json","tauri.macos.conf.json","capabilities/main.json"]) {
    const host = desktop + "src-tauri/" + file;
    assert.ok(scope(host).jobs.windows);
    assert.ok(scope(host, desktop + "src/tests/AppShell.test.tsx").jobs.windows);
  }
  assert.ok(scope(pkg + "shared/disciplineCatalog.json").jobs.devcloud);
});

test("tool changes run their own tests without unrelated builds", () => {
  for (const file of ["verify-windows-startup.mjs","verify-windows-payload.mjs","verify-windows-installer.ps1"]) {
    const input = desktop + "scripts/" + file;
    assert.ok(scope(input).workflow, file);
    assert.deepEqual(jobs(input), ["tools"]);
  }
  for (const name of ["md-to-pdf","smoke-dev-cloud","verify-filesystem-release-evidence","capture-ui"]) {
    const folder = name === "capture-ui" ? ".agents/skills/adversarial-audit/scripts/" : "development/scripts/";
    for (const file of [name, name + ".test", ...(name === "md-to-pdf" ? [name + "-lib"] : [])]) {
      const input = folder + file + ".mjs";
      assert.deepEqual(jobs(input), ["tools"], input);
      assert.deepEqual(scope(input).toolTests, [name]);
    }
  }
  assert.equal(selectChecks([], {all:true}).toolTests.length, 4);
});
