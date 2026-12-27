import { expect, test } from "@playwright/test";

test("live Markdown renders in place, autosaves, preserves concurrent writes and can switch back to manual", async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.addInitScript(() => {
    localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true");
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => {
      const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("Live Vault", { create: true });
      const writer = await (await directory.getFileHandle("research.md", { create: true })).createWritable();
      await writer.write("# Research\n\n\n\n\n\n\n\n\n\n\n\n\n\nFirst **strong** paragraph.\n\n$$x^2$$\n\n## Notes\n\nLast paragraph."); await writer.close();
      return directory;
    } });
  });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "左边栏导航" });
  await nav.getByRole("button", { name: "笔记与白板", exact: true }).click();
  const notes = page.getByRole("region", { name: "笔记", exact: true });
  await notes.getByRole("button", { name: "更多笔记操作", exact: true }).click();
  await page.getByRole("menuitem", { name: "连接文件夹 / Obsidian Vault", exact: true }).click();
  await notes.getByRole("treeitem", { name: "外部笔记/Live Vault", exact: true }).click();
  await notes.getByRole("treeitem", { name: "research.md", exact: true }).dblclick();
  const workspace = page.getByRole("region", { name: "Markdown 文件阅读与编辑" });
  await expect(workspace.getByRole("heading", { name: "Research", exact: true })).toBeVisible();
  await expect(workspace.locator(".katex")).toBeVisible();
  const title = workspace.getByRole("heading", { name: "Research", exact: true });
  const first = workspace.getByRole("textbox", { name: "排版笔记正文" }).locator("p").filter({ hasText: "First strong paragraph." });
  await expect.poll(async () => (await first.boundingBox())!.y - (await title.boundingBox())!.y - (await title.boundingBox())!.height).toBeLessThan(60);
  await expect(workspace.getByRole("button", { name: "编辑", exact: true })).toHaveCount(0);
  const editor = workspace.getByRole("textbox", { name: "Markdown 源码", exact: true });
  await editor.focus(); await editor.press("Control+f");
  const find = workspace.getByRole("search", { name: "Markdown 正文检索" });
  await find.getByRole("textbox", { name: "查找 Markdown 正文" }).fill('/Last p[a-z]+/ format:md');
  await expect(find.getByRole("status")).toHaveText("0 / 1");
  await find.getByRole("button", { name: "下一个匹配" }).click();
  await expect(find.getByRole("status")).toHaveText("1 / 1");
  await find.getByRole("button", { name: "关闭正文检索" }).click();
  await editor.focus(); await editor.press("Control+End"); await page.keyboard.insertText(" Auto saved.");
  const read = () => page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("Live Vault");
    return (await (await directory.getFileHandle("research.md")).getFile()).text();
  });
  await expect.poll(read).toContain("Last paragraph. Auto saved.");
  expect(await read()).toContain("# Research" + "\n".repeat(14) + "First");
  await editor.press("Enter"); await editor.pressSequentially("[[");
  await expect(page.getByRole("textbox", { name: "引用的文件或论文" })).toBeFocused();
  await page.keyboard.press("Escape");
  await editor.focus(); await editor.press("Control+z");
  await workspace.screenshot({ path: testInfo.outputPath("live-markdown.png"), animations: "disabled" });
  await editor.press("Control+End"); await page.keyboard.insertText(" local draft");
  await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("Live Vault");
    const writer = await (await directory.getFileHandle("research.md")).createWritable();
    await writer.write("External editor changed this file"); await writer.close();
  });
  await expect(workspace.getByRole("alert")).toContainText("其他应用");
  expect(await read()).toBe("External editor changed this file");
  await expect(editor).toContainText("local draft");
  await nav.getByRole("button", { name: "设置与帮助", exact: true }).click();
  const settings = page.getByRole("region", { name: "应用设置" });
  await settings.getByRole("button", { name: "外观与阅读", exact: true }).click();
  await settings.getByRole("radio", { name: "手动切换 · 编辑、保存、阅读" }).check();
  await page.getByRole("button", { name: "关闭 设置与帮助", exact: true }).click();
  await workspace.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(workspace.getByRole("textbox", { name: "Markdown 源码" })).toHaveValue(/local draft/);
  expect(errors).toEqual([]);
});

test("long notes resolve link definitions and keep Markdown full-document selection", async ({ page }) => {
  test.setTimeout(60000);
  await page.addInitScript(() => {
    localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true");
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => {
      const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("Long Vault", { create: true });
      const writer = await (await directory.getFileHandle("long.md", { create: true })).createWritable();
      await writer.write(Array.from({ length: 700 }, (_, n) => `## Section ${n}\n\nText **${n}** [reference][site].`).join("\n\n") + "\n\n[site]: https://example.com"); await writer.close(); return directory;
    } });
  });
  await page.goto("/");
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "笔记与白板", exact: true }).click();
  const notes = page.getByRole("region", { name: "笔记", exact: true });
  await notes.getByRole("button", { name: "更多笔记操作", exact: true }).click();
  await page.getByRole("menuitem", { name: "连接文件夹 / Obsidian Vault", exact: true }).click();
  await notes.getByRole("treeitem", { name: "外部笔记/Long Vault", exact: true }).click();
  await notes.getByRole("treeitem", { name: "long.md", exact: true }).dblclick();
  const workspace = page.getByRole("region", { name: "Markdown 文件阅读与编辑" });
  await expect(workspace.getByRole("heading", { name: "Section 0", exact: true })).toBeVisible();
  await expect(workspace.getByRole("link", { name: "reference", exact: true }).first()).toHaveAttribute("href", "https://example.com");
  const editor = workspace.getByRole("textbox", { name: "Markdown 源码" });
  await editor.focus(); await editor.press("Control+End");
  await expect.poll(() => workspace.locator(".cm-scroller").evaluate((element) => element.scrollTop)).toBeGreaterThan(500);
  await editor.press("Control+a"); await page.keyboard.insertText("# Replaced\n\nSaved **whole** document.");
  await expect.poll(() => page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("Long Vault");
    return (await (await directory.getFileHandle("long.md")).getFile()).text();
  })).toBe("# Replaced\n\nSaved **whole** document.");
});

test("notes open their own workspace, render rich formatting, scroll and use the shared trash", async ({ page }) => {
  test.setTimeout(60000);
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "笔记与白板", exact: true }).click();
  const notes = page.getByRole("region", { name: "笔记", exact: true });
  await notes.getByRole("button", { name: "新建", exact: true }).click();
  await page.getByRole("menuitem", { name: "新建笔记", exact: true }).click();
  const workspace = page.locator('[data-region="main"] .note-editor-workspace');
  await expect(workspace).toBeVisible();
  await expect(notes.getByRole("textbox", { name: "笔记标题" })).toHaveCount(0);
  await expect(workspace.locator(".notes-editor > label")).toHaveCSS("column-gap", "12px");
  await workspace.getByRole("textbox", { name: "笔记标题" }).fill("Inline note");
  const source = workspace.getByRole("textbox", { name: "Markdown 源码", exact: true });
  const rich = workspace.getByRole("textbox", { name: "排版笔记正文", exact: true });
  await source.fill("Original content.");
  await expect(rich).toHaveText("Original content.");
  await rich.press("Control+a");
  await workspace.getByRole("button", { name: "加粗", exact: true }).click();
  await expect(rich.locator("strong")).toHaveText("Original content.");
  await expect(source).toHaveText("**Original content.**");
  await rich.press("Control+z");
  await expect(source).toHaveText("Original content.");
  await rich.press("Control+Shift+z");
  await expect(rich.locator("strong")).toHaveText("Original content.");
  await workspace.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: "确认保存", exact: true }).click();
  await notes.getByRole("button", { name: "展开 个人笔记", exact: true }).click();
  const leaf = notes.getByRole("treeitem", { name: "Inline note", exact: true });
  await leaf.dblclick();
  await expect(workspace.locator(".notes-inline-editor > label")).toHaveCSS("column-gap", "12px");
  await expect(rich.locator("strong")).toHaveText("Original content.");
  await source.fill("# Heading\n\n" + Array.from({ length: 600 }, (_, index) => `Line ${index + 1}`).join("\n\n"));
  await expect(rich.getByRole("heading", { name: "Heading" })).toBeVisible();
  const rightScroller = workspace.locator(".note-split-rich");
  const leftScroller = workspace.locator(".cm-scroller");
  await rightScroller.evaluate((element) => { element.scrollTop = 0; });
  await leftScroller.evaluate((element) => { element.scrollTop = 0; });
  await rightScroller.hover({ position: { x: 70, y: 40 } });
  await page.mouse.wheel(0, 900);
  await expect.poll(() => rightScroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await leftScroller.evaluate((element) => element.scrollTop)).toBe(0);
  const rightTop = await rightScroller.evaluate((element) => element.scrollTop);
  await leftScroller.hover({ position: { x: 70, y: 40 } });
  await page.mouse.wheel(0, 900);
  await expect.poll(() => leftScroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await rightScroller.evaluate((element) => element.scrollTop)).toBe(rightTop);
  await source.fill("Discard this unsaved text.");
  await leaf.click({ button: "right", position: { x: 85, y: 6 } });
  const menuItem = page.getByRole("menuitem", { name: "移入回收站" });
  const [row, menu] = await Promise.all([leaf.boundingBox(), page.getByRole("menu").boundingBox()]);
  expect(Math.abs(menu!.x - (row!.x + 85))).toBeLessThan(25);
  await menuItem.click();
  const deletion = page.getByRole("dialog", { name: "删除笔记", exact: true });
  const discard = deletion.getByRole("button", { name: "放弃并移入回收站", exact: true });
  const save = deletion.getByRole("button", { name: "保存后移入回收站", exact: true });
  await expect(deletion.getByRole("button").nth(1)).toHaveText("放弃并移入回收站");
  await expect(deletion.getByRole("button").nth(2)).toHaveText("保存后移入回收站");
  const background = await discard.evaluate((button) => getComputedStyle(button).backgroundColor);
  await expect(save).not.toHaveCSS("background-color", background);
  await discard.click();
  await expect(leaf).toHaveCount(0);
  await notes.locator(".notes-body").click({ button: "right", position: { x: 160, y: 340 } });
  const trashMenuItem = page.getByRole("menuitem", { name: "回收站", exact: true });
  await expect(trashMenuItem.locator("svg")).toHaveCount(1);
  await expect(page.getByRole("menuitem", { name: "粘贴笔记", exact: true }).locator("svg")).toHaveCount(1);
  await trashMenuItem.click();
  const trash = page.getByRole("dialog", { name: "回收站" });
  const bounds = (await trash.boundingBox())!;
  expect(bounds.width).toBeGreaterThan(850);
  expect(bounds.height).toBeGreaterThan(550);
  const filter = trash.getByRole("group", { name: "类型" });
  const rows = trash.getByRole("listitem");
  await expect(rows).toHaveCount(1);
  await filter.getByRole("button", { name: "白板" }).click();
  await expect(rows).toHaveCount(0);
  await expect(trash.getByText("没有已删除的白板")).toBeVisible();
  await filter.getByRole("button", { name: "笔记" }).click();
  await expect(filter.getByRole("button", { name: "笔记" })).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Inline note");
  await trash.getByRole("button", { name: "预览", exact: true }).click();
  await expect(trash.locator("strong")).toHaveText("Original content.");
  await trash.getByRole("button", { name: "返回", exact: true }).click();
  const purge = trash.getByRole("button", { name: "永久删除", exact: true });
  const confirmation = page.getByRole("alertdialog", { name: "永久删除", exact: true });
  await purge.click();
  await expect(confirmation).toBeVisible();
  await expect(confirmation.getByText("永久删除「Inline note」及其历史版本？删除后无法恢复。")).toBeVisible();
  const backgroundRow = page.locator(".workspace-trash-surface .workspace-trash-row");
  await expect(backgroundRow).toBeVisible();
  await expect(backgroundRow).toContainText("Inline note");
  await confirmation.getByRole("button", { name: "取消", exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  await expect(filter.getByRole("button", { name: "笔记" })).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(1);
  await purge.click();
  await confirmation.getByRole("button", { name: "确认永久删除", exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  await expect(trash.getByText("没有已删除的笔记")).toBeVisible();
  await filter.getByRole("button", { name: "全部" }).click();
  await expect(trash.getByText("回收站为空")).toBeVisible();
  await trash.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(trash).toHaveCount(0);
  const moreNotes = notes.getByRole("button", { name: "更多笔记操作" });
  await page.setViewportSize({ width: 560, height: 490 });
  await moreNotes.click();
  await trashMenuItem.click();
  await expect(trash).toBeVisible();
  const compactBounds = (await trash.boundingBox())!;
  expect(compactBounds.width).toBeLessThan(560);
  expect(compactBounds.height).toBeLessThan(490);
  await expect(trash.getByRole("button", { name: "关闭回收站", exact: true })).toHaveCount(0);
  await trash.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(trash).toHaveCount(0);
  await moreNotes.click();
  await trashMenuItem.click();
  await expect(trash).toBeVisible();
  await trash.getByRole("button", { name: "全部" }).press("Escape");
  await expect(trash).toHaveCount(0);
});

test("rich note toolbar emits Markdown for every format and keeps the rendered structure", async ({ page }) => {
  test.setTimeout(90000);
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "笔记与白板", exact: true }).click();
  await page.getByRole("region", { name: "笔记", exact: true }).getByRole("button", { name: "新建", exact: true }).click();
  await page.getByRole("menuitem", { name: "新建笔记", exact: true }).click();
  const editor = page.locator(".note-editor-workspace");
  const source = editor.getByRole("textbox", { name: "Markdown 源码" });
  const rich = editor.getByRole("textbox", { name: "排版笔记正文" });
  async function reset(text = "Test content") {
    await source.fill(text);
    await rich.press("Control+a");
  }
  async function more(label: string) {
    await editor.getByRole("button", { name: "更多 Markdown 工具", exact: true }).click();
    await page.getByRole("menuitem", { name: label, exact: true }).click();
  }

  for (const [title, tag, markdown] of [
    ["加粗", "strong", "**Test content**"],
    ["斜体", "em", "*Test content*"],
    ["删除线", "del", "~~Test content~~"],
    ["行内代码", "code", "`Test content`"],
    ["无序列表", "ul > li", "- Test content"],
    ["有序列表", "ol > li", "1. Test content"],
    ["引用", "blockquote", "> Test content"],
  ]) {
    await reset();
    await editor.getByRole("button", { name: title, exact: true }).click();
    await expect(rich.locator(tag)).toContainText("Test content");
    await expect(source).toHaveText(markdown);
  }
  for (const depth of [1, 2, 3, 4, 5, 6]) {
    await reset();
    await editor.getByRole("button", { name: "标题与正文", exact: true }).click();
    await page.getByRole("menuitem", { name: `${depth} 级标题`, exact: true }).click();
    await expect(rich.locator(`h${depth}`)).toHaveText("Test content");
    await expect(source).toHaveText("#".repeat(depth) + " Test content");
  }
  await editor.getByRole("button", { name: "标题与正文", exact: true }).click();
  await page.getByRole("menuitem", { name: "正文", exact: true }).click();
  await expect(rich.locator("p")).toHaveText("Test content");
  await expect(source).toHaveText("Test content");

  await reset();
  await more("任务列表");
  await expect(source).toHaveText("- [ ] Test content");
  await rich.getByRole("checkbox", { name: "任务完成状态" }).check();
  await expect(source).toHaveText("- [x] Test content");

  await reset();
  await more("增加缩进");
  await expect.poll(() => source.textContent()).toContain("\u2003");
  await rich.press("Control+a");
  await more("减少缩进");
  await expect(source).toHaveText("Test content");

  await reset();
  await editor.getByRole("button", { name: "插入链接", exact: true }).click();
  await page.getByRole("textbox", { name: "内容", exact: true }).fill("https://example.com");
  await page.getByRole("button", { name: "插入", exact: true }).click();
  await expect(rich.getByRole("link", { name: "Test content" })).toHaveAttribute("href", "https://example.com");
  await expect(source).toHaveText("[Test content](https://example.com)");

  await reset();
  await editor.getByRole("button", { name: "插入图片链接", exact: true }).click();
  await page.getByRole("textbox", { name: "内容", exact: true }).fill("https://example.com/image.png");
  await page.getByRole("button", { name: "插入", exact: true }).click();
  await expect(rich.getByRole("img", { name: "Test content" })).toHaveAttribute("src", "https://example.com/image.png");
  await expect(source).toHaveText("![Test content](https://example.com/image.png)");

  await reset();
  await editor.getByRole("button", { name: "插入表格", exact: true }).click();
  await expect(rich.locator("table")).toBeVisible();
  await expect(source).toContainText("列一");

  await reset();
  await more("代码块");
  await expect(rich.locator("pre code")).toHaveText("Test content");
  await expect(source).toContainText("```text");

  await reset();
  await more("分隔线");
  await expect(rich.locator("hr")).toBeVisible();
  await expect(source).toContainText("---");

  await reset();
  await more("行内公式");
  await page.getByRole("button", { name: "插入", exact: true }).click();
  await expect(rich.locator(".katex")).toBeVisible();
  await expect(source).toHaveText("$E = mc^2$");

  await reset();
  await more("独立公式");
  await page.getByRole("button", { name: "插入", exact: true }).click();
  await expect(rich.locator(".katex-display")).toBeVisible();
  await expect(source).toContainText("$$");

  await reset();
  await more("Mermaid 图示");
  await page.getByRole("button", { name: "插入", exact: true }).click();
  await expect(rich.locator(".mermaid-preview__svg svg")).toBeVisible();
  await expect(source).toContainText("```mermaid");

  await reset();
  await editor.getByRole("button", { name: "插入文件引用", exact: true }).click();
  const reference = page.getByRole("textbox", { name: "引用的文件或论文", exact: true });
  await reference.fill("资料");
  await reference.press("Enter");
  await expect(source).toHaveText("[[资料]]");
  await expect(rich.getByRole("link", { name: "资料", exact: true })).toBeVisible();
});
