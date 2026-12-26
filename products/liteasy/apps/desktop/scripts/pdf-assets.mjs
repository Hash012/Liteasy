import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chinesePdf } from "../src/tests/browser/chinesePdf.mjs";

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const dist = join(desktop, "dist");
export const evidence = resolve(process.env.LITEASY_CI_RESULTS_DIR || join(desktop, "test-results"), "production-pdf");
export const sha256 = value => createHash("sha256").update(value).digest("hex");
export const sample = sha256(chinesePdf());

export function candidate() {
  const sha = execFileSync("git", ["rev-parse","HEAD"], { cwd:desktop, encoding:"utf8" }).trim();
  if (process.env.GITHUB_ACTIONS === "true") assert.equal(sha, process.env.GITHUB_SHA, "wrong reading candidate");
  return sha;
}

// Compare to the locked installation, not merely the number of emitted files.
export function verifyPdfResources(directory, source = join(desktop,"node_modules/pdfjs-dist")) {
  function compare(input, output) {
    const file = join(directory, output);
    const stat = lstatSync(file, { throwIfNoEntry:false });
    if (!stat?.isFile() || !stat.size || !readFileSync(file).equals(readFileSync(join(source,input)))) {
      throw new Error("Missing or corrupt PDF resource " + output);
    }
  }
  for (const folder of ["cmaps","standard_fonts","wasm"]) {
    const names = readdirSync(join(source,folder));
    assert.ok(names.length, "Empty PDF dependency " + folder);
    for (const name of names) compare(folder + "/" + name, "pdfjs/" + folder + "/" + name);
  }
  const workers = readdirSync(join(directory, "assets")).filter(name => /^pdf\.worker-[\w-]+\.mjs$/.test(name));
  assert.equal(workers.length, 1, "Expected one production PDF worker");
  compare("legacy/build/pdf.worker.mjs", "assets/" + workers[0]);
}

export function assetManifest(directory) {
  const files = [];
  function visit(base) {
    for (const entry of readdirSync(join(directory,base), { withFileTypes:true })) {
      const file = base + entry.name;
      if (entry.isDirectory()) visit(file + "/");
      else {
        assert.ok(entry.isFile(), "Unsupported asset " + file);
        const bytes = readFileSync(join(directory,file));
        files.push([file, bytes.length, sha256(bytes)]);
      }
    }
  }
  visit("");
  files.sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0);
  return { files, digest:sha256(JSON.stringify(files)) };
}

export function checkBuild(build, directory, commit, fixture) {
  assert.equal(build.commit, commit, "PDF candidate mismatch");
  assert.equal(build.sample, fixture, "PDF sample mismatch");
  assert.equal(build.digest, assetManifest(directory).digest, "PDF output digest mismatch");
}

export function recordBuild(directory) {
  const { GITHUB_ACTIONS, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_OUTPUT, LITEASY_READING_STAGE } = process.env;
  const ci = GITHUB_ACTIONS === "true";
  if (ci && !LITEASY_READING_STAGE) return;
  // Source archives remain buildable. Without Git they cannot attest a candidate.
  if (!ci && !existsSync(resolve(desktop,"../../../../.git"))) {
    console.warn("No Git checkout. PDF build identity unavailable.");
    return;
  }
  const { files, digest } = assetManifest(directory);
  const build = { commit:candidate(), run:ci ? GITHUB_RUN_ID : "local", attempt:ci ? GITHUB_RUN_ATTEMPT : "1",
    stage:ci ? LITEASY_READING_STAGE : "local", platform:process.platform,
    id:randomUUID().replaceAll("-",""), digest, sample };
  mkdirSync(evidence,{ recursive:true });
  writeFileSync(join(evidence,"build.json"), JSON.stringify({ build, files },null,2));
  if (ci) appendFileSync(GITHUB_OUTPUT, "readingBuild=" + JSON.stringify(build) + "\n");
}

export function recordResourceFailure(error) {
  const { GITHUB_ACTIONS, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_OUTPUT, LITEASY_READING_STAGE } = process.env;
  if (GITHUB_ACTIONS !== "true" || !LITEASY_READING_STAGE) return;
  const failed = { commit:candidate(), run:GITHUB_RUN_ID, attempt:GITHUB_RUN_ATTEMPT, stage:LITEASY_READING_STAGE,
    platform:process.platform, phase:"resources", message:error.message.slice(0,500) };
  mkdirSync(evidence,{ recursive:true });
  writeFileSync(join(evidence,"failure.json"), JSON.stringify(failed,null,2));
  appendFileSync(GITHUB_OUTPUT,"readingFailure=true\n");
}
