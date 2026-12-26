import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { requireReading, scenario } from "../../../../../.github/scripts/pdf-reading.mjs";
import { chinesePdf } from "../src/tests/browser/chinesePdf.mjs";
import { candidate, checkBuild, dist, evidence, sample } from "./pdf-assets.mjs";
import { withProductionPage } from "./production-page.mjs";

const maps = ["/pdfjs/cmaps/GB-EUC-H.bcmap", "/pdfjs/cmaps/Adobe-GB1-UCS2.bcmap"];
const worker = /^\/assets\/pdf\.worker-[\w-]+\.mjs$/;

// This is deliberately separate from the byte check. A correct asset on
// disk does not prove that the packaged reader requested it or used it.
export async function readChinesePdf(directory, observed, phase = () => {}) {
  observed.requests = {};
  observed.blocked = 0;
  phase("browser");
  await withProductionPage(directory, async (page, version) => {
    observed.browser = version;
    page.setDefaultTimeout(20_000);
    phase("import");
    const name = "cmapevidence";
    const library = page.getByRole("region", { name:"本地文献库", exact:true });
    if (!await library.isVisible()) {
      await page.getByRole("navigation", { name:"左边栏导航" }).getByRole("button", { name:"文献库", exact:true }).click();
    }
    await library.getByLabel("选择文献库文件").setInputFiles({
      name:name + ".pdf", mimeType:"application/pdf", buffer:Buffer.from(chinesePdf())
    });
    await page.getByText("已导入 1 个文件。", { exact:true }).waitFor();
    phase("search");
    await page.getByRole("button", { name:"搜索工作区", exact:true }).click();
    const search = page.getByRole("dialog", { name:"搜索工作区" });
    await search.getByRole("textbox", { name:"搜索词或引号短语" }).fill(name);
    await search.getByRole("button", { name:/^cmapevidence 文件与元信息/ }).click();

    phase("page");
    const first = page.locator('.pdf-page-shell[data-page="1"]');
    const layer = first.locator(".pdf-text-layer");
    const warning = first.getByText(/字体加载失败/);
    await layer.filter({ hasText:"1" }).waitFor();
    observed.text = await layer.textContent();
    observed.fontWarning = await warning.isVisible();
    assert.equal(observed.text, "中文1", "Chinese PDF page 1 must contain the Chinese text and page number");
    assert.equal(observed.fontWarning, false, "Chinese PDF font failure");

    // The viewer implements its own selection. Verify the actual saved excerpt,
    // without borrowing the user's clipboard or a development-only API.
    phase("selection");
    await layer.scrollIntoViewIfNeeded();
    const glyphs = layer.locator("span[role=presentation]");
    const start = await glyphs.first().boundingBox();
    const end = await glyphs.last().boundingBox();
    assert.ok(start && end, "Chinese PDF text is not visible");
    await page.mouse.move(start.x + 0.5, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width - 0.25, end.y + end.height / 2, { steps:10 });
    await page.mouse.up();
    await page.getByLabel("选中文本批注菜单").getByRole("button", { name:"高亮", exact:true }).click();
    observed.highlight = await first.locator("button.pdf-overlay-mark.highlight").first().getAttribute("title");
    assert.equal(observed.highlight, "第 1 页：中文1", "Chinese PDF selection mismatch");
    observed.fontWarning = await warning.isVisible();
    assert.equal(observed.fontWarning, false, "Chinese PDF font failure");
  }, (path, status) => {
    if (!path) observed.blocked++;
    else if (worker.test(path) || path.startsWith("/pdfjs/")) observed.requests[path] = status;
  });
  assert.ok(!observed.blocked && maps.every(path => observed.requests[path] === 200) &&
    Object.keys(observed.requests).some(path => worker.test(path) && observed.requests[path] === 200),
    "Chinese PDF did not use the packaged worker and local mappings");
  observed.resources = true;
}

const json = file => JSON.parse(readFileSync(file, "utf8"));

async function main() {
  const { GITHUB_ACTIONS, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY,
    LITEASY_READING_STAGE:stage, PDF_BUILD:expected } = process.env;
  const ci = GITHUB_ACTIONS === "true";
  const args = process.argv.slice(2);
  const replay = args[0] === "--replay" && args.length === 2;
  const check = args[0] === "--check" && args.length === 1;
  if (args.length && !(replay && !ci) && !(check && ci)) throw new Error("Usage: verify:pdf-reading [--replay report.json] (local only)");
  const commit = candidate();
  const buildFile = join(evidence,"build.json");
  const report = { cases:[], observed:{}, durationsMs:{}, phase:"identity", replay };
  const cache = process.env.PDF_NPM_CACHE;
  report.environment = {
    platform:process.platform, node:process.version, event:ci ? process.env.GITHUB_EVENT_NAME : "local",
    npmCache:ci && cache === "true" ? "hit" : ci && cache === "false" ? "miss" : "unknown"
  };
  mkdirSync(evidence, { recursive:true });
  const path = ci ? evidence : mkdtempSync(join(evidence,"reading-"));
  const file = join(path,"report.json");
  const started = Date.now();
  let start = started;
  function phase(next) {
    const now = Date.now();
    report.durationsMs[report.phase] = now - start;
    start = now;
    report.phase = next;
  }
  if (check) {
    const previous = json(file);
    assert.ok(previous.phase === "passed" && previous.replay === false, "reading was incomplete or replayed");
    const build = requireReading({ readingBuild:expected, reading:JSON.stringify(previous) }, commit, stage);
    assert.deepEqual(build, json(buildFile).build, "another build replaced the tested output");
    assert.equal(build.attempt, GITHUB_RUN_ATTEMPT, "not this packaging attempt");
    checkBuild(build, dist, commit, sample);
    console.log("Verified final Windows reading evidence", build.digest);
    return;
  }
  try {
    const build = json(replay ? args[1] : buildFile).build;
    report.build = build;
    if (ci) {
      assert.deepEqual(build, JSON.parse(expected), "wrong producer build");
      assert.equal(build.platform, process.platform);
      assert.equal(build.stage, stage);
      assert.equal(build.run, GITHUB_RUN_ID);
      assert.equal(build.attempt, GITHUB_RUN_ATTEMPT);
    }
    checkBuild(build, dist, commit, sample);
    await readChinesePdf(dist, report.observed, phase);
    phase("evidence");
    checkBuild(build, dist, candidate(), sample);
    if (!replay) assert.deepEqual(build, json(buildFile).build, "another build replaced the tested output");
    const { text, highlight, fontWarning, resources } = report.observed;
    report.cases.push({ scenario, status:"passed", retry:0, text, highlight, fontWarning, resources });
    const reading = JSON.stringify({ build, cases:report.cases });
    if (ci) {
      requireReading({ readingBuild:expected, reading }, commit, stage);
      appendFileSync(GITHUB_OUTPUT, "reading=" + reading + "\n");
    }
    phase("passed");
  } catch (error) {
    report.failure = error.message.slice(0,800);
    phase("failed:" + report.phase);
    throw error;
  } finally {
    report.elapsedMs = Date.now() - started;
    writeFileSync(file, JSON.stringify(report,null,2));
    const message = "中文 PDF 静态资源阅读 · " + commit + " · " + process.platform + " · " + report.phase +
      " · " + report.elapsedMs + " ms · npm cache " + report.environment.npmCache + " · " + JSON.stringify(report.durationsMs);
    console.log(message, file);
    if (ci) appendFileSync(GITHUB_STEP_SUMMARY, message + "\n\n同一提交和 dist 可在桌面目录重放 `npm run verify:pdf-reading -- --replay <report.json>`。\n");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
