import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { workbenchSearch } from "./workbench-search.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: "pipe" }).trim();
const defaultViews = [{ width: 1440, height: 2560 }, { width: 2560, height: 1440 }];

function verifyDesktop(sha) {
  const paths = [":(top)products/liteasy/apps/desktop", ":(top)products/liteasy/packages"];
  if (typeof sha !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)
      || git("rev-parse", "--verify", `${sha}^{commit}`) !== sha
      || git("diff", "--no-ext-diff", "--no-textconv", "--name-only", sha, "--", ...paths)
      || git("ls-files", "--others", "--exclude-standard", "--", ...paths)) {
    throw new Error("无法确认工作区桌面源码与指定完整 SHA 一致");
  }
}

export async function evidenceDirectory({ reportDir, round, remoteSha }) {
  const root = path.resolve(git("rev-parse", "--show-toplevel"));
  const dir = path.resolve(reportDir);
  if (path.dirname(dir) !== path.join(root, "tmp", "adversarial-audit")
      || !/^\d{4}-\d\d-\d\d-\d{6}-[\p{L}\d-]+$/u.test(path.basename(dir))) {
    throw new Error("请指定已建的 tmp/adversarial-audit/时间-事项 目录");
  }
  if (remoteSha !== undefined && round === undefined) {
    verifyDesktop(remoteSha);
  } else if (remoteSha !== undefined || !Number.isSafeInteger(round) || round < 0) {
    throw new Error("仅指定非负整数轮次或远端完整 SHA 的其中一项");
  }
  const scope = remoteSha ? `remote-${remoteSha}` : `round-${round}`;
  git("check-ignore", "-q", "--", path.join(dir, "evidence", scope, "index.json"));
  let parent = dir;
  for (const name of ["evidence", scope]) {
    if (await realpath(parent) !== parent) throw new Error("报告或证据路径不能经过符号链接");
    const child = path.join(parent, name);
    await mkdir(child).catch(error => { if (error.code !== "EEXIST") throw error; });
    parent = child;
  }
  if (await realpath(parent) !== parent) throw new Error("证据路径不能经过符号链接");
  return mkdtemp(path.join(parent, "capture-"));
}

export function auditViews(extraViews) {
  const views = new Map();
  for (const { width, height } of [...defaultViews, ...extraViews]) {
    if (![width, height].every(n => Number.isInteger(n) && n > 0)) throw new Error("请指定正整数宽高");
    views.set(`${width}x${height}`, { width, height });
  }
  return [...views.values()];
}

export async function runScenario(scenario, args, timeoutMs) {
  let timer;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new DOMException("场景超时", "TimeoutError")), timeoutMs);
    });
    await Promise.race([scenario(args), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export async function captureUi({
  reportDir, round, remoteSha, scenario = workbenchSearch, extraViews = [], timeoutMs = 60000
}) {
  const views = auditViews(extraViews);
  const desktop = path.join(git("rev-parse", "--show-toplevel"), "products/liteasy/apps/desktop");
  const requireDesktop = createRequire(path.join(desktop, "package.json"));
  const { chromium, expect } = requireDesktop("@playwright/test");
  const { createServer } = requireDesktop("vite");
  const out = await evidenceDirectory({ reportDir, round, remoteSha });
  const index = {
    round, remoteSha, scenario: scenario.name, started: new Date().toISOString(),
    source: "worktree", head: git("rev-parse", "HEAD"),
    dirty: Boolean(git("status", "--porcelain", "--untracked-files=normal")),
    playwright: requireDesktop("@playwright/test/package.json").version,
    locale: "zh-CN", deviceScaleFactor: 1, views, completed: false, results: []
  };
  const server = await createServer({
    root: desktop, envDir: false, envPrefix: [], logLevel: "error",
    server: { host: "127.0.0.1", port: 0, hmr: false }
  });
  let browser;
  try {
    await server.listen();
    const baseURL = `http://127.0.0.1:${server.httpServer.address().port}`;
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined });
    index.chromium = browser.version();
    for (const viewport of views) {
      const result = {
        viewport, passed: false, pageErrors: 0, blockedRequests: 0,
        blockedWebSockets: { local: 0, external: 0 }, shots: []
      };
      index.results.push(result);
      const context = await browser.newContext({
        baseURL, locale: index.locale, viewport, screen: viewport, deviceScaleFactor: 1,
        serviceWorkers: "block", acceptDownloads: false
      });
      try {
        await context.route("**/*", route => {
          if (new URL(route.request().url()).origin === baseURL) return route.continue();
          result.blockedRequests++;
          return route.abort();
        });
        await context.routeWebSocket("**/*", socket => {
          const local = ["127.0.0.1", "localhost", "[::1]"].includes(new URL(socket.url()).hostname);
          result.blockedWebSockets[local ? "local" : "external"]++;
          return socket.close();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(15000);
        page.on("pageerror", () => { result.pageErrors++; });
        const shot = async (step, mask = []) => {
          if (!/^[a-z0-9-]+$/.test(step)) throw new Error("截图步骤名使用小写英文、数字或短横线");
          const png = await page.screenshot({
            scale: "css", fullPage: false, animations: "disabled", mask, timeout: 10000
          });
          const { width, height } = viewport;
          if (png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) {
            throw new Error("截图尺寸与目标视口不一致");
          }
          const seq = String(result.shots.length + 1).padStart(2, "0");
          const file = `${seq}-${step}-${width}x${height}.png`;
          await writeFile(path.join(out, file), png, { flag: "wx" });
          result.shots.push({ step, file });
        };
        try {
          await runScenario(scenario, { page, expect, shot, viewport }, timeoutMs);
          if (result.shots.length < 3) throw new Error("场景至少需要操作前、关键状态和恢复后的截图");
          result.passed = true;
        } catch (error) {
          result.error = error?.name ?? "Error";
          // Only the built-in scenario is known to be safe to capture without masks.
          if (scenario === workbenchSearch) await shot("failure").catch(() => {});
          console.error(`${viewport.width}x${viewport.height}`, error);
        }
      } finally {
        await context.close();
      }
    }
    if (remoteSha) verifyDesktop(remoteSha);
    if (index.results.some(result => !result.passed)) throw new Error("部分视口验证失败，检查各自的截图和断言");
    index.completed = true;
  } finally {
    try {
      await browser?.close();
    } finally {
      await server.close();
      await writeFile(path.join(out, "index.json"), JSON.stringify(index, null, 2) + "\n", { flag: "wx" });
      console.log(path.relative(process.cwd(), path.join(out, "index.json")));
    }
  }
  return index;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [reportDir, scope, ...rest] = process.argv.slice(2);
  if (!reportDir || !/^(\d+|remote-[a-f0-9]+)$/.test(scope) || rest.length) {
    throw new Error("用法  node capture-ui.mjs 事项目录 轮次或remote-完整SHA");
  }
  const target = scope.startsWith("remote-") ? { remoteSha: scope.slice(7) } : { round: Number(scope) };
  await captureUi({ reportDir, ...target });
}
