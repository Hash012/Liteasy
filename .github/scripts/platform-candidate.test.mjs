import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { candidateMatrix, createReport, collectArtifacts, readRustToolchain, requireCandidateSuccess, verifyCandidates } from "./platform-candidate.mjs";

const success = Object.fromEntries(["host", "frontend", "rust", "compile", "package", "inspect", "clean"].map((id) => [id, { outcome: "success" }]));
const metadata = { commit: "a".repeat(40), version: "0.1.32", node: "v22.23.2", rust: "rustc test", osVersion: "Ubuntu 24.04", runUrl: "https://example.invalid/run/1" };

test("candidate selection is explicit and rejects unexpected input", () => {
  assert.deepEqual(candidateMatrix("both").map((item) => item.id), ["linux-x64", "macos-arm64"]);
  assert.equal(candidateMatrix("linux-x64")[0].target, "x86_64-unknown-linux-gnu");
  assert.equal(candidateMatrix("macos-arm64")[0].runner, "macos-15");
  for (const input of [undefined, "", "windows", "macos-intel", "$(touch nope)"]) assert.throws(() => candidateMatrix(input));
});

test("Rust pin is read from the unchanged Windows workflow without a fallback", () => {
  assert.equal(readRustToolchain("env:\n      RUST_TOOLCHAIN: 1.98.1\n"), "1.98.1");
  for (const input of ["", "RUST_TOOLCHAIN: stable", "RUST_TOOLCHAIN: 1.98.1\nRUST_TOOLCHAIN: 1.98.2"]) assert.throws(() => readRustToolchain(input));
});

test("successful packaging never promotes native UI, installation or signing evidence", () => {
  const report = createReport(candidateMatrix("linux-x64")[0], success, metadata);
  assert.equal(report.checks.build.status, "passed");
  assert.equal(report.checks.rust_locked.status, "passed");
  for (const key of ["native_ipc", "native_window_file_events", "installer_smoke", "upgrade_recovery", "ad_hoc_signature", "signing", "notarization"]) {
    assert.equal(report.checks[key].status, "not_run", key);
    assert.equal(report.checks[key].used_mock, null);
  }
  assert.equal(report.release_ready, false);
  assert.equal(report.environment.webview, null);
});

test("macOS ad-hoc signature evidence follows artifact inspection and never counts as distribution signing", () => {
  const [candidate] = candidateMatrix("macos-arm64");
  for (const [outcome, expected] of [["success", "passed"], ["failure", "failed"], [undefined, "not_run"]]) {
    const report = createReport(candidate, { ...success, inspect: { outcome } }, metadata);
    assert.equal(report.checks.ad_hoc_signature.status, expected);
    assert.ok(report.checks.ad_hoc_signature.evidence_paths.includes("logs/inspect.log"));
    assert.equal(report.checks.signing.status, "not_run");
    assert.equal(report.checks.notarization.status, "not_run");
    assert.equal(report.release_ready, false);
  }
});

test("failed, cancelled, missing and skipped build requirements cannot report a build pass", () => {
  for (const id of Object.keys(success)) {
    for (const outcome of ["failure", "cancelled", "skipped", undefined]) {
      const report = createReport(candidateMatrix("linux-x64")[0], { ...success, [id]: { outcome } }, metadata);
      assert.notEqual(report.checks.build.status, "passed", `${id}: ${outcome}`);
    }
  }
});

test("candidate aggregate fails for every omitted required layer", () => {
  const jobs = Object.fromEntries(["select", "candidate"].map((id) => [id, { result: "success" }]));
  requireCandidateSuccess(jobs);
  for (const id of Object.keys(jobs)) {
    for (const result of ["skipped", "failure", "cancelled", undefined]) assert.throws(() => requireCandidateSuccess({ ...jobs, [id]: { result } }));
  }
});

function sampleBundle(bundles, candidate, version = metadata.version) {
  if (candidate.platform === "linux") {
    const root = path.join(bundles, "data");
    mkdirSync(path.join(root, "DEBIAN"), { recursive: true });
    mkdirSync(path.join(root, "usr/bin"), { recursive: true });
    writeFileSync(path.join(root, "DEBIAN/control"), [
      "Package: liteasy-desktop", "Version: " + version, "Architecture: amd64",
      "Maintainer: Example <test@example.invalid>", "Description: synthetic candidate", "",
    ].join("\n"));
    writeFileSync(path.join(root, "usr/bin/liteasy-desktop"), "synthetic test bytes");
    mkdirSync(path.join(bundles, "deb"), { recursive: true });
    execFileSync("dpkg-deb", ["--build", "--root-owner-group", root, path.join(bundles, "deb/Liteasy.deb")]);
  } else {
    const contents = path.join(bundles, "macos/Liteasy.app/Contents");
    mkdirSync(contents, { recursive: true });
    mkdirSync(path.join(bundles, "dmg"), { recursive: true });
    writeFileSync(path.join(contents, "Info.plist"),
      '<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>' + version + '</string></dict></plist>');
    writeFileSync(path.join(bundles, "dmg/Liteasy.dmg"), "synthetic dmg fixture");
  }
}

test("artifact records include exact bytes, SHA256 and revision and reject incomplete package sets", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "liteasy-candidate-"));
  try {
    const bundles = path.join(directory, "bundle");
    const output = path.join(directory, "output");
    sampleBundle(bundles, candidateMatrix("linux-x64")[0]);
    const bytes = readFileSync(path.join(bundles, "deb/Liteasy.deb"));
    const report = createReport(candidateMatrix("linux-x64")[0], success, metadata);
    const records = collectArtifacts(candidateMatrix("linux-x64")[0], bundles, output, report);
    assert.equal(records.length, 1);
    assert.equal(records[0].commit, metadata.commit);
    assert.equal(records[0].version, metadata.version);
    assert.equal(records[0].sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.equal(records[0].bytes, bytes.length);
    assert.deepEqual(readFileSync(path.join(output, "Liteasy.deb")), bytes);
    assert.equal(JSON.parse(readFileSync(path.join(output, "Liteasy.deb.metadata.json"))).report, "verification-report.json");
    assert.throws(() => collectArtifacts(candidateMatrix("macos-arm64")[0], bundles, output, report), /Missing/);
    assert.throws(() => collectArtifacts(candidateMatrix("linux-x64")[0], bundles, output, { ...report, checks: {} }), /passed/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("app artifact transport preserves synthetic executable modes and symlinks", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "liteasy-app-archive-"));
  try {
    const bundles = path.join(directory, "bundle");
    const app = path.join(bundles, "macos", "Liteasy.app", "Contents", "MacOS");
    const output = path.join(directory, "output");
    const extracted = path.join(directory, "extracted");
    mkdirSync(app, { recursive: true });
    sampleBundle(bundles, candidateMatrix("macos-arm64")[0]);
    mkdirSync(extracted);
    writeFileSync(path.join(app, "liteasy-desktop"), "synthetic executable fixture");
    chmodSync(path.join(app, "liteasy-desktop"), 0o755);
    symlinkSync("liteasy-desktop", path.join(app, "fixture-link"));
    const candidate = candidateMatrix("macos-arm64")[0];
    const records = collectArtifacts(candidate, bundles, output, createReport(candidate, success, metadata));
    assert.deepEqual(records.map((item) => item.format), ["app", "dmg"]);
    execFileSync("tar", ["-xzf", path.join(output, "Liteasy.app.tar.gz"), "-C", extracted]);
    const executable = path.join(extracted, "Liteasy.app", "Contents", "MacOS", "liteasy-desktop");
    assert.equal(lstatSync(executable).mode & 0o777, 0o755);
    assert.equal(readlinkSync(path.join(path.dirname(executable), "fixture-link")), "liteasy-desktop");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a non-passing candidate report persists the diagnostic and fails the process", t => {
  const temp = mkdtempSync(path.join(os.tmpdir(), "candidate-failed-"));
  t.after(() => rmSync(temp, {recursive:true,force:true}));
  const env = {...process.env, RUNNER_TEMP:temp, CANDIDATE_ID:"linux-x64", GITHUB_SHA:metadata.commit,
    GITHUB_STEP_SUMMARY:path.join(temp,"summary"), CANDIDATE_STEPS:JSON.stringify({...success, inspect:{outcome:"skipped"}})};
  assert.throws(() => execFileSync(process.execPath, [".github/scripts/platform-candidate.mjs","report"], {env, stdio:"pipe"}));
  const report = JSON.parse(readFileSync(path.join(temp,"liteasy-candidate/linux-x64/verification-report.json")));
  assert.equal(report.checks.build.status, "not_run");
  assert.deepEqual(report.artifacts, []);
});

test("verify the original platform set, successful steps, revision, version and uploaded package bytes", t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "candidate-aggregate-"));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const check = () => verifyCandidates("both", dir, {...metadata, runId:"1"});
  for (const candidate of candidateMatrix("both")) {
    const folder = path.join(dir, "Liteasy-" + candidate.id + "-candidate-" + metadata.commit + "-1");
    mkdirSync(folder);
    const report = createReport(candidate, success, metadata);
    const bundles = path.join(dir, "bundle");
    sampleBundle(bundles, candidate);
    report.artifacts = collectArtifacts(candidate, bundles, folder, report);
    const save = value => writeFileSync(path.join(folder,"verification-report.json"), JSON.stringify(value));
    save(report);
    if (candidate.platform === "linux") {
      assert.throws(check);
      continue;
    }
    check();
    for (const bad of [{artifacts:[]},{version:"stale"},{head_commit:"other"},{commands:report.commands.slice(1)},
      {artifacts:report.artifacts.slice(1)},{artifacts:[report.artifacts[0],report.artifacts[0]]}]) {
      save({...report,...bad});
      assert.throws(check);
    }
    save(report);
    writeFileSync(path.join(folder, report.artifacts[1].filename), "invalid");
    assert.throws(check);
  }
});

for (const candidate of candidateMatrix("both")) {
  test(candidate.id + " accepts a single flat download and rejects it for a two-platform request", t => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "candidate-flat-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const folder = path.join(dir, "download");
    sampleBundle(dir, candidate);
    const report = createReport(candidate, success, metadata);
    report.artifacts = collectArtifacts(candidate, dir, folder, report);
    writeFileSync(path.join(folder, "verification-report.json"), JSON.stringify(report));
    verifyCandidates(candidate.id, folder, { ...metadata, runId: "1" });
    assert.throws(() => verifyCandidates("both", folder, { ...metadata, runId: "1" }));
    assert.equal(report.artifacts[0].package_version, metadata.version);
  });

  test(candidate.id + " rejects older package contents even with consistent report and checksums", t => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "candidate-stale-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const folder = path.join(dir, "Liteasy-" + candidate.id + "-candidate-" + metadata.commit + "-1");
    sampleBundle(dir, candidate, "0.1.31");
    const report = createReport(candidate, success, metadata);
    assert.throws(() => collectArtifacts(candidate, dir, folder, report), /package version/);
    const stale = collectArtifacts(candidate, dir, folder, { ...report, version: "0.1.31" });
    report.artifacts = stale.map(item => ({ ...item, version: metadata.version, package_version: metadata.version }));
    writeFileSync(path.join(folder, "verification-report.json"), JSON.stringify(report));
    assert.throws(() => verifyCandidates(candidate.id, dir, { ...metadata, runId: "1" }), /package version/);
  });
}
