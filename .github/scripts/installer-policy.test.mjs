import { readingOutputs } from "./fixtures/reading.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { selectBuild, requireBuildSuccess } from "./installer-policy.mjs";
import { configurePreview } from "./installer-policy.preview.mjs";

const dispatch = (inputs) => selectBuild("workflow_dispatch", { inputs });
const marker = "`touch /tmp/pwned`\n[windows-installer] [build-installer] [macos-installer]\nwindows=true";
const oldRequest = {
  inputs: { windows: true, "build-installer": true },
  head_commit: { message: marker },
  pull_request: { title: marker, body: marker, labels: [{ name: "build-installer" }, { name: "windows-installer" }] },
};
for (const event of ["push", "pull_request", "merge_group", "issue_comment", "pull_request_target", undefined]) {
  test(`${event} can never request a build even with labels, messages or spoofed inputs`, () => {
    assert.throws(() => selectBuild(event, oldRequest), /manual/);
  });
}

test("a build requires a platform and accepts only explicit true values", () => {
  for (const inputs of [undefined, {}, { "build-installer": "true" }, { "use-rust-cache": true },
    { windows: false, macos: "false" }, { linux: "yes" }, { android: 1 }, { macos: marker }]) {
    assert.throws(() => dispatch(inputs));
  }
  assert.deepEqual(dispatch({ windows: true }), { desktop: true, windows: true, candidates: "", android: false });
  assert.deepEqual(dispatch({ android: "true", windows: "false" }), { desktop: false, windows: false, candidates: "", android: true });
  assert.equal(dispatch({ linux: "true" }).candidates, "linux-x64");
  assert.equal(dispatch({ macos: true }).candidates, "macos-arm64");
  assert.deepEqual(dispatch({ windows: true, macos: true, linux: true, android: true }),
    { desktop: true, windows: true, candidates: "both", android: true });
});

test("all 15 nonempty requests require each selected job and reject unintended builds", () => {
  const platforms = ["windows", "macos", "linux", "android"];
  for (let mask = 1; mask < 16; mask++) {
    const inputs = Object.fromEntries(platforms.map((id, i) => [id, Boolean(mask & (1 << i))]));
    const plan = dispatch(inputs);
    const expected = {
      select: true,
      "test-desktop": inputs.windows || inputs.macos || inputs.linux,
      "build-windows": inputs.windows,
      "build-candidates": inputs.macos || inputs.linux,
      "build-android": inputs.android,
    };
    const jobs = Object.fromEntries(Object.entries(expected).map(([id, run]) => [id, { result: run ? "success" : "skipped" }]));
    const sha = "1".repeat(40);
    jobs.select.outputs = {candidates:plan.candidates};
    if (plan.desktop) jobs["test-desktop"].outputs = { contracts:"success", unit:"success", browser:"success" };
    if (plan.android) jobs["build-android"].outputs = { unit:sha, browser:sha, apk:sha };
    if (plan.windows) jobs["build-windows"].outputs = { host:sha, installer:sha, ...readingOutputs(sha, "release") };
    if (plan.candidates) {
      jobs["build-candidates"].outputs = {verified:plan.candidates};
      for (const bad of [undefined, "", plan.candidates === "both" ? "linux-x64" : "both"]) {
        for (const [id, key] of [["select","candidates"], ["build-candidates","verified"]]) {
          assert.throws(() => requireBuildSuccess(plan, {...jobs,[id]:{result:"success", outputs:{[key]:bad}}},sha));
        }
      }
    }
    const verify = results => requireBuildSuccess(plan, results, sha);
    verify(jobs);
    for (const id of ["build-windows", "build-android", "test-desktop"]) {
      for (const field of Object.keys(jobs[id].outputs ?? {})) {
        for (const value of [undefined, "2".repeat(40), "skipped"]) {
          const outputs = { ...jobs[id].outputs, [field]:value };
          assert.throws(() => verify({ ...jobs, [id]:{ result:"success", outputs } }), new RegExp(id));
        }
      }
    }
    for (const [id, run] of Object.entries(expected)) {
      for (const result of ["failure", "cancelled", undefined, run ? "skipped" : "success"]) {
        assert.throws(() => verify({ ...jobs, [id]: { result } }), new RegExp(id));
      }
    }
  }
});

const scriptPath = fileURLToPath(new URL("./installer-policy.mjs", import.meta.url));

function fixture(t, event) {
  const directory = mkdtempSync(join(tmpdir(), "liteasy-installer-policy-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const eventPath = join(directory, "event.json");
  const outputPath = join(directory, "output.txt");
  writeFileSync(eventPath, JSON.stringify(event));
  writeFileSync(outputPath, "existing-output=preserved\n");
  return {
    eventPath, outputPath,
    env: { ...process.env, GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_EVENT_PATH: eventPath,
      GITHUB_OUTPUT: outputPath, GITHUB_REF: "refs/heads/main", DEFAULT_BRANCH: "main" },
  };
}

test("CLI emits only fixed boolean and candidate values, ignoring event text", (t) => {
  const input = fixture(t, { ...oldRequest, inputs: { linux: "true" } });
  const stdout = execFileSync(process.execPath, [scriptPath], { env: input.env, encoding: "utf8" });
  assert.equal(readFileSync(input.outputPath, "utf8"), "existing-output=preserved\ndesktop=true\nwindows=false\ncandidates=linux-x64\nandroid=false\npreview=false\n");
  assert.equal(stdout, "");
});

test("manual Windows builds classify the exact ref and never promote a branch to a standard installer", (t) => {
  const input = fixture(t, { inputs: { windows: "true" }, ref: "refs/heads/main" });
  for (const [ref, preview] of [["refs/heads/trunk", false], ["refs/tags/v1", false],
    ["refs/heads/main", true], ["refs/heads/TRUNK", true], ["refs/heads/codex/reader-motion", true]]) {
    writeFileSync(input.outputPath, "");
    execFileSync(process.execPath, [scriptPath], { env: { ...input.env, DEFAULT_BRANCH: "trunk", GITHUB_REF: ref } });
    assert.equal(readFileSync(input.outputPath, "utf8"),
      `desktop=true\nwindows=true\ncandidates=\nandroid=false\npreview=${preview}\n`);
  }
});

test("reject non-branch refs, unknown defaults and non-Windows branch requests before emitting any job", t => {
  for (const [ref, inputs, name = "main"] of [
    ["refs/pull/42/merge", { windows: true }], ["refs/heads/", { windows: true }],
    ["refs/heads/topic", { windows: true }, ""], ["refs/heads/topic", { windows:true, android:true }],
    ["refs/heads/topic", { linux:true }], ["refs/heads/topic", { windows:true, macos:true }],
  ]) {
    const input = fixture(t, { inputs });
    const result = spawnSync(process.execPath, [scriptPath], {
      env: { ...input.env, GITHUB_REF: ref, DEFAULT_BRANCH: name }, encoding: "utf8"
    });
    assert.equal(result.status, 1, ref);
    assert.match(result.stderr, /branch|Windows/);
    assert.equal(readFileSync(input.outputPath, "utf8"), "existing-output=preserved\n");
  }
});

test("CLI rejects empty selection and malformed event JSON without logging event content", (t) => {
  const input = fixture(t, { head_commit: { message: marker } });
  for (const contents of [readFileSync(input.eventPath, "utf8"), "secret-event-text [build-installer]"]) {
    writeFileSync(input.eventPath, contents);
    const result = spawnSync(process.execPath, [scriptPath], { env: input.env, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stderr, /secret-event-text|windows-installer|pwned/);
    assert.equal(readFileSync(input.outputPath, "utf8"), "existing-output=preserved\n");
  }
});

test("the Preview install has distinct identities and restores the exact original bytes", t => {
  const dir = mkdtempSync(join(tmpdir(), "liteasy-preview-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "tauri.conf.json");
  const source = readFileSync(new URL("../../products/liteasy/apps/desktop/src-tauri/tauri.conf.json", import.meta.url), "utf8");
  const original = JSON.parse(source);
  writeFileSync(file, source);
  configurePreview("apply", file, dir);
  const preview = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(preview.productName, "LiteasyPreview");
  assert.equal(preview.mainBinaryName, "liteasy-preview");
  assert.notEqual(preview.identifier, original.identifier);
  assert.deepEqual(preview.plugins["deep-link"].desktop.schemes, ["liteasy-preview"]);
  assert.deepEqual(preview.bundle, original.bundle);
  assert.equal(preview.version, original.version);
  assert.throws(() => configurePreview("apply", file, dir), /EEXIST/);
  const bytes = readFileSync(file);
  writeFileSync(file, "unexpected change");
  assert.throws(() => configurePreview("restore", file, dir), /changed during packaging/);
  assert.equal(readFileSync(file, "utf8"), "unexpected change");
  writeFileSync(file, bytes);
  configurePreview("restore", file, dir);
  assert.equal(readFileSync(file, "utf8"), source);
});

test("the final result must match both the dispatched channel and the installed package", t => {
  const input = fixture(t, { inputs: { windows: "true" } });
  const commit = "1".repeat(40);
  const verify = (ref, planned, installed) => {
    const jobs = {
      select: { result: "success", outputs: { preview: planned } },
      "test-desktop": { result: "success", outputs: { contracts: "success", unit: "success", browser: "success" } },
      "build-windows": { result: "success", outputs: { preview: installed, host: commit, installer: commit,
        ...readingOutputs(commit, "release") } },
      "build-candidates": { result: "skipped" }, "build-android": { result: "skipped" },
    };
    return spawnSync(process.execPath, [scriptPath, "require-success"], { encoding: "utf8", env: {
      ...input.env, GITHUB_REF: ref, GITHUB_SHA: commit, GITHUB_STEP_SUMMARY: input.outputPath,
      CI_RESULTS: JSON.stringify(jobs)
    } });
  };
  const branch = "refs/heads/codex/reader-motion";
  assert.equal(verify(branch, "true", "true").status, 0);
  assert.match(readFileSync(input.outputPath, "utf8"), /Windows Preview/);
  assert.equal(verify("refs/heads/main", "false", "false").status, 0);
  assert.match(verify(branch, "false", "false").stderr, /Build channel/);
  assert.match(verify(branch, "true", "false").stderr, /installer channel/);
  assert.match(verify("refs/heads/main", "false", "true").stderr, /installer channel/);
});

test("desktop structure checks cannot advertise Windows reading or use a pre-release receipt", () => {
  const sha = "1".repeat(40);
  const win = dispatch({windows:true});
  const jobs = { select:{result:"success"}, "build-android":{result:"skipped"}, "build-candidates":{result:"skipped"},
    "test-desktop":{result:"success",outputs:{contracts:"success",unit:"success",browser:"success"}},
    "build-windows":{result:"success",outputs:{host:sha,installer:sha,...readingOutputs(sha,"windows")}} };
  assert.throws(() => requireBuildSuccess(win, jobs, sha), /build-windows/);
  jobs["build-windows"].outputs = {host:sha,installer:sha,...readingOutputs(sha,"release")};
  requireBuildSuccess(win,jobs,sha);
  Object.assign(jobs["test-desktop"].outputs,readingOutputs(sha,"frontend"));
  assert.throws(() => requireBuildSuccess(win,jobs,sha), /test-desktop/);
});
