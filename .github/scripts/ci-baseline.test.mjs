import assert from "node:assert/strict";
import test from "node:test";
import { mainBaseline } from "./ci-baseline.mjs";

const [head, before, prior, source, candidate, tree, other] = "abcdef1".split("").map(char => char.repeat(40));
const env = {
  GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main", GITHUB_REPOSITORY: "org/repo",
  GITHUB_API_URL: "https://example.invalid/api/v3", GITHUB_TOKEN: "fixture"
};
const cold = { base: null, reused: false };
const check = { base: before, reused: false };
const reused = { base: before, reused: true };

function run(id, event, sha = source) {
  return {
    id, run_attempt: 1, pull_requests:[{number:15}], run_started_at:"2026-12-20T03:0" + id + ":00Z", event, head_sha: sha, status: "completed", conclusion: "success",
    head_branch: event === "push" ? "main" : "feature",
    display_title: `CI ${event} ${event === "push" ? sha : candidate}`
  };
}
function ready(id) {
  return { run_id: id, run_attempt:1, name: "CI ready", status: "completed", conclusion: "success" };
}

function fixture() {
  const state = {
    env: { ...env }, history: [head, before, prior], rules: "",
    push: [run(2, "push", before), run(1, "push", prior)],
    pulls: [{
      number: 15, merged_at: "2026-10-08T00:00:00Z", merge_commit_sha: head,
      base: { ref: "main", repo: { full_name: "org/repo" } }, head: { sha: source }
    }],
    prs: [run(3, "pull_request")],
    merge: { sha: candidate, tree: { sha: tree }, parents: [{ sha: before }, { sha: source }] },
    jobs: { 1: [ready(1)], 2: [ready(2)], 3: [ready(3)] },
    calls: [], gitCalls: []
  };
  function git(...args) {
    state.gitCalls.push(args);
    if (args[0] === "rev-list") return state.history.join("\n");
    if (args[0] === "diff") return state.changedRule
      ? args.includes(state.changedRule) ? state.changedRule : ""
      : state.rules;
    if (args[0] === "rev-parse" && args[1] === head + "^{tree}") return tree;
    throw new Error("unexpected Git command");
  }
  async function request(url, options) {
    const path = String(url).replace(env.GITHUB_API_URL + "/repos/org/repo/", "");
    state.calls.push({ path, options });
    if (path.includes(state.fail)) return { ok: false };
    let result;
    if (path.startsWith("actions/workflows/desktop-ci.yml/runs?")) {
      const query = new URL(url).searchParams;
      const workflow_runs = query.get("event") === "push" ? state.push : state.prs;
      result = { workflow_runs:structuredClone(workflow_runs), total_count:workflow_runs.length };
      if (query.get("event") === "pull_request") state.afterRead?.();
    } else if (path === "actions/runs/3/attempts/1" && state.detail) {
      result = state.detail;
    } else if (path === `commits/${head}/pulls`) {
      result = state.pulls;
    } else if (path === `git/commits/${candidate}`) {
      result = state.merge;
    } else {
      const id = path.match(/^actions\/runs\/(\d+)\/attempts\/\d+\/jobs\?per_page=100$/)?.[1];
      const jobs = state.jobs[id];
      result = { total_count: jobs.length, jobs };
    }
    return { ok: true, json: async () => result };
  }
  state.resolve = (input = { before, head }) => mainBaseline(input, { env: state.env, git, request });
  return state;
}

test("a merged PR can reuse a successful check of the exact candidate and parent pair", async () => {
  const state = fixture();
  state.prs[0].run_attempt = 2;
  state.jobs[3][0].run_attempt = 2;
  assert.deepEqual(await state.resolve(), reused);
  const calls = state.calls.map(c => c.path);
  assert.ok(calls.some(p => p.includes("event=push&branch=main&status=success")));
  assert.ok(calls.some(p => p.includes(`event=pull_request&head_sha=${source}`)));
  assert.ok(calls.includes("actions/runs/3/attempts/2/jobs?per_page=100"));
  assert.ok(state.gitCalls.some(args => args[0] === "diff" && args.includes(".github")));
  for (const { path, options } of state.calls) {
    assert.equal(path.includes("fixture"), false);
    assert.equal(options.headers.Authorization, "Bearer fixture");
    assert.equal(options.method ?? "GET", "GET");
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
  }
});

test("changed PDF evidence rules and sample require fresh main verification", async () => {
  for (const path of ["scripts/verify-pdf-reading.mjs","scripts/pdf-assets.mjs","scripts/production-page.mjs",
    "scripts/verify-production-assets.mjs","src/tests/browser/chinesePdf.mjs","package.json"]) {
    const state = fixture();
    state.changedRule = "products/liteasy/apps/desktop/" + path;
    assert.deepEqual(await state.resolve(), check, path);
  }
});

test("only main pushes may query Actions, and missing or invalid bases trigger broad checks", async () => {
  for (const change of [{ GITHUB_TOKEN: "" }, { GITHUB_EVENT_NAME: "pull_request" }, { GITHUB_REF: "refs/heads/dev" }]) {
    const state = fixture();
    Object.assign(state.env, change);
    assert.deepEqual(await state.resolve(), cold);
    assert.equal(state.calls.length, 0);
  }
  for (const value of ["", "0".repeat(40), "--help", null]) {
    const state = fixture();
    assert.deepEqual(await state.resolve({ head, before: value }), cold);
    assert.equal(state.calls.length, 0);
  }
  const forced = fixture();
  forced.history = [head, other];
  assert.deepEqual(await forced.resolve(), cold);
});

test("select the closest verified first-parent ancestor after cancelled, missing or legacy checks", async () => {
  for (const change of [
    s => { s.push[0].display_title = "Legacy"; },
    s => { s.push[0].head_branch = "other"; },
    s => { s.push[0].conclusion = "cancelled"; },
    s => { s.jobs[2] = []; },
    s => { s.jobs[2][0].conclusion = "skipped"; },
    s => { s.push[0] = run(2, "push", other); }
  ]) {
    const state = fixture();
    change(state);
    assert.deepEqual(await state.resolve(), { base: prior, reused: false });
    assert.ok(!state.calls.some(c => c.path.startsWith("commits/")));
  }
  const state = fixture();
  state.push.reverse();
  assert.deepEqual(await state.resolve(), reused);
});

test("direct pushes, changed policy, stale merge candidates and incomplete job evidence require checks", async () => {
  for (const change of [
    s => { s.pulls = []; },
    s => { s.pulls[0].base.ref = "other"; },
    s => { s.pulls[0].merged_at = null; },
    s => { s.pulls[0].merge_commit_sha = other; },
    s => { s.rules = ".github/scripts/ci-scope.mjs"; },
    s => { s.prs[0].display_title = "CI pull_request invalid"; },
    s => { s.prs[0].head_sha = other; },
    s => { delete s.prs[0].pull_requests; },
    s => { s.prs[0].pull_requests = []; },
    s => { s.prs[0].pull_requests = [{number:41}]; },
    s => { s.merge.tree.sha = other; },
    s => { s.merge.parents[0].sha = prior; },
    s => { s.merge.parents[1].sha = other; },
    s => { s.merge.parents.push({ sha: other }); },
    s => { s.jobs[3][0].run_id = 2; },
    s => { s.jobs[3][0].run_attempt = 2; },
    s => { s.jobs[3][0].conclusion = "skipped"; },
    s => { s.jobs[3] = []; }
  ]) {
    const state = fixture();
    change(state);
    assert.deepEqual(await state.resolve(), check, String(change));
  }
});

test("ignore only skipped metadata events, never walk past a newer failed or pending PR check", async () => {
  const skipped = fixture();
  skipped.prs.push(run(4, "pull_request"));
  skipped.jobs[4] = [{ ...ready(4), name: "No checks requested", conclusion: "skipped" }];
  assert.deepEqual(await skipped.resolve(), reused);
  for (const conclusion of ["failure", "cancelled", null]) {
    const state = fixture();
    state.prs.push({ ...run(4, "pull_request"), conclusion });
    state.jobs[4] = [{ ...ready(4), conclusion }];
    assert.deepEqual(await state.resolve(), check);
  }
});

test("an unavailable API cannot turn an unverified candidate green", async () => {
  for (const fail of ["event=push", "commits/", "event=pull_request", "runs/3/", "git/commits/"]) {
    const state = fixture();
    state.fail = fail;
    assert.deepEqual(await state.resolve(), fail === "event=push" ? cold : check);
  }
});

test("an older run ID can have the newest attempt and an in-flight retry invalidates reuse", async () => {
  for (const status of ["failure", "cancelled", "in_progress", "queued"]) {
    const state = fixture();
    state.prs.push(run(4, "pull_request"));
    state.jobs[4] = [ready(4)];
    Object.assign(state.prs[0], {run_attempt:2, run_started_at:"2026-12-20T03:20:00Z",
      status:["queued","in_progress"].includes(status) ? status : "completed", conclusion:status});
    assert.deepEqual(await state.resolve(), check);
  }
  const earlier = fixture();
  earlier.prs.push({...run(4,"pull_request"), conclusion:"failure", run_started_at:"2026-12-20T02:00:00Z"});
  assert.deepEqual(await earlier.resolve(), check);
  for (const time of ["invalid", "2026-12-20T01:59:00Z", "2026-12-20T03:03:00Z"]) {
    earlier.prs[1].updated_at = time;
    assert.deepEqual(await earlier.resolve(), check, time);
  }
  earlier.prs[1].updated_at = "2026-12-20T02:01:00Z";
  assert.deepEqual(await earlier.resolve(), reused);
  delete earlier.prs[1].run_started_at;
  assert.deepEqual(await earlier.resolve(), check);
  const retry = fixture();
  retry.afterRead = () => { retry.prs[0].run_attempt++; };
  assert.deepEqual(await retry.resolve(), check);
});

test("observed all-skipped PR samples, stable event markers and partial or cancelled runs", async () => {
  for (const legacy of [true,false]) {
    const state = fixture();
    const meta = {...run(4, "pull_request"), conclusion:"skipped"};
    if (!legacy) meta.display_title += " metadata";
    state.prs.push(meta);
    const names = ["tools","connector","windows","needs.policy.result == 'skipped' && 'No checks requested' || 'CI ready'",
      "Select affected checks","site","forum","devcloud","frontend","account","mobile"];
    state.jobs[4] = names.map(name => ({...ready(4),name,conclusion:"skipped"}));
    assert.deepEqual(await state.resolve(), reused);
    for (const conclusion of ["success","failure","cancelled"]) {
      state.jobs[4][0].conclusion = conclusion;
      assert.deepEqual(await state.resolve(), check);
    }
    state.jobs[4][0].conclusion = "skipped";
    meta.conclusion = "cancelled";
    assert.deepEqual(await state.resolve(), check);
  }
});

test("a missing PR association must be corroborated by the same run attempt", async () => {
  for (const number of [15, 41]) {
    const state = fixture();
    state.detail = {...state.prs[0],pull_requests:[{number}]};
    delete state.prs[0].pull_requests;
    assert.deepEqual(await state.resolve(), number === 15 ? reused : check);
    state.detail.run_attempt++;
    assert.deepEqual(await state.resolve(), check);
  }
});

test("more than one skipped event cannot conceal a failed candidate", async () => {
  const state = fixture();
  for (const id of [4,5]) {
    state.prs.push(run(id,"pull_request"));
    state.jobs[id] = [{ ...ready(id),name:"No checks requested",conclusion:"skipped" }];
  }
  assert.deepEqual(await state.resolve(), reused);
  state.prs[0].conclusion = "failure";
  assert.deepEqual(await state.resolve(), check);
});
