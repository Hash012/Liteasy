import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
});

test("Notes organizes references, edits the source once and persists after reopening", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "左边栏导航" });
  await nav.getByRole("button", { name: "笔记与白板", exact: true }).click();
  const notes = page.getByRole("region", { name: "笔记", exact: true });
  await expect(notes).toBeVisible();
  await notes.getByRole("button", { name: "新建", exact: true }).click();
  await page.getByRole("menuitem", { name: "新建笔记", exact: true }).click();
  const workspace = page.locator(".note-editor-workspace");
  await workspace.getByRole("textbox", { name: "笔记标题" }).fill("研究问题：比较不同检索方法的证据覆盖。");
  await workspace
    .getByRole("textbox", { name: "Markdown 源码" })
    .fill(
      "研究问题：比较不同检索方法的证据覆盖。\n需要记录实验设置与失败案例。",
    );
  await workspace.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: "确认保存", exact: true }).click();
  const entry = notes.getByRole("treeitem", { name: /研究问题/ });
  await notes.getByRole("button", { name: "展开 个人笔记", exact: true }).click();
  await expect(entry).toHaveCount(1);
  await notes.getByRole("button", { name: "更多笔记操作", exact: true }).click();
  await page.getByRole("menuitem", { name: "新建目录", exact: true }).click();
  await notes.getByRole("textbox", { name: "目录名称" }).fill("检索研究");
  await notes.getByRole("button", { name: "创建目录", exact: true }).click();
  await expect(
    notes.getByRole("treeitem", { name: "检索研究", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await notes
    .getByRole("treeitem", { name: "笔记/个人笔记", exact: true })
    .click();
  await entry.click({ button: "right" });
  await page.getByRole("menuitem", { name: "复制引用到…", exact: true }).click();
  const collect = page.getByRole("dialog", { name: "复制引用到目录" });
  await collect
    .getByRole("combobox", { name: "复制引用到目录" })
    .click();
  await page.getByRole("option", { name: "Note/ 检索研究", exact: true }).click();
  await collect.getByRole("button", { name: "复制引用", exact: true }).click();
  await expect(
    notes.getByRole("combobox", { name: "复制引用到目录" }),
  ).toHaveCount(0);
  const copied = notes.getByRole("group").getByRole("treeitem", { name: /研究问题/ }).last();
  const expandCopy = notes.getByRole("button", { name: "展开 检索研究", exact: true });
  if (await expandCopy.count()) await expandCopy.click();
  await expect(entry).toHaveCount(2);
  await copied.dblclick();
  await workspace
    .getByRole("textbox", { name: "Markdown 源码" })
    .fill(
      "研究问题：比较不同检索方法的证据覆盖。\n补充：保留失败案例以评估边界。",
    );
  await workspace.getByRole("button", { name: "保存", exact: true }).click();
  await expect(workspace.getByRole("textbox", { name: "排版笔记正文" })).toContainText("补充：保留失败案例以评估边界。");
  await page.screenshot({
    path: testInfo.outputPath("notes-view.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.reload();
  await nav.getByRole("button", { name: "笔记与白板", exact: true }).click();
  await expect(notes).toBeVisible();
  await notes.getByRole("button", { name: "展开 检索研究", exact: true }).click();
  await entry.dblclick();
  await expect(workspace.getByRole("textbox", { name: "排版笔记正文" })).toContainText("补充：保留失败案例以评估边界。");
  await entry.click({ button: "right" });
  await page.getByRole("menuitem", { name: "移除目录引用", exact: true }).click();
  await expect(entry).toHaveCount(0);
  await notes.getByRole("button", { name: "展开 个人笔记", exact: true }).click();
  await entry.dblclick();
  await expect(workspace.getByRole("textbox", { name: "排版笔记正文" })).toContainText("补充：保留失败案例以评估边界。");
});

test("the notes tree stays separate from the editor at narrow window widths", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "笔记与白板", exact: true }).click();
  const notes = page.getByRole("region", { name: "笔记", exact: true });
  const workspace = page.locator(".note-editor-workspace");
  for (const title of ["论文方法", "实验记录", "待验证问题"]) {
    await notes.getByRole("button", { name: "新建", exact: true }).click();
    await page.getByRole("menuitem", { name: "新建笔记", exact: true }).click();
    await workspace.getByRole("textbox", { name: "笔记标题" }).fill(title);
    await workspace.getByRole("textbox", { name: "Markdown 源码" }).fill(`${title}\n\n**关键术语**与来源依据。`);
    await workspace.getByRole("button", { name: "保存", exact: true }).click();
    await page.getByRole("button", { name: "确认保存", exact: true }).click();
    await expect(workspace.getByRole("textbox", { name: "笔记标题" })).toHaveCount(0);
  }
  await notes.getByRole("button", { name: "展开 个人笔记", exact: true }).click();
  const target = notes.getByRole("treeitem", { name: "实验记录", exact: true });
  await target.click();
  await expect(workspace.getByRole("textbox", { name: "排版笔记正文" })).toHaveCount(0);
  await target.dblclick();
  await expect(workspace.locator("strong")).toHaveText("关键术语");
  await page.setViewportSize({ width: 760, height: 900 });
  await expect(workspace.getByRole("textbox", { name: "排版笔记正文" })).toBeVisible();
  await expect(notes.getByRole("textbox", { name: "排版笔记正文" })).toHaveCount(0);
  expect(await notes.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test("folder context actions create notes in the target folder and send its contents to trash", async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "笔记与白板", exact: true }).click();
  const notes = page.getByRole("region", { name: "笔记", exact: true });
  const navigation = notes.getByRole("navigation", { name: "笔记目录" });
  await expect(navigation.getByRole("treeitem", { name: "外部笔记", exact: true })).toBeVisible();
  const add = notes.getByRole("button", { name: "新建", exact: true });
  await add.click();
  const creationMenu = page.getByRole("menu");
  await expect(creationMenu.getByRole("menuitem")).toHaveText(["新建白板", "新建笔记", "新建论文草稿", "新建目录"]);
  await creationMenu.getByRole("menuitem", { name: "新建目录", exact: true }).click();
  await notes.getByRole("textbox", { name: "目录名称" }).fill("待整理");
  await notes.getByRole("button", { name: "创建目录", exact: true }).click();
  const folder = navigation.getByRole("treeitem", { name: "待整理", exact: true });
  await expect(folder).toHaveAttribute("aria-level", "1");
  await expect(folder).toHaveAttribute("aria-selected", "true");
  await add.click();
  await creationMenu.getByRole("menuitem", { name: "新建目录", exact: true }).click();
  await notes.getByRole("textbox", { name: "目录名称" }).fill("加号子目录");
  await notes.getByRole("button", { name: "创建目录", exact: true }).click();
  const plusChild = navigation.getByRole("treeitem", { name: "待整理/加号子目录", exact: true });
  await expect(plusChild).toHaveAttribute("aria-selected", "true");
  await plusChild.click({ button: "right" });
  await page.getByRole("menuitem", { name: "移动到…", exact: true }).click();
  const move = page.getByRole("dialog", { name: "移动目录", exact: true });
  await move.getByRole("combobox", { name: "目标目录" }).selectOption({ label: "所有笔记" });
  await move.getByRole("button", { name: "确认", exact: true }).click();
  await expect(navigation.getByRole("treeitem", { name: "加号子目录", exact: true })).toHaveAttribute("aria-level", "1");
  await folder.click({ button: "right" });
  for (const name of ["新建笔记", "新建目录", "重命名", "移动到…", "删除"]) {
    await expect(page.getByRole("menuitem", { name, exact: true }).locator("svg")).toHaveCount(1);
  }
  await page.getByRole("menuitem", { name: "新建目录", exact: true }).click();
  await navigation.getByRole("button", { name: "所有笔记" }).click();
  await notes.getByRole("textbox", { name: "目录名称" }).fill("右键子目录");
  await notes.getByRole("button", { name: "创建目录", exact: true }).click();
  const contextChild = navigation.getByRole("treeitem", { name: "待整理/右键子目录", exact: true });
  await expect(contextChild).toHaveAttribute("aria-selected", "true");
  await add.click();
  await creationMenu.getByRole("menuitem", { name: "新建笔记", exact: true }).click();
  const editor = page.locator(".note-editor-workspace");
  await editor.getByRole("textbox", { name: "笔记标题" }).fill("目录笔记");
  await editor.getByRole("textbox", { name: "Markdown 源码" }).fill("**需要保留的笔记内容**");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: "确认保存", exact: true }).click();
  const entry = navigation.getByRole("treeitem", { name: "目录笔记", exact: true });
  await expect(contextChild.locator("..").getByRole("treeitem", { name: "目录笔记", exact: true })).toBeVisible();

  await folder.click({ button: "right" });
  await page.getByRole("menuitem", { name: "删除", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "删除目录「待整理」" });
  await expect(confirmation.getByText("是否确认删除该目录下所有文件，确认后将移入回收站，保存期限为30天")).toBeVisible();
  await confirmation.getByRole("button", { name: "取消", exact: true }).click();
  await expect(entry).toBeVisible();
  await folder.click({ button: "right" });
  await page.getByRole("menuitem", { name: "删除", exact: true }).click();
  await confirmation.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(folder).toHaveCount(0);
  await expect(entry).toHaveCount(0);
  await navigation.getByRole("button", { name: "回收站", exact: true }).click();
  const trash = page.getByRole("dialog", { name: "回收站", exact: true });
  const row = trash.getByRole("listitem").filter({ hasText: "目录笔记" });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "预览", exact: true }).click();
  await expect(trash.getByLabel("预览 目录笔记").locator("strong")).toHaveText("需要保留的笔记内容");
  await trash.getByRole("button", { name: "返回", exact: true }).click();
  await row.getByRole("button", { name: "恢复", exact: true }).click();
  await expect(trash.getByText("回收站为空")).toBeVisible();
});
