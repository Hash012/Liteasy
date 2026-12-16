import { expect, test } from "@playwright/test";

test("creates and renames a board inside a first-level board folder", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.goto("/");
  await page.getByRole("button", { name: "笔记与白板", exact: true }).click();
  const tree = page.getByRole("tree", { name: "笔记文件夹" });
  const row = (name: string) => tree.getByRole("treeitem", { name, exact: true });
  for (const name of ["笔记", "白板"]) await expect(row(name)).toHaveAttribute("aria-level", "1");
  await row("白板").click({ button: "right" });
  await page.getByRole("menuitem", { name: "新建目录" }).click();
  await page.getByLabel("目录名称", { exact: true }).fill("课题");
  await page.getByRole("button", { name: "创建目录", exact: true }).click();
  await row("白板/课题").click({ button: "right" });
  await page.getByRole("menuitem", { name: "新建白板" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("白板名称").fill("资料整理");
  await dialog.getByRole("button", { name: "创建白板" }).click();
  await row("资料整理").click({ button: "right" });
  await page.getByRole("menuitem", { name: "重命名", exact: true }).click();
  await dialog.getByLabel("白板名称").fill("资料分析");
  await dialog.getByRole("button", { name: "确认", exact: true }).click();
  await expect(row("资料分析")).toHaveAttribute("aria-level", "3");
  await expect(row("资料整理")).toHaveCount(0);
});
