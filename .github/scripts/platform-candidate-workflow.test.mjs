import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readRustToolchain } from "./platform-candidate.mjs";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const workflow = read("../workflows/desktop-platform-candidates.yml");
const manual = read("../workflows/build.yml");
const mobile = read("../workflows/mobile-android.yml");

function mapping(text, name, indent) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trimEnd() === `${" ".repeat(indent)}${name}:`);
  assert.notEqual(start, -1, `Missing mapping: ${name}`);
  let end = start + 1;
  while (end < lines.length && (!lines[end].trim() || lines[end].trimStart().startsWith("#") || lines[end].search(/\S/) > indent)) end += 1;
  return lines.slice(start + 1, end).join("\n");
}

const jobs = mapping(workflow, "jobs", 0);
const candidate = mapping(jobs, "candidate", 2);
const build = mapping(manual, "jobs", 0);

test("manual Build reserves standard packages for the default branch and tags on its history", () => {
  const events = mapping(manual, "on", 0);
  assert.deepEqual([...events.matchAll(/^  (\w+):/gm)].map(([_, event]) => event), ["workflow_dispatch"]);
  const inputs = mapping(mapping(events, "workflow_dispatch", 2), "inputs", 4);
  for (const id of ["windows", "macos", "linux", "android", "use-rust-cache"]) {
    const input = mapping(inputs, id, 6);
    assert.match(input, /type: boolean/);
    assert.match(input, /default: false/);
  }
  const plan = mapping(build, "select", 2);
  assert.match(plan, /fetch-depth: 0/);
  assert.match(manual, /DEFAULT_BRANCH: \$\{\{ github\.event\.repository\.default_branch \}\}/);
  assert.match(plan, /node \.github\/scripts\/installer-policy\.mjs[^]*if: steps\.plan\.outputs\.preview != 'true'\n +run: git merge-base --is-ancestor HEAD "refs\/remotes\/origin\/\$DEFAULT_BRANCH"/);
  assert.match(plan, /preview: \$\{\{ steps\.plan\.outputs\.preview \}\}/);
  assert.match(mapping(build, "build-windows", 2), /preview: \$\{\{ needs\.select\.outputs\.preview == 'true' \}\}/);
  for (const source of [workflow, mobile, read("../workflows/desktop-windows.yml")]) {
    assert.deepEqual([...mapping(source, "on", 0).matchAll(/^  (\w+):/gm)].map(([_, event]) => event), ["workflow_call"]);
    assert.match(source, /github\.event_name != 'workflow_dispatch'/);
  }
  for (const source of [manual, workflow, mobile]) {
    assert.match(source, /permissions:\n  contents: read/);
    assert.doesNotMatch(source, /continue-on-error|secrets:|gh release|publish|\.head_commit|\.title|\.body|\.labels/);
    for (const match of source.matchAll(/^\s*(?:- )?uses: (\S+)/gm)) {
      assert.ok(match[1].startsWith("./") || /@[a-f0-9]{40}$/.test(match[1]), `Unpinned action: ${match[1]}`);
    }
  }
  assert.doesNotMatch(workflow, /desktop-windows\.yml|build-installer:|products\/(?:intuecho|marketing)|development\/dev-cloud|platform\/identity-service|services\/api/);
  assert.match(mapping(jobs, "select", 2), /CANDIDATE_SELECTION: \$\{\{ inputs\.platform \}\}/);
  assert.match(mapping(build, "build-candidates", 2), /platform: \$\{\{ needs\.select\.outputs\.candidates \}\}/);
});

test("native candidates reuse frontend validation and setup with default-feature locked production builds", () => {
  const frontend = mapping(build, "test-desktop", 2);
  assert.match(frontend, /needs: select/);
  assert.match(frontend, /uses: \.\/\.github\/workflows\/desktop-frontend\.yml/);
  assert.match(frontend, /full-tests: true/);
  assert.match(frontend, /if: needs\.select\.outputs\.desktop == 'true'/);
  assert.equal((manual.match(/uses: .*desktop-frontend\.yml/g) ?? []).length, 1);
  assert.doesNotMatch(workflow, /uses: .*desktop-frontend\.yml/);
  for (const platform of ["build-windows", "build-candidates"]) {
    const target = mapping(build, platform, 2);
    assert.match(target, /needs: \[select, test-desktop\]/);
    for (const layer of ["contracts", "unit", "browser"]) {
      assert.ok(target.includes("needs.test-desktop.outputs." + layer + " == 'success'"));
    }
    assert.match(target, /if: needs\.test-desktop\.result == 'success' && needs\.select\.outputs\./);
  }
  assert.match(candidate, /needs: select/);
  assert.match(candidate, /uses: \.\/\.github\/actions\/setup-desktop/);
  assert.match(candidate, /toolchain: \$\{\{ needs\.select\.outputs\.rust \}\}/);
  assert.match(readRustToolchain(read("../workflows/desktop-windows.yml")), /^\d+\.\d+\.\d+$/);
  const commands = [
    "platform-candidate.mjs host",
    "npm run build",
    'cargo test --locked --target "$CANDIDATE_TARGET"',
    'npm run tauri -- build --target "$CANDIDATE_TARGET" --no-bundle -- --locked',
    'npm run tauri -- bundle --target "$CANDIDATE_TARGET" --bundles "$CANDIDATE_BUNDLES"',
    "platform-candidate.mjs inspect",
    "check-clean.mjs package-lock.json src-tauri/Cargo.lock ../../packages/shared",
  ];
  const offsets = commands.map((command) => {
    const index = candidate.indexOf(command);
    assert.notEqual(index, -1, command);
    return index;
  });
  assert.deepEqual(offsets, [...offsets].sort((a, b) => a - b));
  assert.doesNotMatch(candidate, /--no-default-features|mkdir[^\n]*\bdist\b|--ignore|--skip/);
});

test("only the macOS candidate gets a larger Node heap and ad-hoc signing", () => {
  assert.match(candidate, /NODE_OPTIONS: \$\{\{ matrix\.id == 'macos-arm64' && '--max-old-space-size=6144' \|\| '' \}\}/);
  assert.match(candidate, /id: package\n[^]*if \[\[ "\$CANDIDATE_ID" == macos-arm64 \]\]; then\n\s+export APPLE_SIGNING_IDENTITY=-\n\s+fi\n\s+npm run tauri -- bundle/);
  assert.doesNotMatch(candidate, /--no-sign/);
});

test("native dependencies use segregated optional caches and no native node_modules cache", () => {
  const inputs = mapping(mapping(mapping(workflow, "on", 0), "workflow_call", 2), "inputs", 4);
  assert.match(mapping(inputs, "use-rust-cache", 6), /default: false/);
  assert.match(candidate, /if: \$\{\{ inputs\.use-rust-cache \}\}/);
  const key = candidate.split("\n").find((line) => line.includes("shared-key:"));
  for (const field of ["runner.os", "runner.arch", "matrix.target", "needs.select.outputs.rust", "test-release-default", "Cargo.lock", "package-lock.json"]) assert.ok(key.includes(field), field);
  assert.doesNotMatch(candidate, /path: .*node_modules/);
  assert.match(candidate, /cache-workspace-crates: false/);
});

test("outcomes and artifact evidence survive failures and skipped required jobs fail the aggregate", () => {
  assert.match(candidate, /name: Record actual outcomes and checksums\n        if: \$\{\{ always\(\) \}\}/);
  assert.match(candidate, /CANDIDATE_STEPS: \$\{\{ toJSON\(steps\) \}\}/);
  assert.match(candidate, /name: Upload candidate artifacts and evidence\n        if: \$\{\{ always\(\) \}\}/);
  assert.match(candidate, /if-no-files-found: error/);
  const ready = mapping(jobs, "ready", 2);
  assert.match(ready, /if: \$\{\{ always\(\) \}\}/);
  assert.match(ready, /needs: \[select, candidate\]/);
  const aggregate = mapping(build, "ready", 2);
  assert.match(aggregate, /if: always\(\) && needs\.select\.result == 'success'/);
  assert.match(aggregate, /needs: \[select, test-desktop, build-windows, build-candidates, build-android\]/);
  assert.match(aggregate, /CI_RESULTS: \$\{\{ toJSON\(needs\) \}\}/);
  assert.match(aggregate, /installer-policy\.mjs require-success/);
  assert.match(ready, /CI_RESULTS: \$\{\{ toJSON\(needs\) \}\}/);
  assert.match(ready, /platform-candidate.mjs require-success/);
});

test("Android host checks compile the app and test sources without producing APKs", () => {
  const android = mapping(mapping(mobile, "jobs", 0), "android", 2);
  const steps = mapping(android, "steps", 4).split(/^      - /m).slice(1);
  const step = (command) => {
    const matches = steps.filter((item) => item.includes(command));
    assert.equal(matches.length, 1, command);
    return matches[0];
  };
  assert.match(step("run-client-tests.mjs mobile-browser"), /if: inputs\.browser/);
  assert.match(step("run: npm run build"), /if: \$\{\{ !inputs\.build-apk \}\}/);
  assert.match(step("cargo test --locked"), /if: inputs\.native/);
  const link = step("cargo build --locked --lib --target aarch64-linux-android");
  assert.match(link, /if: inputs\.native && !inputs\.build-apk/);
  for (const key of ["TAURI_ANDROID_PROJECT_PATH", "WRY_ANDROID_KOTLIN_FILES_OUT_DIR", "CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER"]) {
    assert.ok(link.includes(key), key);
  }
  const test = step(":app:testUniversalDebugUnitTest");
  assert.match(test, /if: inputs\.native/);
  assert.match(test, /:app:compileUniversalDebugAndroidTestKotlin/);
  assert.match(test, /DavModelTest\.xml/);
  for (const command of ["npm run android:build", "verify-android-apk.py", ":app:assembleUniversalDebugAndroidTest", "name: Liteasy-android-debug-arm64"]) {
    assert.match(step(command), /^        if: inputs\.build-apk$/m, command);
  }
  const uploads = steps.filter(item => item.includes("actions/upload-artifact"));
  assert.equal(uploads.length, 2);
  assert.match(step("name: Liteasy-android-debug-arm64"), /actions\/upload-artifact/);
  const evidence = step("name: mobile-tests-");
  assert.match(evidence, /test-results\/mobile\*\.json/);
  assert.doesNotMatch(evidence, /\.apk|app\/build/);
  const buildAndroid = mapping(build, "build-android", 2);
  assert.match(buildAndroid, /needs: select\n    if: needs\.select\.outputs\.android == 'true'/);
  assert.match(buildAndroid, /build-apk: true\n      native: true\n      browser: true/);
});
