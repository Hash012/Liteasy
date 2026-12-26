import { execFileSync } from "node:child_process";

const gitText = (...args) => execFileSync("git", args, { encoding: "utf8", timeout: 5000 }).trim();
const sha = value => typeof value === "string" && /^(?!0{40})[a-f0-9]{40}$/.test(value);
const workflow = "actions/workflows/desktop-ci.yml/runs";
const completed = item => item.status === "completed" && item.conclusion === "success";

// A successful workflow can consist entirely of skipped jobs. Check its own
// attempt explicitly, including the lightweight documentation path.
function metadataRun(run, jobs) {
  if (run.event !== "pull_request" || !["success", "skipped"].includes(run.conclusion) ||
      !jobs.every(job => job.status === "completed" && job.conclusion === "skipped" && job.run_attempt === run.run_attempt)) return false;
  if (/^CI pull_request [a-f0-9]{40} metadata$/.test(run.display_title)) return true;
  // Older drafts kept the unevaluated final job name. Only accept that exact job set.
  const legacy = ["tools","connector","windows","needs.policy.result == 'skipped' && 'No checks requested' || 'CI ready'",
    "Select affected checks","site","forum","devcloud","frontend","account","mobile"];
  return jobs.some(job => job.name === "No checks requested") ||
    (jobs.length === legacy.length && legacy.every(name => jobs.some(job => job.name === name)));
}

async function outcome(get, run) {
  if (!Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt) || run.status !== "completed") return "unverified";
  const report = await get(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
  if (!report.jobs.length || report.jobs.length !== report.total_count) return "unverified";
  if (report.jobs.some(job => job.run_id !== run.id || (job.run_attempt != null && job.run_attempt !== run.run_attempt))) return "unverified";
  if (metadataRun(run, report.jobs)) return "metadata";
  const gates = report.jobs.filter(job => job.name === "CI ready");
  return completed(run) && gates.length === 1 && completed(gates[0]) ? "verified" : "unverified";
}

async function verifiedBase(get, git, before, head) {
  const history = git("rev-list", "--first-parent", "--max-count=10000", head).split("\n");
  const start = history.indexOf(before);
  if (start < 1) return null; // No continuous history after a force push or shallow checkout.
  const { workflow_runs: runs } = await get(`${workflow}?event=push&branch=main&status=success&per_page=100`);
  // Order by ancestry, not by the time a long-running check completed.
  const candidates = new Map();
  for (const run of runs) {
    if (run.event === "push" && run.head_branch === "main" && completed(run) && sha(run.head_sha) &&
        run.display_title === `CI push ${run.head_sha}` && !candidates.has(run.head_sha)) {
      candidates.set(run.head_sha, run);
    }
  }
  for (const ancestor of history.slice(start)) {
    const run = candidates.get(ancestor);
    if (run && await outcome(get, run) === "verified") return ancestor;
  }
  return null;
}

async function checkedMerge(get, git, repository, before, head) {
  const desktop = "products/liteasy/apps/desktop/";
  if (git("diff", "--no-renames", "--name-only", before, head, "--",
      ".github", "development/scripts/agent-check*", desktop + ".nvmrc", desktop + "package.json",
      desktop + "scripts/verify-production-assets.mjs", desktop + "scripts/production-page.mjs",
      desktop + "scripts/pdf-assets.mjs", desktop + "scripts/verify-pdf-reading.mjs",
      desktop + "src/tests/browser/chinesePdf.mjs")) return false;
  const pulls = await get(`commits/${head}/pulls`);
  const pr = pulls.find(item => item.merged_at && item.merge_commit_sha === head && item.base.ref === "main" &&
    item.base.repo.full_name === repository && sha(item.head.sha));
  if (!pr) return false;
  const query = `${workflow}?event=pull_request&head_sha=${pr.head.sha}&per_page=100`;
  async function snapshot() {
    const { total_count, workflow_runs } = await get(query);
    if (total_count !== workflow_runs.length) throw new Error("Incomplete PR history");
    return workflow_runs.filter(run => run.event === "pull_request" && run.head_sha === pr.head.sha)
      .map(({ id, event, head_sha, run_attempt, status, conclusion, display_title, pull_requests, run_started_at, updated_at }) =>
        ({ id, event, head_sha, run_attempt, status, conclusion, display_title, pull_requests:pull_requests?.map(p => p.number), run_started_at, updated_at }))
      .sort((a,b) => a.id - b.id);
  }
  const runs = await snapshot();
  const candidates = [];
  for (const run of runs) {
    if (run.status !== "completed" || !Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt)) return false;
    let associated = run.pull_requests;
    if (!associated?.length) {
      const detail = await get(`actions/runs/${run.id}/attempts/${run.run_attempt}`);
      if (detail.id !== run.id || detail.run_attempt !== run.run_attempt || detail.event !== run.event ||
          detail.head_sha !== run.head_sha || detail.status !== run.status || detail.conclusion !== run.conclusion) return false;
      associated = detail.pull_requests?.map(p => p.number);
    }
    if (!associated?.includes(pr.number)) return false;
    const status = ["success", "skipped"].includes(run.conclusion) ? await outcome(get, run) : "unverified";
    if (status !== "metadata") candidates.push({ run, status, start: Date.parse(run.run_started_at) });
  }
  // GitHub keeps a run's ID across retries. Overlapping attempts and missing
  // timestamps cannot prove a later success superseded any prior failure.
  if (!candidates.length || (candidates.length > 1 && candidates.some(item => !Number.isFinite(item.start)))) return false;
  candidates.sort((a,b) => b.start - a.start);
  const [{ run: chosen, start, status }, ...earlier] = candidates;
  if (status !== "verified" || !earlier.every(item => {
    const end = Date.parse(item.run.updated_at);
    return item.start <= end && end < start;
  })) return false;
  const candidate = /^CI pull_request ([a-f0-9]{40})$/.exec(chosen.display_title)?.[1];
  if (!sha(candidate)) return false;
  const merge = await get(`git/commits/${candidate}`);
  return merge.sha === candidate && merge.parents.length === 2 &&
    merge.parents[0].sha === before && merge.parents[1].sha === pr.head.sha &&
    merge.tree.sha === git("rev-parse", `${head}^{tree}`) &&
    JSON.stringify(runs) === JSON.stringify(await snapshot());
}

export async function mainBaseline({ before, head }, { env = process.env, git = gitText, request = fetch } = {}) {
  const { GITHUB_API_URL: api, GITHUB_REPOSITORY: repository, GITHUB_TOKEN: token } = env;
  let base = null;
  if (env.GITHUB_EVENT_NAME !== "push" || env.GITHUB_REF !== "refs/heads/main" ||
      !token || !repository || !api || !sha(before) || !sha(head)) return { base, reused: false };
  const signal = AbortSignal.timeout(10000);
  async function get(path) {
    const response = await request(`${api}/repos/${repository}/${path}`, {
      signal, redirect: "error", headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" }
    });
    if (!response.ok) throw new Error("Unable to read workflow evidence");
    return response.json();
  }
  try {
    base = await verifiedBase(get, git, before, head);
    if (base === before) return { base, reused: await checkedMerge(get, git, repository, before, head) };
  } catch {
    // Retain a verified baseline if only the optional PR lookup failed.
    // Missing baseline evidence means the caller must verify all scopes.
  }
  return { base, reused: false };
}
