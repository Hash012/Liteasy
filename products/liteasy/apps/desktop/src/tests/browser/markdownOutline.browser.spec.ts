import { expect, test } from "@playwright/test";

test("Markdown outline jumps to subheadings and confines wide code and tables", async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true");
    localStorage.setItem("liteasy.local-literature.v1", JSON.stringify({ "papers.local_mode": true, "profile.local_enabled": true }));
  });
  await page.goto("/");
  const navigation = page.getByRole("navigation", { name: "左边栏导航" });
  await navigation.getByRole("button", { name: "文献库", exact: true }).click();
  const library = page.getByRole("region", { name: "本地文献库", exact: true });
  const row = "|" + " Long column |".repeat(18);
  const source = ["# Notebook", "[Results](#结果)", "## Methods", "正文", "### 结果", row + "\n|" + "---|".repeat(18) + "\n" + row, "~~~js\n" + "x".repeat(200) + "\n~~~"].join("\n\n");
  await library.getByLabel("选择文献库文件").setInputFiles({ name: "outline.md", mimeType: "text/markdown", buffer: Buffer.from(source) });
  await library.getByRole("button", { name: "选择文件 Notebook", exact: true }).dblclick();
  const reader = page.getByRole("region", { name: "文件阅读器" });
  const pane = reader.getByLabel("文档阅读区域", { exact: true });
  await pane.getByRole("link", { name: "Results" }).click();
  await expect(pane.getByRole("heading", { name: "结果" })).toBeFocused();
  await expect(reader.getByRole("button", { name: "结果", exact: true })).toHaveAttribute("aria-current", "location");
  for (const selector of ["pre", ".markdown-content__table-scroll"]) {
    expect(await pane.locator(selector).evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  }
  expect(await pane.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
});
