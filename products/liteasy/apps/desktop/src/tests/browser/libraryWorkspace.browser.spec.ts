import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { exploreSelectedPaper, larimarQuery, larimarTitle, openMetadataLibrary, prepareMetadataFixture } from "./literatureServicesFixture";

test("docked library creates persistent paper notes and boards and accepts joined emoji icons", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.addInitScript(() => localStorage.setItem("liteasy.view-settings.v1", JSON.stringify({ "view.markdown_mode": "manual" })));
  const pdf = await readFile(new URL("../../../../../../../development/test-data/pdf-selection/glyph-boundaries.pdf", import.meta.url));
  await page.route("**/manual-preview/das24a.pdf", (route) => route.fulfill({ body: pdf, contentType: "application/pdf" }));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/?pdf-highlight-fixture#importable");
  const activity = page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "文献库", exact: true });
  await activity.dblclick();
  const library = page.locator('[data-region="left"]').getByRole("region", { name: "本地文献库", exact: true });
  await expect(library).toBeVisible();
  await expect(page.getByRole("dialog", { name: "文献库", exact: true })).toHaveCount(0);
  await expect(page.locator('[data-region="main"]').getByRole("tab", { name: "das24a.pdf" })).toBeVisible();
  const paper = library.getByRole("button", { name: "das24a.pdf", exact: true });
  async function createAttachment(command: string, title: string) {
    await paper.click({ button: "right" });
    const item = page.getByRole("menuitem", { name: command, exact: true });
    await expect(item).toBeVisible();
    await item.press("Enter");
    const dialog = page.getByRole("dialog", { name: command });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("textbox", { name: "论文附件名称" }).fill(title);
    await dialog.getByRole("button", { name: "创建", exact: true }).click();
  }
  await createAttachment("新建 Markdown 笔记", "实验复现");
  const editor = page.getByRole("region", { name: "论文 Markdown 笔记" });
  await expect(editor).toBeVisible();
  await editor.getByRole("textbox", { name: "论文笔记 Markdown 源码" }).fill("# 实验复现\n\n**已验证**\n\n$$E=mc^2$$");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor.getByRole("button", { name: "保存", exact: true })).toBeDisabled();
  await editor.getByRole("button", { name: "阅读", exact: true }).click();
  await expect(editor.locator(".katex")).toBeVisible();
  await page.reload();
  await activity.dblclick();
  await expect(library).toBeVisible();
  await library.getByRole("button", { name: /展开 das24a.pdf 的\d+ 项关联内容/ }).click();
  const child = library.getByRole("button", { name: "打开论文文件：实验复现", exact: true });
  await expect(child).toBeVisible();
  await child.click({ button: "right" });
  await page.getByRole("menuitem", { name: "更换图标", exact: true }).click();
  await page.getByRole("tab", { name: "Emoji", exact: true }).click();
  await page.getByRole("textbox", { name: "自定义 Emoji" }).fill("👩🏽‍🔬");
  await page.getByRole("button", { name: "使用 Emoji", exact: true }).click();
  await expect(child.locator('[data-icon="emoji"]')).toHaveText("👩🏽‍🔬");
  await library.screenshot({ path: testInfo.outputPath("docked-library.png") });
  await createAttachment("新建论文白板", "论证画布");
  await expect(page.locator(".object-workbench")).toBeVisible();
  await expect(library.getByRole("button", { name: "收起 das24a.pdf 的2 项关联内容" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "打开论文文件：论证画布", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "打开论文文件：实验复现", exact: true }).click();
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("textbox", { name: "论文笔记 Markdown 源码" })).toHaveValue(/已验证/);
  expect(errors).toEqual([]);
});

test("local recommendations work without login and profile data can be exported", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true");
    localStorage.setItem("liteasy.local-literature.v1", JSON.stringify({ "papers.local_mode": true, "profile.local_enabled": true }));
  });
  const recommendationQueries: string[] = [];
  const relatedTitle = "Episodic memory for language models";
  await page.route("https://api.crossref.org/works?**", (route) => {
    recommendationQueries.push(new URL(route.request().url()).searchParams.get("query.bibliographic") ?? "");
    return route.fulfill({ json: { message: { items: [
      { DOI: "10.1234/memory", title: [relatedTitle], published: { "date-parts": [[2026]] }, "is-referenced-by-count": 42 },
      { DOI: "10.1234/graph", title: ["Graph neural networks for research"], published: { "date-parts": [[2026]] }, "is-referenced-by-count": 100 },
    ] } } });
  });
  await prepareMetadataFixture(page);
  await page.goto("/?pdf-highlight-fixture#importable");
  const library = await openMetadataLibrary(page);
  await library.getByRole("button", { name: "das24a.pdf", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "获取元数据", exact: true }).click();
  // Activating an existing reader tab is not a new reading event.
  await page.getByRole("button", { name: `关闭 ${larimarTitle}`, exact: true }).click();
  await library.getByRole("button", { name: larimarTitle, exact: true }).dblclick();
  await expect(page.getByRole("tab", { name: larimarTitle, exact: true })).toBeVisible();
  const recs = await exploreSelectedPaper(page, library);
  await expect(recs.getByText(relatedTitle, { exact: true })).toBeVisible({ timeout: 20_000 });
  expect(recommendationQueries).toContain(larimarQuery);
  await expect(recs.getByText("Graph neural networks for research", { exact: true })).toHaveCount(0);
  await expect(recs.getByRole("button", { name: "检查新论文", exact: true })).toBeEnabled();
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "设置与帮助", exact: true }).click();
  const settings = page.getByRole("region", { name: "应用设置" });
  await settings.getByRole("textbox", { name: "搜索设置" }).fill("本地文献");
  await expect(settings.getByText(/已记录 1 条行为/)).toBeVisible();
  const download = page.waitForEvent("download");
  await settings.getByRole("button", { name: "导出测试数据", exact: true }).click();
  const profile = await download;
  expect(profile.suggestedFilename()).toBe("Liteasy-local-research-profile.json");
  const exported = JSON.parse(await readFile(await profile.path(), "utf8"));
  expect(exported.events).toEqual([expect.objectContaining({ signal: { kind: "paper_opened", title: larimarTitle } })]);
  await settings.screenshot({ path: testInfo.outputPath("local-literature-settings.png") });
});
