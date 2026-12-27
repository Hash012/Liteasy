import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { desktop, git, root } from "./repository.mjs";
import { controlUses, registryEntries } from "../../../products/liteasy/apps/desktop/scripts/ui-candidates.mjs";
import { observations, scenarios, scenarioKey } from "../../../products/liteasy/apps/desktop/scripts/ui-scenarios.mjs";
import { uiSourceFiles } from "../../../products/liteasy/apps/desktop/scripts/check-ui-boundaries.mjs";

const cwd = path.join(root, desktop);
const read = file => readFileSync(path.join(cwd, file), "utf8");
const json = file => JSON.parse(readFileSync(file, "utf8"));
const hosts = [
  ["src-tauri/src/main.rs", "recovery", "使用独立数据目录启动隔离恢复"],
  ["src-tauri/src/main.rs", "research-demo", "隐藏研究示例页"],
  ["src-tauri/src/main.rs", "document-export-cli", "隐藏导出页"],
  ["src-tauri/src/document_pdf.rs", "print", "系统打印窗口"],
  ["src-tauri/src/document-pdf/macos.rs", "macos-print", "macOS 打印"],
  ["src/app/layout/AppDialogs.tsx", "dialogs", "登录与组织弹窗"],
  ["src/app/layout/AppShell.tsx", "main", "启动桌面应用"],
  ["src/app/features/dock/dockRegistry.ts", "extension", "安装扩展并打开动态页面"],
];

// Bind observations to disk contents, including unstaged changes and new files.
export function fingerprint() {
  const hash = createHash("sha256");
  const files = git("ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", desktop,
    "development/test-data", "development/scripts/agent-check", ".github/scripts").split("\0").filter(Boolean).sort();
  for (const file of files) {
    const absolute = path.join(root, file);
    if (!existsSync(absolute)) continue;
    const content = readFileSync(absolute);
    hash.update(JSON.stringify([file, content.length])).update(content);
  }
  return hash.digest("hex");
}

export function bindEvidence(output, version) {
  if (fingerprint() !== version) throw new Error("取证期间源码变化，请重新运行。");
  const report = path.join(output, "playwright.json");
  writeFileSync(path.join(output, "coverage.json"), JSON.stringify({ version,
    digest: createHash("sha256").update(readFileSync(report)).digest("hex") }));
}

export function coverageReport(options) {
  const surfaces = JSON.parse(read("scripts/ui-surface-inventory.json")).surfaces;
  const owners = new Map(surfaces.map(item => [item.path, item.batch]));
  const candidates = [];
  for (const absolute of uiSourceFiles().filter(file => file.endsWith(".tsx"))) {
    const file = path.relative(cwd, absolute).replaceAll(path.sep, "/");
    const uses = controlUses(file, read(file));
    const host = /QuickAskSurface/.test(file) ? "速问" : /NoteSplitEditor/.test(file) ? "笔记编辑器"
      : /AssistantHomePanel/.test(file) ? "助手首页" : "待核对宿主";
    candidates.push({ file, batch: owners.get(file), host, uses, id: file,
      status: owners.has(file) ? "review" : "unowned", next: "核对每个调用方的触发路径与适用规则" });
  }
  for (const file of ["src/app/features/dock/dockRegistry.ts", "src/app/features/settings/settingsNavigation.ts"]) {
    for (const item of registryEntries(file, read(file))) candidates.push({ ...item, status: "review", next: "核对可用区域和触发路径" });
  }
  for (const [file, host, trigger] of hosts) candidates.push({ file, host, trigger, id: file + "#" + host,
    status: "review", next: "补充实际宿主记录" });
  const seen = new Set();
  for (const item of candidates) {
    if (seen.has(item.id) || !existsSync(path.join(cwd, item.file))) throw new Error("失效或重复入口 " + item.id);
    seen.add(item.id);
  }
  let rows = scenarios.map(item => ({ ...item, key: scenarioKey(item), status: "unverified" }));
  if (options.evidence) {
    const file = path.join(options.evidence, "playwright.json");
    const meta = json(path.join(options.evidence, "coverage.json"));
    if (meta.version !== fingerprint() || meta.digest !== createHash("sha256").update(readFileSync(file)).digest("hex")) {
      throw new Error("证据和当前源码或报告不一致，请重新取证。");
    }
    const report = json(file);
    if (report.errors?.length || report.stats?.flaky || report.stats?.skipped || report.stats?.unexpected) {
      throw new Error("浏览器报告含失败、跳过或不稳定用例。");
    }
    rows = observations(report);
  }
  const reviews = JSON.parse(read("scripts/ui-surface-reviews.json"));
  const verified = new Set(rows.filter(row => row.status === "passed").map(row => row.key));
  const pending = candidates.filter(item => {
    item.revision = createHash("sha256").update(read(item.file)).digest("hex");
    const entry = reviews.find(record => record.id === item.id);
    if (!entry || item.status === "unowned") return true;
    if (entry.revision !== item.revision) {
      item.next = "入口已改动，复核并更新场景";
      return true;
    }
    return !entry.scenarios.length || !entry.scenarios.every(key => verified.has(key));
  });
  const registered = new Set();
  for (const record of reviews) {
    if (!seen.has(record.id) || registered.has(record.id) || !record.owner?.trim() ||
        !record.trigger?.trim() || !record.scenarios.length ||
        record.scenarios.some(key => !rows.some(row => row.key === key))) {
      throw new Error("缺少归属、场景无效或入口重复 " + record.id);
    }
    registered.add(record.id);
  }
  const gaps = rows.filter(row => row.status !== "passed");
  const findings = gaps.map(row => ({ severity: options.evidence || options.all ? "error" : "info",
    rule: row.rule, file: row.source, message: row.key + " " + row.status + " · " + row.trigger }));
  if (options.all) {
    for (const row of pending) findings.push({ severity: "error", rule: "ui-incomplete", file: row.file, message: row.id + " " + row.next });
  }
  return { summary: "场景通过 " + (rows.length - gaps.length) + "/" + rows.length + "，另有 " + pending.length +
      " 个文件或入口待逐项复核，用 --json 查看 scope.coverage。",
    findings, coverage: { scenarios: rows, pending, reviews } };
}
