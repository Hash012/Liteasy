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

// Keep the consumers of reverted changes until a successful main candidate
// covers them. Follow the mainline, not every intermediate commit in each PR.
function mainHistory(base, head) {
  return git("log", "--first-parent", "--diff-merges=first-parent", "--format=", "--no-renames", "--name-only",
    "-z", base + ".." + head, "--").split("\0").filter(Boolean);
}

// The main tree before the scoped workflow was introduced. A cold start
// checks all jobs AND the cumulative diff since rollout, never just event.before.
function rolloutBase(head) {
  const anchor = "f8cba2a8ed79821568e6d884f6dd78d743d34723";
  try {
    git("merge-base", "--is-ancestor", anchor, head);
    return anchor;
  } catch {
    return null;
  }
}

export async function changedInputs(eventName, event, head, { compare = diff, history = mainHistory, ancestor = (a,b) => git("merge-base", a, b), baseline, recovery = rolloutBase } = {}) {
  if (!sha(head)) throw new Error("Missing checked-out commit");
  if (eventName === "pull_request") {
    const { base, head: source, draft } = event.pull_request;
    const active = ["opened", "reopened", "synchronize", "ready_for_review"].includes(event.action) ||
      (event.action === "edited" && event.changes?.base);
    if (draft || !active) {
      throw new Error("Inactive PR events must not produce a validation plan");
    }
    if (!sha(base?.sha) || !sha(source?.sha)) return { all:true, incomplete:true };
    const fork = ancestor(base.sha, source.sha);
    return { base: base.sha, files: [...new Set([...compare(fork, source.sha), ...compare(base.sha, head)])] };
  }
  if (eventName === "merge_group") {
    const base = event.merge_group?.base_sha;
    return sha(base) ? { base, files: compare(base, head) } : { all:true, incomplete:true };
  }
  if (eventName !== "push" || event.ref !== "refs/heads/main" || event.after !== head) throw new Error("Unexpected CI event or revision");
  const lookup = baseline ?? (await import("./ci-baseline.mjs")).mainBaseline;
  const { base, reused } = await lookup({ before: event.before, head });
  const cumulative = from => [...new Set([...compare(from, head), ...history(from, head)])];
  if (!sha(base)) {
    const anchor = recovery(head);
    return sha(anchor) ? { all:true, base:anchor, files:cumulative(anchor) } : { all:true, incomplete:true };
  }
  return { base, reused, files: reused ? [] : cumulative(base) };
}

// No dependency install in the policy job. Keep fenced and inline code out
// of the inline link/image scanner, including examples using longer delimiters.
function markdownText(body) {
  let fence, quoteDepth = 0;
  const blocks = [];
  const paragraph = [];
  // Code spans can cross a soft line break, never a paragraph boundary.
  function flush() {
    if (!paragraph.length) return;
    blocks.push(paragraph.join("\n").replace(/(?<![\\`])(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, ""));
    paragraph.length = 0;
  }
  const listIndents = [0];
  for (const raw of body.split(/\r?\n/)) {
    const quotes = raw.match(/^(?: {0,3}>[ \t]?)+/)?.[0] ?? "";
    const depth = quotes.split(">").length - 1;
    if (depth !== quoteDepth) {
      flush();
      quoteDepth = depth;
      listIndents.length = 1;
      fence = undefined;
    }
    const line = raw.slice(quotes.length).replace(/^[ \t]+/, whitespace => whitespace.replace(/\t/g, "    "));
    if (fence) {
      // An unclosed fence inside a list ends with that item.
      if (line.trim() && line.search(/\S/) < listIndents.at(-1)) fence = undefined;
      else {
        if (fence.test(line)) fence = undefined;
        continue;
      }
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    // Four spaces mark a code block relative to the current list item's content.
    const indent = line.length - line.trimStart().length;
    while (indent < listIndents.at(-1)) listIndents.pop();
    let content = line.slice(listIndents.at(-1));
    const marker = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?: {1,4}(?=\S|$)| )/.exec(content);
    if (marker) {
      flush();
      listIndents.push(listIndents.at(-1) + marker[0].length);
      content = content.slice(marker[0].length);
    }
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(content)?.[1];
    if (opening) {
      flush();
      fence = new RegExp("^ {0," + (listIndents.at(-1) + 3) + "}" + opening[0] + "{" + opening.length + ",}\\s*$");
      continue;
    }
    // Indented code cannot interrupt a paragraph.
    if (content.startsWith("    ") && !paragraph.length) continue;
    if (/^ {0,3}(?:#{1,6}(?:\s|$)|(?:=+|-+)\s*$)/.test(content)) {
      flush();
      paragraph.push(content);
      flush();
    } else paragraph.push(content);
  }
  flush();
  return blocks.join("\n\n");
}

export function checkDocument(file) {
  if (!existsSync(file) || !lstatSync(file).isFile()) return; // deletion
  const body = markdownText(readFileSync(file, "utf8"));
  const targets = [];
  // A reference definition does not create a link until the label is used.
  const definitions = new Map();
  const normalize = label => label.trim().replace(/\s+/g, " ").toLowerCase();
  // The destination may follow one line break, but not a blank paragraph.
  const text = body.replace(/^ {0,3}\[([^\[\]\n]+)\]:[ \t]*(?:\n[ \t]*)?(?:<([^>\n]+)>|(\S+)).*$/gm, (_, label, angled, bare) => {
    const key = normalize(label);
    if (!definitions.has(key)) definitions.set(key, angled ?? bare);
    return "";
  });
  if (definitions.size) {
    for (const [, title, label] of text.matchAll(/(?<!\\)\[([^\[\]\n]+)\](?:\[([^\[\]\n]*)\])?(?!\()/g)) {
      const target = definitions.get(normalize(label || title));
      if (target) targets.push(target);
    }
  }
  const link = /(?<!\\)\[(?:\\.|[^\[\]\\]|\[[^\[\]]*\])*\]\(\s*(?:<([^>\n]+)>|((?:\\.|[^\s()\\]|\((?:[^()\n]|\([^()\n]*\))*\))+))(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\([^()]*\)))?\s*\)/g;
  for (const [markup, angled, bare] of text.matchAll(link)) {
    targets.push(angled ?? bare);
    // A linked image has two destinations. The outer match consumes both.
    for (const [, image, path] of markup.slice(1).matchAll(link)) targets.push(image ?? path);
  }
  for (const targetHref of targets) {
    const href = targetHref.replace(/\\([()\\])/g, "$1");
    if (/^(?:[a-z][\w+.-]*:|#|\/)/i.test(href)) continue;
    const target = resolve(dirname(file), decodeURIComponent(href.split(/[?#]/)[0]));
    if (relative(".", target).startsWith("..") || !existsSync(target)) throw new Error(file + " 引用的文件不存在 " + href);
  }
}

async function main() {
  const head = git("rev-parse", "HEAD");
  if (head !== process.env.GITHUB_SHA) throw new Error("Checkout does not match the candidate SHA");
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const { base, all, reused, incomplete, files = [] } = await changedInputs(process.env.GITHUB_EVENT_NAME, event, head);
  if (!reused) {
    if (base) execFileSync("git", ["diff", "--check", base, head, "--"], { stdio: "inherit" });
    for (const file of files.filter(isDocument)) checkDocument(file);
  }
  const plan = selectChecks(files, { all });
  plan.candidate = head;
  if (incomplete) plan.incomplete = true;
  if (base) plan.desktop.base = base;
  const lines = [reused ? "与已通过的 PR 合并候选一致，复用验证结果。" : "已检查变更范围及文件格式。"];
  if (incomplete) lines.push("无法确定累计变更基线，本次结果不可复用。");
  else if (all) lines.push("从 CI 切换前的主线版本 " + base + " 重新检查累计改动。");
  for (const [job, reason] of Object.entries(plan.jobs)) lines.push("- " + job + " · " + reason);
  const reading = plan.desktop.reading;
  if (reading) lines.push("- " + reading.job + " · " + reading.scenario + " · " + reading.reasons.join("、"));
  if (plan.desktop.snapshots) lines.push("- 截图基线归入所属的浏览器用例。");
  if (plan.desktop.allSpecs) lines.push("- 变更清单过长，改为发现全部桌面浏览器用例及单测。");
  if (base && !reused) lines.push("比较基线 `" + base + "`，候选 `" + head + "`，尝试 #" + process.env.GITHUB_RUN_ATTEMPT + "。");
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
  appendFileSync(process.env.GITHUB_OUTPUT, "plan=" + JSON.stringify(plan) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
