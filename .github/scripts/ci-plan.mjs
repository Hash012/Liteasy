import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDocument, selectChecks } from "./ci-scope.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }).trimEnd();
const sha = value => /^[a-f0-9]{40}$/.test(value) && !/^0+$/.test(value);
function diff(base, head) {
  return git("diff", "--no-renames", "--name-only", "-z", base, head, "--").split("\0").filter(Boolean);
}

export async function changedInputs(eventName, event, head, { compare = diff, ancestor = (a,b) => git("merge-base", a, b), baseline } = {}) {
  if (!sha(head)) throw new Error("Missing checked-out commit");
  if (eventName === "pull_request") {
    const { base, head: source, draft } = event.pull_request;
    const active = ["opened", "reopened", "synchronize", "ready_for_review"].includes(event.action) ||
      (event.action === "edited" && event.changes?.base);
    if (draft || !active) {
      throw new Error("Inactive PR events must not produce a validation plan");
    }
    if (!sha(base?.sha) || !sha(source?.sha)) return { all: true };
    const fork = ancestor(base.sha, source.sha);
    return { base: base.sha, files: [...new Set([...compare(fork, source.sha), ...compare(base.sha, head)])] };
  }
  if (eventName === "merge_group") {
    const base = event.merge_group?.base_sha;
    return sha(base) ? { base, files: compare(base, head) } : { all: true };
  }
  if (eventName !== "push" || event.ref !== "refs/heads/main" || event.after !== head) throw new Error("Unexpected CI event or revision");
  const lookup = baseline ?? (await import("./ci-baseline.mjs")).mainBaseline;
  const { base, reused } = await lookup({ before: event.before, head });
  if (!sha(base)) return { all: true };
  return { base, reused, files: reused ? [] : compare(base, head) };
}

export function checkDocument(file) {
  if (!existsSync(file) || !lstatSync(file).isFile()) return; // deletion
  const body = readFileSync(file, "utf8").replace(/^\s*\x60\x60\x60[\s\S]*?^\s*\x60\x60\x60/gm, "");
  for (const [, href] of body.matchAll(/\]\(<?([^\s)>]+)>?\)/g)) {
    if (/^(?:[a-z][\w+.-]*:|#|\/)/i.test(href)) continue;
    const target = resolve(dirname(file), decodeURIComponent(href.split(/[?#]/)[0]));
    if (relative(".", target).startsWith("..") || !existsSync(target)) throw new Error(file + " 引用的文件不存在 " + href);
  }
}

async function main() {
  const head = git("rev-parse", "HEAD");
  if (head !== process.env.GITHUB_SHA) throw new Error("Checkout does not match the candidate SHA");
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const { base, all, reused, files = [] } = await changedInputs(process.env.GITHUB_EVENT_NAME, event, head);
  if (!reused) {
    const previous = base || event.before || event.pull_request?.base?.sha || event.merge_group?.base_sha;
    if (sha(previous)) {
      // A force-push may remove the old object. Missing history already expands the plan.
      let available = true;
      if (!base) {
        try { git("cat-file", "-e", previous); } catch { available = false; }
      }
      if (available) {
        execFileSync("git", ["diff", "--check", previous, head, "--"], { stdio: "inherit" });
        // Even the first broad main run must include newly added browser specs and links.
        if (all) files.push(...diff(previous, head));
      }
    }
    for (const file of files.filter(isDocument)) checkDocument(file);
  }
  const plan = selectChecks(files, { all });
  const lines = [reused ? "与已通过的 PR 合并候选一致，复用验证结果。" : "已检查变更范围及文件格式。"];
  for (const [job, reason] of Object.entries(plan.jobs)) lines.push("- " + job + " · " + reason);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
  appendFileSync(process.env.GITHUB_OUTPUT, "plan=" + JSON.stringify(plan) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
