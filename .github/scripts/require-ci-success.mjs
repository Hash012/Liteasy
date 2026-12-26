import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { requireReading, scenario } from "./pdf-reading.mjs";

// Only static commands are rendered in Markdown. Never interpolate a PR filename.
function reproductions(plan) {
  const controlScan = "node products/liteasy/apps/desktop/scripts/check-ui-controls.mjs";
  const companion = path => "(test ! -f " + path + " || node --test " + path + ")";
  const commands = list => list.filter(Boolean).join(" && ");
  return {
    frontend: commands([
      "cd products/liteasy/apps/desktop", "npm run ci:contracts",
      plan.desktop.content ? "npm run ci:content" : plan.desktop.scanContent && "node scripts/check-content-boundaries.mjs", plan.desktop.exports && "npm run ci:export",
      plan.desktop.ui ? "npm run ci:ui" : plan.desktop.controls && "node scripts/check-ui-controls.mjs",
      "npm run build", "npm run ci:smoke",
    ]),
    windows: commands([
      "npm run verify:tauri-resources --prefix products/liteasy/apps/desktop -- --require-git-tracked",
      "node .github/scripts/run-client-tests.mjs windows", "cd products/liteasy/apps/desktop",
      "cargo check --locked --all-targets --no-default-features --manifest-path src-tauri/Cargo.toml",
      "npm run build", "cargo test --locked --manifest-path src-tauri/Cargo.toml",
    ]),
    mobile: commands([
      "node .github/scripts/run-client-tests.mjs mobile",
      plan.browser && "node .github/scripts/run-client-tests.mjs mobile-browser",
      "cd products/liteasy/apps/mobile", "npm run build",
      plan.native && "cargo test --locked --manifest-path ../../packages/annotation-sync/Cargo.toml",
    ]),
    account: commands([
      plan.services && "node .github/scripts/run-account-boundary-suite.mjs services-unit",
      plan.clients?.includes("admin") && "node .github/scripts/run-account-boundary-suite.mjs admin",
      plan.services && "node .github/scripts/run-account-boundary-suite.mjs services-postgres",
      plan.services && "node .github/scripts/account-postgres-cases.mjs",
    ]),
    site: commands([plan.controlJob === "site" && controlScan, "cd products/marketing", "npm test", "npm run verify:browser"]),
    tools: commands([
      ...["md-to-pdf","smoke-dev-cloud","verify-filesystem-release-evidence"].map(name =>
        plan.toolTests?.includes(name) && "node --test development/scripts/" + name + ".test.mjs"),
      plan.toolTests?.includes("md-to-pdf") && companion("development/scripts/md-to-pdf-lib.test.mjs"),
      plan.toolTests?.includes("capture-ui") && "(cd products/liteasy/apps/desktop && npm ci && npx playwright install --with-deps chromium)",
      plan.toolTests?.includes("capture-ui") && "node --test .agents/skills/adversarial-audit/scripts/capture-ui.test.mjs",
      plan.toolTests?.includes("capture-ui") && companion(".agents/skills/adversarial-audit/scripts/workbench-search.test.mjs"),
      plan.workflow && "bash .github/scripts/lint-workflows.sh && node --test .github/scripts/*.test.mjs",
      plan.recommendations && "npm test --prefix products/liteasy/packages/recommendation-core",
      plan.apiDependencies && "npm ci --prefix products/liteasy/services/api --no-audit --no-fund",
      plan.fixtures?.includes("math") && "node --test products/liteasy/services/api/src/interactiveMathVisualizationCompilers.test.mjs",
      plan.fixtures?.includes("static-science") && "node --test products/liteasy/services/api/src/staticScienceVisualizationCompilers.test.mjs",
      plan.fixtures?.includes("process-raster") && "node --test products/liteasy/services/api/src/processRasterVisualizationCompilers.test.mjs",
      plan.fixtures?.some(name => ["static-science", "process-raster"].includes(name)) && "node --test products/liteasy/services/api/src/visualizationProviderProposal.test.mjs",
      plan.fixtures?.includes("literature") && "node --test products/liteasy/services/api/src/literatureMetadata.test.mjs products/intuecho/services/api/src/literatureIdentityConformance.test.mjs",
      plan.deployment && "node --test deployment/local/*.test.mjs deployment/staging/*.test.mjs",
      plan.reviewMcp && "npm ci --prefix products/liteasy/services/review-mcp --no-audit --no-fund",
      plan.reviewMcp && "npm test --prefix products/liteasy/services/review-mcp",
      plan.agents && "node --test development/scripts/agent-check.test.mjs development/scripts/agent-check/*.test.mjs",
      plan.controlJob === "tools" && controlScan,
    ]),
    forum: "cd products/intuecho && npm test --workspace=@intuecho/web && npm run build --workspace=@intuecho/web",
    connector: "cd products/liteasy-connector && npm test && npm run setup:upstream && npm run build && LANG=C.UTF-8 npm run test:browser",
    devcloud: "npm test --prefix development/dev-cloud",
  };
}

export function requireCiSuccess(results, log = () => {}) {
  if (results?.policy?.result !== "success") throw new Error("Missing or failed policy. Check the candidate and Git history.");
  const { jobs, ...plan } = JSON.parse(results.policy.outputs?.plan ?? "null") ?? {};
  if (!jobs || typeof jobs !== "object" || Array.isArray(jobs) || !plan.desktop) throw new Error("Missing CI plan");
  const reproduce = reproductions(plan);
  const failed = [];
  if (plan.incomplete) failed.push("missing cumulative baseline");
  const reading = plan.desktop.reading;
  if (reading !== null && (!reading || !jobs[reading.job] || !["frontend", "windows"].includes(reading.job) ||
      reading.scenario !== scenario || !Array.isArray(reading.reasons) || !reading.reasons.length)) {
    failed.push("invalid PDF reading plan");
  }
  for (const job of ["frontend", "windows"]) {
    const outputs = results[job]?.outputs;
    if (reading?.job !== job) {
      if (outputs?.reading || outputs?.readingBuild) failed.push(job + "/unexpected reading");
      continue;
    }
    try {
      const build = requireReading(outputs, plan.candidate, job);
      log("- 中文 PDF 离线阅读 · " + reading.reasons.join("、") + " · " + build.platform + " · " + build.commit +
        " · 尝试 #" + build.attempt + " · 资源 " + build.digest + " · 中文1");
    } catch (error) {
      failed.push(job + "/reading " + error.message);
      log("- 中文 PDF 离线阅读未通过 · 查看 " + job + " 构建和 pdf-reading 报告。使用同一份 dist 和报告执行 `npm run verify:pdf-reading -- --replay <report.json>`。");
    }
  }
  if (!reading) log("- 当前范围未要求生产构建中文 PDF 阅读。");
  if (jobs.windows) {
    const evidence = results.windows?.outputs;
    if (!/^[a-f0-9]{40}$/.test(plan.candidate) || evidence?.host !== plan.candidate) failed.push("windows/host missing or stale");
    if (evidence?.installer) failed.push("windows/unexpected installer");
  }
  if (jobs.mobile) {
    const evidence = results.mobile?.outputs;
    if (!/^[a-f0-9]{40}$/.test(plan.candidate) || evidence?.unit !== plan.candidate) failed.push("mobile/unit missing or stale");
    if (evidence?.apk) failed.push("mobile/unexpected apk");
    if (evidence?.browser !== (plan.browser ? plan.candidate : "skipped")) failed.push("mobile/browser missing or stale");
  }
  if (jobs.frontend) {
    const layers = results.frontend?.outputs ?? {};
    const expected = {
      contracts: "success",
      unit: plan.desktop.browserOnly ? "skipped" : "success",
      browser: plan.desktop.ui ? "success" : "skipped",
    };
    for (const [layer, required] of Object.entries(expected)) {
      if (layers[layer] === required) continue;
      failed.push("frontend/" + layer + " " + (layers[layer] ?? "missing"));
      // The aggregate cannot infer uploaded files from a matrix result. Only
      // the failed shard can provide an exact replay command after its upload.
      if (layer !== "contracts" && layers.contracts !== "success") continue;
      const split = layer === "unit" ? plan.desktop.allUnits : plan.desktop.twoShards;
      let hint = "`" + reproduce.frontend + "`";
      if (layer !== "contracts") {
        hint = "先查分片的安装、执行和上传日志。有可重放计划时，步骤摘要会给出命令。";
        if (layer === "browser" && split) {
          hint += "两片均成功时查看 Verify combined browser coverage 日志。汇总需要同一提交的两份浏览器报告，缺失时重新运行两片。";
        }
        if (layer === "unit" && split) hint += "查看合并覆盖日志，确认两份单测报告和完整发现清单一致。";
        if (!split) hint += "本地预览 `node .github/scripts/run-desktop-tests.mjs " + layer + " 0`。";
      }
      log("- frontend/" + layer + " · " + (layers[layer] ?? "missing") + " · " + hint);
    }
  }
  for (const [name, reason] of Object.entries(jobs)) {
    if (!Object.hasOwn(reproduce, name) || !reason) throw new Error("Invalid task in CI plan");
    const result = results[name]?.result ?? "missing";
    log("- " + name + " · " + reason + " · " + result + (result === "success" || name === "frontend" ? "" : " · `" + reproduce[name] + "`"));
    if (name === "account" && plan.services && result !== "success") log("  - 数据库步骤仅可使用工作流定义的本机隔离测试库及相应环境变量。");
    if (result !== "success") failed.push(name + " " + result);
  }
  for (const [name, job] of Object.entries(results)) {
    if (name !== "policy" && !Object.hasOwn(jobs, name) && job.result !== "skipped") failed.push("unexpected " + name);
  }
  if (failed.length) throw new Error("CI did not complete successfully: " + failed.join(", "));
  if (!Object.keys(jobs).length) log("No additional tasks selected. See the scope check for details.");
}

// Diagnostics are advisory. A missing API response must never turn a failed
// candidate green, or replace the original validation error.
export function describeFailure(jobs, env) {
  const current = jobs.filter(job => String(job.run_id) === env.GITHUB_RUN_ID &&
    String(job.run_attempt) === env.GITHUB_RUN_ATTEMPT && job.name !== "CI ready");
  const cancelled = current.filter(job => job.conclusion === "cancelled").length;
  const failures = current.flatMap(job => (job.steps ?? [])
    .filter(step => step.conclusion === "failure" && Number.isFinite(Date.parse(step.completed_at)))
    .map(step => ({ job, step })));
  const [first] = failures.sort((a,b) => Date.parse(a.step.completed_at) - Date.parse(b.step.completed_at));
  if (!first) return "未找到本次尝试的失败步骤，检查任务依赖和报告是否完整。取消 " + cancelled + " 项。";
  const { job, step } = first;
  const phase = /checkout|setup|set up|pull image|install (?:chromium|chinese fonts|dependencies)|npm ci/i.test(step.name)
    ? "准备" : /upload|download|coverage|require each/i.test(step.name) ? "报告"
    : /read and highlight|verify:pdf-reading/i.test(step.name) ? "阅读" : /build|compile and link/i.test(step.name) ? "构建" : "验证";
  const url = env.GITHUB_SERVER_URL + "/" + env.GITHUB_REPOSITORY + "/actions/runs/" + job.run_id + "/job/" + job.id;
  const label = (job.name + " / " + step.name).replace(/[^\p{L}\p{N} .@/_-]/gu, " ").slice(0, 220);
  return "最早失败的" + phase + "步骤 [" + label + "](" + url + ")。取消 " + cancelled + " 项。";
}

export function attemptSummary(jobs, env, passed) {
  const lines = [];
  let failedBefore = false;
  for (let i = 1; i <= Number(env.GITHUB_RUN_ATTEMPT); i++) {
    const current = jobs.filter(job => String(job.run_id) === env.GITHUB_RUN_ID && Number(job.run_attempt) === i);
    const tasks = current.filter(job => job.name !== "CI ready");
    const last = i === Number(env.GITHUB_RUN_ATTEMPT);
    const failure = last ? !passed : current.some(job => ["failure","timed_out"].includes(job.conclusion));
    const cancelled = current.some(job => job.conclusion === "cancelled");
    const success = last ? passed : current.some(job => job.name === "CI ready" && job.conclusion === "success");
    const status = failure ? "未通过" : cancelled ? "取消" : !success ? "未取得结论"
      : i === 1 ? "首轮通过" : failedBefore ? "重跑恢复" : "重跑通过";
    const elapsed = tasks.filter(job => job.started_at && job.completed_at && job.conclusion !== "skipped")
      .reduce((sum, job) => sum + Math.max(0, Date.parse(job.completed_at) - Date.parse(job.started_at)), 0);
    const skipped = tasks.filter(job => job.conclusion === "skipped").length;
    const details = failure ? " · " + describeFailure(current, { ...env, GITHUB_RUN_ATTEMPT:String(i) }) : "";
    lines.push("- 尝试 #" + i + " · " + status + (tasks.length ? " · 已结束任务累计 " + Math.round(elapsed / 1000) +
      " s · 跳过 " + skipped + " 项" : " · 无任务明细") + details);
    failedBefore ||= failure;
  }
  return lines;
}

async function diagnostics(log, env, passed) {
  const { GITHUB_API_URL:api, GITHUB_REPOSITORY:repo, GITHUB_RUN_ID:run, GITHUB_RUN_ATTEMPT:attempt, GITHUB_TOKEN:token } = env;
  if (!api || !repo || !token || !run || !attempt) return;
  try {
    const jobs = [];
    const signal = AbortSignal.timeout(5000);
    for (let page = 1; ; page++) {
      const response = await fetch(api + "/repos/" + repo + "/actions/runs/" + run + "/jobs?filter=all&per_page=100&page=" + page, {
        headers:{ Authorization:"Bearer " + token }, signal, redirect:"error"
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      jobs.push(...data.jobs);
      if (jobs.length === data.total_count) break;
      if (data.jobs.length !== 100 || jobs.length > data.total_count) throw new Error();
    }
    for (const line of attemptSummary(jobs, env, passed)) log(line);
  } catch {
    log("无法读取完整的尝试记录，请查看原始任务日志。");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const log = line => {
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + "\n");
  };
  try {
    const results = JSON.parse(process.env.CI_RESULTS);
    const plan = JSON.parse(results.policy?.outputs?.plan || "null");
    if (plan && plan.candidate !== process.env.GITHUB_SHA) throw new Error("CI plan does not match the current candidate");
    requireCiSuccess(results, log);
    if (Object.keys(plan.jobs).length || Number(process.env.GITHUB_RUN_ATTEMPT) > 1) await diagnostics(log, process.env, true);
  } catch (error) {
    log("本次验证未完成，查看各任务的安装步骤和上传的原始报告。");
    await diagnostics(log, process.env, false);
    throw error;
  }
}
