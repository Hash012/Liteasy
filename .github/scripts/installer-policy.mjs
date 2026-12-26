import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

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

export function requireBuildSuccess(plan, results) {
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
  }
}

function main() {
  let event;
  try {
    event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  } catch {
    throw new Error("Installer policy could not read a valid GitHub event.");
  }
  const plan = selectBuild(process.env.GITHUB_EVENT_NAME, event);
  if (process.argv[2] === "require-success") {
    // Recompute the requested set from the original dispatch, independently of job outputs.
    requireBuildSuccess(plan, JSON.parse(process.env.CI_RESULTS ?? "{}"));
    return;
  }
  const lines = Object.entries(plan).map(([key, value]) => `${key}=${value}\n`);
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
