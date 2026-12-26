import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { browserCases } from "./browser-report.mjs";
import { verifyClientReport } from "./run-account-boundary-suite.mjs";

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
const output = join(cwd, "test-results", name + ".json");
mkdirSync(dirname(output), { recursive: true });
rmSync(output, { force: true });
for (const file of files) {
  if (!statSync(join(cwd, file), { throwIfNoEntry: false })?.isFile()) throw new Error("Missing " + file);
}
const args = browser
  ? ["test", "--forbid-only", "--reporter=line,json", "--output=test-results/mobile-browser"]
  : ["run", ...files, "--allowOnly=false", "--reporter=default", "--reporter=json", "--outputFile.json=" + output];
execFileSync(process.execPath, [cli, ...args], {
  cwd, stdio: "inherit", env: browser ? { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: output } : process.env
});
const report = JSON.parse(readFileSync(output, "utf8"));
if (browser) browserCases(report);
else verifyClientReport(report, files, cwd);
