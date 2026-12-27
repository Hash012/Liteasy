import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify, stripVTControlCharacters } from "node:util";
import { checkControlDecisions } from "../../../products/liteasy/apps/desktop/scripts/check-ui-controls.mjs";
import { classification, loadTypeScript, scanText } from "../../../products/liteasy/apps/desktop/scripts/ui-control-scanner.mjs";
import { readControlSource } from "../../../products/liteasy/apps/desktop/scripts/ui-control-source.mjs";
import { desktop, git, root, run } from "./repository.mjs";

const cwd = path.join(root, desktop);
const policy = name => JSON.parse(readFileSync(path.join(cwd, "scripts", name), "utf8"));
const isAppSource = file => file.startsWith(desktop + "/src/app/") && /\.(?:tsx?|css)$/.test(file);
const isDesign = file => file.startsWith(desktop + "/src/") && /\.(?:[jt]sx|ts|css)$/.test(file);

function requirePackages(names) {
  const missing = names.filter(name => !existsSync(path.join(cwd, "node_modules", name, "package.json")));
  if (missing.length) throw new Error("桌面依赖缺失 " + missing.join(", ") + "。请在 " + desktop + " 执行 npm ci。");
}

export function uiScope(changed, all) {
  const files = new Map();
  let fullGate = Boolean(all);
  for (const [file, status] of changed) {
    if (file.startsWith(desktop + "/scripts/") && /\/(?:check-ui-|generate-ui-|ui-)/.test(file)) fullGate = true;
    // Match the control inventory. Plain JS and TS can embed HTML templates.
    if (classification(file).startsWith("excluded-")) continue;
    files.set(file, status);
  }
  return { files, fullGate };
}

function fullUiGate() {
  const result = run(process.execPath, ["scripts/check-ui-boundaries.mjs"], { cwd });
  if (result.status === 0) return [];
  const output = (result.stderr || result.stdout).trim();
  const reason = output.match(/^Error: ([\s\S]*?)\n +at /m)?.[1] ?? output;
  const controls = reason.match(/^UI control review failed:\s*(\[[\s\S]+\])$/);
  if (controls) {
    return JSON.parse(controls[1]).map(error => ({ severity: "error", rule: "ui-control", ...error }));
  }
  return [{
    rule: "ui-boundaries", severity: "error",
    message: reason.slice(0, 2000) + "\n在桌面目录运行 node scripts/check-ui-boundaries.mjs 查看完整结果。",
  }];
}

export async function changedUiGate(files, sources) {
  const { scanUiSource, auditUiFindings, checkUiInventory } =
    await import("../../../products/liteasy/apps/desktop/scripts/check-ui-boundaries.mjs");
  const ts = loadTypeScript(root);
  const { entries } = policy("ui-control-decisions.json");
  const { surfaces } = policy("ui-surface-inventory.json");
  const { exceptions } = policy("ui-exceptions.json");
  const controls = { findings: [], errors: [] };
  const findings = [];
  for (const [file, status] of files) {
    const relative = file.slice(desktop.length + 1);
    const allowed = exceptions.filter(entry => entry.file === relative);
    if (status === "D") {
      for (const error of auditUiFindings([], allowed)) {
        findings.push({ rule: error.rule, severity: "error", file, message: error.detail });
      }
      if (isAppSource(file) && surfaces.some(surface => surface.path === relative)) {
        findings.push({ rule: "ui-inventory", severity: "error", file, message: "已删除的界面仍在 ui-surface-inventory.json 中。" });
      }
      continue;
    }
    const text = sources.get(file);
    const { findings: candidates, parseErrors } = scanText(ts, file, text);
    controls.findings.push(...candidates);
    controls.errors.push(...parseErrors.map(error => ({ file, rule: "parse", ...error })));
    if (!isAppSource(file)) continue;
    if (checkUiInventory([relative], surfaces).length) {
      findings.push({ rule: "ui-inventory", severity: "error", file, message: "新界面未登记。请在桌面目录运行 npm run ui:inventory 并核对归属。" });
    }
    for (const error of auditUiFindings(scanUiSource(relative, text), allowed)) {
      const index = text.indexOf(error.detail);
      const line = index < 0 ? undefined : text.slice(0, index).split("\n").length;
      findings.push({ rule: error.rule, severity: "error", file, line, message: error.detail.slice(0, 240) });
    }
  }
  const scoped = { entries: entries.filter(entry => files.has(entry.file)) };
  for (const error of checkControlDecisions(controls, scoped)) {
    findings.push({ severity: "error", rule: "ui-control", ...error });
  }
  return findings;
}

export async function checkUi(changed, base, all) {
  const { files, fullGate } = uiScope(changed, all);
  if (!fullGate && !files.size) return { skip: "范围内没有界面源码或清单改动" };
  requirePackages(["typescript", "vite"]);
  const sources = new Map();
  for (const [file, status] of files) {
    if (status !== "D") sources.set(file, readControlSource(root, file));
  }
  const findings = fullGate ? fullUiGate() : [];
  // The repository gate stops at its first failed phase. Keep unrelated debt
  // from hiding a new problem in a changed surface.
  if (files.size && (!fullGate || findings.length)) {
    const local = await changedUiGate(files, sources);
    const seen = new Set(findings.map(item => JSON.stringify(item)));
    findings.push(...local.filter(item => !seen.has(JSON.stringify(item))));
  }
  if (all) {
    const paths = git("ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", desktop + "/src/");
    for (const file of paths.split("\0")) {
      if (isDesign(file) && !classification(file).startsWith("excluded-") && !files.has(file)) files.set(file, "M");
    }
  }
  const { reviewDesign } = await import("./design.mjs");
  let count = 0;
  for (const [file, status] of files) {
    if (status === "D" || !isDesign(file)) continue;
    const text = sources.get(file) ?? readControlSource(root, file);
    const before = !all && status === "M" ? git("cat-file", "blob", base + ":" + file) : "";
    findings.push(...reviewDesign(file, text, before));
    count++;
  }
  return {
    summary: (fullGate ? "全量 UI 边界" : files.size + " 个变更文件的 UI 边界") +
      "，静态分析了 " + count + " 个桌面文件",
    findings,
  };
}

const browserSpecs = ["progressiveDisclosure.browser.spec.ts", "controlReviewV2.browser.spec.ts"];

export function verifyBrowserReport({ suites, stats, errors }) {
  // Playwright succeeds when a positional filter matches nothing but another
  // filter selects passing tests. Its JSON reporter omits empty file suites.
  const missing = browserSpecs.filter(file => !suites.some(suite => suite.file === file));
  if (missing.length) throw new Error("缺少控件用例 " + missing.join(", "));
  if (errors.length || !(stats.expected > 0) || stats.unexpected || stats.skipped || stats.flaky) {
    throw new Error("部分控件用例未正常通过。");
  }
  return stats.expected;
}

export async function checkBrowser(coverage = false) {
  const contract = coverage ? await import("../../../products/liteasy/apps/desktop/scripts/ui-scenarios.mjs") : null;
  const evidence = coverage ? await import("./ui-coverage.mjs") : null;
  const version = evidence?.fingerprint();
  const { dependencies } = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
  requirePackages(["vite", "@playwright/test", ...Object.keys(dependencies)]);
  const requireDesktop = createRequire(path.join(cwd, "package.json"));
  const { createServer } = requireDesktop("vite");
  const cli = requireDesktop.resolve("@playwright/test/cli");
  const folder = path.join(cwd, "test-results");
  mkdirSync(folder, { recursive: true });
  const output = mkdtempSync(path.join(folder, "agent-check-"));
  const server = await createServer({
    root: cwd, envDir: false, envPrefix: [], logLevel: "silent", server: { host: "127.0.0.1", port: 0 },
  });
  try {
    await server.listen();
    const url = "http://127.0.0.1:" + server.httpServer.address().port;
    const summary = "Playwright 控件交互，结果目录 " + path.relative(root, output);
    const reportFile = path.join(output, "playwright.json");
    try {
      await promisify(execFile)(process.execPath, [
        cli, "test", ...(contract?.scenarioSpecs ?? browserSpecs), "--update-snapshots=none", "--workers=1", "--reporter=list,json", "--forbid-only", "--output", output,
      ], {
        cwd, timeout: 300_000,
        env: { ...process.env, PLAYWRIGHT_BASE_URL: url, PLAYWRIGHT_JSON_OUTPUT_FILE: reportFile },
      });
      const passed = verifyBrowserReport(JSON.parse(readFileSync(reportFile, "utf8")));
      evidence?.bindEvidence(output, version);
      return { summary: passed + " passed  " + summary, output };
    } catch (error) {
      if (error.code !== 1) throw new Error(summary + "\n" + error.message, { cause: error });
      const log = stripVTControlCharacters(error.stdout + "\n" + error.stderr).trim();
      return { summary, findings: [{ rule: "playwright", severity: "error", message: log.slice(-2400) }] };
    }
  } finally {
    await server.close();
  }
}
