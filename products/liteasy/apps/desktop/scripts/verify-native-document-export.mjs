import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { createLocalClientProfile, desktopDir, localClientEnvironment } from "./localClientProfile.mjs";

assert.ok(process.platform === "win32" || process.platform === "darwin", "Run on native Windows or macOS.");
assert.ok(process.platform !== "darwin" || process.arch === "arm64", "Use native Apple Silicon Node.");
const win = process.platform === "win32";
const debugBin = join(desktopDir, "src-tauri", "target", "debug", win ? "liteasy-agent.exe" : "liteasy-desktop");
const profile = await createLocalClientProfile();
try {
  const marker = "Liteasy native export compatibility.";
  const source = join(profile.root, "fixtures", "native-report.md");
  const output = join(profile.root, "fixtures", "native-report.pdf");
  const paragraphs = Array.from({ length: 100 }, (_, i) => `第 ${i + 1} 段中文正文与 English text.`);
  await writeFile(source, ["# Native PDF", marker, ...paragraphs].join("\n\n"));
  const result = spawnSync(debugBin, [
    "--agent-cli", "document-export", "--input", source, "--format", "pdf", "--output", output
  ], {
    env: { ...localClientEnvironment(process.env, profile.root),
      ...(win ? { WEBVIEW2_USER_DATA_FOLDER: join(profile.root, "webview") } : {}) },
    cwd: desktopDir,
    encoding: "utf8",
    timeout: 100_000
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const { ok, outcome } = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(ok, true);
  assert.equal(outcome.status, "saved");
  const pdf = await readFile(output);
  const receipt = outcome.record.receipt;
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.equal(createHash("sha256").update(pdf).digest("hex"), receipt.sha256);
  assert.match(receipt.renderer, win ? /^WebView2\// : /^WKWebView\//);
  console.log(JSON.stringify({
    os: process.platform, arch: process.arch, node: process.version,
    renderer: receipt.renderer, byteLength: receipt.byteLength, sha256: receipt.sha256
  }, null, 2));
} finally {
  await rm(profile.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
}
