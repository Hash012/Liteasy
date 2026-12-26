import { expect, test, type Locator, type Page } from "@playwright/test";

const fixture = "/src/tests/browser/fixtures/rare-surfaces.html";
const controls = "/src/tests/browser/fixtures/control-review-v2.html";
const button = (owner: Page | Locator, name: string) => owner.getByRole("button", { name, exact: true });

// Read the source palette outside the target. An obsolete portal or local override
// must not be allowed to supply both sides of the comparison.
async function palette(page: Page, theme: "light" | "dark") {
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", theme, { timeout: 30_000 });
  const root = page.locator(".fluent-app-root:not([data-portal-node])");
  return root.evaluate(node => {
    const sample = document.createElement("span");
    node.append(sample);
    try {
      const read = (name: string) => {
        if (!getComputedStyle(node).getPropertyValue(name).trim()) throw new Error(`Missing theme token ${name}`);
        sample.style.color = `var(${name})`;
        return getComputedStyle(sample).color;
      };
      return {
        ink: read("--text-primary"), muted: read("--text-secondary"), canvas: read("--surface-base"),
        panel: read("--bg-panel-secondary"), border: read("--border-control"),
        primary: read("--brand-fill"), onPrimary: read("--text-on-accent")
      };
    } finally {
      sample.remove();
    }
  });
}

type Palette = Awaited<ReturnType<typeof palette>>;

async function visible(target: Locator) {
  await expect(target).toHaveCount(1);
  await expect(target).toBeVisible();
  await expect(target).toBeInViewport({ ratio: 0.99 });
  await expect.poll(() => target.evaluate(el => el.scrollWidth - el.clientWidth),
    { message: `Horizontal clipping at ${target}` }).toBeLessThanOrEqual(1);
}

async function hierarchy(title: Locator, body: Locator, colors: Palette) {
  await visible(title);
  await visible(body);
  await expect(title).toHaveCSS("color", colors.ink);
  const size = (el: Element) => parseFloat(getComputedStyle(el).fontSize);
  expect(await title.evaluate(size), `Title size at ${title}`).toBeGreaterThan(await body.evaluate(size));
  expect(Number(await title.evaluate(el => getComputedStyle(el).fontWeight)), `Title weight at ${title}`).toBeGreaterThanOrEqual(600);
}

async function action(target: Locator, colors: Palette, primary = false) {
  await visible(target);
  // A visible bounding box alone does not exclude a covering footer or another modal.
  await target.click({ trial: true });
  await target.page().mouse.move(0, 0);
  await expect(target).toHaveCSS("background-color", primary ? colors.primary : colors.canvas);
  await expect(target).toHaveCSS("color", primary ? colors.onPrimary : colors.ink);
  if (!primary) await expect(target).toHaveCSS("border-top-color", colors.border);
  await expect(target).toHaveCSS("border-radius", /^[4-8]px$/);
  expect((await target.boundingBox())!.height, `Hit area at ${target}`).toBeGreaterThanOrEqual(32);
}

async function overlay(target: Locator, colors: Palette) {
  await visible(target);
  expect(await target.evaluate(el => Boolean(el.closest("[data-portal-node]"))), `Portal at ${target}`).toBe(true);
  await expect(target).toHaveCSS("background-color", colors.canvas);
  await expect(target).toHaveCSS("color", colors.ink);
  await expect(target).toHaveCSS("border-radius", /^[4-8]px$/);
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`low-frequency UI · ${theme} · 360px`, () => {
    test.use({ colorScheme: theme, viewport: { width: 360, height: 800 } });

    test("removed extension → retained page has a readable heading and panel", async ({ page }) => {
      await page.goto(fixture + "?missing");
      const colors = await palette(page, theme);
      const body = page.getByText("此页面所属扩展尚未启用或已卸载，原记录仍保留。", { exact: true });
      await hierarchy(page.getByRole("heading", { name: "扩展页面" }), body, colors);
      await expect(body).toHaveCSS("color", colors.ink);
      await expect(page.locator(".extension-page").filter({ has: body })).toHaveCSS("background-color", colors.panel);
    });

    test("restore → preview → confirmation → receipt keeps action hierarchy", async ({ page }) => {
      await page.goto(fixture);
      const colors = await palette(page, theme);
      const panel = page.getByRole("region", { name: "隔离配置恢复" });
      await button(panel, "校验并恢复隔离配置").click();
      const preview = panel.getByLabel("隔离恢复预览");
      await hierarchy(panel.getByRole("heading"), preview.getByText(/恢复 12 个文件/), colors);
      await expect(panel).toHaveCSS("row-gap", "8px");
      const confirm = button(preview, "确认创建新配置副本");
      await action(confirm, colors, true);
      await action(button(preview, "取消恢复预览"), colors);
      await confirm.click();
      await expect(panel.getByRole("status")).toContainText("隔离配置已恢复");
      await action(button(panel, "打开隔离恢复配置"), colors);
    });

    test("restore → failed write → retry stays readable and reachable", async ({ page }) => {
      await page.goto(fixture + "?fail");
      const colors = await palette(page, theme);
      const panel = page.getByRole("region", { name: "隔离配置恢复" });
      const retry = button(panel, "校验并恢复隔离配置");
      await retry.click();
      await button(panel, "确认创建新配置副本").click();
      const error = panel.getByRole("alert");
      await expect(error).toHaveText("空间不足，未创建配置副本。");
      await visible(error);
      await expect(error).toHaveCSS("color", colors.ink);
      await action(retry, colors);
      await retry.click();
      await expect(error).toHaveCount(0);
      await action(button(panel, "取消恢复预览"), colors);
    });

    test("filter → nested options inherit both portal layers and return focus", async ({ page }) => {
      await page.goto(controls);
      const colors = await palette(page, theme);
      const trigger = button(page, "嵌套筛选");
      await trigger.click();
      const filter = page.getByRole("group", { name: "嵌套筛选", exact: true });
      await overlay(filter, colors);
      const picker = filter.getByRole("combobox", { name: "嵌套类型" });
      await picker.click();
      const list = page.getByRole("listbox");
      await overlay(list, colors);
      await list.getByRole("option", { name: "PDF", exact: true }).click();
      await expect(picker).toHaveText("PDF");
      await expect(picker).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    });

    test("panel crash → localized fallback and diagnostic controls", async ({ page }) => {
      await page.goto(controls);
      const colors = await palette(page, theme);
      await button(page, "注入异常").click();
      const alert = page.getByRole("alert").filter({ hasText: "此面板暂时无法显示" });
      await alert.scrollIntoViewIfNeeded();
      await hierarchy(alert.getByRole("heading"), alert.getByText(/其他已打开内容仍可使用/), colors);
      await action(button(alert, "重试面板"), colors);
      await action(button(alert, "复制脱敏诊断"), colors);
    });
  });
}

test("dark workspace → settings → extension recovery → studio menu", async ({ page }) => {
  test.setTimeout(75_000);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.goto("/");
  const colors = await palette(page, "dark");
  await button(page.getByRole("navigation", { name: "左边栏导航" }), "设置与帮助").click();
  await button(page, "扩展").click();
  const panel = page.getByRole("region", { name: "扩展", exact: true });
  const copy = panel.getByText(/导入自己的扩展/);
  await hierarchy(panel.getByRole("heading", { name: "还没有添加扩展" }), copy, colors);
  await expect(copy).toHaveCSS("color", colors.muted);
  await action(button(panel, "导入扩展"), colors, true);
  await button(panel, "恢复与数据").click();
  await action(button(panel, "停用所有第三方扩展"), colors);
  await button(panel, "制作扩展").click();
  const trigger = page.getByRole("button", { name: "更多制作操作" });
  await trigger.click();
  const menu = page.locator(".fui-MenuPopover").filter({ has: page.getByRole("menuitem", { name: "从论文比较模板开始" }) });
  await overlay(menu, colors);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});
