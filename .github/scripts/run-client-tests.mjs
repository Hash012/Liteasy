import { execFileSync } from "node:child_process";
import { deepStrictEqual } from "node:assert";
import { appendFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { browserCases } from "./browser-report.mjs";
import { clientTestPath, verifyClientReport } from "./run-account-boundary-suite.mjs";

const suites = {
  windows: {
    app: "desktop",
    files: ["src/tests/tauriPlatformConfig.test.ts", "src/tests/tauriSecurityConfig.test.ts", "src/tests/useWindowControls.test.tsx"]
  },
  mobile: { app: "mobile", files: [] },
  "mobile-browser": { app: "mobile", files: [] }
};
const name = process.argv[2];
if (!Object.hasOwn(suites, name)) throw new Error("Expected windows, mobile or mobile-browser");
const { app, files } = suites[name];
const cwd = fileURLToPath(new URL("../../products/liteasy/apps/" + app + "/", import.meta.url));
const requireApp = createRequire(join(cwd, "package.json"));
const browser = name === "mobile-browser";
const runner = browser ? "playwright" : "vitest";
const manifest = requireApp.resolve(runner + "/package.json");
const cli = join(dirname(manifest), requireApp(manifest).bin[runner]);
const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
if (process.env.GITHUB_ACTIONS === "true" && process.env.GITHUB_SHA !== head) throw new Error("Unexpected client test checkout");
const reports = (process.env.GITHUB_ACTIONS !== "true" && process.env.LITEASY_CI_RESULTS_DIR) || join(cwd, "test-results");
const output = join(reports, name + ".json");
mkdirSync(dirname(output), { recursive: true });
rmSync(output, { force: true });
for (const file of files) {
  if (!statSync(join(cwd, file), { throwIfNoEntry: false })?.isFile()) throw new Error("Missing " + file);
}
const args = browser
  ? ["test", "--forbid-only", "--reporter=line,json", "--update-snapshots=none", "--output=" + join(reports, "mobile-browser")]
  : ["run", ...files, "--allowOnly=false", "--reporter=default", "--reporter=json", "--outputFile.json=" + output];
const discovered = JSON.parse(execFileSync(process.execPath, [cli, ...(browser
  ? ["test", "--forbid-only", "--list", "--reporter=json"]
  : ["list", ...files, "--allowOnly=false", "--json"])], {
  cwd, encoding: "utf8", env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: "", PLAYWRIGHT_JSON_OUTPUT_NAME: "" }
}));
const cases = browser ? browserCases(discovered, [], true)
  : discovered.map(test => JSON.stringify([clientTestPath(test.file, cwd), test.name])).sort();
if (!cases.length) throw new Error("Empty client test discovery");
writeFileSync(join(reports, name + "-plan.json"), JSON.stringify({
  name, commit:head, run:process.env.GITHUB_RUN_ID, attempt:process.env.GITHUB_RUN_ATTEMPT, cases
}));
execFileSync(process.execPath, [cli, ...args], {
  cwd, stdio: "inherit", env: browser ? { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: output } : process.env
});
const report = JSON.parse(readFileSync(output, "utf8"));
if (browser) {
  deepStrictEqual(browserCases(report), cases);
} else {
  verifyClientReport(report, files, cwd);
  const actual = report.testResults.flatMap(suite => suite.assertionResults.map(test =>
    JSON.stringify([clientTestPath(suite.name, cwd), [...test.ancestorTitles, test.title].join(" > ")])));
  deepStrictEqual(actual.sort(), cases);
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, name + "=" + head + "\n");
