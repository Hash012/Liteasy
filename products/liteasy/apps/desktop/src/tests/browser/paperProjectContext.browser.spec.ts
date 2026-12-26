import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("discovers a paper project, creates a note and combines source and derived assets in the draft", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  const pdf = await readFile(new URL("../../../../../../../development/test-data/pdf-selection/glyph-boundaries.pdf", import.meta.url));
  await page.route("**/manual-preview/das24a.pdf", (route) => route.fulfill({ body: pdf, contentType: "application/pdf" }));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/?pdf-highlight-fixture#importable");
  await expect(page.locator('.pdf-page-shell[data-page="1"] .pdf-text-layer')).not.toBeEmpty({ timeout: 30_000 });
  // The browser has no Tauri fulltext store. Exercise the normal extraction path
  // using the fixture PDF's actual rendered text as the parser response.
  const extractedText = await page.locator('.pdf-page-shell[data-page="1"] .pdf-text-layer').innerText();
  const figure = await page.locator('.pdf-page-shell[data-page="1"] canvas').first().screenshot();
  const figureDataUrl = `data:image/png;base64,${figure.toString("base64")}`;
  await page.route("https://project-parser.example.test/v1/pdf/mineru-extract", async (route) => {
    await route.fulfill({ json: { pages: [{ page: 1, text: extractedText }], markdown: extractedText,
      figures: [{ id: "preview-figure", page: 1, alt: "论文页面图片", dataUrl: figureDataUrl, sourcePath: "page-1.png" }] } });
  });
  await page.getByRole("button", { name: "设置与帮助", exact: true }).click();
  await page.getByRole("region", { name: "应用设置" }).getByRole("button", { name: "论文与推荐", exact: true }).press("Enter");
  await page.getByRole("combobox", { name: "论文内容解析" }).click();
  await page.getByRole("option", { name: "MinerU 兼容服务", exact: true }).click();
  await page.getByLabel("MinerU API 地址").fill("https://project-parser.example.test");
  await page.getByLabel("mineru API key", { exact: true }).fill("browser-project-key");
  await page.getByRole("button", { name: "保存密钥", exact: true }).last().click();
  await expect(page.getByText("密钥已保存。", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "关闭 设置与帮助", exact: true }).click();
  await page.getByRole("tab", { name: "das24a.pdf", exact: true }).click();
  await page.getByRole("button", { name: "MinerU 解析", exact: true }).click();
  await expect(page.getByRole("button", { name: "阅读模式", exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "AI 对话", exact: true }).click();
  const draft = page.getByPlaceholder("输入你的问题或命令");
  await draft.fill("请根据论文原文和我的研究笔记梳理问题");
  await page.getByRole("button", { name: "添加上下文", exact: true }).click();
  const browser = page.getByRole("dialog", { name: "上下文资产浏览器" });
  const filters = browser.getByRole("navigation", { name: "上下文资产筛选" });
  await filters.getByRole("button", { name: "全部资产", exact: true }).click();
  await expect(filters.getByRole("button", { name: /文献与文件\s*1/ })).toBeVisible();
  await filters.getByRole("button", { name: /^das24a\.pdf\s+2$/ }).click();
  const preview = browser.getByRole("complementary", { name: "资产预览" });
  await expect(preview.getByRole("textbox", { name: "新建项目笔记" })).toBeVisible();
  await preview.getByRole("textbox", { name: "新建项目笔记" }).fill("研究笔记：核对文字边界与论文中的原始证据。");
  await preview.getByRole("button", { name: "保存并加入上下文", exact: true }).click();
  await expect(browser.getByRole("status")).toHaveText("已保存项目笔记并加入上下文。");
  await filters.getByRole("button", { name: "全部类别", exact: false }).click();
  await filters.getByRole("button", { name: /笔记\s*1/ }).click();
  await browser.getByRole("button", { name: "进入 das24a.pdf", exact: true }).click();
  await expect(browser.getByRole("checkbox", { name: "选择 项目笔记", exact: true })).toBeVisible();
  await expect(filters.getByRole("button", { name: /原文\s*\d+/ })).toBeVisible({ timeout: 30_000 });
  await filters.getByRole("button", { name: /原文\s*\d+/ }).click();
  const source = browser.getByRole("checkbox", { name: "选择 第 1 页", exact: true });
  await source.check();
  await browser.getByRole("button", { name: "预览 第 1 页", exact: true }).click();
  await expect(preview).toContainText("原始内容 · 只读");
  // PDF.js may put adjacent glyph runs in different spans in the two views.
  const original = preview.getByRole("region", { name: "原始 PDF 预览" });
  await expect.poll(async () => (await original.innerText()).replace(/\s/g, "")).toContain(extractedText.replace(/\s/g, ""));
  await preview.getByRole("button", { name: "创建可编辑副本", exact: true }).click();
  await expect(browser.getByRole("status")).toHaveText("已创建可编辑副本并加入上下文，原始内容保持不变。");
  await filters.getByRole("button", { name: /图片\s*1/ }).click();
  await browser.getByRole("button", { name: "预览 论文页面图片", exact: true }).click();
  const image = preview.getByRole("img", { name: "论文页面图片", exact: true });
  await expect(image).toHaveAttribute("src", figureDataUrl);
  await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("image-context-preview.png"), fullPage: true, animations: "disabled" });
  // Saving the note already added it. Batch-add two distinct original assets.
  await browser.getByRole("checkbox", { name: "选择 论文页面图片", exact: true }).check();
  await expect(browser.getByText("待加入 2 项", { exact: true })).toBeVisible();
  await filters.getByRole("button", { name: "全部类别", exact: false }).click();
  await page.screenshot({ path: testInfo.outputPath("project-context-browser.png"), fullPage: true, animations: "disabled" });
  if (process.env.LITEASY_PROJECT_CONTEXT_SCREENSHOT) {
    await page.screenshot({ path: process.env.LITEASY_PROJECT_CONTEXT_SCREENSHOT, fullPage: true, animations: "disabled" });
  }
  await browser.getByRole("button", { name: "添加所选（2）", exact: true }).click();
  await expect(browser.getByRole("status")).toContainText("已添加 2 项上下文");
  await browser.getByRole("button", { name: "返回对话", exact: true }).last().click();
  await expect(browser).not.toBeVisible();
  const labels = ["项目笔记", "das24a.pdf · 第 1 页（可编辑副本）", "das24a.pdf · 第 1 页", "论文页面图片"];
  await expect(draft).toHaveValue("请根据论文原文和我的研究笔记梳理问题 " + labels.join(" ") + " ");
  const tokens = page.locator(".assistant-input-highlight");
  for (const label of labels) {
    await tokens.getByRole("link", { name: label, exact: true }).click();
    await expect(page.getByLabel("引用内容预览", { exact: true }).getByRole("button", {
      name: "移除上下文：" + label, exact: true
    })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await draft.fill("请解释 @界面字号");
  await page.getByRole("button", { name: "预览当前候选", exact: true }).click();
  await expect(preview.locator(".context-asset-preview-text")).toContainText("界面字号：14");
  await expect(preview.locator(".context-asset-preview-text")).toContainText("生效时间：即时");
  await expect(browser.getByText("待加入 0 项", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("setting-context-preview.png"), fullPage: true, animations: "disabled" });
  await browser.getByRole("button", { name: "返回对话", exact: true }).last().click();
  await expect(draft).toHaveValue("请解释 ");
  expect(errors).toEqual([]);
});
