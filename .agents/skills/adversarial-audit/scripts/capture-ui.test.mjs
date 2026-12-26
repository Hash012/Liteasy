import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { auditViews, captureUi, evidenceDirectory, runScenario } from "./capture-ui.mjs";

async function sampleDir(t) {
  const parent = path.resolve("tmp/adversarial-audit");
  await mkdir(parent, { recursive: true });
  assert.equal(await realpath(parent), parent);
  const dir = await mkdtemp(path.join(parent, "2000-01-01-000000-capture-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("additional views preserve both native dimensions and deduplicate by width and height", () => {
  const expected = [{ width: 1440, height: 2560 }, { width: 2560, height: 1440 }];
  const narrow = { width: 960, height: 800 };
  assert.deepEqual(auditViews([]), expected);
  assert.deepEqual(auditViews([narrow, ...expected, narrow]), [...expected, narrow]);
  assert.throws(() => auditViews([{ width: -1, height: 800 }]));
});

test("reruns never replace previous evidence or the report", async t => {
  const reportDir = await sampleDir(t);
  const report = path.join(reportDir, "report.md");
  await writeFile(report, "owner notes");
  const first = await evidenceDirectory({ reportDir, round: 2 });
  await writeFile(path.join(first, "index.json"), "{}");
  const next = await evidenceDirectory({ reportDir, round: 2 });
  assert.notEqual(first, next);
  assert.equal(path.dirname(next), path.join(reportDir, "evidence", "round-2"));
  assert.equal(await readFile(path.join(first, "index.json"), "utf8"), "{}");
  assert.equal(await readFile(report, "utf8"), "owner notes");
});

test("rejects foreign paths, symlink redirection, bad scopes and abbreviated revisions", async t => {
  const reportDir = await sampleDir(t);
  await assert.rejects(evidenceDirectory({ reportDir: path.dirname(reportDir), round: 1 }));
  await assert.rejects(evidenceDirectory({ reportDir, round: -1 }));
  await assert.rejects(evidenceDirectory({ reportDir, remoteSha: "0123abcd" }));
  await assert.rejects(evidenceDirectory({ reportDir, round: 1, remoteSha: "a".repeat(40) }));
  const target = await sampleDir(t);
  await symlink(target, path.join(reportDir, "evidence"), "junction");
  await assert.rejects(evidenceDirectory({ reportDir, round: 0 }));
  assert.deepEqual(await readdir(target), []);
});

test("a slow first shot can finish before the deadline, a stalled scenario cannot", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const shot = runScenario(() => new Promise(resolve => setTimeout(resolve, 8000)), {}, 60000);
  t.mock.timers.tick(8000);
  await shot;

  const stalled = runScenario(() => new Promise(() => {}), {}, 60000);
  const rejected = assert.rejects(stalled, { name: "TimeoutError" });
  t.mock.timers.tick(60000);
  await rejected;
});

test("a stalled page preserves prior screenshots, records a failure and still exercises landscape", async t => {
  const reportDir = await sampleDir(t);
  t.mock.method(console, "error", () => {});
  await assert.rejects(captureUi({
    reportDir, round: 0,
    async scenario({ page, viewport, shot }) {
      await page.setContent("<button>Open</button>");
      await shot("before");
      // Start the short deadline only after the actual PNG has been saved.
      if (viewport.height > viewport.width) {
        await runScenario(() => page.evaluate(() => new Promise(() => {})), {}, 50);
      }
      await page.getByRole("button").focus();
      await shot("focus");
      await page.keyboard.press("Tab");
      await shot("after");
    }
  }), /部分视口验证失败/);
  const root = path.join(reportDir, "evidence", "round-0");
  const [run] = await readdir(root);
  const index = JSON.parse(await readFile(path.join(root, run, "index.json"), "utf8"));
  assert.equal(index.completed, false);
  assert.equal(index.results.length, 2);
  assert.equal(index.results[0].passed, false);
  assert.equal(index.results[0].error, "TimeoutError");
  assert.deepEqual(index.results[0].shots.map(shot => shot.step), ["before"]);
  assert.equal(index.results[1].passed, true);
  assert.deepEqual(index.results[1].shots.map(shot => shot.step), ["before", "focus", "after"]);
  for (const { shots, viewport } of index.results) {
    for (const { file } of shots) {
      const bytes = await readFile(path.join(root, run, file));
      assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [viewport.width, viewport.height]);
    }
  }
});
