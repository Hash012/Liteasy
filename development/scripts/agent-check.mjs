import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { changes, checkBranch, checkDiff, checkTitle, comparison } from "./agent-check/repository.mjs";

const help = `用法
  node development/scripts/agent-check.mjs [names|rust|ui|ci] [选项]

省略子命令时执行 git diff --check、命名、CI 范围预览、Rust 格式和 UI 检查。
ci 只显示当前改动在正式 PR 中预计触发的检查。
  --base <ref>        从 ref 和 HEAD 的共同祖先检查到当前工作区
                      默认依次查找本地 origin/main、main、HEAD
  --branch <name>     验证拟用分支名，默认使用当前分支
  --pr-title <title>  验证拟用 PR 标题，未传入则跳过
  --all               覆盖全部 Liteasy Rust 源文件或全量 UI 边界和桌面设计
  --browser           加跑两组桌面 Playwright 控件测试并保留截图
  --strict            设计和命名提醒也会导致退出码 1
  --json              输出单份 JSON 报告
  -h, --help          显示帮助

退出码 0 表示检查无阻断项，1 表示发现问题，2 表示参数错误或检查未完成。
`;

function options(args) {
  const { positionals, values } = parseArgs({
    args, allowPositionals: true,
    options: {
      base: { type: "string" }, branch: { type: "string" }, "pr-title": { type: "string" },
      all: { type: "boolean" }, strict: { type: "boolean" }, json: { type: "boolean" },
      browser: { type: "boolean" }, help: { type: "boolean", short: "h" },
    },
  });
  const [only] = positionals;
  if (positionals.length > 1 || (only !== undefined && !["names", "rust", "ui", "ci"].includes(only))) {
    throw new Error("子命令可选 names、rust、ui 或 ci，省略时运行全部检查。");
  }
  if (only && only !== "names" && (values.branch !== undefined || values["pr-title"] !== undefined)) {
    throw new Error("--branch 和 --pr-title 用于命名检查。");
  }
  if (only && only !== "ui" && values.browser) throw new Error("--browser 用于 UI 检查。");
  if (["names", "ci"].includes(only) && values.all) throw new Error("--all 用于 Rust 和 UI 检查。");
  if (values.base === "") throw new Error("--base 需要本地可解析的 Git 引用。");
  return { ...values, only };
}

export async function agentCheck(args) {
  const report = { schema: "liteasy.agent-check/v1", checks: [], exitCode: 0 };
  try {
    const opts = options(args);
    if (opts.help) return { help, exitCode: 0 };
    const scope = comparison(opts.base);
    report.scope = scope;
    const changed = opts.only === "names" ? null : changes(scope.base);
    if (changed) scope.changed = changed.size;
    const enabled = name => !opts.only || opts.only === name;
    async function check(id, execute) {
      try {
        const { summary, findings = [], skip } = await execute();
        const failed = findings.some(item => item.severity === "error");
        const status = skip ? "skipped" : failed ? "failed" : findings.length ? "warning" : "passed";
        if (failed || (opts.strict && findings.length)) report.exitCode = Math.max(report.exitCode, 1);
        report.checks.push({ id, status, summary: skip ?? summary, findings });
      } catch (error) {
        report.exitCode = 2;
        report.checks.push({ id, status: "error", summary: error.message, findings: [] });
      }
    }
    if (!opts.only) await check("diff", () => checkDiff(scope.base));
    if (enabled("names")) {
      await check("branch", () => checkBranch(opts.branch ?? scope.branch));
      await check("pr-title", () => checkTitle(opts["pr-title"]));
    }
    // Keep module-loading failures inside the selected check and its JSON result.
    if (enabled("ci")) await check("ci", async () => {
      const { selectChecks } = await import("../../.github/scripts/ci-scope.mjs");
      scope.ci = selectChecks([...changed.keys()]);
      const jobs = Object.entries(scope.ci.jobs).map(([name, why]) => name + "（" + why + "）");
      return { summary: "正式 PR 预估 → " + (jobs.join("、") || "轻量文件检查") };
    });
    if (enabled("rust")) await check("rust", async () => {
      const { checkRust } = await import("./agent-check/rust.mjs");
      return checkRust(changed, opts.all);
    });
    if (enabled("ui")) await check("ui", async () => {
      const { checkUi } = await import("./agent-check/ui.mjs");
      return checkUi(changed, scope.base, opts.all);
    });
    if (opts.browser) await check("browser", async () => {
      const { checkBrowser } = await import("./agent-check/ui.mjs");
      return checkBrowser();
    });
  } catch (error) {
    report.error = error.message;
    report.exitCode = 2;
  }
  return report;
}

function render(report) {
  if (report.help) return report.help;
  if (report.error) return report.error + "\n使用 --help 查看参数。";
  const { ref, base, head, branch } = report.scope;
  const lines = [(branch ?? "detached HEAD") + " @ " + head.slice(0, 10) + "，基线 " + ref + " @ " + base.slice(0, 10)];
  for (const { id, status, summary, findings } of report.checks) {
    lines.push("[" + status + "] " + id + "  " + summary);
    for (const item of findings.slice(0, 15)) {
      const location = [item.file, item.line, item.column].filter(Boolean).join(":");
      lines.push("  " + [item.severity, item.rule, location, item.message].filter(Boolean).join("  "));
    }
    if (findings.length > 15) lines.push("  共 " + findings.length + " 项，使用 --json 查看全部。");
  }
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const report = await agentCheck(args);
  console.log(args.includes("--json") ? JSON.stringify(report, null, 2) : render(report));
  process.exitCode = report.exitCode;
}
