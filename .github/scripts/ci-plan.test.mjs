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
    history: () => [], baseline: async () => result, recovery: () => null, compare: (a,b) => { assert.deepEqual([a,b], [base,head]); return ["previous", "README.md"]; },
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

test("unknown history replays the rollout range or marks the candidate incomplete", async () => {
  const change = "products/liteasy/apps/desktop/src/tests/browser/artifactExport.browser.spec.ts";
  const event = { before:common, after:head, ref:"refs/heads/main" };
  for (const anchor of [base,null]) {
    const plan = await changedInputs("push", event, head, {
      history: () => [], baseline:async () => ({base:null,reused:false}), recovery:() => anchor,
      compare:from => from === base ? [change,"README.md"] : ["README.md"],
    });
    assert.ok(plan.all);
    if (anchor) assert.ok(plan.files.includes(change));
    else assert.ok(plan.incomplete);
  }
});

test("document checks distinguish links and images from code and parse optional titles", async t => {
  const {mkdirSync,mkdtempSync,writeFileSync,rmSync} = await import("node:fs");
  mkdirSync("tmp/ci", { recursive: true });
  const folder = mkdtempSync("tmp/ci/link-test-");
  t.after(() => rmSync(folder, {recursive:true,force:true}));
  const file = folder + "/guide.md";
  const check = text => {
    writeFileSync(file, text);
    checkDocument(file);
  };
  writeFileSync(folder + "/a (b).md", "");
  for (const text of ["text](missing.md)", "\\[example](missing.md)", '`[x](missing.md)`', '```md\n[x](missing.md)\n```', "~~~md\n[x](missing.md)\n~~~",
    ">     [sample](missing.md)", "> ```md\n> [sample](missing.md)\n> ```",
    "[unused]: missing.md", "[x][ok]\n\n[ok]: guide.md", "[unused]:\n  missing.md",
    "[x][ok]\n\n[ok]:\n  <a (b).md> \"title\"", "[x][example]\n\n[example]:\n\nmissing.md",
    "`[![logo](missing.png)](guide.md)`", "```md\n[x][ref]\n\n[ref]:\n  missing.md\n```",
    "Note\n\n    [sample](missing.md)", "# Heading\n    [sample](missing.md)",
    "Start `sample\n    [sample](missing.md)`", "```\ntext\n```\n    [sample](missing.md)",
    "- Item\n\n      [indented example](missing.md)", "- Item\n    ~~~\n    [sample](missing.md)\n    ~~~",
    '![title](<a (b).md> "image")','[ok](guide.md "title")', '[ok](a%20(b).md#anchor)', '    [example](missing.md)']) check(text);
  for (const link of ['[![logo](missing.png)](guide.md)', '[![ok](guide.md)](missing.md)', '[x](missing.md)', '[text](missing.md "title")', "![image](missing.png 'title')",
    "\\` [link](missing.md) `ok`", "[text][ref]\n\n[ref]: missing.md", "[ref][]\n\n[ref]: missing.md",
    "[text][ref]\n\n[ref]:\n  missing.md", "![ref][]\n\n[ref]:\n<missing.png> \"image\"",
    "[![logo][img]](guide.md)\n\n[img]:\n  missing.png",
    "[x](a(b(c)).md)", "> `first\n>\n> [x](missing.md)\n>\n> end`", "- ```md\n  example\n\n[x](missing.md)",
    "Note\n    [link](missing.md)", "Read the character `\n\n[link](missing.md)\n\nThen use `ok`.",
    "- Root\n  - Level\n    - [child](missing.md)", "- Root\n    - [child](missing.md)",
    "1. Root\n   1. Level\n      ![child](missing.png)", "- Root\n  - Level\n    [continuation](missing.md)",
    '[x](<missing.file> (title))', '[x](nested(b).md)', '`[x](guide.md)` [link](missing.md)']) {
    assert.throws(() => check(link), /不存在/, link);
  }
});

test("main retains a failing scope even after its change disappears from the net diff", async () => {
  const event = { before: common, after: head, ref: "refs/heads/main" };
  const plan = await changedInputs("push", event, head, {
    baseline: async () => ({ base }), compare: () => ["README.md"],
    history: (from, to) => {
      assert.deepEqual([from, to], [base, head]);
      return ["products/liteasy/apps/admin/package.json", "README.md"];
    }
  });
  assert.deepEqual(plan.files.sort(), ["README.md", "products/liteasy/apps/admin/package.json"]);
});
