import { expect, test } from "@playwright/test";

test("keeps reader controls compact, colored annotations visible and activity inspectable", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await page.evaluate(async () => {
    document.body.innerHTML = '<div id="reader-presentation"></div>';
    const fixture = await import("/src/tests/fixtures/readerPresentationBrowserFixture.tsx");
    fixture.mountReaderPresentationFixture(document.getElementById("reader-presentation")!);
  });
  await expect(page.getByRole("region", { name: "PDF 阅读器" })).toBeVisible();
  await expect(page.getByLabel("PDF 标题栏")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "确认文献身份", exact: true })).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "阅读区布局控制" })).toHaveCount(0);
  await page.getByRole("button", { name: "展开 PDF 左侧栏", exact: true }).click();
  await page.getByRole("button", { name: "缩略图", exact: true }).click();
  await expect(page.locator(".pdf-thumbnail-mark.highlight")).toHaveCount(1);
  const thumbnailColor = await page.locator(".pdf-thumbnail-mark.highlight").evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(thumbnailColor).toBe(await page.locator("button.pdf-overlay-mark.highlight").evaluate((element) => getComputedStyle(element).backgroundColor));
  await page.getByRole("button", { name: "查看 Agent 执行过程" }).click();
  await page.getByRole("button", { name: "核对论文证据", exact: true }).click();
  await expect(page.getByText("已读取选中文献，核对回答与原文的对应关系。")).toBeVisible();
  await page.getByRole("button", { name: /1 篇来源.*1 处引用/ }).click();
  await page.getByRole("button", { name: "查看全部证据" }).click();
  const passage = page.getByRole("region", { name: "证据详情" }).getByRole("article");
  await expect(passage).toContainText("A paper with a long title already shown in its tab");
  await expect(passage).toContainText("第 1 页");
  await expect(passage.getByRole("button", { name: "打开原文" })).toBeEnabled();
  await expect(page.getByText(/local-internal-paper-id/)).toHaveCount(0);
  await expect(page.locator('.pdf-page-shell[data-page="1"] .pdf-text-layer span').first()).toBeVisible();
  await expect(page.getByLabel("共 18 页")).toBeVisible();
  const sidebar = await page.getByRole("complementary", { name: "PDF 左侧批注栏" }).boundingBox();
  const toolbar = await page.getByRole("toolbar", { name: "PDF 导航工具栏" }).boundingBox();
  expect(toolbar!.x).toBeGreaterThan(sidebar!.x);
  expect(Math.abs(toolbar!.y - sidebar!.y)).toBeLessThan(10);
  await page.screenshot({ path: testInfo.outputPath("reader-ui-fixed.png"), fullPage: true });
});
