import { expect, test } from "@playwright/test";

test("a followed author's new paper appears after refreshing recommendations", async ({ page }) => {
  await page.goto("/src/tests/browser/fixtures/scholar-feed.html");
  await page.getByRole("button", { name: "关注 林佳" }).click();
  await page.reload();
  await page.getByRole("button", { name: /学者动态.*1 条未读/ }).click();
  await page.getByRole("button", { name: "全部标为已读" }).click();
  await page.getByRole("button", { name: "检查更新" }).click();
  await expect(page.getByRole("button", { name: /学者动态.*1 条未读/ })).toBeVisible();
  const results = page.getByRole("region", { name: "推荐论文列表" });
  await expect(results.getByRole("button", { name: /^查看推荐/ }).first()).toHaveAccessibleName(/Reef communities/);
  await page.getByRole("group", { name: "关注的学者" }).getByRole("button", { name: "取消关注 林佳" }).click();
  await expect(results).toContainText("在论文预览中关注作者");
});
