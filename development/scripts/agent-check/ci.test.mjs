import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import test from "node:test";
import { selectChecks } from "../../../.github/scripts/ci-scope.mjs";
import { agentCheck } from "../agent-check.mjs";
import { runLocalChecks } from "./ci.mjs";

test("local execution is explicit and limited to the ci subcommand", async () => {
  for (const args of [[], ["rust"], ["ui"]]) assert.equal((await agentCheck([...args, "--run"])).exitCode, 2);
  const report = await agentCheck(["ci", "--base", "HEAD"]);
  assert.equal(report.exitCode, 0);
  assert.deepEqual(report.checks.map(item => item.id), ["ci"]);
});

test("local preflight uses the planned runners, isolates attempts and cannot inherit external test opt-ins", async t => {
  const inputs = ["development/test-data/pdf-selection/glyph-boundaries.pdf",
    "products/liteasy/apps/mobile/src/App.tsx", "products/liteasy/apps/desktop/src-tauri/src/main.rs"];
  const ci = selectChecks(inputs);
  const playwright = {
    PLAYWRIGHT_BASE_URL: "https://remote.test",
    PW_TEST_CONNECT_WS_ENDPOINT: "ws://remote.test", PW_TEST_CONNECT_HEADERS: "private",
    PW_TEST_CONNECT_EXPOSE_NETWORK: "<loopback>", pw_test_connect_ws_endpoint: "mixed-case"
  };
  const selenium = {
    SELENIUM_REMOTE_URL: "http://grid.test", SELENIUM_REMOTE_HEADERS: "private",
    SELENIUM_REMOTE_CAPABILITIES: "{}", selenium_remote_url: "mixed-case"
  };
  const connections = [playwright, selenium, { ...playwright, ...selenium }];
  const runs = new Set();
  for (const settings of connections) {
    const calls = [];
    const checks = [];
    const scope = { ci, base: "base", head: "head" };
    const check = async (id, fn) => checks.push([id, await fn()]);
    const environment = {
      ...settings, LITEASY_RESEARCH_LIVE_ENV: "secret", GITHUB_OUTPUT: "bad",
      PLAYWRIGHT_BROWSERS_PATH: "/local/browsers"
    };
    t.after(() => rmSync(scope.localEvidence, { recursive: true, force: true }));
    await runLocalChecks(scope, check, (exe, args, { env }) => {
      assert.equal(env.LITEASY_RESEARCH_LIVE_ENV, undefined);
      assert.equal(env.GITHUB_OUTPUT, undefined);
      assert.equal(env.PLAYWRIGHT_BASE_URL, undefined);
      assert.deepEqual(Object.keys(env).filter(key => /^PW_TEST_CONNECT_/i.test(key)), []);
      assert.deepEqual(Object.keys(env).filter(key => /^SELENIUM_REMOTE_/i.test(key)), []);
      assert.equal(env.PLAYWRIGHT_BROWSERS_PATH, "/local/browsers");
      if (args[1] === "browser") assert.equal(JSON.parse(env.DESKTOP_SCOPE).base, "base");
      calls.push(args.join(" "));
      return { status: args[1] === "mobile" ? 1 : 0 };
    }, environment);
    const path = scope.localEvidence;
    runs.add(path);
    assert.equal(JSON.parse(readFileSync(path + "/plan.json")).head, "head");
    assert.ok(checks.some(([id, result]) => id === "production-reading" && !result.skip));
    assert.ok(calls.includes(".github/scripts/run-desktop-tests.mjs browser 0"));
    assert.ok(!calls.includes(".github/scripts/run-desktop-tests.mjs unit 0"));
    assert.ok(calls.includes(".github/scripts/run-client-tests.mjs mobile-browser"));
    assert.equal(checks.find(([id]) => id === "mobile-unit")[1].findings[0].severity, "error");
    assert.match(checks.find(([id]) => id === "windows")[1].skip, /原生/);
  }
  assert.equal(runs.size, connections.length);
});

test("local PDF preflight builds once and never tests an old dist after a failed build", async t => {
  for (const failed of [false,true]) {
    const ci = selectChecks(["products/liteasy/apps/desktop/src/app/features/pdf/pdfDocumentLoader.ts"]);
    const scope = { ci, base:"base", head:"head" };
    const seen = new Map(), calls = [];
    await runLocalChecks(scope, async (id,fn) => seen.set(id,await fn()), (exe,args,options) => {
      if (args.includes("build")) {
        assert.match(options.cwd, /apps[\\/]desktop$/);
        assert.equal(options.env.LITEASY_CHECK_SHARED_SCHEMAS, "1");
        calls.push("build");
        return { status:failed ? 1 : 0 };
      }
      if (args.some(arg => arg.endsWith("verify-pdf-reading.mjs"))) calls.push("read");
      return { status:0 };
    });
    t.after(() => rmSync(scope.localEvidence, { recursive:true, force:true }));
    assert.deepEqual(calls,failed ? ["build"] : ["build","read"]);
    if (failed) assert.match(seen.get("production-reading").skip, /构建/);
  }
});
