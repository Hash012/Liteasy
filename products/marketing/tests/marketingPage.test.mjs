import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const html = await readFile(new URL("index.html", root), "utf8");
const script = await readFile(new URL("app.js", root), "utf8");
const mediaConfig = await readFile(new URL("release-media.json", root), "utf8");

test("publishes the Liteasy evidence-led thin-reading promise", () => {
  assert.match(html, /<title>Liteasy \|/);
  assert.match(html, /先读懂最想知道的，再像研究者一样深入探索。/);
  assert.match(html, /来自论文/);
  assert.match(html, /来自外部来源/);
  assert.match(html, /AI 独立理解/);
});

test("keeps development language and the retired brand out of public copy", () => {
  const renderedCopy = `${html}\n${script}\n${mediaConfig}`;
  for (const forbidden of [
    "LiteasyClaw",
    "正在构建",
    "未来计划",
    "WHAT COMES NEXT",
    "可用模型能力",
    "生产环境已验收"
  ]) {
    assert.doesNotMatch(renderedCopy, new RegExp(forbidden));
  }
});

test("provides a direct download area and a deferred video", () => {
  assert.ok((html.match(/href="#download"/g) ?? []).length >= 2);
  assert.doesNotMatch(html.split('<dialog class="contact-dialog"')[0], /<form\b/);
  assert.match(html, /请点击此处下载 Windows 版/);
  assert.match(html, /请点击此处下载 macOS 版/);
  assert.ok(html.indexOf('id="product-video"') < html.indexOf('id="workflow"'));
  assert.match(html, /PRODUCT WALKTHROUGH/);
  assert.match(html, /一篇论文，<br \/>怎么读下去？/);
  assert.match(html, /<video controls playsinline preload="none"/);
});

test("keeps the release data out of the reviewed contact form and links each platform to its own version", () => {
  assert.doesNotMatch(html, /release-media-config|https?:\/\/[^"\s]+\.(exe|dmg)\b/i);
  assert.match(html, /<select name="method" aria-labelledby="contact-method-label" required>/);
  const media = JSON.parse(mediaConfig);
  for (const [platform, suffix] of [["windows", ".exe"], ["macos", ".dmg"]]) {
    const release = media[platform];
    if (release.url === "") continue;
    const url = new URL(release.url);
    assert.equal(url.protocol, "https:");
    const filename = url.pathname.split("/").at(-1);
    assert.ok(filename.endsWith(suffix), platform);
    assert.match(release.version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
    assert.match(filename, new RegExp(`(?:^|[^0-9.])${release.version.replaceAll(".", "\\.")}(?![0-9])`), platform);
  }
  assert.equal(media.video.url, "/videos/liteasy-intro-v1.mp4");
});

test("declares the preserved semantic page framework", () => {
  for (const section of ["hero", "video", "workflow", "evidence", "results", "intuecho", "download"]) {
    assert.match(html, new RegExp(`data-marketing-section="${section}"`));
  }
  assert.match(html, /role="tablist"[^>]*aria-label="薄读工作流"/);
  assert.match(html, /role="tablist"[^>]*aria-label="薄读多模态呈现"/);
  assert.match(html, /data-film-status role="status"/);
});

test("offers the approved five-step researcher workflow", () => {
  for (const label of ["打开文献", "看见核心", "选择深入", "核对依据", "留下理解"]) {
    assert.match(`${html}\n${script}`, new RegExp(label));
  }
  for (const key of ["open", "core", "explore", "verify", "keep"]) {
    assert.match(script, new RegExp(`\\b${key}: \\{`));
  }
  assert.match(html, /LITEASY \/ EVIDENCE-LED READING/);
  assert.match(html, /在桌面阅读工作台打开研究文献/);
  assert.doesNotMatch(html, /查看完整截图|data-workflow-original/);
});

test("offers Thin Reading's parallel multimodal understanding modes", () => {
  for (const label of ["论文原图", "结构表达", "科学图解", "数学与几何", "过程演示"]) {
    assert.match(`${html}\n${script}`, new RegExp(label));
  }
  for (const key of ["sourceFigure", "structure", "science", "math", "process"]) {
    assert.match(script, new RegExp(`\\b${key}: \\{`));
  }
  assert.doesNotMatch(`${html}\n${script}`, /视觉重绘|result-illustration/);
  for (const retired of ["关系图", "对比表", "汇报与文档"]) {
    assert.doesNotMatch(`${html}\n${script}`, new RegExp(retired));
  }
});

test("omits the retired association chapter and its interactive controls", () => {
  assert.doesNotMatch(html, /id="associations"|data-association|FOLLOW THE THREAD/);
  assert.doesNotMatch(script, /updateAssociation|associationData/);
});

test("ships an accessible Intuecho shared-reading visual", async () => {
  const svg = await readFile(new URL("assets/intuecho-reading-visual.svg", root), "utf8");
  assert.match(svg, /<title[^>]*>[^<]*共享批注/);
  assert.match(svg, /<desc[^>]*>[^<]*文献位置/);
});

test("connects every tab to an existing panel", () => {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
  const tabs = [...html.matchAll(/<button\s+([^>]*\brole="tab"[^>]*)>/g)].map((match) => match[1]);
  assert.equal(tabs.length, 10);
  const tabIds = tabs.map((attributes) => attributes.match(/\bid="([^"]+)"/)?.[1]);
  assert.equal(new Set(tabIds).size, tabs.length);
  for (const attributes of tabs) {
    const controls = attributes.match(/\baria-controls="([^"]+)"/)?.[1];
    assert.ok(controls && ids.has(controls));
    assert.match(attributes, /\baria-selected="(?:true|false)"/);
  }
});

test("declares an accessible mobile navigation toggle", () => {
  assert.match(html, /<button[^>]*aria-expanded="false"[^>]*aria-controls="site-nav"[^>]*data-menu-toggle/);
});

test("gives every marketing SVG a title and description", async () => {
  const assets = new URL("assets/", root);
  const files = await readdir(assets, { recursive: true });
  for (const file of files.filter((name) => name.endsWith(".svg"))) {
    const svg = await readFile(new URL(file, assets), "utf8");
    assert.match(svg, /<title\b[^>]*>[^<]+<\/title>/, file);
    assert.match(svg, /<desc\b[^>]*>[^<]+<\/desc>/, file);
  }
});
