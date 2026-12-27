import { expect, test } from "@playwright/test";

test("start a paper, navigate the outline, save and resume it as a manuscript", async ({ page }) => {
  test.setTimeout(60000);
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "笔记与白板", exact: true }).click();
  const notes = page.getByRole("region", { name: "笔记", exact: true });
  await notes.getByRole("button", { name: "新建", exact: true }).click();
  await page.getByRole("menuitem", { name: "新建论文草稿" }).click();
  const editor = page.locator(".note-editor-workspace");
  await editor.getByRole("textbox", { name: "笔记标题" }).fill("珊瑚生态");
  await editor.getByRole("button", { name: "跳至章节" }).click();
  await page.getByRole("menuitem", { name: "方法", exact: true }).click();
  const source = editor.getByRole("textbox", { name: "Markdown 源码" });
  await expect(source).toBeFocused();
  await page.keyboard.insertText("定点调查");
  await expect(editor.getByRole("textbox", { name: "排版笔记正文" })).toContainText("定点调查");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: "确认保存" }).click();
  await notes.getByRole("button", { name: "展开 个人笔记", exact: true }).click();
  await notes.getByRole("treeitem", { name: "珊瑚生态", exact: true }).dblclick();
  await expect(editor.getByRole("button", { name: "插入引文" })).toBeVisible();
  await expect(source).toContainText("定点调查");
});
