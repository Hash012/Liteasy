import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const toolbar = (page: Page) => page.getByRole("toolbar", { name: "工作区命令栏" });
const status = (page: Page) => page.getByLabel("文件状态栏", { exact: true });
const nav = (page: Page) => page.getByRole("navigation", { name: "左边栏导航" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
});

async function expectGeometry(page: Page) {
  const top = (await toolbar(page).boundingBox())!;
  const bottom = (await status(page).boundingBox())!;
  const workspace = (await page.getByTestId("workbench-layout").boundingBox())!;
  expect(top.y).toBe(0);
  expect(top.height).toBe(40);
  const fileName = status(page).locator(".shell-file-name");
  if (await fileName.count()) {
    expect(bottom.height).toBeGreaterThanOrEqual(26);
    const nameBox = (await fileName.boundingBox())!;
    expect(nameBox.x).toBeGreaterThanOrEqual(bottom.x);
    expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(bottom.x + bottom.width);
    expect(await fileName.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
    await expect(fileName).toHaveCSS("text-overflow", "ellipsis");
  } else {
    expect(bottom.height).toBe(32);
  }
  expect(bottom.y + bottom.height).toBe(page.viewportSize()!.height);
  expect(workspace.y).toBe(top.height);
  expect(workspace.y + workspace.height).toBe(bottom.y);
  expect(await toolbar(page).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
}

test("shell stays fixed across Library, Settings and Notes; history and contextual search work", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await nav(page).getByRole("button", { name: "文献库", exact: true }).click();
  await expect(toolbar(page)).toContainText("文献库");
  await expectGeometry(page);
  await expect(status(page)).toHaveText("Liteasy · 就绪");
  await page.screenshot({ path: testInfo.outputPath("after-library.png"), animations: "disabled" });
  await toolbar(page).getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "搜索文献资源" })).toBeFocused();
  const columns = await page.locator(".dock-workspace-columns").evaluate((element) => getComputedStyle(element).gridTemplateColumns);
  await nav(page).getByRole("button", { name: "设置与帮助", exact: true }).click();
  await expect(toolbar(page)).toContainText("设置");
  await expectGeometry(page);
  await expect(status(page)).toHaveText("Liteasy · 就绪");
  await expect(toolbar(page).getByRole("button", { name: "搜索", exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("after-settings.png"), animations: "disabled" });
  await nav(page).getByRole("button", { name: "笔记与白板", exact: true }).click();
  await expect(toolbar(page)).toContainText("笔记");
  await expectGeometry(page);
  expect(await page.locator(".dock-workspace-columns").evaluate((element) => getComputedStyle(element).gridTemplateColumns)).toBe(columns);
  await toolbar(page).getByRole("button", { name: "后退", exact: true }).click();
  await expect(toolbar(page)).toContainText("设置");
  await toolbar(page).getByRole("button", { name: "前进", exact: true }).click();
  await expect(toolbar(page)).toContainText("笔记");
  await toolbar(page).getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "搜索笔记" })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("after-notes.png"), animations: "disabled" });
});

test("commands overflow without wrapping, keep accessible names, and retain the existing pane controls", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const layout = toolbar(page).getByRole("button", { name: "布局", exact: true });
  await layout.hover();
  await expect(page.getByRole("tooltip", { name: "布局", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 400, height: 740 });
  await expect(layout).toHaveCount(0);
  // Global search stays on the title bar when layout actions overflow.
  await expect(toolbar(page).getByRole("button", { name: "搜索", exact: true })).toHaveCount(0);
  await expectGeometry(page);
  await toolbar(page).getByRole("button", { name: "更多工作区操作" }).click();
  await expect(toolbar(page).getByRole("button", { name: "搜索工作区", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "布局", exact: true }).click();
  const right = page.getByRole("menuitemcheckbox", { name: "右侧栏", exact: true });
  await expect(right).not.toBeChecked();
  await right.click();
  await expect(right).toBeChecked();
  await right.click();
  await expect(page.locator('.dock-workspace-columns > [data-region="right"]')).toHaveCount(0);
  await page.locator(".shell-workspace-title").click();
  await expectGeometry(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await expect(toolbar(page).getByRole("button", { name: "搜索", exact: true })).toHaveCount(0);
  await toolbar(page).getByRole("button", { name: "更多工作区操作" }).click();
  await expect(toolbar(page).getByRole("button", { name: "搜索工作区", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "设置", exact: true }).click();
  await expect(toolbar(page)).toContainText("设置");
  await expectGeometry(page);
  await page.screenshot({ path: testInfo.outputPath("after-narrow.png"), animations: "disabled" });
});

test("active PDF metadata follows focus and closing the document clears it", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const bytes = await readFile(new URL("../../../../../../../development/test-data/pdf-selection/glyph-boundaries.pdf", import.meta.url));
  await page.route("**/manual-preview/das24a.pdf", (route) => route.fulfill({ body: bytes, contentType: "application/pdf" }));
  await page.goto("/?pdf-highlight-fixture#importable");
  await expect(page.locator(".pdf-text-layer").first()).toContainText("alpha", { timeout: 30000 });
  await expect(toolbar(page)).toContainText("das24a.pdf");
  await expect(status(page).locator(".shell-file-metadata")).toHaveText("PDF · 1 页");
  await status(page).getByRole("button", { name: "展开文件元信息" }).click();
  const metadata = page.getByText(`PDF · 1 页 · ${bytes.length} B · 本地`, { exact: true });
  await expect(metadata).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(metadata).toBeHidden();
  await expectGeometry(page);
  await page.screenshot({ path: testInfo.outputPath("after-pdf.png"), animations: "disabled" });
  await toolbar(page).getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "搜索文档内容" })).toBeVisible();
  await nav(page).getByRole("button", { name: "设置与帮助", exact: true }).click();
  await expect(status(page)).toHaveText("Liteasy · 就绪");
  await page.getByRole("tab", { name: "das24a.pdf", exact: true }).click();
  await expect(status(page)).toContainText("PDF · 1 页");
  await page.getByRole("button", { name: "关闭 das24a.pdf", exact: true }).click();
  await expect(status(page)).toHaveText("Liteasy · 就绪");
  await expectGeometry(page);
});

test("shell inherits live Fluent light/dark tokens and truncates a long title", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 720, height: 460 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/src/tests/browser/fixtures/workspace-shell.html");
  await expect(toolbar(page)).toBeVisible();
  await expect(toolbar(page)).toHaveCSS("background-color", "rgb(243, 244, 246)");
  await expect(status(page)).toHaveCSS("background-color", "rgb(243, 244, 246)");
  expect(await page.locator(".shell-workspace-title").evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await expect(toolbar(page).getByRole("button", { name: "布局", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "切换测试主题" }).click();
  await expect(toolbar(page)).toHaveCSS("background-color", "rgb(22, 27, 36)");
  await expect(status(page)).toHaveCSS("background-color", "rgb(22, 27, 36)");
  await expect(toolbar(page)).toHaveCSS("color", "rgb(184, 196, 214)");
  await toolbar(page).getByRole("button", { name: "更多工作区操作" }).click();
  const settings = page.getByRole("menuitem", { name: "设置", exact: true });
  await expect(settings).toBeVisible();
  await expect(page.locator(".fui-MenuPopover").filter({ has: settings })).toHaveCSS("background-color", "rgb(37, 46, 59)");
  await page.keyboard.press("Escape");
  await page.screenshot({ path: testInfo.outputPath("shell-dark.png"), animations: "disabled" });
  await page.getByRole("button", { name: "切换测试主题" }).click();
  await expect(toolbar(page)).toHaveCSS("background-color", "rgb(243, 244, 246)");
  await expect(status(page)).toHaveCSS("background-color", "rgb(243, 244, 246)");
});

test("an imported note supplies document metadata and a long title without shifting commands", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 900, height: 740 });
  await page.goto("/");
  await nav(page).getByRole("button", { name: "笔记与白板", exact: true }).click();
  const notes = page.getByRole("region", { name: "笔记", exact: true });
  const name = "Lairmar - Large Language Models with Episodic Memory Control and an extended research notebook title.md";
  await notes.getByRole("button", { name: "更多笔记操作", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "导入 Markdown 文件", exact: true }).click();
  await (await chooser).setFiles({ name, mimeType: "text/markdown", buffer: Buffer.from("# Research\n\nEvidence and questions.") });
  await notes.getByRole("treeitem", { name, exact: true }).dblclick();
  await expect(toolbar(page)).toContainText(name);
  await expect(status(page).locator(".shell-file-metadata")).toHaveText("笔记");
  await status(page).getByRole("button", { name: "展开文件元信息" }).click();
  const modified = page.getByText(/^笔记 · 修改于 /);
  await expect(modified).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(modified).toBeHidden();
  await page.setViewportSize({ width: 640, height: 740 });
  await expectGeometry(page);
  expect(await page.locator(".shell-workspace-title").evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  const fileName = status(page).locator(".shell-file-name");
  await expect(fileName).toHaveText(name);
  expect(await fileName.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await expect(toolbar(page).getByRole("button", { name: "更多工作区操作" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("after-note-document.png"), animations: "disabled" });
});


test("macOS leaves window controls to the system and displays native close errors", async ({ page }) => {
  await page.goto("/src/tests/browser/fixtures/workspace-shell.html?native&mac&search&close-error");
  const toolbar = page.getByRole("toolbar", { name: "工作区命令栏" });
  await expect(toolbar.getByRole("button", { name: "搜索工作区" })).toBeVisible();
  await expect(toolbar.getByRole("group", { name: "窗口控制" })).toHaveCount(0);
  await expect(toolbar.locator("[data-tauri-drag-region]")).toHaveCount(0);
  await expect(toolbar.getByRole("alert")).toHaveText("阅读进度尚未保存");
});

test("native title-bar controls share one row with commands and never become drag targets", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 640, height: 460 });
  await page.goto("/src/tests/browser/fixtures/workspace-shell.html?native");
  await expect(toolbar(page).getByRole("group", { name: "窗口控制" })).toBeVisible();
  await expect(page.locator(".shell-workspace-title")).toHaveAttribute("data-tauri-drag-region");
  await toolbar(page).getByRole("button", { name: "最大化窗口", exact: true }).click();
  await expect(toolbar(page).getByRole("button", { name: "还原窗口", exact: true })).toBeVisible();
  await toolbar(page).getByRole("button", { name: "还原窗口", exact: true }).click();
  await expect(toolbar(page).getByRole("button", { name: "最大化窗口", exact: true })).toBeVisible();
  await expect(toolbar(page).getByRole("button", { name: "关闭窗口", exact: true })).not.toHaveAttribute("data-tauri-drag-region");
  await page.setViewportSize({ width: 400, height: 460 });
  await expect.poll(() => toolbar(page).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(toolbar(page).getByRole("button", { name: "关闭窗口", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "切换测试主题" }).click();
  await page.screenshot({ path: testInfo.outputPath("unified-native-titlebar-dark.png"), animations: "disabled" });
});

for (const search of [false, true]) {
  test(`native title-bar blank surfaces are draggable without selecting text (search: ${search})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 460 });
    await page.goto(`/src/tests/browser/fixtures/workspace-shell.html?native${search ? "&search" : ""}`);
    await expect(toolbar(page)).toBeVisible();
    // Check actual hit targets across padding, both wings and gaps, including narrow layouts.
    for (const width of [1280, 640]) {
      await page.setViewportSize({ width, height: 460 });
      const uncovered = await toolbar(page).evaluate((bar) => {
        const rect = bar.getBoundingClientRect();
        const missing = new Set<string>();
        for (let x = rect.left + 1; x < rect.right; x += 3) {
          for (const y of [rect.top + 2, rect.top + rect.height / 2, rect.bottom - 2]) {
            const target = document.elementFromPoint(x, y);
            if (target && bar.contains(target) && !target.closest("button") && !target.hasAttribute("data-tauri-drag-region")) {
              missing.add(target.className);
            }
          }
        }
        return [...missing];
      });
      expect(uncovered).toEqual([]);
    }
    const top = (await toolbar(page).boundingBox())!;
    await page.mouse.move(top.x + 1, top.y + 2);
    await page.mouse.down();
    await page.mouse.move(320, 150, { steps: 12 });
    await page.mouse.up();
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("");
    await expect(toolbar(page)).toHaveCSS("user-select", "none");
    await toolbar(page).getByRole("button", { name: "最小化窗口", exact: true }).click();
    await expect(page.locator("main")).toContainText("minimize");
    if (search) {
      await toolbar(page).getByRole("button", { name: "搜索工作区", exact: true }).click();
      await expect(page.locator("main")).toContainText("global-search");
    }
    await page.getByText("正文仍可选择复制", { exact: true }).dblclick();
    expect(await page.evaluate(() => window.getSelection()?.toString().length)).toBeGreaterThan(0);
  });
}

test("a 320px desktop keeps the object, search, overflow and native controls separate", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/src/tests/browser/fixtures/workspace-shell.html?native&search&compact");
  const bar = toolbar(page);
  await expect(bar).toHaveAttribute("data-compact", "true");
  const more = bar.getByRole("button", { name: "更多工作区操作" });
  const title = bar.locator(".shell-workspace-title");
  await expect(title).toHaveAttribute("title", /Lairmar/);
  const parts = [title, bar.getByRole("button", { name: "搜索工作区" }), more, bar.getByRole("group", { name: "窗口控制" })];
  let edge = 0;
  for (const part of parts) {
    await expect(part).toBeInViewport({ ratio: 0.99 });
    const bounds = (await part.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(edge - 1);
    edge = bounds.x + bounds.width;
  }
  await more.press("Enter");
  await expect(page.getByRole("menuitem", { name: "页面历史" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await more.press("Enter");
  await page.getByRole("menuitem", { name: "AI 工作台" }).click();
  await expect(page.getByText("ai-panel")).toBeVisible();
  await page.setViewportSize({ width: 400, height: 700 });
  await expect(bar.getByRole("button", { name: "AI 工作台" })).toBeInViewport({ ratio: 0.99 });
  await expect(more).toBeInViewport({ ratio: 0.99 });
  await expect(title).toBeInViewport({ ratio: 0.99 });
  await page.setViewportSize({ width: 1440, height: 700 });
  await expect(bar.getByRole("button", { name: "页面历史" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "AI 工作台" })).toBeVisible();
});
