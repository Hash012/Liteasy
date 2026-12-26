import { test } from "node:test";
import assert from "node:assert/strict";
import { selectChecks } from "./ci-scope.mjs";
import { requireCiSuccess } from "./require-ci-success.mjs";

const desktop = "products/liteasy/apps/desktop/";
const selected = (...paths) => selectChecks(paths.map(path => desktop + path));
const loader = "src/app/features/pdf/pdfDocumentLoader.ts";

test("production reading follows loaders, packaging, entry points and the check itself, independently of UI shards", () => {
  for (const file of [loader, "src/app/features/import/pdfTextExtractor.ts", "src/app/features/pdf/PdfReader.tsx",
    "src/app/features/library/LibraryPane.tsx", "src/app/layout/AppShell.tsx", "src/main.tsx", "index.html",
    "vite.config.ts", "package.json", "package-lock.json", "public/pdfjs/cmaps/GB-EUC-H.bcmap",
    "scripts/verify-production-assets.mjs", "scripts/verify-pdf-reading.mjs", "src/tests/browser/chinesePdf.mjs"]) {
    const plan = selected(file);
    assert.ok(plan.jobs.frontend, file);
    assert.equal(plan.desktop.reading?.job, "frontend", file);
    assert.equal(plan.desktop.reading.scenario, "zh-pdf-v1");
    assert.ok(plan.desktop.reading.reasons.length);
  }
  assert.equal(selected(loader).desktop.ui, false);
  assert.equal(selectChecks([], { all:true }).desktop.reading.job, "frontend");
  assert.equal(selectChecks(["products/liteasy/packages/reading-core/src/load.ts"]).desktop.reading.job, "frontend");
});

test("documents and separate products stay light, mixed scope or rename keeps reading exactly once", () => {
  for (const file of ["docs/notes.md", "products/marketing/src/main.ts", desktop + "src/app/features/recommendations/score.ts",
    desktop + "src-tauri/src/database.rs", "products/liteasy/apps/mobile/src/pdf.ts"]) {
    assert.ok(!selectChecks([file]).desktop.reading, file);
    assert.equal(selectChecks([file, desktop + loader]).desktop.reading.job, "frontend");
  }
  const embedded = "src-tauri/tauri.conf.json";
  assert.equal(selected(embedded).desktop.reading.job, "windows");
  assert.equal(selected(embedded, loader).desktop.reading.job, "frontend");
  assert.ok(selected(embedded, loader).jobs.windows);
  assert.equal(selected(loader, "src/app/renamed.ts").desktop.reading.job, "frontend");
  const mixed = selectChecks(["products/marketing/src/main.ts", desktop + loader]);
  assert.ok(mixed.jobs.site && mixed.jobs.frontend);
});

test("a successful frontend without required production reading evidence is not green", () => {
  const plan = selected(loader);
  const input = {
    policy: { result: "success", outputs: { plan: JSON.stringify({ ...plan, candidate:"1".repeat(40) }) } },
    frontend: { result:"success", outputs:{ contracts:"success", unit:"success", browser:"skipped" } }
  };
  assert.throws(() => requireCiSuccess(input), /reading/i);
});

test("reading is bound to the exact build, candidate, dispatch, platform, sample and single first result", async () => {
  const { requireReading } = await import("./pdf-reading.mjs");
  const candidate = "a".repeat(40);
  const build = { commit:candidate, run:"100", attempt:"2", stage:"frontend", platform:"linux",
    id:"a".repeat(32), digest:"1".repeat(64), sample:"2".repeat(64) };
  const entry = { scenario:"zh-pdf-v1", status:"passed", retry:0, text:"中文1", highlight:"第 1 页：中文1", fontWarning:false, resources:true };
  const env = { GITHUB_RUN_ID:"100", GITHUB_RUN_ATTEMPT:"3" };
  const verify = (cases, actual = build, expected = build, stage = "frontend") =>
    requireReading({ readingBuild:JSON.stringify(expected), reading:JSON.stringify({ build:actual, cases }) }, candidate, stage, env);
  verify([entry]);
  for (const cases of [[], [entry, entry], [{ ...entry, retry:1 }], [{ ...entry, status:"skipped" }], [{ ...entry, status:"failed" }],
    [{ ...entry, scenario:"regular-ui" }], [{ ...entry, fontWarning:true }], [{ ...entry, text:"1" }, { ...entry, highlight:"第 1 页：1" }], [{ ...entry, resources:false }]]) {
    assert.throws(() => verify(cases));
  }
  for (const patch of [{ commit:"b".repeat(40) }, { stage:"windows" }, { platform:"win32" }, { attempt:"4" }, { run:"101" }]) {
    const changed = { ...build, ...patch };
    assert.throws(() => verify([entry], changed, changed));
  }
  for (const patch of [{ attempt:"1" }, { id:"b".repeat(32) }, { digest:"3".repeat(64) }, { sample:"4".repeat(64) }]) {
    assert.throws(() => verify([entry], { ...build, ...patch }));
  }
  assert.throws(() => verify([entry], build, build, "release"));
  assert.throws(() => requireReading({}, candidate, "frontend", env));
});

test("flat controller files and new resource directories cannot silently lose the reading check", () => {
  for (const input of ["src/app/controllers/useGlobalSearchController.ts","src/app/controllers/useReadingLibraryController.ts",
    "src/app/controllers/useOriginalFileOpenController.ts","src/app/controllers/usePdfProcessingController.ts",
    "src/app/features/pdf-loader/fetch.ts","scripts/copy-pdf-assets.mjs","src/assets/unknown.bin","src/app/features/import/parse.ts"]) {
    assert.equal(selected(input).desktop.reading?.job,"frontend",input);
  }
  assert.ok(!selected("src/app/features/search/sort.ts").desktop.reading);
  assert.ok(!selected("src/tests/productionAssets.test.ts").desktop.reading);
});

test("absence of the reading decision is not an explicit out-of-scope result", () => {
  const plan = selected(loader);
  delete plan.desktop.reading;
  assert.throws(() => requireCiSuccess({
    policy:{ result:"success", outputs:{ plan:JSON.stringify(plan) } },
    frontend:{ result:"success", outputs:{ contracts:"success", unit:"success", browser:"skipped" } }
  }), /reading/);
});

test("the isolated PDF rule does not schedule other products and its test fixture stays in tooling", () => {
  const rule = selectChecks([".github/scripts/pdf-reading.mjs"]);
  assert.deepEqual(Object.keys(rule.jobs).sort(), ["frontend","tools"]);
  assert.equal(rule.desktop.reading.job,"frontend");
  assert.deepEqual(Object.keys(selectChecks([".github/scripts/fixtures/reading.mjs"]).jobs),["tools"]);
});
