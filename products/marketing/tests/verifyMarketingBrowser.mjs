import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";

const screenshotDir = process.env.MARKETING_SCREENSHOT_DIR || "/tmp";
const playwrightModule = process.env.PLAYWRIGHT_MODULE || fileURLToPath(new URL("../../liteasy/apps/desktop/node_modules/playwright/index.mjs", import.meta.url));
const { chromium } = await import(playwrightModule);

async function startPreview() {
  const types = {
    ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript; charset=utf-8",
    ".json": "application/json", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml"
  };
  const root = new URL("../", import.meta.url);
  const server = createServer(async (request, response) => {
    try {
      const path = new URL(request.url, "http://127.0.0.1").pathname.slice(1) || "index.html";
      const file = new URL(path, root);
      const type = types[extname(path)];
      if (!type || !file.href.startsWith(root.href)) return response.writeHead(404).end();
      const content = await readFile(file);
      response.writeHead(200, { "Content-Type": type }).end(content);
    } catch {
      response.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
}

async function verifyResultSizes(page) {
  const sizes = [];
  for (const label of ["论文原图", "结构表达", "科学图解", "数学与几何", "过程演示"]) {
    await page.getByRole("tab", { name: label, exact: true }).click();
    await page.locator("[data-result-preview] img").evaluateAll((images) => Promise.all(images.map((image) => image.decode())));
    const panel = await page.locator("#result-panel").boundingBox();
    const preview = await page.locator("[data-result-preview]").boundingBox();
    const content = await page.locator("[data-result-preview] > *").boundingBox();
    sizes.push({ panel: panel.height, preview: preview.height });
    assert.ok(content.y >= preview.y - 1 && content.y + content.height <= preview.y + preview.height + 1, `${label}: preview content fits`);
  }
  for (const field of ["panel", "preview"]) {
    assert.ok(Math.max(...sizes.map((size) => size[field])) - Math.min(...sizes.map((size) => size[field])) < 1, `${field}: five modes use the same height`);
  }
}

async function verifyDesktopChapters(page) {
  const sections = [
    "#top", "#product-video", "#workflow", "#evidence",
    "#results", "#intuecho", "#download"
  ];
  for (const [width, height] of [[1024, 650], [1366, 650], [1440, 900], [1920, 1000]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    if (height === 650) await verifyResultSizes(page);
    for (const selector of sections) {
      const geometry = await page.locator(selector).evaluate((section) => {
        const headerHeight = document.querySelector(".site-header").getBoundingClientRect().height;
        const footerHeight = document.querySelector(".site-footer").getBoundingClientRect().height;
        const budget = section.id === "top" ? innerHeight : innerHeight - headerHeight;
        const height = section.getBoundingClientRect().height + (section.id === "download" ? footerHeight : 0);
        return { budget, height };
      });
      assert.ok(Math.abs(geometry.height - geometry.budget) <= 1,
        `${width}×${height} ${selector}: ${geometry.height}px exceeds or falls short of the ${geometry.budget}px budget`);
    }
    const alignment = await page.evaluate(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
      const title = rect("#workflow-title");
      const intro = rect(".workflow-section .split-intro > p");
      const display = rect(".workflow-layout");
      return {
        workflowEdges: [display.left - title.left, display.right - intro.right, intro.bottom - title.bottom],
        workflowGap: display.top - title.bottom,
        openingEdges: [
          rect(".site-header .brand-logo").left - rect("#hero-title").left,
          rect(".proof-grid").left - rect("#hero-title").left,
          rect(".nav-cta").right - rect(".proof-grid").right
        ]
      };
    });
    for (const offset of [...alignment.workflowEdges, ...alignment.openingEdges]) {
      assert.ok(Math.abs(offset) <= 1, `${width}×${height}: alignment offset ${offset}px`);
    }
    assert.ok(alignment.workflowGap >= 24);
  }
  const principles = await page.locator(".proof-grid article").count();
  assert.equal(principles, 3);
  const headingSizes = await page.locator("main > .section h2").evaluateAll(
    (headings) => headings.map((heading) => getComputedStyle(heading).fontSize)
  );
  assert.equal(new Set(headingSizes).size, 1);
  const desktopLayout = await page.evaluate(() => {
    const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
    const { height } = rect(".workbench-frame");
    return {
      height,
      railHeight: rect(".workflow-steps").height,
      summaryHeight: rect(".workflow-summary").height,
      workflowHeadingHeight: rect(".workflow-heading").height,
      tabHeights: [...document.querySelectorAll(".workflow-step")].map((tab) => tab.getBoundingClientRect().height),
      forumImageHeight: rect(".frontier-visual").height,
      forumTextHeight: rect(".frontier-copy").height,
      titleWhiteSpace: getComputedStyle(document.querySelector("#intuecho-title")).whiteSpace,
      chapterInsets: [...document.querySelectorAll("main > .section:not(.release-section)")].map((section) => {
        const content = section.querySelector(".content-shell").getBoundingClientRect();
        const style = getComputedStyle(section);
        return {
          left: content.left,
          right: document.documentElement.clientWidth - content.right,
          top: parseFloat(style.paddingTop),
          bottom: parseFloat(style.paddingBottom),
          isWorkflow: section.id === "workflow"
        };
      })
    };
  });
  assert.ok(Math.abs(desktopLayout.railHeight - desktopLayout.height) <= 1);
  assert.ok(desktopLayout.summaryHeight <= desktopLayout.workflowHeadingHeight);
  assert.ok(Math.max(...desktopLayout.tabHeights) - Math.min(...desktopLayout.tabHeights) <= 1);
  assert.ok(Math.abs(desktopLayout.forumImageHeight - desktopLayout.forumTextHeight) <= 1);
  assert.equal(desktopLayout.titleWhiteSpace, "nowrap");
  const chapterInset = desktopLayout.chapterInsets[0];
  for (const inset of desktopLayout.chapterInsets) {
    assert.ok(Math.abs(inset.left - inset.right) <= 1);
    assert.ok(Math.abs(inset.left - chapterInset.left) <= 1);
    assert.equal(inset.top, inset.bottom);
    if (inset.isWorkflow) assert.ok(inset.top < chapterInset.top);
    else assert.equal(inset.top, chapterInset.top);
  }
  const forum = page.locator(".frontier-image");
  await forum.scrollIntoViewIfNeeded();
  assert.match(await forum.evaluate(async (image) => {
    await image.decode();
    return image.currentSrc;
  }), /\/assets\/intuecho\.png$/);

  await page.setViewportSize({ width: 1366, height: 650 });
  await page.locator("#top").getByRole("link", { name: "观看产品介绍" }).click();
  await page.waitForFunction(() => {
    const headerBottom = document.querySelector(".site-header").getBoundingClientRect().bottom;
    return Math.abs(document.querySelector("#product-video").getBoundingClientRect().top - headerBottom) <= 1;
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await page.locator("html").evaluate((root) => getComputedStyle(root).scrollSnapType), "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
}

async function verifyConfiguredMedia(page, baseUrl) {
  const config = {
    windows: { url: "/qa/Windows-x64.exe", version: "0.0.1", size: "1 MiB" },
    macos: { url: "/qa/macOS-arm64.dmg", version: "0.0.1", size: "1 MiB" },
    video: { url: "/qa/video.mp4" }
  };
  const mediaUrl = new URL("release-media.json", baseUrl).href;
  await page.route(mediaUrl, (route) => route.fulfill({ json: config }), { times: 1 });
  let videoRequests = 0;
  await page.route("**/qa/video.mp4", (route) => {
    videoRequests++;
    return route.fulfill({ status: 404 });
  });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  for (const platform of ["windows", "macos"]) {
    const card = page.locator(`[data-release="${platform}"]`);
    assert.match(await card.locator("[data-release-status]").textContent(), /0\.0\.1/);
    const link = card.locator("[data-release-link]");
    assert.equal(await link.getAttribute("href"), config[platform].url);
    const url = new URL(config[platform].url, baseUrl);
    const filename = url.pathname.split("/").at(-1);
    await page.route(url.href, (route) => route.fulfill({
      headers: {
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Type": "application/octet-stream"
      },
      body: "test download"
    }));
    const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
    assert.equal(download.suggestedFilename(), filename);
    assert.equal(await download.failure(), null);
  }
  const play = page.locator("[data-film-play]");
  await play.waitFor();
  assert.equal(await page.locator("[data-film-player]").getAttribute("src"), null);
  assert.equal(videoRequests, 0);
  await play.click();
  await page.getByRole("button", { name: "重试播放" }).waitFor();
  assert.ok(videoRequests > 0);
  assert.equal(await page.locator("[data-film-status]").textContent(), "视频暂时无法播放。");
}

async function verifyUnavailableMedia(page, baseUrl) {
  const mediaUrl = new URL("release-media.json", baseUrl).href;
  for (const fixture of [
    { status: 503 },
    { body: "invalid JSON" },
    { json: { windows: { url: "" }, macos: { url: "javascript:alert(1)" }, video: { url: "https://[" } } }
  ]) {
    await page.route(mediaUrl, (route) => route.fulfill(fixture), { times: 1 });
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    assert.equal(await page.locator('[data-release-link][aria-disabled="true"]:not([href])').count(), 2);
    assert.equal(await page.locator("[data-film-play]").isHidden(), true);
  }
  await page.getByRole("button", { name: "联系我们", exact: true }).click();
  await page.getByRole("dialog", { name: "联系我们" }).waitFor();
}

async function verifyContact(page) {
  const requests = [];
  await page.route("**/api/contact-applications", async (route) => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) return route.fulfill({ status: 503, json: { ok: false, error: "请稍后再试" } });
    await route.fulfill({ json: { ok: true } });
  });
  for (const [kind, label, organizationLabel] of [
    ["beta", "参与内测计划", "学校/企业"], ["team", "加入开发团队", "学校/企业"], ["business", "洽谈商业合作", "学校/企事业单位"]
  ]) {
    await page.getByRole("button", { name: "联系我们", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "联系我们" });
    await picker.getByRole("button", { name: label }).click();
    assert.equal(await page.locator("[data-contact-picker]").evaluate((element) => element.open), true);
    const dialog = page.getByRole("dialog", { name: label, exact: true });
    await dialog.waitFor();
    assert.equal(await dialog.getByRole("button", { name: "返回选择" }).count(), 0);
    const name = dialog.locator('input[name="name"]');
    if (kind === "beta") {
      await dialog.getByRole("button", { name: "提交", exact: true }).click();
      await dialog.getByText("请输入姓名。", { exact: true }).waitFor();
      assert.equal(await name.getAttribute("aria-invalid"), "true");
      assert.equal(await name.evaluate((field) => field === document.activeElement), true);
      assert.equal(requests.length, 0);
    }
    await name.fill("示例访客");
    assert.equal(await name.getAttribute("aria-invalid"), null);
    await dialog.getByLabel(organizationLabel, { exact: true }).fill("示例大学");
    const method = dialog.getByRole("combobox", { name: "联系方式", exact: true });
    assert.equal(await method.evaluate((select) => select.required), true);
    await method.selectOption("email");
    await dialog.getByLabel("电子邮箱", { exact: true }).fill("visitor@example.com");
    if (kind !== "beta") await dialog.getByLabel("意向说明").fill("测试意向");
    await dialog.getByRole("button", { name: "提交", exact: true }).click();
    if (kind === "beta") {
      await dialog.getByText(/^内测计划是指/).waitFor();
      assert.equal(requests.length, 0);
      await dialog.getByRole("button", { name: "返回修改" }).click();
      assert.equal(await dialog.getByLabel("姓名").inputValue(), "示例访客");
      await dialog.getByRole("button", { name: "提交", exact: true }).click();
      await dialog.getByRole("button", { name: "确认加入" }).click();
      await dialog.getByText("请稍后再试", { exact: true }).waitFor();
      await dialog.getByRole("button", { name: "确认加入" }).click();
      await dialog.getByRole("img", { name: "内测群二维码" }).waitFor();
      assert.equal(await dialog.getByRole("img", { name: "内测群二维码" }).getAttribute("src"), "assets/URCode.png");
      await dialog.getByRole("link", { name: "2025203021@ruc.edu.cn" }).waitFor();
      assert.equal(requests[0].requestId, requests[1].requestId);
      assert.equal(requests[1].confirmed, true);
      assert.equal(requests[1].intent, undefined);
    } else {
      await dialog.getByRole("link", { name: "2025203021@ruc.edu.cn" }).waitFor();
      assert.equal(requests.at(-1).intent, "测试意向");
    }
    assert.equal(requests.at(-1).kind, kind);
    await dialog.getByRole("button", { name: "关闭表单" }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await picker.getByRole("button", { name: label, exact: true }).evaluate((card) => card === document.activeElement), true);
    await picker.getByRole("button", { name: "关闭联系我们" }).click();
  }
  const menu = page.getByRole("button", { name: "联系我们", exact: true });
  await menu.click();
  const picker = page.getByRole("dialog", { name: "联系我们", exact: true });
  const cardBounds = await Promise.all((await picker.getByRole("group").getByRole("button").all()).map((card) => card.boundingBox()));
  assert.equal(cardBounds.length, 4);
  assert.equal(cardBounds[0].y, cardBounds[1].y);
  assert.equal(cardBounds[2].y, cardBounds[3].y);
  assert.equal(cardBounds[0].x, cardBounds[2].x);
  assert.equal(cardBounds[1].x, cardBounds[3].x);
  assert.ok(cardBounds[0].x < cardBounds[1].x && cardBounds[0].y < cardBounds[2].y);
  await page.screenshot({ path: `${screenshotDir}/liteasy-contact-picker.png` });
  await picker.getByRole("button", { name: "反馈意见建议", exact: true }).click();
  const feedback = page.getByRole("dialog", { name: "反馈意见建议", exact: true });
  const before = requests.length;
  assert.equal(await feedback.getByLabel("姓名").isVisible(), false);
  await feedback.getByRole("button", { name: "提交", exact: true }).click();
  await feedback.getByText("请填写您的意见或建议。", { exact: true }).waitFor();
  assert.equal(requests.length, before);
  await feedback.getByLabel("您的宝贵意见/建议", { exact: true }).fill("希望增加阅读进度提示。");
  await feedback.getByRole("combobox").selectOption("email");
  await feedback.getByLabel("电子邮箱", { exact: true }).fill("reader@example.com");
  await feedback.getByRole("combobox").selectOption("");
  assert.equal(await feedback.locator('input[name="contact"]').isVisible(), false);
  await feedback.getByRole("button", { name: "提交", exact: true }).click();
  await feedback.getByText("感谢您的反馈，我们会及时处理并努力改进！", { exact: true }).waitFor();
  assert.equal(requests.length, before + 1);
  const { requestId, ...payload } = requests.at(-1);
  assert.ok(requestId);
  assert.deepEqual(payload, { kind: "feedback", method: "", intent: "希望增加阅读进度提示。" });
  await page.keyboard.press("Escape");
  await feedback.waitFor({ state: "hidden" });
  await picker.waitFor();
  await page.keyboard.press("Escape");
  await picker.waitFor({ state: "hidden" });

}

await mkdir(screenshotDir, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: "chromium" });
let preview;
try {
  if (!process.env.MARKETING_BASE_URL) preview = await startPreview();
  const baseUrl = process.env.MARKETING_BASE_URL || `http://127.0.0.1:${preview.address().port}`;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const [mediaResponse] = await Promise.all([
    page.waitForResponse(new URL("release-media.json", baseUrl).href),
    page.goto(baseUrl, { waitUntil: "networkidle" })
  ]);
  assert.equal(mediaResponse.status(), 200);
  const publishedMedia = await mediaResponse.json();

  assert.equal(await page.locator(".hero-media img").getAttribute("src"), "assets/new/desktop.webp");
  assert.equal(await page.locator(".evidence-visual img").getAttribute("src"), "assets/new/proof.webp");
  for (const [index, label] of ["打开文献", "看见核心", "选择深入", "核对依据", "留下理解"].entries()) {
    await page.getByRole("tab", { name: label }).click();
    await page.waitForFunction((title) => document.querySelector("[data-workflow-title]").textContent === title, label);
    const active = page.locator(".workflow-scene.is-active img");
    assert.equal(await active.getAttribute("src"), `assets/new/workflow-${index + 1}.webp`);
    assert.ok((await page.locator(".workflow-copy [data-workflow-detail]").textContent()).trim());
  }
  assert.equal(await page.locator("#workflow-panel a").count(), 0);
  // Rapid selection must settle on the last requested picture, even while images decode.
  await page.evaluate(() => {
    ["core", "verify", "explore"].forEach((step) => document.querySelector(`[data-step="${step}"][role="tab"]`).click());
  });
  await page.waitForFunction(() => document.querySelector("[data-workflow-media]").dataset.focus === "explore");
  assert.equal(await page.locator(".workflow-scene.is-active img").getAttribute("src"), "assets/new/workflow-3.webp");
  assert.equal(await page.locator('[data-result="illustration"]').count(), 0);
  for (const [label, asset] of [["论文原图", "new/paper-read.webp"], ["结构表达", "new/mindmap.webp"], ["科学图解", "science-optics.svg"]]) {
    await page.getByRole("tab", { name: label }).click();
    assert.equal(await page.locator("[data-result-preview] img").getAttribute("src"), `assets/${asset}`);
    await page.locator("[data-result-preview] img").evaluate((image) => image.decode());
  }
  for (const [label, selector] of [["数学与几何", ".math-stage"], ["过程演示", ".process-stage"]]) {
    await page.getByRole("tab", { name: label }).click();
    assert.equal(await page.locator(selector).count(), 1);
  }
  assert.deepEqual(errors, []);

  await verifyResultSizes(page);
  await page.getByRole("tab", { name: "核对依据" }).click();
  await page.waitForFunction(() => document.querySelector("[data-workflow-title]").textContent === "核对依据");

  const figureTab = page.getByRole("tab", { name: "论文原图" });
  await figureTab.focus();
  await figureTab.press("ArrowRight");
  assert.equal(await page.locator("[data-result-title]").textContent(), "结构表达");

  assert.equal(await page.locator("#download form").count(), 0);
  assert.equal(await page.locator("[data-film-player]").getAttribute("src"), null);
  for (const platform of ["windows", "macos"]) {
    const card = page.locator(`[data-release="${platform}"]`);
    if (publishedMedia[platform]?.url) {
      assert.equal(await card.locator("[data-release-link]").getAttribute("href"), publishedMedia[platform].url);
    } else {
      assert.equal(await card.getByRole("link", { name: /请点击此处下载/ }).getAttribute("aria-disabled"), "true");
    }
  }
  for (const image of await page.locator('img[src][loading="lazy"]').all()) {
    await image.scrollIntoViewIfNeeded();
    await image.evaluate((element) => element.decode());
  }
  assert.equal(
    await page.locator("img").evaluateAll((images) => images.filter((image) => image.hasAttribute("src")).every((image) => image.complete && image.naturalWidth > 0)),
    true
  );
  await verifyDesktopChapters(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: `${screenshotDir}/liteasy-marketing-desktop.png`, fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const desktopAgent = navigator.userAgent;
    Object.defineProperty(navigator, "userAgent", { get: () => window.innerWidth <= 720
      ? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile"
      : desktopAgent });
  });
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await page.getByText("请在电脑浏览器打开网页进行下载").isVisible(), true);
  assert.equal(await page.locator("[data-release-link]").first().isVisible(), false);
  await page.locator("[data-menu-toggle]").click();
  await page.getByRole("link", { name: "下载 Liteasy", exact: true }).first().click();
  assert.equal(await page.locator("[data-menu-toggle]").getAttribute("aria-expanded"), "false");
  for (const label of ["打开文献", "看见核心", "选择深入", "核对依据", "留下理解"]) {
    await page.getByRole("tab", { name: label }).click();
    await page.waitForFunction((title) => document.querySelector("[data-workflow-title]").textContent === title, label);
  }
  await verifyResultSizes(page);
  await page.getByRole("tab", { name: "结构表达" }).click();
  await page.locator("[data-result-preview] img").evaluate((image) => image.decode());
  const mobileForum = page.locator(".frontier-image");
  await mobileForum.scrollIntoViewIfNeeded();
  assert.match(await mobileForum.evaluate(async (image) => {
    await image.decode();
    return image.currentSrc;
  }), /\/assets\/intuecho\.png$/);
  await page.screenshot({ path: `${screenshotDir}/liteasy-marketing-mobile.png`, fullPage: true });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("tab", { name: "留下理解" }).click();
  await page.waitForFunction(() => document.querySelector("[data-workflow-media]").dataset.focus === "keep");
  assert.ok(await page.locator(".workflow-scene.is-active").evaluate((scene) => getComputedStyle(scene).transitionDuration.split(",").every((duration) => parseFloat(duration) < .001)));
  assert.deepEqual(errors, []);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `horizontal overflow: ${overflow}px`);
  await page.setViewportSize({ width: 1366, height: 650 });
  await verifyConfiguredMedia(page, baseUrl);
  await verifyUnavailableMedia(page, baseUrl);
  await page.goto(baseUrl);
  await verifyContact(page);
  assert.deepEqual(errors, []);
} finally {
  preview?.close();
  await browser.close();
}
