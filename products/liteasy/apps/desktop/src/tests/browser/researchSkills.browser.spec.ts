import { expect, test } from "@playwright/test";
test("research method selection stays separate from context and survives reload", async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.goto("/");
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "AI 对话", exact: true }).click();
  const editor = page.getByPlaceholder("输入你的问题或命令");
  await expect(editor).toBeVisible({ timeout: 30000 });
  await editor.fill("$research-read");
  await editor.press("Tab");
  await expect(page.getByRole("region", { name: "所选科研方法" })).toBeVisible();
  await expect(editor).toHaveValue("");
  await expect(page.getByRole("button", { name: "生成并保存", exact: true })).toBeVisible();
  await expect(page.getByText("已保存到此浏览器", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("research-skill-selection.png"), fullPage: true });
  // Wait for the throttled draft transaction, not the screenshot duration.
  await expect.poll(() => page.evaluate(() => new Promise<boolean>((resolve, reject) => {
    const request = indexedDB.open("liteasy.objects.v1");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction("records").objectStore("records").getAll();
      db.close();
      read.onerror = () => reject(read.error);
      read.onsuccess = () => resolve(read.result.some(row =>
        row.key.startsWith("assistant/v2/draft/") && row.value?.selectedResearchSkill && row.value.input === ""));
    };
  }))).toBe(true);
  await page.reload();
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "AI 对话", exact: true }).click();
  await expect(page.getByRole("region", { name: "所选科研方法" })).toBeVisible({ timeout: 30000 });
  await page.getByRole("button", { name: "移除科研方法" }).click();
  await expect(page.getByRole("region", { name: "所选科研方法" })).toHaveCount(0);
});
