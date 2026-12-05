import { expect, test } from "@playwright/test";

test("reload hides saved empty panes while retaining the library and a populated split", async ({ page }) => {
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
  await expect(columns).toHaveCount(3, { timeout: 20_000 });
  await page.reload();
  await expect(columns).toHaveCount(3, { timeout: 20_000 });
  await expect(page.locator('[data-region="left"]').getByRole("tab", { name: "文献库" })).toBeVisible();
  await expect(page.locator('[data-region="main"]')).toContainText("打开资料，继续你的工作");
  await expect(page.locator('[data-region="bar-notes"]').getByRole("tab", { name: "笔记" })).toBeVisible();
  await expect(page.locator(".dock-bottom-columns")).toHaveCount(0);
  await page.getByRole("button", { name: "展开右侧栏", exact: true }).click();
  await expect(page.locator('[data-region="right"]')).toBeVisible();
  await page.getByRole("button", { name: "展开下栏", exact: true }).click();
  await expect(page.locator('[data-region="bottom"]')).toBeVisible();
});

test("activity bar follows the focused panel across open regions", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");

  const nav = page.getByRole("navigation", { name: "左边栏导航" });
  const settings = nav.getByRole("button", { name: "设置", exact: true });
  const library = nav.getByRole("button", { name: "文献库", exact: true });
  const agent = nav.getByRole("button", { name: "Agent", exact: true });
  const help = nav.getByRole("button", { name: "帮助", exact: true });
  const main = page.locator('[data-region="main"]');
  const left = page.locator('[data-region="left"]');
  const composer = page.getByPlaceholder("输入你的问题或命令");

  await settings.click();
  await expect(nav.locator(".activity-button.active")).toHaveCount(1);
  await expect(settings).toHaveAttribute("aria-pressed", "true");
  const selectedColor = await settings.evaluate((button) => getComputedStyle(button).color);
  await expect(library).not.toHaveCSS("color", selectedColor);
  await expect(nav.getByRole("button", { name: "折叠左侧栏", exact: true })).not.toHaveCSS("color", selectedColor);

  await library.click();
  await expect(library).toHaveAttribute("aria-pressed", "true");
  await expect(left.getByRole("tab", { name: "文献库", exact: true })).toBeVisible();
  await expect(main.getByRole("tab", { name: "设置", exact: true })).toHaveAttribute("aria-selected", "true");

  await agent.click();
  await composer.fill("切换面板后保留草稿");
  await expect(nav.locator(".activity-button.active")).toHaveCount(1);
  await expect(agent).toHaveAttribute("aria-pressed", "true");

  await help.click();
  await expect(nav.locator(".activity-button.active")).toHaveCount(1);
  await expect(help).toHaveAttribute("aria-pressed", "true");

  await main.getByRole("tab", { name: "设置", exact: true }).click();
  await expect(settings).toHaveAttribute("aria-pressed", "true");
  await expect(help).toHaveAttribute("aria-pressed", "false");

  await composer.click();
  await expect(agent).toHaveAttribute("aria-pressed", "true");
  await expect(composer).toHaveValue("切换面板后保留草稿");
  await expect(nav.locator(".activity-button.active")).toHaveCount(1);
});

test("panel close controls hide whole groups and restore their existing pages", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "左边栏导航" });
  const bottom = page.locator('[data-region="bottom"]');
  const composer = bottom.getByPlaceholder("输入你的问题或命令");
  await composer.fill("收起后保留这份草稿");
  await bottom.getByRole("button", { name: "收起下栏面板", exact: true }).click();
  await expect(bottom).toHaveCount(0);
  await nav.getByRole("button", { name: "Agent", exact: true }).click();
  await expect(composer).toHaveValue("收起后保留这份草稿");
  const main = page.locator('[data-region="main"]');
  await main.getByRole("button", { name: "主内容区面板选项" }).click();
  await page.getByRole("menuitem", { name: "在右边新建栏" }).click();
  const split = page.locator('[data-region^="bar-"]');
  const regionId = await split.getAttribute("data-region");
  await nav.getByRole("button", { name: "笔记", exact: true }).dragTo(split);
  await split.getByRole("button", { name: "收起分栏面板" }).click();
  await expect(split).toHaveCount(0);
  await nav.getByRole("button", { name: "笔记", exact: true }).click();
  await expect(page.locator(`[data-region="${regionId}"]`).getByRole("tab", { name: "笔记", exact: true })).toBeVisible();
});

test("independent bars retain Notes and board tabs, while Agent can move into the bottom panel", async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => localStorage.setItem("liteasy.view-settings.v1", JSON.stringify({ "view.close_empty_panels": false })));
  await page.setViewportSize({ width: 1800, height: 1080 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "左边栏导航" });
  await nav.getByRole("button", { name: "研究白板", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "研究白板", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Liteasy Chat", exact: true }),
  ).toBeVisible();
  await nav.getByRole("button", { name: "展开右侧栏", exact: true }).click();
  await page
    .locator('[data-region="main"]')
    .getByRole("button", { name: "主内容区面板选项" })
    .click();
  await page.getByRole("menuitem", { name: "在左边新建栏" }).click();
  const columns = page.locator(".dock-workspace-columns > .dock-region");
  await expect(columns).toHaveCount(5);
  const emptyBar = page
    .locator('[data-region^="bar-"]')
    .filter({ hasNot: page.getByRole("tab") })
    .first();
  const notesBarId = await emptyBar.getAttribute("data-region");
  await nav.getByRole("button", { name: "笔记", exact: true }).dragTo(emptyBar);
  const notesBar = page.locator(`[data-region="${notesBarId}"]`);
  await expect(
    notesBar.getByRole("tab", { name: "笔记", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(columns).toHaveCount(5);
  await expect(
    notesBar.getByRole("tab", { name: "笔记", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "研究白板", exact: true }),
  ).toBeVisible();
  await nav.getByRole("button", { name: "折叠下栏", exact: true }).click();
  await nav.getByRole("button", { name: "展开下栏", exact: true }).click();
  const bottom = page.locator('[data-region="bottom"]');
  await expect(bottom).toBeVisible();
  await bottom.getByRole("tab", { name: "Liteasy Chat", exact: true }).dragTo(page.locator('[data-region="main"]'));
  await page
    .getByRole("tab", { name: "Liteasy Chat", exact: true })
    .dragTo(bottom);
  await expect(
    bottom.getByRole("tab", { name: "Liteasy Chat", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "研究白板", exact: true }),
  ).toBeVisible();
  await notesBar.getByRole("button", { name: "分栏面板选项" }).click();
  await page.getByRole("menuitem", { name: "关闭面板", exact: true }).click();
  await expect(notesBar).toHaveCount(0);
  await expect(
    page
      .locator('[data-region="main"]')
      .getByRole("tab", { name: "笔记", exact: true }),
  ).toBeVisible();
  await bottom.getByRole("button", { name: "下栏面板选项" }).click();
  await page.getByRole("menuitem", { name: "在右边新建栏" }).click();
  const bottomSplit = page.locator(
    '.dock-bottom-columns > [data-region^="bar-"]',
  );
  await expect(bottomSplit).toHaveCount(1);
  await bottom
    .getByRole("tab", { name: "Liteasy Chat", exact: true })
    .dragTo(bottomSplit);
  await expect(
    bottomSplit.getByRole("tab", { name: "Liteasy Chat", exact: true }),
  ).toBeVisible();
  await nav.getByRole("button", { name: "折叠下栏", exact: true }).click();
  await nav.getByRole("button", { name: "Agent", exact: true }).click();
  await expect(
    bottomSplit.getByRole("tab", { name: "Liteasy Chat", exact: true }),
  ).toBeVisible();
  await bottomSplit
    .getByRole("tab", { name: "Liteasy Chat", exact: true })
    .dragTo(bottom);
  await page.screenshot({
    path: testInfo.outputPath("dock-workspace.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.reload();
  await expect(
    bottom.getByRole("tab", { name: "Liteasy Chat", exact: true }),
  ).toBeVisible();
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
  await page.goto("/?pdf-highlight-fixture#importable");
  await expect(
    page.locator('.pdf-page-shell[data-page="1"] .pdf-text-layer'),
  ).not.toBeEmpty({ timeout: 30000 });
  await page
    .locator('[data-region="main"]')
    .getByRole("button", { name: "主内容区面板选项" })
    .click();
  await page.getByRole("menuitem", { name: "在右边新建栏" }).click();
  const newBar = page.locator('[data-region^="bar-"]');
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
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "设置", exact: true }).click();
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
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "左边栏导航" });
  const bottom = page.locator('[data-region="bottom"]');
  const surface = bottom.locator(".dock-persistent-surface");
  await expect(surface).toBeVisible();
  await nav.getByRole("button", { name: "帮助", exact: true }).dragTo(surface);
  await expect(
    bottom.getByRole("tab", { name: "帮助", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await bottom.getByRole("button", { name: "关闭 帮助", exact: true }).click();
  await expect(surface).toBeVisible();
});
