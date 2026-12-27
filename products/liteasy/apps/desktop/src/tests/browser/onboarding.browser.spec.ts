import { expect, test } from "@playwright/test";

test("first-run spotlight teaches real controls, stays in the viewport and can replay from the manual", async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.goto("/");
  await page.getByRole("button", { name: "开始导览", exact: true }).click();
  const tour = page.getByRole("dialog", { name: "Liteasy 新手导览" });
  await expect(tour).toBeVisible();
  await expect(tour.getByRole("button", { name: "上一步" })).toBeDisabled();
  const steps = ["library", "reader", "notes", "search", "settings", "inbox", "assistant", "context", "ai-workbench", "runs", "finish"];
  for (const [index, id] of steps.entries()) {
    const ring = page.locator(`[data-tour-target="${id}"]`);
    await expect(ring).toBeVisible();
    await expect(tour.getByRole("progressbar")).toHaveAttribute("aria-valuenow", String(index + 1));
    await expect.poll(async () => {
      const box = await tour.boundingBox(); const viewport = page.viewportSize()!;
      return Boolean(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1);
    }).toBe(true);
    // Fluent's centered-dialog margins must not override the anchor positioning.
    await expect.poll(() => tour.evaluate(element => {
      const box = element.getBoundingClientRect();
      return Math.abs(box.x - Number.parseFloat(element.style.left)) + Math.abs(box.y - Number.parseFloat(element.style.top));
    })).toBeLessThan(2);
    expect(await ring.evaluate(element => getComputedStyle(element).boxShadow)).not.toBe("none");
    if (index === 0) {
      await page.screenshot({ path: testInfo.outputPath("tour-library-light.png"), animations: "disabled" });
      await page.keyboard.press("Tab");
      expect(await tour.evaluate(element => element.contains(document.activeElement))).toBe(true);
      // Clicking the shade cannot accidentally abandon the tour or activate the app.
      await page.mouse.click(5, 5);
      await expect(tour).toBeVisible();
    }
    if (id === "search") {
      await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
      await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "dark");
      await page.setViewportSize({ width: 1024, height: 720 });
      await expect(ring).toHaveCSS("transition-duration", "0s");
      await expect(tour).toHaveCSS("transition-duration", "0s");
      await page.screenshot({ path: testInfo.outputPath("tour-search-dark.png"), animations: "disabled" });
    }
    if (id === "context") {
      await page.keyboard.press("ArrowLeft");
      await expect(page.locator('[data-tour-target="assistant"]')).toBeVisible();
      await page.keyboard.press("ArrowRight");
      await expect(ring).toBeVisible();
    }
    if (index < steps.length - 1) await tour.getByRole("button", { name: "下一步" }).click();
  }
  await tour.getByRole("button", { name: "开始使用", exact: true }).click();
  await expect(tour).toHaveCount(0);
  // The dock now keeps its active layout in memory. Check mounted hosts, including inactive tabs.
  for (const [region, items] of Object.entries({
    left: ["library", "notes", "artifact-library"], right: ["assistant"], main: ["inbox", "workflow-runs", "help"]
  })) {
    for (const item of items) await expect(page.locator(`[data-region="${region}"] [data-tour-page="${item}"]`)).toHaveCount(1);
  }
  await expect(page.locator('[data-region="bottom"] [data-tour-page="workflow-runs"]')).toHaveCount(0);
  await expect(page.locator('[data-region="main"]')).toBeVisible();
  await page.getByRole("button", { name: "关闭左栏面板中的所有页面" }).click();
  await expect(page.locator('[data-region="left"] [data-tour-page="library"]')).toHaveCount(0);
  await page.getByRole("button", { name: "播放新手导览", exact: true }).click();
  await expect(page.locator('[data-tour-target="library"]')).toBeVisible();
  await expect(page.locator('[data-region="left"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tour).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "开始导览", exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("replay preserves an unsaved note while normalizing a moved help page", async ({ page }) => {
  test.setTimeout(90000);
  await page.addInitScript(() => {
    localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true");
    localStorage.setItem("liteasy.onboarding.v1", JSON.stringify({ version: 1, status: "dismissed" }));
  });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "左边栏导航" });
  await nav.getByRole("button", { name: "笔记与白板", exact: true }).click();
  const notes = page.getByRole("region", { name: "笔记", exact: true });
  await notes.getByRole("button", { name: "新建", exact: true }).click();
  await page.getByRole("menuitem", { name: "新建笔记", exact: true }).click();
  const source = page.locator(".note-editor-workspace").getByRole("textbox", { name: "Markdown 源码", exact: true });
  await source.fill("不要丢掉的草稿\n\nThis is my own research.");
  await page.keyboard.press("F1");
  await page.locator("#dock-tab-main-settings").press("Alt+Shift+ArrowRight", { timeout: 10000 });
  await expect(page.locator('[data-region="right"]').getByRole("region", { name: "帮助", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "播放新手导览", exact: true }).click({ timeout: 10000 });
  await expect(page.locator('[data-tour-target="library"]')).toBeVisible();
  await page.keyboard.press("Escape");
  const main = page.locator('[data-region="main"]');
  await expect(main.getByRole("region", { name: "帮助", exact: true })).toBeVisible();
  const editor = main.getByRole("tab", { name: "笔记编辑", exact: true });
  if (await editor.isVisible()) await editor.click();
  else {
    await main.getByRole("button", { name: "主内容区所有标签页" }).click();
    await page.getByRole("menuitem", { name: "笔记编辑", exact: true }).click();
  }
  await expect(source).toContainText("不要丢掉的草稿");
  await expect(source).toContainText("This is my own research.");
});

test("a short narrow tour keeps navigation visible and resets reading position between steps", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.goto("/");
  await page.getByRole("button", { name: "开始导览", exact: true }).click();
  await page.setViewportSize({ width: 320, height: 340 });
  const card = page.getByRole("dialog", { name: "Liteasy 新手导览" });
  const copy = card.locator(".onboarding-copy");
  await expect(card.getByRole("button", { name: "退出导览" })).toBeInViewport({ ratio: 0.99 });
  await copy.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(card.getByRole("button", { name: "下一步" })).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press("ArrowRight");
  await expect(card.getByRole("progressbar")).toHaveAttribute("aria-valuetext", /第 2 步/);
  await expect(card.getByRole("heading")).toBeFocused();
  expect(await copy.evaluate(node => node.scrollTop)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
});
