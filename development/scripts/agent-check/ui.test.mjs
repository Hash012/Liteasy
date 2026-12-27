import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewDesign } from "./design.mjs";
import { desktop } from "./repository.mjs";
import * as ui from "./ui.mjs";

test("the incremental control check sees embedded HTML in scripts across products", async () => {
  const scripts = ["products/marketing/src/site.js", "products/intuecho/apps/web/src/menu.ts", "development/dev-cloud/template.mjs"];
  const changed = new Map([...scripts, ".agents/skills/example/scripts/template.mjs"].map(file => [file, "?"]));
  const { files } = ui.uiScope(changed, false);
  assert.deepEqual([...files.keys()], scripts);
  const sources = new Map(scripts.map(file => [file, 'export const html = "<select></select>";']));
  const findings = await ui.changedUiGate(files, sources);
  assert.deepEqual(findings.map(item => [item.file, item.rule]), scripts.map(file => [file, "embedded-select"]));
});

test("relative feature imports cannot reach layout through lazy or type-only dependencies", () => {
  const file = desktop + "/src/app/features/reader/view.ts";
  for (const source of [
    'const load = () => import("../../layout/AppShell");',
    'type Shell = import("../../layout/AppShell").AppShell;',
    'export * from "../../layout";',
  ]) {
    assert.deepEqual(reviewDesign(file, source).map(item => [item.rule, item.severity]), [["feature-layout", "error"]]);
    assert.deepEqual(reviewDesign(file, source, source), []);
  }
  assert.deepEqual(reviewDesign(file, 'const load = () => import("../../layoutHelpers");'), []);
  assert.deepEqual(reviewDesign(file, 'const load = () => import("./layout/AppShell");'), []);
});

test("the browser check requires successful coverage of both selected spec files", () => {
  const suites = ["progressiveDisclosure.browser.spec.ts", "controlReviewV2.browser.spec.ts"].map(file => ({ file }));
  const stats = { expected: 8, unexpected: 0, skipped: 0, flaky: 0 };
  const report = { suites, stats, errors: [] };
  assert.equal(ui.verifyBrowserReport(report), 8);
  assert.throws(() => ui.verifyBrowserReport({ ...report, suites: suites.slice(1) }), /progressiveDisclosure/);
  for (const changes of [{ expected: 0 }, { skipped: 1 }, { unexpected: 1 }, { flaky: 1 }]) {
    assert.throws(() => ui.verifyBrowserReport({ ...report, stats: { ...stats, ...changes } }));
  }
});

test("deleted files are audited without charging unrelated UI files for unused exceptions", async () => {
  const { readFileSync } = await import("node:fs");
  const ledger = new URL("../../../products/liteasy/apps/desktop/scripts/ui-exceptions.json", import.meta.url);
  const entry = JSON.parse(readFileSync(ledger, "utf8")).exceptions[0];
  if (!entry) return;
  const file = desktop + "/" + entry.file;
  const findings = await ui.changedUiGate(new Map([[file, "D"]]), new Map());
  assert.ok(findings.some(item => item.rule === "ui-exception"));
  assert.ok(findings.every(item => item.file === file));
});
