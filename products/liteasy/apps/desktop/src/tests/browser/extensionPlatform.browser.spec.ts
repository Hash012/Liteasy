import { expect, test } from "@playwright/test";
import { openBoardWorkspace } from "./openBoardWorkspace";

test("a personal extension can be authored, actually trialled, published and reopened from the workbench", async ({ page }, info) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.goto("/");
  await page.getByRole("button", { name: "设置与帮助", exact: true }).click();
  await page.getByRole("button", { name: "扩展", exact: true }).click();
  await page.getByRole("button", { name: "制作扩展", exact: true }).click();
  await page.getByRole("button", { name: "更多制作操作" }).click();
  await page.getByRole("menuitem", { name: "从论文比较模板开始", exact: true }).click();
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "校验与预览", exact: true }).click();
  await expect(page.getByRole("heading", { name: "实际组件预览" })).toBeVisible();
  await page.getByRole("button", { name: "隔离样例试跑", exact: true }).click();
  await expect(page.getByRole("heading", { name: "样例报告 · 通过" })).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: "更多制作操作" }).click();
  await page.getByRole("menuitem", { name: "发布本地版本", exact: true }).click();
  await expect(page.getByText(/已发布 1.0.0/)).toBeVisible();
  await page.getByRole("button", { name: "设置与帮助", exact: true }).click();
  await page.getByRole("button", { name: "扩展", exact: true }).click();
  await page.getByRole("button", { name: "启用", exact: true }).click();
  await page.getByRole("button", { name: "论文比较台", exact: true }).click();
  await expect(page.getByRole("heading", { name: "我的论文比较台" })).toBeVisible();
  const panel = page.getByRole("tabpanel", { name: "论文比较台", exact: true });
  await page.evaluate(() => {
    let permitted = false;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (text: string) => {
        if (!permitted) { permitted = true; throw new Error("simulated clipboard failure"); }
        document.body.dataset.copiedExtension = text;
      }
    } });
  });
  const copy = panel.getByRole("button", { name: "复制页面链接" });
  await copy.click();
  await expect(panel.getByRole("alert")).toContainText("剪贴板权限");
  await copy.click();
  await expect(panel.getByText("页面链接已复制。")).toBeVisible();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(page.locator("body")).toHaveAttribute("data-copied-extension", /^liteasy:\/\/extensions\/.+\/views\/.+\?instance=.+/);
  await panel.getByRole("button", { name: "扩展命令", exact: true }).click();
  await page.getByRole("menuitem", { name: "新建论文比较板", exact: true }).click();
  const board = page.locator("section.object-workbench");
  await expect(board.getByRole("status")).toContainText("已保存");
  await board.getByRole("button", { name: "适配全部卡片", exact: true }).click();
  await expect(board.locator(".object-placement")).toHaveCount(4);
  await page.screenshot({ path: info.outputPath("extension-comparison-board.png"), fullPage: true });
  const title = (await board.locator(".object-workbench-title").innerText()).trim();
  expect(title).not.toBe("");
  await page.reload();
  await openBoardWorkspace(page);
  await board.getByRole("button", { name: "切换或新建白板", exact: true }).click();
  await page.getByRole("combobox", { name: "选择白板", exact: true }).click();
  await page.getByRole("option", { name: title, exact: true }).click();
  await expect(board.locator(".object-workbench-title")).toHaveText(title);
  await board.getByRole("button", { name: "收起工具", exact: true }).click();
  await board.getByRole("button", { name: "画布设置", exact: true }).click();
  await expect(board.locator(".object-layer-list button")).toHaveCount(4);
  await board.getByRole("button", { name: "收起工具", exact: true }).click();
  await board.getByRole("button", { name: "适配全部卡片", exact: true }).click();
  await expect(board.locator(".object-placement")).toHaveCount(4);
});
