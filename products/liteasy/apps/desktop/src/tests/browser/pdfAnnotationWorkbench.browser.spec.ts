import { openBoardWorkspace } from "./openBoardWorkspace";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { useAnnotationTool } from "./pdfReaderActions";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
});

async function openBoardBesidePdf(page: Page) {
  await openBoardWorkspace(page);
  // The tab mounts before the default board finishes loading its placements.
  const board = page.getByRole("region", { name: "研究白板", exact: true });
  await expect(board.getByRole("button", { name: "保存白板文件", exact: true })).toBeEnabled();
  await page.getByRole("tab", { name: "研究白板", exact: true }).press("Alt+Shift+ArrowRight");
  await expect(board.getByLabel("白板卡片区域", { exact: true })).toBeVisible();
  await expect(page.getByLabel("PDF 阅读工作区")).toBeVisible();
  // Docking reloads the PDF. Its loading message changes height above the
  // annotation rows and can move the drag source between hover and mouse down.
  await expect(page.locator('.pdf-page-shell[data-page="1"] .pdf-text-layer')).not.toBeEmpty({
    timeout: 30_000,
  });
}

async function dragAnnotationRow(source: Locator, board: Locator) {
  await expect(source).toHaveAttribute("draggable", "true");
  await source.dragTo(board);
}

test("PDF highlights, annotation rows and resting text boxes drag directly to a board with collapsible source text", async ({
  page,
}, testInfo) => {
  const pdf = await readFile(
    new URL(
      "../../../../../../../development/test-data/pdf-selection/glyph-boundaries.pdf",
      import.meta.url,
    ),
  );
  await page.route("**/manual-preview/das24a.pdf", (route) =>
    route.fulfill({ body: pdf, contentType: "application/pdf" }),
  );
  await page.setViewportSize({ width: 1920, height: 1100 });
  await page.goto("/?pdf-highlight-fixture#importable");
  const paper = page.locator('.pdf-page-shell[data-page="1"]');
  await expect(paper.locator(".pdf-text-layer")).not.toBeEmpty({
    timeout: 30_000,
  });
  const span = paper
    .locator(".pdf-text-layer span")
    .filter({ hasText: /\S{4}/ })
    .first();
  const bounds = (await span.boundingBox())!;
  await page.mouse.move(bounds.x + 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    bounds.x + bounds.width - 2,
    bounds.y + bounds.height / 2,
    { steps: 10 },
  );
  await page.mouse.up();
  await page
    .getByLabel("选中文本批注菜单")
    .getByRole("button", { name: "高亮", exact: true })
    .click();
  const row = page.locator(".pdf-annotation-item.highlight");
  const summary = row.locator(".pdf-annotation-summary");
  const quote = await summary.locator(".pdf-annotation-excerpt").innerText();
  await summary.click();
  await row.getByRole("button", { name: "添加批注笔记", exact: true }).click();
  await row.getByLabel("补充批注笔记").fill("这是我的批注，原文必须随附。");
  await row.getByRole("button", { name: "保存笔记", exact: true }).click();
  await openBoardBesidePdf(page);
  const expand = page.getByRole("button", { name: "展开 PDF 左侧栏", exact: true });
  if (await expand.isVisible()) await expand.click();
  const board = page.getByLabel("白板卡片区域", { exact: true });
  const cards = page.locator(".object-placement");
  await dragAnnotationRow(summary, board);
  await expect(cards).toHaveCount(1);
  await expect(cards.first().locator(".object-body")).toContainText(
    "这是我的批注，原文必须随附。",
  );
  await expect(
    cards.first().locator(".object-source-quote blockquote"),
  ).toHaveText(quote);
  await expect(
    cards.first().locator(".object-source-quote blockquote"),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("annotation-source.png"),
    fullPage: true,
    animations: "disabled",
  });
  await cards.first().getByLabel("展开或收起原文").click();
  await expect(
    cards.first().locator(".object-source-quote blockquote"),
  ).not.toBeVisible();
  await expect(cards.first().getByRole("textbox")).toHaveCount(0);
  await paper
    .locator("button.pdf-overlay-mark.highlight")
    .first()
    .dragTo(board);
  await expect(cards).toHaveCount(2);
  // A resting PDF text box is itself a drag source, without first revealing its toolbar.
  await useAnnotationTool(page, "添加 Markdown 文本框");
  const paperBounds = (await paper.boundingBox())!;
  await page.mouse.click(
    paperBounds.x + paperBounds.width * 0.25,
    paperBounds.y + paperBounds.height * 0.4,
  );
  await page
    .getByRole("textbox", { name: "编辑第 1 页 Markdown 文本框" })
    .fill("从 PDF 文本框直接拖动");
  await page
    .getByRole("button", { name: "保存 Markdown 文本框", exact: true })
    .click();
  const box = paper.getByRole("region", { name: "Markdown 文本框：第 1 页" });
  await expect(box.getByRole("toolbar")).toHaveCount(0);
  await box.dragTo(board);
  await expect(cards).toHaveCount(3);
  await expect(cards.filter({ hasText: "从 PDF 文本框直接拖动" })).toHaveCount(
    1,
  );
  await expect(box).toContainText("从 PDF 文本框直接拖动");
});

test("PDF annotation rows show metadata only in the context menu and reveal editing actions on selection", async ({
  page,
}, testInfo) => {
  const pdf = await readFile(
    new URL(
      "../../../../../../../development/test-data/pdf-selection/glyph-boundaries.pdf",
      import.meta.url,
    ),
  );
  await page.route("**/manual-preview/das24a.pdf", (route) =>
    route.fulfill({ body: pdf, contentType: "application/pdf" }),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/?pdf-highlight-fixture#importable");
  const paper = page.locator('.pdf-page-shell[data-page="1"]');
  await expect(paper.locator(".pdf-text-layer")).not.toBeEmpty({
    timeout: 30_000,
  });
  const span = paper
    .locator(".pdf-text-layer span")
    .filter({ hasText: /\S{4}/ })
    .first();
  const bounds = (await span.boundingBox())!;
  await page.mouse.move(bounds.x + 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    bounds.x + bounds.width - 2,
    bounds.y + bounds.height / 2,
    { steps: 10 },
  );
  await page.mouse.up();
  await page
    .getByLabel("选中文本批注菜单")
    .getByRole("button", { name: "高亮", exact: true })
    .click();
  const row = page.locator(".pdf-annotation-item.highlight");
  const summary = row.locator(".pdf-annotation-summary");
  await expect(row.getByRole("toolbar")).toHaveCount(0);
  await expect(summary).not.toContainText("未公开到论坛");
  await expect(summary).not.toContainText("第 1 页");
  await expect(
    summary.getByRole("img", { name: "高亮", exact: true }),
  ).toBeVisible();
  await summary.click();
  await row.getByRole("button", { name: "添加批注笔记", exact: true }).click();
  await row.getByLabel("补充批注笔记").fill("需要结合实验设置理解这一结论。");
  await row.getByRole("button", { name: "保存笔记", exact: true }).click();
  await expect(row.getByRole("button", { name: "编辑批注正文" })).toContainText("需要结合实验设置理解这一结论。");
  await summary.click({ button: "right" });
  await page.getByRole("menuitem", { name: "收起批注", exact: true }).click();
  await expect(summary).toContainText("需要结合实验设置理解这一结论。");
  await expect(row.getByRole("toolbar")).toHaveCount(0);
  await summary.click();
  await expect(row.getByRole("status", { name: "未公开到论坛", exact: true })).toHaveCount(1);
  await expect(summary.locator(".pdf-annotation-page, .pdf-annotation-status-icon")).toHaveCount(0);
  await summary.click({ button: "right" });
  const menu = page.getByRole("menu", { name: /^批注信息：/ });
  await expect(menu.getByRole("menuitem", { name: "删除批注", exact: true })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: "公开到论坛", exact: true })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: "定位原文 · 第 1 页" })).toBeVisible();
  await menu.getByRole("img", { name: "未公开到论坛", exact: true }).hover();
  await expect(
    page.getByRole("tooltip", { name: "未公开到论坛", exact: true }),
  ).toBeVisible();
  await menu.getByRole("menuitem", { name: "定位原文 · 第 1 页" }).click();
  await expect(menu).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath("annotations.png"),
    fullPage: true,
  });
  await summary.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "收起批注", exact: true }).click();
  await expect(summary).toHaveAttribute("aria-expanded", "false");
  await expect(row.getByRole("toolbar")).toHaveCount(0);
});

test("PDF drawing groups, resizable notes and annotation transfers survive reopening", async ({
  page,
}, testInfo) => {
  const pdf = await readFile(
    new URL(
      "../../../../../../../development/test-data/pdf-selection/glyph-boundaries.pdf",
      import.meta.url,
    ),
  );
  await page.route("**/manual-preview/das24a.pdf", (route) =>
    route.fulfill({ body: pdf, contentType: "application/pdf" }),
  );
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/?pdf-highlight-fixture#importable");
  const paper = page.locator('.pdf-page-shell[data-page="1"]');
  await expect(paper.locator(".pdf-text-layer")).not.toBeEmpty({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "展开 PDF 左侧栏", exact: true }).click();
  await useAnnotationTool(page, "手绘涂鸦");
  const inkLayer = paper.getByLabel("PDF 手绘图层");
  async function draw(x: number, y: number) {
    const bounds = (await inkLayer.boundingBox())!;
    await page.mouse.move(
      bounds.x + bounds.width * x,
      bounds.y + bounds.height * y,
    );
    await page.mouse.down();
    await page.mouse.move(
      bounds.x + bounds.width * (x + 0.04),
      bounds.y + bounds.height * (y + 0.02),
      { steps: 8 },
    );
    await page.mouse.up();
  }
  await draw(0.25, 0.32);
  await draw(0.29, 0.34);
  await expect(inkLayer.getByLabel("手绘笔迹")).toHaveCount(2);
  await expect(page.locator(".pdf-annotation-item.ink")).toHaveCount(1);
  await draw(0.6, 0.55);
  await expect(page.locator(".pdf-annotation-item.ink")).toHaveCount(2);
  await page.getByRole("button", { name: "完成手绘", exact: true }).click();
  await useAnnotationTool(page, "添加 Markdown 文本框");
  const paperBounds = (await paper.boundingBox())!;
  await page.mouse.click(
    paperBounds.x + paperBounds.width * 0.4,
    paperBounds.y + paperBounds.height * 0.42,
  );
  const box = paper.getByRole("region", { name: "Markdown 文本框：第 1 页" });
  await page
    .getByRole("textbox", { name: "编辑第 1 页 Markdown 文本框" })
    .fill("可拖动的研究笔记");
  await page
    .getByRole("button", { name: "保存 Markdown 文本框", exact: true })
    .click();
  await box.click();
  await expect(
    page.getByRole("textbox", { name: "编辑第 1 页 Markdown 文本框" }),
  ).toBeVisible();
  const initial = (await box.boundingBox())!;
  const corner = (await box
    .getByRole("button", { name: "调整 Markdown 文本框右下角", exact: true })
    .boundingBox())!;
  await page.mouse.move(
    corner.x + corner.width / 2,
    corner.y + corner.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    corner.x + corner.width / 2 + 90,
    corner.y + corner.height / 2 + 45,
    { steps: 10 },
  );
  await page.mouse.up();
  await expect
    .poll(async () => (await box.boundingBox())!.width)
    .toBeGreaterThan(initial.width + 75);
  await expect
    .poll(async () => (await box.boundingBox())!.height)
    .toBeGreaterThan(initial.height + 35);
  await page
    .getByRole("button", { name: "保存 Markdown 文本框", exact: true })
    .click();
  const savedWidth = await box.evaluate(
    (element) => (element as HTMLElement).style.width,
  );
  await openBoardBesidePdf(page);
  const expand = page.getByRole("button", { name: "展开 PDF 左侧栏", exact: true });
  if (await expand.isVisible()) await expand.click();
  const board = page.getByLabel("白板卡片区域", { exact: true });
  await dragAnnotationRow(page.locator(".pdf-annotation-item.text .pdf-annotation-summary"), board);
  await expect(page.locator(".object-placement")).toHaveCount(1);
  await expect(page.locator(".object-placement")).toContainText(
    "可拖动的研究笔记",
  );
  await dragAnnotationRow(page.locator(".pdf-annotation-item.ink").first().locator(".pdf-annotation-summary"), board);
  await expect(page.locator(".object-placement")).toHaveCount(2);
  await expect(page.locator(".object-placement img")).toHaveCount(1);
  await useAnnotationTool(page, "关闭 PDF 白板");
  await expect(board).toHaveCount(0);
  await expect(page.getByLabel("PDF 阅读工作区")).not.toHaveClass(
    /whiteboard-open/,
  );
  await page.reload();
  await page.getByRole("button", { name: "展开 PDF 左侧栏", exact: true }).click();
  await expect(paper.getByLabel("手绘笔迹")).toHaveCount(3);
  await expect(page.locator(".pdf-annotation-item.ink")).toHaveCount(2);
  await expect
    .poll(async () =>
      box.evaluate((element) => (element as HTMLElement).style.width),
    )
    .toBe(savedWidth);
  await expect(box).toContainText("可拖动的研究笔记");
  await openBoardBesidePdf(page);
  await expect(page.locator(".object-placement")).toHaveCount(2);
  await expect(paper.locator(".pdf-text-layer")).not.toBeEmpty();
  const drawing = page.locator(".object-placement img");
  await expect(drawing).toBeVisible();
  await expect
    .poll(() =>
      drawing.evaluate((element) => {
        const image = element as HTMLImageElement;
        return (
          image.complete &&
          image.naturalWidth > 0 &&
          image.getBoundingClientRect().height > 10
        );
      }),
    )
    .toBe(true);
  await page.mouse.move(1200, 950);
  await page.screenshot({
    path: testInfo.outputPath("pdf-annotation-workbench.png"),
    fullPage: true,
  });
});
