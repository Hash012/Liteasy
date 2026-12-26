import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const read = (relativePath) => readFileSync(new URL(relativePath, import.meta.url), "utf8");
const desktop = read("../workflows/desktop-ci.yml");
const frontend = read("../workflows/desktop-frontend.yml");
const windows = read("../workflows/desktop-windows.yml");
const manual = read("../workflows/build.yml");
const setup = read("../actions/setup-desktop/action.yml");

// actionlint validates YAML syntax and Actions expressions separately. These
// dependency-free checks inspect mapping blocks to protect CI's cost and trust
// boundaries; they can run before npm ci on a fresh checkout.
function block(text, name, indentation) {
  const lines = text.split(/\r?\n/);
  const header = `${" ".repeat(indentation)}${name}:`;
  const start = lines.findIndex((line) => line.trimEnd() === header);
  assert.notEqual(start, -1, `Missing YAML mapping: ${name}`);
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (line.trim() && !line.trimStart().startsWith("#") && line.search(/\S/) <= indentation) break;
    end += 1;
  }
  return lines.slice(start + 1, end).join("\n");
}

function value(text, name, indentation) {
  const prefix = `${" ".repeat(indentation)}${name}:`;
  const line = text.split(/\r?\n/).find((candidate) => candidate.startsWith(prefix));
  return line?.slice(prefix.length).trim();
}

function job(text, name) {
  return block(block(text, "jobs", 0), name, 2);
}

function steps(text, name) {
  const content = block(job(text, name), "steps", 4);
  return content.split(/^      - /m).slice(1).map((step) => `      - ${step}`);
}

function expression(input) {
  return input?.replace(/^\$\{\{\s*|\s*\}\}$/g, "").trim();
}

function list(input) {
  assert.match(input ?? "", /^\[.*\]$/);
  return input.slice(1, -1).split(",").map((item) => item.trim().replace(/^['"]|['"]$/g, ""));
}

function findStep(text, name, command) {
  const matched = steps(text, name).filter((step) => step.includes(command));
  assert.equal(matched.length, 1, `Expected one step containing ${command}`);
  return matched[0];
}

test("exactly one automatic entry point and one manual build entry point", () => {
  const events = block(desktop, "on", 0);
  assert.deepEqual(list(value(block(events, "push", 2), "branches", 4)), ["main"]);
  assert.equal(value(block(events, "push", 2), "tags", 4), undefined);
  assert.deepEqual(list(value(block(events, "pull_request", 2), "types", 4)).sort(),
    ["opened", "synchronize", "reopened", "edited", "ready_for_review", "converted_to_draft", "closed"].sort());
  assert.match(events, /^  merge_group:/m);
  assert.doesNotMatch(events, /paths:|workflow_dispatch|labeled/);
  const files = readdirSync(new URL("../workflows/", import.meta.url)).filter(file => /\.ya?ml$/.test(file));
  for (const file of files) {
    if (["desktop-ci.yml","build.yml"].includes(file)) continue;
    assert.deepEqual(block(read("../workflows/" + file), "on", 0).match(/^  \w+:/gm), ["  workflow_call:"], file);
  }
  assert.match(job(desktop, "policy"), /run: node \.github\/scripts\/ci-plan\.mjs/);
  assert.match(desktop, /run-name: CI \$\{\{ github\.event_name \}\} \$\{\{ github\.sha \}\}/);
});

test("Draft and metadata events neither run a candidate nor clobber the current validation", () => {
  const concurrency = block(desktop, "concurrency", 0);
  assert.match(value(concurrency, "group", 2), /edited.*!github\.event\.changes\.base.*github\.run_id.*pull_request\.number/);
  assert.equal(expression(value(concurrency, "cancel-in-progress", 2)), "github.event_name == 'pull_request'");
  const condition = value(job(desktop, "policy"), "if", 4);
  assert.match(condition, /!github\.event\.pull_request\.draft/);
  assert.match(condition, /action != 'closed'.*action != 'converted_to_draft'/);
  assert.match(condition, /action != 'edited' \|\| github\.event\.changes\.base/);
  assert.match(job(desktop, "ready"), /'No checks requested' \|\| 'CI ready'/);
});

const selected = ["frontend", "windows", "account", "mobile", "tools", "site", "forum", "connector", "devcloud"];
test("independent checks follow the shared plan and never request an installer", () => {
  for (const name of selected) {
    const call = job(desktop, name);
    assert.equal(value(call, "needs", 4), "policy");
    assert.equal(value(call, "if", 4), "needs.policy.result == 'success' && fromJSON(needs.policy.outputs.plan).jobs." + name);
  }
  assert.equal(value(job(desktop, "frontend"), "uses", 4), "./.github/workflows/desktop-frontend.yml");
  assert.equal(value(job(desktop, "windows"), "uses", 4), "./.github/workflows/desktop-windows.yml");
  assert.match(job(desktop, "windows"), /build-installer: false/);
  assert.match(job(desktop, "mobile"), /build-apk: false/);
  assert.doesNotMatch(desktop, /build-installer: true|build-apk: true|uses: .*desktop-platform-candidates/);
});

test("module-specific checks use the planned scanner and a UTF-8 environment for downloads", () => {
  assert.match(job(desktop, "site"), /controlJob == 'site'[^]*check-ui-controls\.mjs/);
  assert.match(job(desktop, "tools"), /controlJob == 'tools'[^]*check-ui-controls\.mjs/);
  assert.match(job(desktop, "tools"), /plan\)\.apiDependencies[^]*npm ci --prefix products\/liteasy\/services\/api[^]*deployment\/staging\/\*\.test\.mjs/);
  assert.match(job(desktop, "tools"), /plan\)\.reviewMcp[^]*review-mcp[^]*npm ci --no-audit --no-fund[^]*npm test/);
  assert.match(job(desktop, "connector"), /LANG: C\.UTF-8[^]*npm run setup:upstream[^]*npm run test:browser/);
});

test("desktop scope preserves mandatory checks, full mode and evidence for every shard", () => {
  for (const command of ["npm run ci:contracts", "npm run ci:smoke"]) {
    assert.equal(value(findStep(frontend, "contracts", command), "if", 8), undefined);
  }
  for (const [command, key] of [["content","content"],["export","exports"],["ui","ui"]]) {
    const step = findStep(frontend, "contracts", "run: npm run ci:" + command + "\n");
    assert.equal(value(step, "if", 8), "inputs.full-tests || fromJSON(inputs.scope)." + key);
  }
  assert.match(job(frontend,"contracts"), /run: npm run build/);
  assert.match(job(frontend,"contracts"), /node --test development\/scripts\/agent-check\/ui-control-sources/);
  assert.equal(value(job(frontend, "ui-browser"), "if", 4), "inputs.full-tests || fromJSON(inputs.scope).ui");
  assert.match(job(frontend, "ui-browser"), /apt-get install\b[^\n]*\bfonts-noto-cjk\b[^]*run-desktop-tests\.mjs browser/);
  for (const [name, type] of [["tests","unit"],["ui-browser","browser"]]) {
    const layer = job(frontend, name);
    assert.equal(value(layer, "needs", 4), "contracts");
    assert.match(layer, /fail-fast: false/);
    assert.match(layer, /inputs\.full-tests.*'\[1,2\]'.*'\[0\]'/);
    assert.ok(layer.includes("run-desktop-tests.mjs " + type + " ${{ matrix.shard }}"));
    assert.match(layer, /if-no-files-found: error/);
    const guidance = findStep(frontend, name, "summarize-failure " + type);
    assert.match(guidance, /steps\.validation\.outcome == 'failure'/);
    assert.match(guidance, /steps\.upload\.outcome/);
    assert.ok(layer.indexOf(guidance.trim()) > layer.indexOf("upload-artifact@"));
  }
  const options = block(block(block(frontend, "on", 0), "workflow_call", 2), "inputs", 4);
  assert.equal(value(block(options, "full-tests", 6), "default", 8), "false");
  assert.match(block(options,"scope",6), /"browser":"all"/);
});

test("Windows changes run actual host tests and reserve release linking and NSIS for Build", () => {
  const check = findStep(windows, "windows", "cargo check");
  assert.equal(expression(value(check, "if", 8)), "!inputs.build-installer");
  assert.match(check, /cargo check --locked --all-targets --no-default-features --manifest-path src-tauri\/Cargo\.toml/);
  for (const command of ["run: npm run build", "cargo test --locked"]) {
    assert.equal(value(findStep(windows, "windows", command), "if", 8), undefined);
  }
  for (const command of [
    "tauri -- build --no-bundle -- --locked",
    "tauri -- bundle --bundles nsis",
    "Get-FileHash",
    "name: Liteasy-windows-x64-installer",
    "run: ./scripts/benchmark-recommendations-windows.ps1",
    "run: ./scripts/verify-windows-installer.ps1",
  ]) {
    const step = findStep(windows, "windows", command);
    assert.equal(expression(value(step, "if", 8)), "inputs.build-installer", command);
  }
  const measurements = findStep(windows, "windows", "name: Liteasy-windows-recommendation-benchmark");
  assert.equal(expression(value(measurements, "if", 8)), "inputs.build-installer && always()");
  assert.match(measurements, /test-results\/recommendations-windows-benchmark\.json/);
  const productionSteps = steps(windows, "windows").filter((step) => step.includes("verify:production-assets"));
  assert.equal(productionSteps.length, 2);
  for (const step of productionSteps) {
    assert.equal(expression(value(step, "if", 8)), "inputs.build-installer");
    assert.equal(value(step, "run", 8), "npm run verify:production-assets -- --require-release-endpoints");
  }
  const options = block(block(block(windows, "on", 0), "workflow_call", 2), "inputs", 4);
  assert.equal(value(block(options, "build-installer", 6), "default", 8), "false");
});

test("the final production build cannot be overwritten by benchmark or test builds before packaging", () => {
  const pipeline = steps(windows, "windows");
  const benchmark = pipeline.findIndex((step) => step.includes("run: ./scripts/benchmark-recommendations-windows.ps1"));
  const release = pipeline.findIndex((step) => step.includes("tauri -- build --no-bundle -- --locked"));
  const bundle = pipeline.findIndex((step) => step.includes("tauri -- bundle --bundles nsis"));
  const startup = pipeline.findIndex((step) => step.includes("run: ./scripts/verify-windows-installer.ps1"));
  const upload = pipeline.findIndex((step) => step.includes("name: Liteasy-windows-x64-installer"));
  const build = pipeline.findIndex(step => step.includes("run: npm run build"));
  const [before, after] = pipeline.flatMap((step, i) => step.includes("verify:production-assets") ? [i] : []);
  assert.ok(build >= 0 && build < before && before < release && release < after && after < bundle);
  assert.ok(benchmark >= 0 && benchmark < release && release < bundle && bundle < startup && startup < upload);
  for (const step of pipeline.slice(release + 1, bundle)) {
    assert.doesNotMatch(step, /cargo (?:test|build|check)|benchmark-recommendations/);
  }
  const benchmarkScript = read("../../products/liteasy/apps/desktop/scripts/benchmark-recommendations-windows.ps1");
  assert.match(benchmarkScript, /cargo test[^\n]*--bin liteasy-desktop[^\n]*--no-run/);
  const startupEvidence = findStep(windows, "windows", "name: Liteasy-windows-installer-smoke");
  assert.equal(expression(value(startupEvidence, "if", 8)), "inputs.build-installer && always()");
  assert.match(startupEvidence, /test-results\/windows-installer-smoke\//);
});

test("development compilation has a real dev URL and keeps production features for installers", () => {
  const config = JSON.parse(read("../../products/liteasy/apps/desktop/src-tauri/tauri.conf.json"));
  assert.equal(new URL(config.build.devUrl).protocol, "http:");
  assert.equal(config.build.frontendDist, "../dist");
  const manifest = read("../../products/liteasy/apps/desktop/src-tauri/Cargo.toml");
  assert.match(manifest, /^default = \["custom-protocol"\]$/m);
  assert.match(manifest, /^custom-protocol = \["tauri\/custom-protocol"\]$/m);
  assert.doesNotMatch(windows, /(?:mkdir|New-Item|writeFile|Set-Content)[^\n]*\bdist\b/i);
});

test("the manual installer reuses both full validation layers without bypassing tests", () => {
  assert.match(block(manual, "on", 0), /^  workflow_dispatch:/m);
  assert.doesNotMatch(block(manual, "on", 0), /^  (?:push|pull_request):/m);
  const tests = job(manual, "test-desktop");
  const build = job(manual, "build-windows");
  assert.equal(value(tests, "uses", 4), value(job(desktop, "frontend"), "uses", 4));
  assert.equal(value(build, "uses", 4), value(job(desktop, "windows"), "uses", 4));
  assert.equal(value(block(tests, "with", 4), "full-tests", 6), "true");
  assert.equal(value(block(build, "with", 4), "build-installer", 6), "true");
  assert.deepEqual(list(value(build, "needs", 4)), ["select","test-desktop"]);
  assert.match(value(build, "if", 4), /needs.test-desktop.result == 'success'/);
});

test("the ready gate receives every requested layer even after failures or cancellations", () => {
  const gate = job(desktop, "ready");
  assert.equal(expression(value(gate, "if", 4)), "always() && needs.policy.result != 'skipped'");
  assert.deepEqual(list(value(gate, "needs", 4)), ["policy", ...selected]);
  const step = findStep(desktop, "ready", "node .github/scripts/require-ci-success.mjs");
  const env = block(step, "env", 8);
  assert.equal(expression(value(env, "CI_RESULTS", 10)), "toJSON(needs)");
  assert.equal(value(env, "BUILD_INSTALLER", 10), undefined);
});

test("shared setup installs the lockfile and workflows keep untrusted event text out of shell code", () => {
  assert.match(setup, /node-version-file: products\/liteasy\/apps\/desktop\/\.nvmrc/);
  assert.match(setup, /run: npm ci --no-audit --no-fund/);
  for (const file of readdirSync(new URL("../workflows/", import.meta.url)).filter(file => /\.ya?ml$/.test(file))) {
    const workflow = read("../workflows/" + file);
    assert.equal(value(block(workflow, "permissions", 0), "contents", 2), "read");
    assert.doesNotMatch(workflow, /pull_request_target|secrets: inherit|continue-on-error/);
    assert.doesNotMatch(workflow, /\$\{\{[^\n}]*(?:\.title|\.body|\.message|\.labels)[^\n}]*\}\}/);
    for (const match of workflow.matchAll(/^\s*(?:- )?uses: (\S+)/gm)) {
      assert.ok(match[1].startsWith("./") || /@[a-f0-9]{40}$/.test(match[1]), `Action must use a fixed commit: ${match[1]}`);
    }
  }
});

test("sharded browser results require aggregate coverage, including Build", () => {
  assert.match(frontend, /jobs\.coverage\.outputs\.checked/);
  const gate = job(frontend,"coverage");
  assert.match(gate, /needs: ui-browser/);
  assert.match(gate, /download-artifact@/);
  assert.match(gate, /run-desktop-tests\.mjs verify-browser/);
  assert.match(job(frontend,"contracts"), /check-content-boundaries\.mjs/);
});

test("configured tools and native host policies actually run", () => {
  for (const name of ["md-to-pdf","smoke-dev-cloud","verify-filesystem-release-evidence","capture-ui"]) {
    assert.ok(job(desktop, "tools").includes(name + ".test.mjs"));
  }
  assert.match(job(desktop,"tools"), /playwright install --with-deps chromium/);
  for (const file of ["literatureIdentityConformance", "literatureMetadata", "interactiveMathVisualizationCompilers"]) {
    assert.ok(job(desktop, "tools").includes(file + ".test.mjs"));
  }
  const client = read("./run-client-tests.mjs");
  assert.match(job(windows, "windows"), /run-client-tests\.mjs windows/);
  assert.match(client, /--allowOnly=false/);
  assert.match(client, /verifyClientReport\(/);
  for (const name of ["tauriPlatformConfig.test.ts","tauriSecurityConfig.test.ts","useWindowControls.test.tsx"]) {
    assert.ok(client.includes(name));
  }
  const android = read("../workflows/mobile-android.yml");
  assert.match(android, /run-client-tests\.mjs mobile/);
  assert.match(android, /run-client-tests\.mjs mobile-browser/);
  assert.match(client, /"test", "--forbid-only", "--reporter=line,json"/);
  assert.match(client, /browserCases\(report\)/);
  for (const path of ["universal/debug/app-universal-debug.apk","androidTest/universal/debug/app-universal-debug-androidTest.apk"]) {
    assert.ok(android.includes("test -s " + path));
    assert.ok(android.includes("app/build/outputs/apk/" + path));
  }
});

test("the Android package check fails if either output is missing or empty", async t => {
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { dirname, join } = await import("node:path");
  const temp = mkdtempSync(join(tmpdir(), "android-check-"));
  t.after(() => rmSync(temp, {recursive:true,force:true}));
  const step = findStep(read("../workflows/mobile-android.yml"), "android", "Require both Android packages");
  const command = step.split("run: |\n")[1];
  const files = ["universal/debug/app-universal-debug.apk","androidTest/universal/debug/app-universal-debug-androidTest.apk"];
  for (const [i, pair] of [[1,1],[1,0],[0,1],[1,null],[null,1]].entries()) {
    const cwd = join(temp, String(i));
    for (const [n, bytes] of pair.entries()) {
      const file = join(cwd, files[n]);
      mkdirSync(dirname(file), {recursive:true});
      if (bytes != null) writeFileSync(file, Buffer.alloc(bytes));
    }
    const result = spawnSync("bash", ["-e","-c",command], {cwd});
    assert.equal(result.status === 0, pair.every(Boolean));
  }
});

test("rerunning one failed shard or platform retains its successful siblings from the same run", () => {
  for (const [workflow, artifact] of [[frontend,"desktop-ui-browser-"], [read("../workflows/desktop-platform-candidates.yml"), "Liteasy-"]]) {
    const lines = workflow.split("\n").filter(line => line.includes(artifact) && /name: |pattern: /.test(line));
    assert.equal(lines.length, 2);
    for (const line of lines) assert.ok(line.endsWith("${{ github.run_id }}"), line);
    assert.match(workflow, /overwrite: true/);
  }
});

test("shared visualization fixtures exercise their compilers and the provider proposal contract", () => {
  const pipeline = steps(desktop, "tools");
  const install = findStep(desktop, "tools", "npm ci --prefix products/liteasy/services/api");
  assert.equal(expression(value(install, "if", 8)), "fromJSON(needs.policy.outputs.plan).apiDependencies");
  for (const [name, compiler] of [["math", "interactiveMath"], ["static-science", "staticScience"], ["process-raster", "processRaster"]]) {
    const selected = pipeline.filter(step => step.includes(".fixtures, '" + name + "'"));
    assert.ok(selected.every(step => pipeline.indexOf(step) > pipeline.indexOf(install)));
    assert.ok(selected.some(step => step.includes(compiler + "VisualizationCompilers.test.mjs")));
    if (name !== "math") assert.match(selected.join("\n"), /visualizationProviderProposal\.test\.mjs/);
  }
});
