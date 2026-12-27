import { test } from "node:test";
import assert from "node:assert/strict";
import { controlUses, registryEntries } from "./ui-candidates.mjs";
import { scenarios, scenarioKey, observations, requireScenarios } from "./ui-scenarios.mjs";
import { auditUiFindings, exceptionUsage, scanUiSource, checkUiFindings, checkUiInventory } from "./check-ui-boundaries.mjs";
const file = "src/app/features/example/Example.tsx";
test("default surfaces reject teaching templates and title-based reference identity", () => {
  assert.ok(scanUiSource(file, '<p>整篇论文问答；也可在项目中按页选择原文或图片。</p>').some(item => item.rule === "teaching-template"));
  assert.ok(scanUiSource("src/app/features/assistant/inlineContext.ts", 'const byTitle = new Map(tokens.map(token => [token.label, token]));').some(item => item.rule === "reference-title-identity"));
  assert.ok(scanUiSource("src/app/features/assistant/AssetRow.tsx", '<article className="context-asset-card">{asset.description}</article>').some(item => item.rule === "card-helper-prose"));
  assert.deepEqual(scanUiSource(file, '<p role="alert">权限不足，请重新登录。</p>'), []);
  assert.deepEqual(scanUiSource("src/app/features/help/HelpPanel.tsx", '<p>整篇论文问答；也可在项目中按页选择原文或图片。</p>'), []);
});
for (const [rule, source] of [
  ["inline-ui-literal", 'export const X = () => <div style={{ color: "#fff", backgroundColor: "black" }}>text</div>;'],
  ["second-theme-root", 'export const X = () => <FluentProvider theme={custom}>x</FluentProvider>;'],
  ["unowned-portal", 'createPortal(<div>unowned portal</div>, document.body);'],
  ["parallel-markdown", 'import Markdown from "react-markdown";'],
  ["native-interaction", 'export const X = () => <textarea aria-label="scattered" />;'],
  ["second-ui-system", 'import Button from "@mui/material/Button";'],
]) test(`rejects ${rule} through actual TypeScript AST gate`, () => {
  const findings = scanUiSource(file, source);
  assert.ok(findings.some(finding => finding.rule === rule)); assert.ok(checkUiFindings(findings, []).length);
});
test("business CSS declarations, shadows and arbitrary layers fail while semantic tokens pass", () => {
  const findings = scanUiSource("src/app/features/example/example.css", ".control { color: #fff; background: black; z-index: 99999; box-shadow: 0 0 3px; }");
  assert.equal(findings.length, 4);
  assert.deepEqual(scanUiSource("src/app/features/example/example.css", ".control { color: var(--text-primary); background: var(--surface-base); z-index: var(--layer-overlay); box-shadow: var(--shadow8); }"), []);
});
test("an exact grandfathered control never permits a second copy or another file", () => {
  const one = scanUiSource(file, '<button type="button">Old</button>')[0];
  assert.equal(checkUiFindings([one], [{ ...one, count: 1 }]).length, 0);
  assert.equal(checkUiFindings([one, one], [{ ...one, count: 1 }]).length, 1);
  assert.equal(checkUiFindings([{ ...one, file: "other.tsx" }], [{ ...one, count: 1 }]).length, 1);
});
test("authored graphics fill and raw document content are not UI color rules", () => {
  assert.deepEqual(scanUiSource("src/app/features/example/example.css", "svg { fill: #e34; stroke: #123; }"), []);
  assert.deepEqual(scanUiSource(file, 'const markdown = "# white paper"; const scientificPalette = { color: "#fa3" };'), []);
});

test("renamed and namespace imports cannot bypass theme and portal ownership", () => {
  assert.ok(scanUiSource(file, 'import { FluentProvider as Root } from "@fluentui/react-components"; const X = <Root />;').some(x => x.rule === "second-theme-root"));
  assert.ok(scanUiSource(file, 'import * as F from "@fluentui/react-components"; const X = <F.FluentProvider />;').some(x => x.rule === "second-theme-root"));
  assert.ok(scanUiSource(file, 'import { createPortal as teleport } from "react-dom"; teleport(<div />, document.body);').some(x => x.rule === "unowned-portal"));
  assert.ok(scanUiSource("src/app/features/example/example.css", '.control { border-top: 1px solid #fff; }').some(x => x.rule === "ui-color-literal"));
});

test("a new surface must be named in the inventory rather than silently bypassing migration", () => {
  assert.deepEqual(checkUiInventory(["A.tsx", "B.tsx", "tokens.css"], [{ path: "A.tsx" }]), ["B.tsx"]);
});

test("an unused allowance must shrink before the removed interaction can return", () => {
  const one = scanUiSource(file, '<button type="button">Old</button>')[0];
  const entry = { ...one, owner: "team", reason: "legacy", surface: "reader", reviewBy: "UI-04", count: 2 };
  const reduced = { ...entry, count: 1 };
  assert.deepEqual(auditUiFindings([one, one], [entry]), []);
  assert.equal(exceptionUsage([one], [entry])[0].remaining, 1);
  assert.match(auditUiFindings([one], [entry])[0].detail, /Stale/);
  assert.deepEqual(auditUiFindings([one], [reduced]), []);
  assert.deepEqual(auditUiFindings([one, one], [reduced]), [one]);
  assert.match(auditUiFindings([], [entry])[0].detail, /Stale/);
  assert.match(auditUiFindings([one], [reduced, reduced])[0].detail, /Duplicate/);
  assert.match(auditUiFindings([one], [{ ...reduced, owner: " " }])[0].detail, /Unowned/);
  assert.throws(() => checkUiInventory([], [{ path: file }, { path: file }]), /Duplicate/);
});

test("aliases, native controls, dynamic wrappers and portal callers have distinct identities", () => {
  const code = 'import * as F from "@fluentui/react-components"; import {ActionButton as B} from "./ui"; import {createPortal as portal} from "react-dom"; function A(){return portal(<F.Dialog><B/><B/><Unknown/><button/></F.Dialog>, root)}';
  const rows = controlUses(file, code);
  assert.deepEqual(rows.map(row => row.name), ["createPortal", "Dialog", "ActionButton", "ActionButton", "Unknown", "button"]);
  assert.equal(rows[2].target, "src/app/features/example/ui");
  assert.equal(new Set(rows.map(row => row.id)).size, 6);
  assert.deepEqual(rows, controlUses(file, code));
  assert.notEqual(rows[2].id, controlUses("renamed.tsx", code)[2].id);
  assert.deepEqual(registryEntries(file, 'const tools=[{id:"foo",allowedRegions:["main","right"]}]')[0].regions, ["main", "right"]);
});

test("an observation needs its own case, assertion and capture on the first successful attempt", () => {
  const item = scenarios[0], key = scenarioKey(item);
  const result = { status: "passed", retry: 0, steps: [{ title: key }],
    attachments: [{ name: key, contentType: "image/png", path: "example.png" }] };
  const spec = { file: item.spec, title: item.title,
    tests: [{ status: "expected", expectedStatus: "passed", results: [result] }] };
  const status = (...specs) => observations({ specs }, [item], file => file === "example.png")[0].status;
  assert.equal(status(spec), "passed");
  assert.equal(status(spec, spec), "duplicate");
  assert.equal(status({ ...spec, title: scenarios[1].title }), "missing");
  for (const change of [{ retry: 1 }, { steps: [] }, { attachments: [] }, { status: "skipped" },
      { steps: [{ title: "other" }] }, { steps: [{ title: key, error: {} }] }]) {
    assert.equal(status({ ...spec, tests: [{ ...spec.tests[0], results: [{ ...result, ...change }] }] }), "failed");
  }
  assert.throws(() => observations({ specs: [] }, [item, item]), /Duplicate/);
  assert.throws(() => requireScenarios({ specs: [spec] }, ["src/tests/browser/" + item.spec], "discovery"), /Missing/);
});
