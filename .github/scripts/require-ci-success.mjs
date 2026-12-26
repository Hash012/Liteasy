import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Only static commands are rendered in Markdown. Never interpolate a PR filename.
function reproductions(plan) {
  const controlScan = "node products/liteasy/apps/desktop/scripts/check-ui-controls.mjs";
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
      plan.toolTests?.includes("capture-ui") && "node --test .agents/skills/adversarial-audit/scripts/capture-ui.test.mjs",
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  requireCiSuccess(JSON.parse(process.env.CI_RESULTS), line => {
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + "\n");
  });
}
