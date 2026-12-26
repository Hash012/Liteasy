import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("a corrupt actionlint cache is diagnosed and a failed replacement cannot poison a later run", t => {
  const dir = mkdtempSync(join(tmpdir(), "actionlint-test-"));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const cache = join(dir, "liteasy-actionlint-1.7.12");
  mkdirSync(cache);
  writeFileSync(join(cache,"actionlint.tar.gz"), "truncated");
  writeFileSync(join(dir,"curl"), '#!/bin/bash\nwhile [[ $# -gt 0 && "$1" != "--output" ]]; do shift; done\n[[ $# -ge 2 ]] || exit 2\necho truncated > "$2"\necho download >&2\nexit "$CURL_EXIT"\n', {mode:0o755});
  for (const code of ["1","0"]) {
    const result = spawnSync("bash", [".github/scripts/lint-workflows.sh"], {
      encoding:"utf8", env:{...process.env, RUNNER_TEMP:dir, PATH:dir + ":" + process.env.PATH, CURL_EXIT:code},
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /actionlint/);
    assert.match(result.stderr, /download/);
    assert.deepEqual(readdirSync(cache), []);
  }
});
