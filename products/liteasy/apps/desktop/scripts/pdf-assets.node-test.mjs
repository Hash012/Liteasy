import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { verifyPdfResources, assetManifest, checkBuild } from "./pdf-assets.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "liteasy-pdf-"));
  t.after(() => rmSync(root, { recursive:true, force:true }));
  const dist = join(root,"dist");
  const source = join(root,"pdfjs-dist");
  for (const [file, output = "pdfjs/" + file] of [
    ["cmaps/GB-EUC-H.bcmap"], ["cmaps/Adobe-GB1-UCS2.bcmap"], ["standard_fonts/font.pfb"], ["wasm/test.wasm"],
    ["legacy/build/pdf.worker.mjs", "assets/pdf.worker-abc.mjs"]
  ]) {
    for (const name of [join(dist,output),join(source,file)]) {
      mkdirSync(join(name,".."),{recursive:true});
      writeFileSync(name,"0123456789");
    }
  }
  writeFileSync(join(dist, "index.html"),"app");
  return { dist, source };
}

test("the fast production check detects removal, empty bytes, silent changes, bad workers and recovery", t => {
  const { dist, source } = fixture(t);
  const check = () => verifyPdfResources(dist, source);
  check();
  for (const file of ["cmaps/GB-EUC-H.bcmap","cmaps/Adobe-GB1-UCS2.bcmap","standard_fonts/font.pfb","wasm/test.wasm"]) {
    const target = join(dist,"pdfjs",file);
    rmSync(target);
    assert.throws(check, new RegExp(file));
    writeFileSync(target,"");
    assert.throws(check, new RegExp(file));
    writeFileSync(target,"9876543210");
    assert.throws(check, new RegExp(file));
    copyFileSync(join(source,file), target);
    check();
  }
  writeFileSync(join(dist,"assets/pdf.worker-abc.mjs"),"wrong");
  assert.throws(check, /worker/);
});

test("replay rejects another checkout, sample or changed output before opening the browser", t => {
  const { dist } = fixture(t);
  const files = assetManifest(dist);
  const commit = "1".repeat(40);
  const sample = "2".repeat(64);
  const build = { commit, sample, digest:files.digest };
  checkBuild(build, dist, commit, sample);
  assert.throws(() => checkBuild(build, dist, "3".repeat(40), sample), /candidate/);
  assert.throws(() => checkBuild(build, dist, commit, "4".repeat(64)), /sample/);
  writeFileSync(join(dist,"index.html"),"alt");
  assert.throws(() => checkBuild(build, dist, commit, sample), /digest/);
});
