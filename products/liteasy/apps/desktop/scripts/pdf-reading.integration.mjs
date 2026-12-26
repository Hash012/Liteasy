// Explicit regression test for the gate. Never mutate the actual build, and
// exercise the browser independently so the byte check cannot mask a bad test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dist, verifyPdfResources } from "./pdf-assets.mjs";
import { readChinesePdf } from "./verify-pdf-reading.mjs";

test("the built reader requires real local CMaps even if a development server is available", async t => {
  const copy = mkdtempSync(join(tmpdir(), "liteasy-reading-"));
  t.after(() => rmSync(copy,{ recursive:true, force:true }));
  cpSync(dist, copy, { recursive:true });
  const cmap = join(copy,"pdfjs/cmaps/GB-EUC-H.bcmap");
  const original = readFileSync(cmap);
  async function check(label, expected) {
    const observed = {};
    if (expected === "good") {
      verifyPdfResources(copy);
      await readChinesePdf(copy, observed);
      assert.equal(observed.text, "中文1");
      assert.equal(observed.highlight, "第 1 页：中文1");
    } else {
      if (expected !== "external") assert.throws(() => verifyPdfResources(copy), /GB-EUC-H/);
      await assert.rejects(readChinesePdf(copy, observed), /Chinese PDF/);
      assert.notEqual(observed.text, "中文1");
      if (expected === "external") assert.ok(observed.blocked > 0);
      else assert.equal(observed.requests["/pdfjs/cmaps/GB-EUC-H.bcmap"], expected);
    }
    t.diagnostic(label + " " + JSON.stringify(observed));
  }
  await check("original", "good");
  rmSync(cmap);
  await check("missing", 404);
  writeFileSync(cmap, original);
  await check("restored", "good");
  writeFileSync(cmap, "");
  await check("empty", 200);
  writeFileSync(cmap, original);
  const assets = join(copy,"assets");
  const loader = readdirSync(assets).find(name => /^pdfDocumentLoader-.*\.js$/.test(name));
  const file = join(assets,loader);
  const source = readFileSync(file,"utf8");
  const changed = source.replace(/cMapUrl:[\w$]+\+"cmaps\/"/, 'cMapUrl:"http://127.0.0.1:1425/pdfjs/cmaps/"');
  assert.notEqual(changed === source, true, "could not inject development CMap URL");
  writeFileSync(file,changed);
  await check("external", "external");
});
