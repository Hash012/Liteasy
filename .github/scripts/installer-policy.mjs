import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { requireReading } from "./pdf-reading.mjs";

export function selectBuild(eventName, event) {
  assert.equal(eventName, "workflow_dispatch", "Only a manual Build can request packages");
  const selected = (key) => [true, "true"].includes(event?.inputs?.[key]);
  const windows = selected("windows");
  const macos = selected("macos");
  const linux = selected("linux");
  const android = selected("android");
  const desktop = windows || linux || macos;
  assert.ok(desktop || android, "Choose at least one platform in Build.");
  const candidates = linux && macos ? "both" : linux ? "linux-x64" : macos ? "macos-arm64" : "";
  return { desktop, windows, candidates, android };
}

export function requireBuildSuccess(plan, results, candidate = process.env.GITHUB_SHA) {
  if (plan.candidates) {
    assert.equal(results?.select?.outputs?.candidates, plan.candidates, "select: candidate selection differs from dispatch");
    assert.equal(results?.["build-candidates"]?.outputs?.verified, plan.candidates, "build-candidates: incomplete platform evidence");
  }
  const required = {
    select: true,
    "test-desktop": plan.desktop,
    "build-windows": plan.windows,
    "build-candidates": Boolean(plan.candidates),
    "build-android": plan.android,
  };
  for (const [job, enabled] of Object.entries(required)) {
    const status = results?.[job]?.result;
    assert.equal(status, enabled ? "success" : "skipped", `${job}: ${status ?? "missing result"}`);
    const outputs = results?.[job]?.outputs;
    if ((job !== "build-windows" || !plan.windows) && (outputs?.reading || outputs?.readingBuild)) {
      throw new Error(job + ": unexpected production reading");
    }
  }
  if (plan.desktop) for (const layer of ["contracts","unit","browser"]) {
    assert.equal(results["test-desktop"].outputs?.[layer], "success", "test-desktop: missing " + layer);
  }
  if (plan.windows || plan.android) assert.match(candidate ?? "", /^[a-f0-9]{40}$/, "Missing build revision");
  const evidence = (job, fields) => {
    for (const field of fields) assert.equal(results[job].outputs?.[field], candidate, job + ": missing or stale " + field);
  };
  if (plan.windows) {
    evidence("build-windows", ["host", "installer"]);
    try {
      requireReading(results["build-windows"].outputs, candidate, "release");
    } catch (error) {
      throw new Error("build-windows: final PDF reading " + error.message);
    }
  }
  if (plan.android) evidence("build-android", ["unit", "browser", "apk"]);
}

function main() {
  let event;
  try {
    event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  } catch {
    throw new Error("Installer policy could not read a valid GitHub event.");
  }
  const plan = selectBuild(process.env.GITHUB_EVENT_NAME, event);
  const { GITHUB_REF: ref, DEFAULT_BRANCH: branch } = process.env;
  assert.ok(branch, "Cannot identify the default branch.");
  assert.match(ref ?? "", /^refs\/(heads|tags)\/.+$/, "Build requires a branch or tag.");
  const preview = ref.startsWith("refs/heads/") && ref !== "refs/heads/" + branch;
  if (preview) {
    assert.ok(plan.windows && !plan.candidates && !plan.android,
      "On a preview branch, select Windows only. Other platforms require the default branch or a tag on its history.");
  }
  if (process.argv[2] === "require-success") {
    // Recompute the requested set from the original dispatch, independently of job outputs.
    const results = JSON.parse(process.env.CI_RESULTS ?? "{}");
    assert.equal(results.select?.outputs?.preview, String(preview), "Build channel differs from the requested revision");
    requireBuildSuccess(plan, results);
    if (plan.windows) {
      assert.equal(results["build-windows"].outputs.preview, String(preview), "Unexpected Windows installer channel");
    }
    if (process.env.GITHUB_STEP_SUMMARY) {
      const lines = [(preview ? "Windows Preview · " : "Build · ") + process.env.GITHUB_SHA];
      if (preview) lines.push("- 仅供合入前验收。请在测试账号下使用独立样例资料，勿连接日常资料库。");
      if (plan.windows) lines.push("- Windows · 最终静态资源中文 PDF 阅读、宿主测试、NSIS 安装启动卸载和上传通过。");
      if (plan.candidates) lines.push("- " + plan.candidates + " · 已核对候选包结构、版本和校验和，未验证安装和阅读。");
      if (plan.android) lines.push("- Android · 调试包与设备测试包已上传，未进行真机验收。");
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
    }
    return;
  }
  const lines = Object.entries({ ...plan, preview }).map(([key, value]) => `${key}=${value}\n`);
  appendFileSync(process.env.GITHUB_OUTPUT, lines.join(""));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
