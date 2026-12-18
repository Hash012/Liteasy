import { expect, test } from "@playwright/test";

test("renders slide Markdown and source entities in Chromium while mounting only the selected page", async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 1020 });
  await page.goto("/src/tests/browser/fixtures/slides-rendering.html");
  await expect(page.getByText("固定渲染测试资料，仅验证界面；不调用模型或业务服务。")).toBeVisible();

  const firstPage = page.getByRole("article", { name: "第 1 页幻灯片" });
  await expect(firstPage).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article", { name: "第 2 页幻灯片" })).toHaveCount(0);
  await expect(firstPage.getByRole("table")).toBeVisible();
  await expect(firstPage.getByRole("cell", { name: "可读表格" })).toBeVisible();
  await expect(firstPage.locator(".katex")).toBeVisible();
  await expect(firstPage.locator(".katex-error")).toHaveCount(0);
  const diagram = firstPage.getByRole("region", { name: "Mermaid 图表" }).locator(".mermaid-preview__svg svg");
  await expect(diagram).toBeVisible();
  await expect(diagram).toContainText("分析证据");
  const figure = firstPage.getByRole("img", { name: "渲染测试示意图" });
  await figure.scrollIntoViewIfNeeded();
  await expect(figure).toBeVisible();
  await expect.poll(() => figure.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);

  const references = firstPage.getByRole("button", { name: "本页引用原文" });
  await expect(references).toBeVisible();
  await expect(references).toHaveAttribute("aria-expanded", "false");
  await expect(firstPage.getByRole("blockquote")).toHaveCount(0);
  await expect(firstPage.getByRole("button", { name: "打开原文证据 1：可视化测试论文 第 3 页" })).toHaveCount(0);
  await references.click();
  await expect(references).toHaveAttribute("aria-expanded", "true");
  await expect(firstPage.getByRole("blockquote")).toContainText("始终保留可读原文");
  const openSource = firstPage.getByRole("button", { name: "打开原文证据 1：可视化测试论文 第 3 页" });
  await expect(openSource).toBeVisible();
  await expect(openSource).toHaveText("打开");
  expect(await page.locator("body").innerText()).not.toContain("evidence-browser-slide-fixture");
  await openSource.click();
  await expect(page.getByRole("complementary", { name: "已打开的来源" })).toContainText("已打开：可视化测试论文 · 第 3 页");

  await expect(page.getByLabel("演讲备注", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "显示演讲备注" }).click();
  await expect(page.getByLabel("演讲备注", { exact: true })).toContainText("第一页备注");
  await expect(page.getByLabel("演讲备注", { exact: true }).locator(".katex")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("slides-rendering-page-1.png"), fullPage: true });

  await page.getByRole("button", { name: "下一页幻灯片" }).click();
  const secondPage = page.getByRole("article", { name: "第 2 页幻灯片" });
  await expect(secondPage).toBeVisible();
  await expect(secondPage.getByRole("heading", { name: "第二页独立内容" })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(firstPage).toHaveCount(0);
  await expect(page.locator(".mermaid-preview__svg svg")).toHaveCount(0);
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.getByRole("img", { name: "渲染测试示意图" })).toHaveCount(0);
  await expect(page.getByLabel("演讲备注", { exact: true })).toContainText("第二页备注");
  await expect(page.getByText("第一页备注")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "下一页幻灯片" })).toBeDisabled();
  await page.getByRole("button", { name: "收起演讲备注" }).click();
  await expect(page.getByLabel("演讲备注", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("slides-rendering-page-2.png"), fullPage: true });

  await page.getByRole("combobox", { name: "选择幻灯片" }).click();
  await page.getByRole("option").first().click();
  await expect(firstPage).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(firstPage.getByRole("button", { name: "本页引用原文" })).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: "上一页幻灯片" })).toBeDisabled();
  await expect(diagram).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("keeps a long slide title and navigation compact in a narrow window", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 420, height: 900 });
  await page.goto("/src/tests/browser/fixtures/slides-rendering.html");
  await expect(page.getByRole("article", { name: "第 1 页幻灯片" })).toBeVisible();
  const longTitle = "长标题验证：大型语言模型在复杂多模态长期记忆知识更新机制中的实证研究与系统评估LargeLanguageModelEpisodicMemoryKnowledgeUpdateMechanismEvaluation";
  await page.evaluate((title) => {
    const pickerLabel = document.querySelector('.slide-deck-navigation [role="combobox"]')?.firstChild;
    if (pickerLabel) pickerLabel.textContent = `1. ${title}`;
    const heading = document.querySelector(".slide-deck-page > h3");
    if (heading) heading.textContent = title;
  }, longTitle);

  const navigation = page.getByRole("navigation", { name: "幻灯片导航" });
  const picker = navigation.getByRole("combobox", { name: "选择幻灯片" });
  await expect(picker).toBeVisible();
  await expect(navigation.getByRole("button", { name: "上一页幻灯片" })).toBeVisible();
  await expect(navigation.getByRole("button", { name: "下一页幻灯片" })).toBeVisible();
  await expect(navigation.getByRole("status")).toHaveText("1 / 2");

  const layout = await page.evaluate(() => {
    const rect = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`missing ${selector}`);
      const box = element.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
    };
    const navigationElement = document.querySelector(".slide-deck-navigation");
    const headingElement = document.querySelector(".slide-deck-page > h3");
    if (!navigationElement || !headingElement) throw new Error("missing slide navigation or heading");
    return {
      navigation: rect(".slide-deck-navigation"),
      combobox: rect('.slide-deck-navigation [role="combobox"]'),
      navigationScrollWidth: navigationElement.scrollWidth,
      navigationClientWidth: navigationElement.clientWidth,
      headingScrollWidth: headingElement.scrollWidth,
      headingClientWidth: headingElement.clientWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      nextRight: rect('[aria-label="下一页幻灯片"]').right,
      statusRight: rect('.slide-deck-navigation [role="status"]').right,
    };
  });
  expect(layout.navigation.bottom - layout.navigation.top).toBeLessThanOrEqual(36);
  expect(layout.combobox.bottom - layout.combobox.top).toBeLessThanOrEqual(36);
  expect(layout.navigationScrollWidth).toBeLessThanOrEqual(layout.navigationClientWidth + 1);
  expect(layout.headingScrollWidth).toBeLessThanOrEqual(layout.headingClientWidth + 1);
  expect(layout.statusRight).toBeLessThanOrEqual(layout.navigation.right);
  expect(layout.nextRight).toBeLessThanOrEqual(layout.navigation.right);
  expect(layout.documentScrollWidth).toBeLessThanOrEqual(layout.viewportWidth);
  await page.screenshot({ path: testInfo.outputPath("slides-rendering-long-title-narrow.png"), fullPage: true });
});

test("collapses slide citations by default and bounds long citations when expanded", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 1020 });
  await page.goto("/src/tests/browser/fixtures/slides-rendering.html");
  await expect(page.getByRole("article", { name: "第 1 页幻灯片" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Mermaid 图表" }).locator(".mermaid-preview__svg svg")).toBeVisible();
  await page.evaluate(() => {
    const quote = document.querySelector(".slide-deck-references blockquote");
    if (!quote) throw new Error("missing slide citation quote");
    quote.textContent = Array.from({ length: 40 }, (_, index) => `长引用段落 ${index + 1}：用于验证长引用不会把幻灯片和演讲备注挤出视野。`).join("\n");
  });

  const referencesContainer = page.locator(".slide-deck-references");
  const references = referencesContainer.getByRole("button", { name: "本页引用原文" });
  await expect(references).toHaveAttribute("aria-expanded", "false");
  expect(await referencesContainer.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThanOrEqual(64);

  await references.focus();
  await page.keyboard.press("Enter");
  await expect(references).toHaveAttribute("aria-expanded", "true");
  const scrollRegion = referencesContainer.locator(".fui-AccordionItem > div[id$='-panel']");
  await expect(scrollRegion).toBeVisible();
  await expect.poll(() => scrollRegion.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
  const size = await scrollRegion.evaluate((element) => ({ clientHeight: element.clientHeight, scrollHeight: element.scrollHeight }));
  expect(size.clientHeight).toBeLessThanOrEqual(220);
  expect(size.scrollHeight).toBeGreaterThan(size.clientHeight);
  await expect(referencesContainer.getByRole("button", { name: "打开原文证据 1：可视化测试论文 第 3 页" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("slides-rendering-long-citation.png"), fullPage: true });

  await references.click();
  await expect(references).toHaveAttribute("aria-expanded", "false");
  expect(await referencesContainer.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThanOrEqual(64);
});

test("drops the duplicate deck title inside an artifact card while keeping the accessible name", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1020 });
  await page.goto("/src/tests/browser/fixtures/slides-rendering.html");
  const deck = page.getByRole("region", { name: "统一文本与来源展示" });
  await expect(deck).toBeVisible();
  await expect(page.locator(".slide-deck-title")).toBeVisible();
  await page.evaluate(() => document.querySelector(".slides-rendering-fixture")?.classList.add("artifact-card-body"));
  await expect(page.locator(".slide-deck-title")).toBeHidden();
  await expect(deck).toBeVisible();
});

test("keeps slide surfaces readable with dark theme tokens", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto("/src/tests/browser/fixtures/slides-rendering.html");
  await expect(page.getByRole("article", { name: "第 1 页幻灯片" })).toBeVisible();
  await page.evaluate(() => {
    const provider = document.querySelector<HTMLElement>(".fui-FluentProvider");
    if (!provider) throw new Error("missing FluentProvider");
    provider.style.setProperty("--colorNeutralBackground1", "#252e3b");
    provider.style.setProperty("--colorNeutralBackground2", "#1c222d");
    provider.style.setProperty("--colorNeutralForeground1", "#e2e8f0");
    provider.style.setProperty("--colorNeutralStroke2", "#424242");
    document.querySelector(".slides-rendering-fixture")?.classList.add("genui-canvas");
  });
  const contrast = await page.evaluate(() => {
    const parseColor = (value: string) => (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    const luminance = (rgb: number[]) => {
      const channels = rgb.map((channel) => {
        const value = channel / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const ratio = (foreground: string, background: string) => {
      const fg = luminance(parseColor(foreground));
      const bg = luminance(parseColor(background));
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    };
    const styleOf = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`missing ${selector}`);
      const style = getComputedStyle(element);
      return { foreground: style.color, background: style.backgroundColor };
    };
    const deck = styleOf(".genui-slide-deck");
    const page = styleOf(".slide-deck-page");
    const heading = styleOf(".slide-deck-page > h3");
    return {
      deck: ratio(deck.foreground, deck.background),
      page: ratio(page.foreground, page.background),
      heading: ratio(heading.foreground, page.background),
      pageBackground: page.background,
    };
  });
  expect(contrast.deck).toBeGreaterThanOrEqual(4.5);
  expect(contrast.page).toBeGreaterThanOrEqual(4.5);
  expect(contrast.heading).toBeGreaterThanOrEqual(4.5);
  expect(contrast.pageBackground).not.toBe("rgb(255, 255, 255)");
  await page.screenshot({ path: testInfo.outputPath("slides-rendering-dark-tokens.png"), fullPage: true });
});
