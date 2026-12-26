import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { agentCheck } from "./agent-check.mjs";
import { reviewDesign } from "./agent-check/design.mjs";
import { checkBranch, checkTitle, desktop, parseChanges, root } from "./agent-check/repository.mjs";
import { rustFiles } from "./agent-check/rust.mjs";
import { changedUiGate, checkUi, uiScope } from "./agent-check/ui.mjs";

const surface = desktop + "/src/app/features/example/Example.tsx";
const css = desktop + "/src/app/styles/controls.css";
const cli = path.join(root, "development/scripts/agent-check.mjs");
const rules = findings => findings.map(item => item.rule);

test("Git paths survive spaces, tabs and newlines, including a recreated staged deletion", () => {
  const files = parseChanges("D\0old\0A\0new name\0M\0a\tb\0D\0restored\0", "未跟踪\n文件\0restored\0");
  assert.deepEqual([...files], [["old", "D"], ["new name", "A"], ["a\tb", "M"], ["restored", "M"], ["未跟踪\n文件", "?"]]);
});

test("Git validates branch candidates, while repository naming style stays advisory", () => {
  for (const name of ["main", "feat/reader", "codex/review-ui-v2", "fix/desktop/restore-scroll"]) {
    assert.deepEqual(checkBranch(name).findings, []);
  }
  assert.ok(checkBranch(null).skip);
  assert.equal(checkBranch("My_work").findings[0].severity, "warning");
  for (const name of ["", "bad name", "a..b", "HEAD", "@{-1}", "fix//issue"]) {
    assert.equal(checkBranch(name).findings[0].severity, "error");
  }
});

test("a PR title is optional and single-line, and historical markers are inert", () => {
  assert.ok(checkTitle(undefined).skip);
  for (const title of ["test: verify save", "fix(desktop): 恢复原文", "feat(ui)!: 调整快捷键"]) {
    assert.deepEqual(checkTitle(title).findings, []);
  }
  for (const title of [" ", "one\ntwo", "\r"]) assert.deepEqual(rules(checkTitle(title).findings), ["pr-invalid"]);
  for (const marker of ["[build-installer]", "[WINDOWS-INSTALLER]"]) {
    assert.deepEqual(rules(checkTitle("fix: test " + marker).findings), []);
  }
  assert.deepEqual(rules(checkTitle("fix: ").findings), ["pr-style"]);
});

test("CLI separates suggestions, findings and incomplete checks", async () => {
  const args = ["names", "--base", "HEAD", "--branch", "fix/reader", "--pr-title", "调整阅读器"];
  const report = await agentCheck(args);
  assert.equal(report.scope.base, report.scope.head);
  assert.equal(report.exitCode, 0);
  assert.equal(report.checks.find(row => row.id === "pr-title").status, "warning");
  assert.equal((await agentCheck([...args, "--strict"])).exitCode, 1);
  assert.equal((await agentCheck(["names", "--base", "HEAD", "--branch", "bad name"])).exitCode, 1);
  for (const invalid of [["rust", "--browser"], ["--base", "--help"], ["--base", "missing/revision.."], ["--unknown"]]) {
    assert.equal((await agentCheck(invalid)).exitCode, 2);
  }
});

test("running outside the root emits one parseable JSON report with the same exit code", () => {
  const result = spawnSync(process.execPath, [
    cli, "names", "--base", "HEAD",
    "--branch", "fix/reader", "--pr-title", "fix: 修复 $(exit 2) [windows-installer]", "--strict", "--json",
  ], { cwd: path.join(root, "development"), encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  const report = JSON.parse(result.stdout);
  assert.equal(report.exitCode, result.status);
  assert.equal(report.checks.at(-1).status, "passed");
});

test("CI preview uses the same selector as the workflow and excludes packaging", async () => {
  const { selectChecks } = await import("../../.github/scripts/ci-scope.mjs");
  const { changes } = await import("./agent-check/repository.mjs");
  const report = await agentCheck(["ci", "--base", "HEAD"]);
  assert.equal(report.exitCode, 0);
  assert.deepEqual(report.scope.ci, selectChecks([...changes(report.scope.base).keys()]));
  assert.deepEqual(report.checks.map(item => item.id), ["ci"]);
});

test("a broken UI dependency leaves names usable and yields a structured UI error", () => {
  const loader = `export function resolve(name, context, next) {
    if (name.endsWith("/agent-check/ui.mjs")) throw new Error("unavailable UI controls");
    return next(name, context);
  }`;
  const moduleUrl = code => "data:text/javascript," + encodeURIComponent(code);
  const run = command => spawnSync(process.execPath, [
    "--import", moduleUrl(`import { register } from "node:module"; register("${moduleUrl(loader)}");`),
    cli, command, "--base", "HEAD", "--json",
  ], { cwd: root, encoding: "utf8" });
  const names = run("names");
  assert.equal(names.status, 0, names.stderr);
  assert.equal(JSON.parse(names.stdout).exitCode, 0);
  const ui = run("ui");
  assert.equal(ui.status, 2, ui.stderr);
  const check = JSON.parse(ui.stdout).checks.find(row => row.id === "ui");
  assert.equal(check.status, "error");
  assert.match(check.summary, /unavailable UI controls/);
});

test("Rust scope selects source files and expands only the affected manifest", () => {
  const main = desktop + "/src-tauri/src/main.rs";
  const shared = "products/liteasy/packages/annotation-sync/";
  const ignored = new Map([[".agents/skills/example/src/lib.rs", "?"], [main, "D"], ["AGENTS.md", "M"]]);
  assert.deepEqual(rustFiles(ignored), []);
  assert.deepEqual(rustFiles(new Map([[main, "?"]])), [main]);
  const expanded = rustFiles(new Map([[shared + "Cargo.toml", "M"]]));
  assert.ok(expanded.includes(shared + "src/lib.rs"));
  assert.ok(expanded.every(file => file.startsWith(shared)));
});

test("Git pathspec preferences cannot hide nested Rust sources in a full scan", () => {
  for (const key of ["GIT_LITERAL_PATHSPECS", "GIT_GLOB_PATHSPECS"]) {
    const env = { ...process.env };
    delete env.GIT_LITERAL_PATHSPECS;
    delete env.GIT_GLOB_PATHSPECS;
    delete env.GIT_NOGLOB_PATHSPECS;
    env[key] = "1";
    const result = spawnSync(process.execPath, ["--input-type=module", "--eval", `
      import { rustFiles } from "./development/scripts/agent-check/rust.mjs";
      console.log(JSON.stringify(rustFiles(new Map(), true)));
    `], { cwd: root, encoding: "utf8", env });
    assert.equal(result.status, 0, result.stderr);
    const files = JSON.parse(result.stdout);
    assert.ok(files.includes(desktop + "/src-tauri/src/main.rs"), key);
    assert.ok(files.every(file => file.endsWith(".rs")));
  }
});

test("UI scope excludes tests and agent snapshots, and escalates policy changes", () => {
  const files = new Map([[surface, "?"], [css, "M"], [desktop + "/src/tests/example.test.tsx", "M"],
    ["docs/preview.html", "?"], [".agents/skills/example/source.tsx", "?"], ["tmp/common.css", "?"], [desktop + "/src/app/old.tsx", "D"]]);
  const scope = uiScope(files, false);
  assert.deepEqual([...scope.files], [[surface, "?"], [css, "M"], [desktop + "/src/app/old.tsx", "D"]]);
  assert.equal(scope.fullGate, false);
  assert.equal(uiScope(new Map([[desktop + "/scripts/ui-control-decisions.json", "M"]]), false).fullGate, true);
});

test("a deleted TSX surface still needs inventory reconciliation without reading its file", async () => {
  const removed = desktop + "/src/app/layout/ActivityBar.tsx";
  const result = await checkUi(new Map([[removed, "D"]]), "HEAD", false);
  assert.ok(result.findings.some(item => item.file === removed && item.rule === "ui-inventory"));
  assert.ok(result.findings.every(item => item.file === removed));
});

test("changed app files reuse the UI inventory, control ledger, theme and layer checks", async () => {
  const sources = new Map([
    [surface, 'import { FluentProvider } from "@fluentui/react-components";\nconst screen = <FluentProvider><select /></FluentProvider>;'],
    [css, ".example { color: #fff; z-index: 333; }"],
  ]);
  const findings = await changedUiGate(new Map([[surface, "?"], [css, "A"]]), sources);
  for (const rule of ["ui-inventory", "second-theme-root", "native-select", "ui-color-literal", "layer-literal"]) {
    assert.ok(findings.some(item => item.rule === rule && item.severity === "error"), rule);
  }
  assert.ok(findings.every(item => sources.has(item.file)));
});

test("a syntax error is reported with a location instead of an empty pass", async () => {
  const findings = await changedUiGate(new Map([[surface, "?"]]), new Map([[surface, "const x = <div>"]]));
  assert.ok(findings.some(item => item.rule === "parse" && item.file === surface && item.line === 1));
});

test("removing a containing Tooltip is visible even when the icon line has not changed", () => {
  const button = '<Button icon={<EditRegular />} aria-label="编辑" />';
  const before = '<Tooltip content="编辑" relationship="description">\n' + button + "\n</Tooltip>";
  assert.deepEqual(reviewDesign(surface, before), []);
  const warnings = reviewDesign(surface, "\n" + button, before);
  assert.deepEqual(rules(warnings), ["icon-action"]);
  assert.equal(warnings[0].line, 2);
  assert.match(warnings[0].message, /悬浮提示/);
  assert.doesNotMatch(warnings[0].message, /可访问名称/);
});

test("the UI review accounts for aliases, labels, text, dynamic props and comments", () => {
  const source = [
    'import { Button as B, Tooltip as Tip } from "@fluentui/react-components";',
    'import { IconAction as Action } from "../shared/ui/productPrimitives";',
    '// <Button icon={<XRegular />} />',
    'const content = "<Button icon={icon} />";',
    'const view = <><Tip content="设置" relationship="label"><B icon={icon}/></Tip>',
    '<B icon={icon}>设置</B><B icon={icon} {...props}/><Action icon={icon} label={label}/>',
    '<B icon={icon} aria-labelledby="id" title="操作" /></>;',
  ].join("\n");
  assert.deepEqual(reviewDesign(surface, source), []);
  assert.deepEqual(rules(reviewDesign(surface, source.replace("label={label}", 'label={" "}'))), ["icon-action"]);
  assert.deepEqual(rules(reviewDesign(surface, source.replace('relationship="label"', 'relationship="description"'))), ["icon-action"]);
});

test("an unchanged design warning does not hide another copy or turn a moved line into a regression", () => {
  const button = "<button><EditRegular /></button>";
  assert.deepEqual(reviewDesign(surface, "\n\n" + button, button), []);
  const findings = reviewDesign(surface, "<>\n" + button + "\n" + button + "\n</>", button);
  assert.deepEqual(rules(findings), ["icon-action"]);
  assert.equal(findings[0].line, 3);
});

test("warnings target real JSX interactions and visible copy", () => {
  const text = 'import { Pen } from "lucide-react"; export const X = <div onClick={edit}><Button>🔍</Button>开发中</div>';
  const warnings = reviewDesign(surface, text);
  assert.deepEqual(rules(warnings), ["icon-library", "pointer-only", "emoji-icon", "icon-action", "ui-copy"]);
  assert.ok(warnings.every(item => item.severity === "warning" && item.file === surface));
  assert.deepEqual(reviewDesign(surface, '<div tabIndex={0} onKeyDown={handle} onClick={edit}>编辑</div>'), []);
  assert.deepEqual(reviewDesign(surface, '<div onClick={event => event.stopPropagation()}>编辑</div>'), []);
  assert.deepEqual(rules(reviewDesign(surface, "<Button>🔍 搜索</Button>")), ["emoji-icon"]);
  assert.deepEqual(reviewDesign(surface.replace("/example/", "/help/"), "<p>点击此处以编辑</p>"), []);
});

test("two simultaneous primary actions are distinct from conditional alternatives", () => {
  const button = '<Button appearance="primary">保存</Button>';
  const competing = reviewDesign(surface, "<div>" + button + button + "</div>");
  assert.deepEqual(rules(competing), ["primary-actions"]);
  assert.equal(competing[0].column, button.length + 6);
  assert.deepEqual(reviewDesign(surface, "<div>{busy ? " + button + " : " + button + "}</div>"), []);
});

test("a new reverse dependency from a feature is a structural error, including re-exports", () => {
  const ts = surface.replace("Example.tsx", "actions.ts");
  const code = 'export { AppShell } from "../../layout/AppShell";';
  assert.equal(reviewDesign(ts, code)[0].severity, "error");
  assert.deepEqual(reviewDesign(ts, "import type { Source } from '../../shared/types';"), []);
  assert.deepEqual(reviewDesign(ts, 'import { layoutTabs } from "./layoutTabs";'), []);
  assert.deepEqual(reviewDesign(ts, code, code), []);
});

test("CSS review distinguishes tokens, replacement focus rings and comments from regressions", () => {
  const before = ".panel { border-radius: 12px }";
  const extra = "\n.dialog { border-radius: 10px }\n.action:focus-visible { outline: none !important }";
  const warnings = reviewDesign(css, before + extra, before);
  assert.deepEqual(rules(warnings), ["panel-radius", "focus-visible"]);
  assert.deepEqual(warnings.map(item => item.line), [2, 3]);
  assert.deepEqual(reviewDesign(css, ".panel .badge { border-radius: 20px }"), []);
  assert.deepEqual(reviewDesign(css, "/* .card {border-radius:16px} */ .panel {border-radius:var(--radius)} .badge {border-radius:50%} .a:focus {outline:0; box-shadow:var(--ring)}"), []);
});
