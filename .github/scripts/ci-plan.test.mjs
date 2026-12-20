import assert from "node:assert/strict";
import test from "node:test";
import { changedInputs, checkDocument } from "./ci-plan.mjs";
const head = "1".repeat(40), base = "2".repeat(40), source = "3".repeat(40), common = "4".repeat(40);
const pull_request = { base: { sha: base }, head: { sha: source }, draft: false };

test("Ready, synchronize and retargeting include the full PR and merge candidate", async () => {
  for (const action of ["opened", "ready_for_review", "synchronize", "reopened", "edited"]) {
    const calls = [];
    const result = await changedInputs("pull_request", { action, pull_request, changes: { base: {} } }, head, {
      ancestor: () => common, compare: (a, b) => { calls.push([a,b]); return a === common ? ["deleted","renamed"] : ["merged","renamed"]; },
    });
    assert.deepEqual(calls, [[common, source], [base, head]]);
    assert.deepEqual(result.files, ["deleted","renamed","merged"]);
  }
});
test("draft, closed and unrelated edits cannot issue a plan", async () => {
  for (const event of [
    { action: "opened", pull_request: { ...pull_request, draft:true } },
    ...["closed", "converted_to_draft", "edited", "labeled"].map(action => ({ action, pull_request })),
  ]) {
    await assert.rejects(changedInputs("pull_request", event, head));
  }
});
test("main verifies cumulative changes unless the exact merge is proven, and unknown history expands", async () => {
  const event = { before: common, after: head, ref:"refs/heads/main" };
  const lookup = (result) => changedInputs("push", event, head, {
    baseline: async () => result, compare: (a,b) => { assert.deepEqual([a,b], [base,head]); return ["previous", "README.md"]; },
  });
  assert.deepEqual((await lookup({ base })).files, ["previous","README.md"]);
  assert.deepEqual((await lookup({ base: common, reused:true })).files, []);
  assert.ok((await lookup({ base: null })).all);
  await assert.rejects(changedInputs("push", { ...event, ref:"refs/heads/feature" }, head));
  assert.deepEqual((await changedInputs("merge_group", { merge_group: { base_sha: base } }, head, { compare: () => ["combined"] })).files, ["combined"]);
});
test("current contributor instructions contain working relative links", () => {
  checkDocument("README.md");
});
