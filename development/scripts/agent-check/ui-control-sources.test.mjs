import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { blobHash, readControlSource } from "../../../products/liteasy/apps/desktop/scripts/ui-control-source.mjs";
import { root } from "./repository.mjs";

const ledger = "products/liteasy/apps/desktop/scripts/ui-control-decisions.json";

// Check reviewed files before npm ci. The full UI scan still checks for new or removed controls.
test("reviewed UI controls match their source files across products", () => {
  const { entries } = JSON.parse(readFileSync(path.join(root, ledger), "utf8"));
  assert.ok(entries.length, "No reviewed controls in " + ledger);
  const blobs = new Map();
  const stale = [];
  for (const { file, reviewedGitBlob, renderedSurface, acceptanceTest } of entries) {
    if (!blobs.has(file)) {
      blobs.set(file, blobHash(Buffer.from(readControlSource(root, file))));
    }
    if (reviewedGitBlob !== blobs.get(file)) {
      stale.push(`${file} (${renderedSurface}) — ${acceptanceTest}`);
    }
  }
  assert.equal(stale.length, 0, [
    "UI control sources changed. Review each control and run its acceptance test before updating reviewedGitBlob in " + ledger,
    ...stale,
  ].join("\n"));
});
