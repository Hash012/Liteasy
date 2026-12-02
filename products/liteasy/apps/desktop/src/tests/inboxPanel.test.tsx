import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useInboxController } from "../app/controllers/useInboxController";
import { clearStoredAccountSession, storeAccountSession } from "../app/features/account/accountSessionStorage";
import { InboxPanel } from "../app/features/inbox/InboxPanel";
import type { InboxClient } from "../app/features/inbox/inboxClient";

afterEach(() => { cleanup(); clearStoredAccountSession(); vi.unstubAllGlobals(); });

test("marks a notification on click and preserves feedback text and request ID on retry", async () => {
  const notice = { id: "notice-id", title: "新版本", tag: "版本动态", body: "<script>仅显示文本</script>", publishedAt: "2026-11-30T00:00:00Z", readAt: null };
  const feedback = { id: "feedback-id", title: "搜索建议", body: "增加筛选条件", createdAt: notice.publishedAt, resolutionAt: null, status: "pending" as const };
  const markRead = vi.fn<InboxClient["markRead"]>().mockResolvedValue({ read: true });
  const submit = vi.fn<InboxClient["submit"]>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ feedback });
  const client: InboxClient = {
    summary: vi.fn().mockResolvedValue({ unreadCount: 1 }),
    dismissReminders: vi.fn().mockResolvedValue({ dismissed: true }),
    notices: vi.fn().mockResolvedValue({ items: [notice], next: null }), markRead,
    feedback: vi.fn().mockResolvedValueOnce({ items: [], next: null }).mockResolvedValue({ items: [feedback], next: null }), submit
  };
  const onRead = vi.fn();
  render(<InboxPanel client={client} onRead={onRead} onLogin={vi.fn()} />);
  const button = await screen.findByRole("button", { name: /新版本.*版本动态.*未读/ });
  expect(markRead).not.toHaveBeenCalled();
  expect(screen.queryByText(notice.body)).not.toBeInTheDocument();
  fireEvent.click(button);
  expect(screen.getByText(notice.body)).toBeVisible();
  await waitFor(() => expect(onRead).toHaveBeenCalledTimes(1));
  expect(markRead).toHaveBeenCalledWith(notice.id, expect.any(AbortSignal));
  expect(screen.queryByText("未读")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("tab", { name: "我的反馈" }));
  fireEvent.change(screen.getByLabelText(/反馈标题/), { target: { value: feedback.title } });
  fireEvent.change(screen.getByLabelText(/反馈内容/), { target: { value: feedback.body } });
  fireEvent.click(screen.getByRole("button", { name: "提交反馈" }));
  expect(await screen.findByText(/提交失败，草稿已保留/)).toBeInTheDocument();
  expect(screen.getByLabelText(/反馈内容/)).toHaveValue(feedback.body);
  fireEvent.click(screen.getByRole("button", { name: "提交反馈" }));
  expect(await screen.findByText("待处理")).toBeInTheDocument();
  expect(submit.mock.calls[0][0]).toEqual(submit.mock.calls[1][0]);
  expect(submit.mock.calls[0][0]).toMatchObject({ title: feedback.title, body: feedback.body });
  expect(screen.getByLabelText(/反馈内容/)).toHaveValue("");
  const feedbackToggle = screen.getByRole("button", { name: /搜索建议.*待处理/ });
  expect(feedbackToggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByText(feedback.body)).not.toBeVisible();
  fireEvent.click(feedbackToggle);
  expect(feedbackToggle).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText(feedback.body)).toBeVisible();
  fireEvent.click(feedbackToggle);
  expect(feedbackToggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByText(feedback.body)).not.toBeVisible();
});

test("does not keep a previous account's unread badge or send its token to a changed endpoint", async () => {
  const endpoint = "https://api.liteasy.example";
  const account = { endpoint, issuer: "https://sso.liteasy.example", email: "owner@example.test", name: "Owner", sessionId: "owner-token", userId: "owner", expiresAt: "2099-01-01T00:00:00Z" };
  const owner = storeAccountSession(account);
  const reminder = { id: "owner-notice", title: "提醒", body: "通知内容", tag: "公告", publishedAt: "2026-11-30T00:00:00Z", readAt: null, expiresAt: null };
  const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ unreadCount: 7, startupReminders: [reminder] }))).mockImplementation(() => new Promise(() => {}));
  vi.stubGlobal("fetch", fetchMock);
  const { result, rerender } = renderHook(({ session, url }) => useInboxController(session, url), { initialProps: { session: owner, url: endpoint } });
  await waitFor(() => expect(result.current.unreadCount).toBe(7));
  expect(result.current.reminders).toEqual([reminder]);
  rerender({ session: owner, url: "https://other.example" });
  expect(result.current.reminders).toEqual([]);
  expect(result.current.client).toBeUndefined();
  expect(result.current.unreadCount).toBe(0);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const other = storeAccountSession({ ...account, sessionId: "other-token", userId: "other" });
  rerender({ session: other, url: endpoint });
  expect(result.current.unreadCount).toBe(0);
  expect(fetchMock).toHaveBeenLastCalledWith(`${endpoint}/v1/inbox/summary?startup=1`, expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer other-token" }), redirect: "error" }));
});
