import { expect, test } from "@playwright/test";

test("opens the inbox from the activity bar and sends account-bound feedback", async ({ page }) => {
  test.setTimeout(75_000);
  const notice = { id: "announcement", body: "这是群发通知。", publishedAt: "2026-11-30T00:00:00Z", tag: "新功能", title: "新版上线" };
  let dismissed = false;
  let startupRequests = 0;
  let readAt: string | null = null;
  let feedback: Record<string, unknown> | undefined;
  const bearer = "Bearer ltsy_inbox_browser_fixture";
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization,content-type", "access-control-allow-methods": "GET,POST,OPTIONS" };
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.route(/^http:\/\/127\.0\.0\.1:8787\//u, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const send = (json: object, status = 200) => route.fulfill({ headers, json, status });
    if (request.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
    if (path === "/v1/account/login") return send({ session: {
      email: "test@example.invalid", expiresAt: "2099-01-01T00:00:00Z", name: "Inbox tester", userId: "owner", sessionId: bearer.slice(7)
    } });
    if (!path.startsWith("/v1/inbox/")) return send({}, 404);
    expect(request.headers().authorization).toBe(bearer);
    if (path.endsWith("/summary")) {
      const startup = new URL(request.url()).searchParams.get("startup") === "1";
      if (startup) startupRequests += 1;
      return send({
        unreadCount: readAt ? 0 : 1,
        ...(startup ? { startupReminders: dismissed ? [] : [{ ...notice, readAt, expiresAt: null }] } : {})
      });
    }
    if (path.endsWith("/notices/dismiss")) {
      expect(request.postDataJSON()).toEqual({ ids: [notice.id] });
      dismissed = true;
      return send({ dismissed: true });
    }
    if (path.endsWith("/notices/read")) {
      expect(request.postDataJSON()).toEqual({ id: notice.id });
      readAt = "2026-11-30T00:05:00Z";
      return send({ read: true });
    }
    if (path.endsWith("/notices")) return send({ items: [{ ...notice, readAt }], next: null });
    if (path.endsWith("/feedback") && request.method() === "POST") {
      expect(request.postDataJSON()).toEqual({ title: "建议", body: "希望增加搜索。", idempotencyKey: expect.any(String) });
      feedback = { id: "suggestion", title: "建议", body: "希望增加搜索。", createdAt: notice.publishedAt, status: "pending", resolutionAt: null };
      return send({ feedback });
    }
    return send({ items: feedback ? [feedback] : [], next: null });
  });

  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  const rail = page.getByRole("navigation", { name: "左边栏导航" });
  const selectedActivity = rail.locator('.activity-button[aria-pressed="true"]');
  const inbox = rail.getByRole("button", { name: /^站内信/ });
  await inbox.click({ timeout: 35_000 });
  const panel = page.getByRole("region", { name: "站内信" });
  async function signIn() {
    await panel.getByRole("button", { name: "登录", exact: true }).click();
    const login = page.getByRole("dialog", { name: "轻量登录面板" });
    await login.getByLabel("邮箱", { exact: true }).fill("test@example.invalid");
    await login.getByLabel("密码", { exact: true }).fill("fixture-password-only");
    await login.getByRole("button", { name: "登录", exact: true }).click();
  }
  await signIn();
  const reminder = page.getByRole("dialog", { name: "站内信提醒" });
  await expect(reminder.getByText(notice.body)).toBeVisible();
  await reminder.getByRole("button", { name: "查看站内信" }).click();
  await expect(reminder).toBeHidden();
  await expect.poll(() => dismissed).toBe(true);
  expect(readAt).toBeNull();
  expect(startupRequests).toBe(1);
  await expect(inbox).toHaveAccessibleName("站内信 · 1 条未读通知");
  await expect(selectedActivity).toHaveCount(1);
  await expect(inbox).toHaveAttribute("aria-pressed", "true");
  await panel.getByRole("button", { name: /新版上线/ }).click();
  await expect(panel.getByText(notice.body)).toBeVisible();
  await expect(inbox).toHaveAccessibleName("站内信");
  await panel.getByRole("tab", { name: "我的反馈" }).click();
  await panel.getByLabel(/反馈标题/).fill("建议");
  await panel.getByLabel(/反馈内容/).fill("希望增加搜索。");
  await panel.getByRole("button", { name: "提交反馈" }).click();
  await expect(panel.getByText("待处理", { exact: true })).toBeVisible();
  const feedbackToggle = panel.getByRole("button", { name: /建议.*待处理/ });
  const feedbackBody = panel.getByText("希望增加搜索。", { exact: true });
  await expect(feedbackBody).toBeHidden();
  await feedbackToggle.press("Enter");
  await expect(feedbackToggle).toHaveAttribute("aria-expanded", "true");
  await expect(feedbackBody).toBeVisible();
  await feedbackToggle.press("Space");
  await expect(feedbackToggle).toHaveAttribute("aria-expanded", "false");
  await expect(feedbackBody).toBeHidden();
  await rail.getByRole("button", { name: "设置与帮助", exact: true }).click();
  await expect(inbox).toHaveAttribute("aria-pressed", "false");
  await expect(selectedActivity).toHaveCount(1);
  await page.reload();
  await inbox.click({ timeout: 35_000 });
  await signIn();
  await expect.poll(() => startupRequests).toBe(2);
  await expect(panel.getByRole("button", { name: /新版上线/ })).toBeVisible();
  await expect(reminder).toBeHidden();
});
