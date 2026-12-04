import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { AdminApiClient } from "../api";
import { InboxFeedbackView, InboxNoticesView } from "../InboxViews";
import type { DefaultInboxNoticeChange, DefaultInboxNoticeConfiguration, AdminInboxNotice, InboxNoticeDraft } from "../types";

test("saves a custom tag and multiple recipients and confirms publish separately", async () => {
  let saved: AdminInboxNotice | undefined;
  const saveInboxDraft = vi.fn(async ({ expectedRevision, ...input }: InboxNoticeDraft) => {
    saved = { ...input, createdAt: "2026-11-30T00:00:00Z", publishedAt: null, revision: expectedRevision + 1, status: "draft" };
    return { notice: saved };
  });
  const changeInboxNotice = vi.fn(async () => ({ notice: saved }));
  const notificationRecipients = vi.fn(async () => ({
    accounts: [
      { email: "one@example.test", nickname: "One", subjectId: "user-one", status: "active" },
      { email: "two@example.test", nickname: "Two", subjectId: "user-two", status: "active" }
    ],
    next: null
  }));
  const api = {
    defaultInboxNotice: async () => ({ active: null, draft: null, revision: 0 }),
    notificationRecipients, inboxNotices: vi.fn(async () => ({ items: saved ? [saved] : [], next: null })), saveInboxDraft, changeInboxNotice
  } as unknown as AdminApiClient;
  render(<InboxNoticesView api={api} onReauthenticate={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "新建通知" }));
  fireEvent.change(screen.getByLabelText(/通知标题/), { target: { value: "版本已上线" } });
  fireEvent.change(screen.getByLabelText(/通知标签/), { target: { value: "抢先体验" } });
  fireEvent.change(screen.getByLabelText(/通知正文/), { target: { value: "包含新的功能" } });
  fireEvent.click(screen.getByRole("radio", { name: "指定用户" }));
  fireEvent.change(screen.getByLabelText(/搜索收件人/), { target: { value: "example.test" } });
  fireEvent.click(await screen.findByRole("button", { name: /one@example.test/ }));
  fireEvent.change(screen.getByLabelText(/搜索收件人/), { target: { value: "example.test" } });
  fireEvent.click(await screen.findByRole("button", { name: /two@example.test/ }));
  const startup = screen.getByRole("checkbox", { name: "下次打开桌面端时弹出" });
  expect(startup).toBeChecked();
  fireEvent.click(startup);
  fireEvent.click(screen.getByRole("button", { name: "预览草稿" }));
  const preview = screen.getByRole("dialog", { name: "通知预览" });
  expect(within(preview).getByText("发送对象：指定用户（2 人）")).toBeVisible();
  expect(saveInboxDraft).not.toHaveBeenCalled();
  fireEvent.click(within(preview).getByRole("button", { name: "关闭" }));
  fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
  fireEvent.click(await screen.findByRole("button", { name: "发布" }));
  const confirmation = screen.getByRole("dialog", { name: "确认发布通知" });
  expect(within(confirmation).getByText("one@example.test、two@example.test")).toBeVisible();
  expect(within(confirmation).getByText("在站内信收件箱查看")).toBeVisible();
  expect(changeInboxNotice).not.toHaveBeenCalled();
  fireEvent.click(within(confirmation).getByRole("button", { name: "确认发布" }));
  await waitFor(() => expect(changeInboxNotice).toHaveBeenCalledWith("publish", { expectedRevision: 1, id: saved?.id }));
  expect(saveInboxDraft).toHaveBeenCalledWith(expect.objectContaining({ audience: "selected", showOnStartup: false, tag: "抢先体验", recipients: ["user-one", "user-two"], body: "包含新的功能" }));
});

test("only offers permanent deletion for a revoked notice and confirms its revision", async () => {
  const base = { tag: "测试", body: "通知详情", createdAt: "2026-11-30T00:00:00Z",
    publishedAt: "2026-11-30T00:00:00Z", expiresAt: null, audience: "all", recipients: [], showOnStartup: true };
  const published = { ...base, id: "active", title: "已发布的通知", status: "published", revision: 2 };
  const revoked = { ...base, id: "removed", title: "已撤回的通知", status: "revoked", revision: 3 };
  let items = [published, revoked];
  const deleteInboxNotice = vi.fn(async () => {
    items = [published];
    return { ok: true };
  });
  const api = { deleteInboxNotice, inboxNotices: async () => ({ items, next: null }) } as unknown as AdminApiClient;
  render(<InboxNoticesView api={api} onReauthenticate={vi.fn()} />);
  const row = (await screen.findByText(revoked.title)).closest("li")!;
  expect(screen.getAllByRole("button", { name: "删除" })).toHaveLength(1);
  fireEvent.click(within(row).getByRole("button", { name: "删除" }));
  const dialog = screen.getByRole("dialog", { name: "确认永久删除通知" });
  expect(deleteInboxNotice).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "确认永久删除" }));
  expect(await screen.findByText("通知已永久删除。")).toBeVisible();
  expect(deleteInboxNotice).toHaveBeenCalledWith({ id: revoked.id, expectedRevision: revoked.revision });
  expect(screen.queryByText(revoked.title)).not.toBeInTheDocument();
  expect(screen.getByText(published.title)).toBeVisible();
});

test("processes user feedback with an internal note and switches status filters", async () => {
  const item = { id: "feedback-id", title: "用户建议", body: "描述问题", subjectId: "subject-1", createdAt: "2026-11-30T00:00:00Z", note: "", status: "pending", resolutionAt: null };
  const inboxFeedback = vi.fn(async (status) => ({ items: status === "pending" ? [item] : [], next: null }));
  const resolveInboxFeedback = vi.fn(async () => ({ feedback: item }));
  const api = { inboxFeedback, resolveInboxFeedback } as unknown as AdminApiClient;
  render(<InboxFeedbackView api={api} onReauthenticate={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: item.title }));
  expect(screen.getByText(item.body)).toBeVisible();
  fireEvent.change(screen.getByLabelText(/内部处理备注/), { target: { value: "已确认" } });
  fireEvent.click(screen.getByRole("button", { name: "标记为已处理" }));
  expect(await screen.findByText("反馈已标记为已处理。")).toBeVisible();
  expect(resolveInboxFeedback).toHaveBeenCalledWith({ id: item.id, note: "已确认" });
  fireEvent.click(screen.getByRole("tab", { name: "已处理" }));
  await waitFor(() => expect(inboxFeedback).toHaveBeenLastCalledWith("resolved", null, expect.any(AbortSignal)));
});

test("saves a default notice draft and confirms the first delivery separately", async () => {
  const saved: DefaultInboxNoticeConfiguration = {
    active: null, draft: null, revision: 0, delivered: 0, scannedAt: null, scanResult: null, scanQueued: false
  };
  const changeDefaultInboxNotice = vi.fn(async (change: DefaultInboxNoticeChange) => {
    if (change.action === "draft") return { ...saved, revision: 1, draft: change.draft };
    return { ...saved, revision: 2, scanQueued: true,
      active: { title: "欢迎", tag: "入门", body: "欢迎加入 Liteasy", id: "new", publishedAt: "2026-12-04T00:00:00Z" } };
  });
  const api = {
    defaultInboxNotice: async () => saved, changeDefaultInboxNotice,
    inboxNotices: async () => ({ items: [], next: null })
  } as unknown as AdminApiClient;

  render(<InboxNoticesView api={api} onReauthenticate={vi.fn()} />);
  const settings = within(screen.getByRole("region", { name: "默认通知管理" }));
  fireEvent.click(await settings.findByRole("button", { name: "编辑草稿" }));
  fireEvent.change(settings.getByRole("textbox", { name: /默认通知标题/ }), { target: { value: "欢迎" } });
  fireEvent.change(settings.getByRole("textbox", { name: /默认通知标签/ }), { target: { value: "入门" } });
  fireEvent.change(settings.getByRole("textbox", { name: /默认通知正文/ }), { target: { value: "欢迎加入 Liteasy" } });
  fireEvent.click(settings.getByRole("button", { name: "保存默认通知草稿" }));
  fireEvent.click(await settings.findByRole("button", { name: "预览草稿" }));
  const preview = within(screen.getByRole("dialog", { name: "确认默认通知生效" }));
  expect(preview.getByText("将向所有已完成注册的账号发送一次。")).toBeVisible();
  expect(changeDefaultInboxNotice).toHaveBeenCalledTimes(1);
  fireEvent.click(preview.getByRole("button", { name: "确认生效" }));
  expect(await settings.findByText("默认通知已生效。")).toBeVisible();
  expect(changeDefaultInboxNotice).toHaveBeenLastCalledWith({ action: "publish", expectedRevision: 1 });
});
