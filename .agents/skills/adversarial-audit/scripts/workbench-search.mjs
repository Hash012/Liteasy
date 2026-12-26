// Follow the desktop globalSearch and settingsPage specs. Only seed this browser's local store.
export async function workbenchSearch({ page, expect, shot }) {
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.goto("/");
  const search = page.getByRole("toolbar", { name: "工作区命令栏" })
    .getByRole("button", { name: "搜索工作区", exact: true });
  await expect(search).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { createObjectRepository } = await import("/src/app/features/objects/objectRepository.ts");
    const { createObjectStorage } = await import("/src/app/features/objects/objectStorage.ts");
    const notes = createObjectRepository(createObjectStorage("local", () => "local"), "local");
    for (const [title, text] of [
      ["沿河步道观察", "清晨从旧码头出发，记录沿河步道两侧的树荫和座椅分布。"],
      ["城市漫步路线", "从图书馆到河岸的两条路线，在步道北端汇合。"],
      ["周末随记", "雨后步道的石板有些湿滑，回程改走木桥。"]
    ]) {
      await notes.create({ kind: "content.note", title,
        content: { schema: "liteasy.note/v1", payload: { origin: "user", text } } });
    }
  });
  await page.getByRole("navigation", { name: "左边栏导航" })
    .getByRole("button", { name: "设置与帮助", exact: true }).click();
  const settings = page.getByRole("region", { name: "应用设置" });
  await expect(settings.getByRole("textbox", { name: "搜索设置" })).toBeVisible();
  await page.mouse.move(0, 0);
  await shot("settings");

  await search.click();
  const dialog = page.getByRole("dialog", { name: "搜索工作区" });
  const input = dialog.getByRole("textbox", { name: "搜索词或引号短语" });
  await expect(input).toBeFocused();
  await input.fill("步道");
  const results = dialog.getByLabel("搜索结果", { exact: true });
  const hits = results.getByRole("button");
  await expect(hits).toHaveCount(4);
  for (const name of [/沿河步道观察 文件与元信息/, /沿河步道观察 第 1/, /周末随记/, /城市漫步路线/]) {
    await expect(results.getByRole("button", { name })).toBeVisible();
  }
  await page.mouse.move(0, 0);
  await shot("results");

  await input.fill("zz-no-match-98765");
  await expect(dialog.getByText(/已索引内容中未找到匹配项/)).toBeVisible();
  await expect(hits).toHaveCount(0);
  await shot("empty");
  await input.fill("木桥");
  await expect(hits).toHaveCount(1);
  await expect(hits).toContainText("周末随记");
  await expect(hits).toContainText("木桥");
  await shot("retry");

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(search).toBeFocused();
  await expect(settings).toBeVisible();
  await shot("restored");
}
