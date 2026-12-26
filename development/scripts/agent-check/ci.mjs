import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkDocument } from "../../../.github/scripts/ci-plan.mjs";
import { isDocument } from "../../../.github/scripts/ci-scope.mjs";
import { desktop, root, run } from "./repository.mjs";

const scripts = ".github/scripts/";
const tests = dir => readdirSync(join(root, dir)).filter(name => name.endsWith(".test.mjs")).map(name => dir + name);

// Keep the cheap preview as the default. Use the actual CI runners on a
// developer's existing dependencies, never the developer's live model settings.
export async function runLocalChecks(scope, check, execute = run, environment = process.env) {
  const { ci, base, head } = scope;
  const parent = join(root, "tmp/ci/runs");
  mkdirSync(parent, { recursive:true });
  const dir = mkdtempSync(join(parent, "preflight-"));
  scope.localEvidence = dir;
  writeFileSync(join(dir, "plan.json"), JSON.stringify({ base, head, ci }, null, 2));
  const env = Object.fromEntries(Object.entries(environment).filter(([key]) =>
    !/^(?:LITEASY_|GITHUB_|NODE_TEST_CONTEXT|PLAYWRIGHT_(?:BASE_URL|JSON_OUTPUT)|PW_TEST_CONNECT_|SELENIUM_REMOTE_|DESKTOP_SCOPE|VITE_|VITEST_)/i.test(key)));
  env.CI = "true";
  env.LITEASY_CI_RESULTS_DIR = dir;
  async function node(id, args, extra = {}, command = process.execPath, cwd = root) {
    let passed = false;
    await check(id, () => {
      const file = join(dir, id + ".log");
      const fd = openSync(file, "w");
      try {
        const result = execute(command, args, { cwd, env: { ...env, ...extra }, stdio: ["ignore", fd, fd] });
        passed = result.status === 0;
        const findings = passed ? [] : [{ severity:"error", rule:id, file, message:"执行失败" }];
        return { summary:file, findings };
      } finally {
        closeSync(fd);
      }
    });
    return passed;
  }
  const skip = (id, reason) => check(id, () => ({ skip:reason }));
  if (ci.desktop.reading) {
    const windows = process.platform === "win32";
    const build = await node("production-build", windows ? ["/d","/c","npm","run","build"] : ["run","build"],
      { LITEASY_CHECK_SHARED_SCHEMAS: "1" }, windows ? "cmd.exe" : "npm", join(root,desktop));
    if (build) await node("production-reading", [desktop + "/scripts/verify-pdf-reading.mjs"]);
    else await skip("production-reading", "本轮生产构建失败，不能使用旧输出");
  }
  for (const job of Object.keys(ci.jobs)) {
    if (job === "frontend") {
      const scopeEnv = { DESKTOP_SCOPE:JSON.stringify({ ...ci.desktop, base }) };
      const runner = scripts + "run-desktop-tests.mjs";
      if (!ci.desktop.browserOnly) {
        await node("desktop-unit", [runner,"unit","0"], scopeEnv);
        const folder = readdirSync(dir).find(item => item.startsWith("unit-0-"));
        const planPath = folder && join(dir, folder, "unit-plan-0.json");
        if (planPath && existsSync(planPath)) {
          const skipped = JSON.parse(readFileSync(planPath, "utf8")).skipped;
          if (skipped?.length) await skip("desktop-optional", skipped.length + " 项需外部输入或授权，见 " + planPath);
        }
      }
      if (ci.desktop.ui) await node("desktop-browser", [runner,"browser","0"], scopeEnv);
      await skip("desktop-contracts", "未独立运行生成契约和专项检查" + (ci.desktop.reading ? "" : "及生产构建") + "，见桌面验证流程");
    } else if (job === "mobile") {
      await node("mobile-unit", [scripts + "run-client-tests.mjs","mobile"]);
      if (ci.browser) await node("mobile-browser", [scripts + "run-client-tests.mjs","mobile-browser"]);
      await skip("mobile-build", ci.native ? "Android 验证需要原生工具链，未执行构建" : "未执行移动端构建");
    } else if (job === "windows") {
      await node("windows-frontend", [scripts + "run-client-tests.mjs","windows"]);
      await skip(job, "需要 Windows 原生环境验证 Tauri 宿主");
    } else if (job === "tools") {
      if (ci.workflow) await node("workflow-tests", ["--test", ...tests(scripts)]);
      if (ci.agents) await node("agent-tests", ["--test", "development/scripts/agent-check.test.mjs", ...tests("development/scripts/agent-check/")]);
      const companions = { "md-to-pdf":"md-to-pdf-lib", "capture-ui":"workbench-search" };
      for (const name of ci.toolTests) {
        const dir = name === "capture-ui" ? ".agents/skills/adversarial-audit/scripts/" : "development/scripts/";
        const files = [dir + name + ".test.mjs"];
        const extra = dir + companions[name] + ".test.mjs";
        if (companions[name] && existsSync(join(root, extra))) files.push(extra);
        await node(name, ["--test", ...files]);
      }
      if (ci.workflow || ci.fixtures.length || ci.recommendations || ci.deployment || ci.reviewMcp || ci.controlJob === "tools") {
        await skip("tools-extra", "未执行工作流语法检查或其他专项工具");
      }
    } else {
      await skip(job, "未执行，按模块验证流程检查 " + ci.jobs[job]);
    }
  }
}

export function validateDocuments(paths) {
  const docs = [...paths].filter(isDocument);
  for (const file of docs) checkDocument(join(root, file));
  return { summary:"已检查 " + docs.length + " 份文档的本地链接" };
}
