import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Only static commands are rendered in Markdown. Never interpolate a PR filename.
function reproductions(plan) {
  const controlScan = "node products/liteasy/apps/desktop/scripts/check-ui-controls.mjs";
  const commands = list => list.filter(Boolean).join(" && ");
  return {
    frontend: commands([
      "cd products/liteasy/apps/desktop", "npm run ci:contracts",
      plan.desktop.content && "npm run ci:content", plan.desktop.exports && "npm run ci:export",
      plan.desktop.ui ? "npm run ci:ui" : plan.desktop.controls && "node scripts/check-ui-controls.mjs",
      "npm run build", "npm run ci:smoke",
    ]),
    windows: "cd products/liteasy/apps/desktop && npm run build && cargo test --locked --manifest-path src-tauri/Cargo.toml",
    mobile: commands(["cd products/liteasy/apps/mobile", "npm test", plan.browser && "npm run test:browser", "npm run build",
      plan.native && "cargo test --locked --manifest-path ../../packages/annotation-sync/Cargo.toml"]),
    account: commands([
      plan.services && "node .github/scripts/run-account-boundary-suite.mjs services-unit",
      plan.clients?.includes("admin") && "node .github/scripts/run-account-boundary-suite.mjs admin",
      plan.services && "node .github/scripts/run-account-boundary-suite.mjs services-postgres",
      plan.services && "node .github/scripts/account-postgres-cases.mjs",
    ]),
    site: commands([plan.controlJob === "site" && controlScan, "cd products/marketing", "npm test", "npm run verify:browser"]),
    tools: commands([
      plan.workflow && "bash .github/scripts/lint-workflows.sh && node --test .github/scripts/*.test.mjs",
      plan.recommendations && "npm test --prefix products/liteasy/packages/recommendation-core",
      plan.deployment && "node --test deployment/local/*.test.mjs deployment/staging/*.test.mjs",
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
      const command = layer === "contracts" ? reproduce.frontend : "node .github/scripts/run-desktop-tests.mjs " + layer + " 0";
      log("- frontend/" + layer + " · " + (layers[layer] ?? "missing") + " · `" + command + "`");
    }
  }
  for (const [name, reason] of Object.entries(jobs)) {
    if (!Object.hasOwn(reproduce, name) || !reason) throw new Error("Invalid task in CI plan");
    const result = results[name]?.result ?? "missing";
    log("- " + name + " · " + reason + " · " + result + (result === "success" ? "" : " · `" + reproduce[name] + "`"));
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
