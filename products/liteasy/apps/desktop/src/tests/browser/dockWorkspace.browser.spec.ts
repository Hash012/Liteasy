import { expect, test } from "@playwright/test";

test("reload ignores legacy populated and empty splits and displays the welcome page", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true");
    if (localStorage.getItem("liteasy.ui.dock-layout.v3")) return;
    localStorage.setItem("liteasy.ui.pane-layout.v1", JSON.stringify({
      collapsed: { left: false, right: false, bottom: false },
      layout: { left: 24, center: 52, right: 24, bottom: 32 },
      readingLayoutVersion: 1
    }));
    localStorage.setItem("liteasy.ui.dock-layout.v3", JSON.stringify({
      version: 3, readingLayoutVersion: 1,
      horizontalOrder: ["left", "bar-empty", "main", "right", "bar-notes"],
      bottomOrder: ["bottom", "bar-bottom"],
      regionWidths: { "bar-empty": 20, "bar-notes": 25 },
      regions: {
        left: { itemIds: ["library"], activeItemId: "library" },
        main: { itemIds: [], activeItemId: null },
        right: { itemIds: [], activeItemId: null },
        bottom: { itemIds: [], activeItemId: null },
        "bar-empty": { itemIds: [], activeItemId: null },
        "bar-notes": { itemIds: ["notes"], activeItemId: "notes" },
        "bar-bottom": { itemIds: [], activeItemId: null },
      },
    }));
  });
  await page.setViewportSize({ width: 1600, height: 1000 });
  const columns = page.locator(".dock-workspace-columns > .dock-region");
  await page.goto("/");
  await expect(columns).toHaveCount(1, { timeout: 20000 });
  await page.getByRole("button", { name: "展开右侧栏", exact: true }).click();
  await expect(columns).toHaveCount(2);
  await page.reload();
  await expect(columns).toHaveCount(1, { timeout: 20000 });
  await expect(page.locator('[data-region="main"]')).toContainText("打开资料，继续你的工作");
  await expect(page.locator(".dock-bottom-columns")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /下栏/ })).toHaveCount(0);
});

test("activity bar follows the focused panel across open regions", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");

  const nav = page.getByRole("navigation", { name: "左边栏导航" });
  const settings = nav.getByRole("button", { name: "设置与帮助", exact: true });
  const library = nav.getByRole("button", { name: "文献库", exact: true });
  const agent = nav.getByRole("button", { name: "AI 对话", exact: true });
  const help = nav.getByRole("button", { name: "帮助", exact: true });
  const main = page.locator('[data-region="main"]');
  const left = page.locator('[data-region="left"]');
  const composer = page.getByPlaceholder("输入你的问题或命令");

  await settings.click();
  await expect(nav.locator(".activity-button.active")).toHaveCount(1);
  await expect(settings).toHaveAttribute("aria-pressed", "true");
  const selectedColor = await settings.evaluate((button) => getComputedStyle(button).color);
  await expect(library).not.toHaveCSS("color", selectedColor);
  await expect(nav.getByRole("button", { name: "展开左侧栏", exact: true })).not.toHaveCSS("color", selectedColor);

  await library.click();
  await expect(library).toHaveAttribute("aria-pressed", "true");
  await expect(left.getByRole("tab", { name: "文献库", exact: true })).toBeVisible();
  await expect(main.getByRole("tab", { name: "设置与帮助", exact: true })).toHaveAttribute("aria-selected", "true");

  await agent.click();
  await composer.fill("切换面板后保留草稿");
  await expect(nav.locator(".activity-button.active")).toHaveCount(1);
  await expect(agent).toHaveAttribute("aria-pressed", "true");

  await expect(help).toHaveCount(0);
  await main.getByRole("tab", { name: "设置与帮助", exact: true }).click();
  await expect(settings).toHaveAttribute("aria-pressed", "true");
  await expect(agent).toHaveAttribute("aria-pressed", "false");

  await composer.click();
  await expect(agent).toHaveAttribute("aria-pressed", "true");
  await expect(composer).toHaveValue("切换面板后保留草稿");
  await expect(nav.locator(".activity-button.active")).toHaveCount(1);
});

test("temporary collapse preserves a draft but panel close clears every page", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "左边栏导航" });
  const right = page.locator('[data-region="right"]');
  await nav.getByRole("button", { name: "AI 对话", exact: true }).click();
  const composer = right.getByPlaceholder("输入你的问题或命令");
  await composer.fill("收起后保留这份草稿");
  await nav.getByRole("button", { name: "折叠右侧栏" }).click();
  await expect(right).toHaveCount(0);
  await nav.getByRole("button", { name: "展开右侧栏" }).click();
  await expect(composer).toHaveValue("收起后保留这份草稿");
  await nav.getByRole("button", { name: "笔记与白板", exact: true }).dragTo(right);
  // At 25% width the inactive tab moves into the overflow menu.
  await right.getByRole("button", { name: "右栏所有标签页" }).click();
  const tabs = page.locator(".dock-tabs-menu").getByRole("menuitem");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.filter({ hasText: "笔记与白板" })).toHaveCount(1);
  await tabs.filter({ hasText: "Liteasy Chat" }).click();
  await expect(composer).toHaveValue("收起后保留这份草稿");
  await right.getByRole("button", { name: "关闭右栏面板中的所有页面" }).click();
  await expect(right).toHaveCount(0);
  await nav.getByRole("button", { name: "笔记与白板", exact: true }).click();
  await expect(page.locator('[data-region="left"]').getByRole("tab", { name: "笔记与白板" })).toBeVisible();
  await nav.getByRole("button", { name: "展开右侧栏" }).click();
  await expect(right.getByRole("tab")).toHaveCount(0);
});

test("new columns stop at three and preserve the reading area during resizing", async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "左边栏导航" });
  const columns = page.locator(".dock-workspace-columns > .dock-region");
  const options = page.getByRole("button", { name: "主内容区面板选项" });
  await options.click();
  await page.getByRole("menuitem", { name: "在左边新建栏" }).click();
  await expect(columns).toHaveCount(2);
  const widths = () => columns.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
  const [left, main] = await widths();
  expect(main / left).toBeCloseTo(3, 1);
  await nav.getByRole("button", { name: "笔记与白板", exact: true }).dragTo(columns.first());
  await options.click();
  await page.getByRole("menuitem", { name: "在右边新建栏" }).click();
  await nav.getByRole("button", { name: "AI 对话", exact: true }).click();
  await expect(columns).toHaveCount(3);
  await options.click();
  await expect(page.getByRole("menuitem", { name: /新建栏/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  for (const width of [1600, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const [first, center, last] = await widths();
    expect(center / first).toBeCloseTo(2, 1);
    expect(last / first).toBeCloseTo(1, 1);
    await page.screenshot({ path: info.outputPath(`layout-${width}.png`) });
  }
  await columns.last().getByRole("tab", { name: "Liteasy Chat" }).dragTo(columns.nth(1));
  await expect(page.locator('[data-region="main"]').getByRole("tab", { name: "Liteasy Chat" })).toBeVisible();
});

test("PDF tabs move into a new bar and preserve their resource drag payload", async ({
  page,
}) => {
  const { readFile } = await import("node:fs/promises");
  const bytes = await readFile(
    new URL(
      "../../../../../../../development/test-data/pdf-selection/glyph-boundaries.pdf",
      import.meta.url,
    ),
  );
  await page.route("**/manual-preview/das24a.pdf", (route) =>
    route.fulfill({ body: bytes, contentType: "application/pdf" }),
  );
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.goto("/?pdf-highlight-fixture#importable");
  await expect(
    page.locator('.pdf-page-shell[data-page="1"] .pdf-text-layer'),
  ).not.toBeEmpty({ timeout: 30000 });
  await page
    .locator('[data-region="main"]')
    .getByRole("button", { name: "主内容区面板选项" })
    .click();
  await page.getByRole("menuitem", { name: "在右边新建栏" }).click();
  const newBar = page.locator('[data-region="right"]');
  await page
    .getByRole("tab", { name: "das24a.pdf", exact: true })
    .dragTo(newBar);
  await expect(
    newBar.getByRole("tab", { name: "das24a.pdf", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    newBar.locator('.pdf-page-shell[data-page="1"] .pdf-text-layer'),
  ).not.toBeEmpty({ timeout: 30000 });
  const payload = await newBar
    .getByRole("tab", { name: "das24a.pdf", exact: true })
    .evaluate((tab) => {
      const transfer = new DataTransfer();
      tab.dispatchEvent(
        new DragEvent("dragstart", { bubbles: true, dataTransfer: transfer }),
      );
      tab.dispatchEvent(
        new DragEvent("dragend", { bubbles: true, dataTransfer: transfer }),
      );
      return {
        paper: transfer.getData("application/x-liteasy-paper-context"),
        tab: transfer.getData("application/x-liteasy-dynamic-tab"),
      };
    });
  expect(payload.paper).toBeTruthy();
  expect(payload.tab).toBe(`pdf-${payload.paper}`);
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "设置与帮助", exact: true }).click();
  await page.locator('[data-region="main"]').getByRole("button", { name: "主内容区面板选项" }).click();
  await page.getByRole("menuitem", { name: "关闭面板", exact: true }).click();
  await expect(
    newBar.getByRole("tab", { name: "das24a.pdf", exact: true }),
  ).toBeVisible();
  await expect(
    newBar.locator('.pdf-page-shell[data-page="1"] .pdf-text-layer'),
  ).not.toBeEmpty();
});

test("activity entries dock through the body of a persistent Agent surface", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "左边栏导航" });
  await nav.getByRole("button", { name: "AI 对话", exact: true }).click();
  const right = page.locator('[data-region="right"]');
  const surface = right.locator(".dock-persistent-surface");
  await expect(surface).toBeVisible();
  await nav.getByRole("button", { name: "设置与帮助", exact: true }).dragTo(surface);
  await expect(
    right.getByRole("tab", { name: "设置与帮助", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await right.getByRole("button", { name: "关闭 设置与帮助", exact: true }).click();
  await expect(surface).toBeVisible();
});
