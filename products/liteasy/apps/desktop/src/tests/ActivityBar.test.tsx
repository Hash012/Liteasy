import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { ActivityBar } from "../app/layout/ActivityBar";

describe("ActivityBar", () => {
  test("shows unread mail independently of the single active activity", async () => {
    const select = vi.fn();
    const { rerender } = render(<ActivityBar activeView="library" inboxUnreadCount={3} onSelectView={select} />);
    const inbox = screen.getByRole("button", { name: /站内信 · 3 条未读通知/, pressed: false });
    expect(inbox).not.toHaveClass("active");
    expect(within(inbox).getByText("3")).toBeInTheDocument();
    await userEvent.click(inbox);
    expect(select).toHaveBeenCalledWith("inbox");
    rerender(<ActivityBar activeView="inbox" inboxUnreadCount={3} onSelectView={select} />);
    expect(screen.getByRole("button", { pressed: true })).toBe(inbox);
  });
  test("highlights only the focused activity and clears the highlight for documents", () => {
    const onSelectView = vi.fn();
    const { rerender } = render(<ActivityBar activeView="library" onSelectView={onSelectView} />);
    const nav = screen.getByRole("navigation", { name: "左边栏导航" });
    expect(within(nav).getByRole("button", { name: "文献库", pressed: true })).toHaveClass("active");
    for (const [view, name] of [["settings", "设置与帮助"], ["assistant", "AI 对话"], ["notes", "笔记与白板"], ["help", "设置与帮助"], ["extension-library", "设置与帮助"], ["board", "笔记与白板"]]) {
      rerender(<ActivityBar activeView={view} onSelectView={onSelectView} />);
      expect(within(nav).getByRole("button", { pressed: true })).toHaveAccessibleName(name);
      expect(within(nav).getByRole("button", { pressed: true })).toHaveClass("active");
    }
    rerender(<ActivityBar activeView="pdf-paper" onSelectView={onSelectView} />);
    expect(within(nav).queryByRole("button", { pressed: true })).not.toBeInTheDocument();
  });
  test("offers AI chat and combined settings entries after their dock tabs are closed", async () => {
    const user = userEvent.setup();
    const onSelectView = vi.fn();
    render(<ActivityBar activeView="library" onSelectView={onSelectView} />);
    const nav = screen.getByRole("navigation", { name: "左边栏导航" });
    await user.click(within(nav).getByRole("button", { name: "AI 对话", exact: true }));
    expect(onSelectView).toHaveBeenNthCalledWith(1, "assistant");
    await user.click(within(nav).getByRole("button", { name: "设置与帮助", exact: true }));
    expect(onSelectView).toHaveBeenNthCalledWith(2, "settings");
    expect(within(nav).getByRole("button", { name: "AI 对话", exact: true })).toHaveAttribute("aria-pressed", "false");
  });
  test("keeps organization under the profile and omits unfinished research navigation", async () => {
    const onSelectView = vi.fn();
    const user = userEvent.setup();

    render(
      <ActivityBar
        activeView="profile"
        accountSessionAvailable={false}
        onSelectView={onSelectView}
      />
    );

    const activityBar = screen.getByLabelText("左边栏导航");
    expect(within(activityBar).getByRole("button", { name: "文献库" })).toBeInTheDocument();
    expect(within(activityBar).getByRole("button", { name: "产物库" })).toBeInTheDocument();
    expect(within(activityBar).queryByRole("button", { name: "组织" })).not.toBeInTheDocument();
    expect(within(activityBar).queryByRole("button", { name: "研究工作台" })).not.toBeInTheDocument();
    const profileButton = within(activityBar).getByRole("button", { name: /个人中心 ·/ });
    expect(profileButton).toBeInTheDocument();
    expect(profileButton).toHaveAccessibleName("个人中心 · 未登录");
    expect(profileButton.querySelector(".activity-login-badge")).toBeNull();
    expect(within(activityBar).getByRole("button", { name: "设置与帮助" })).toBeInTheDocument();

    await user.click(within(activityBar).getByRole("button", { name: "设置与帮助" }));
    expect(onSelectView).toHaveBeenCalledWith("settings");

    await user.click(within(activityBar).getByRole("button", { name: "产物库" }));
    expect(onSelectView).toHaveBeenCalledWith("artifact-library");

    await user.click(profileButton);
    expect(onSelectView).toHaveBeenCalledWith("profile");
  });

  test("hides the profile login badge when a cloud account session exists", () => {
    render(
      <ActivityBar
        activeView="profile"
        accountSessionAvailable={true}
        onSelectView={vi.fn()}
      />
    );

    const profileButton = screen.getByRole("button", { name: /个人中心 ·/ });
    expect(profileButton).toHaveClass("active");
    expect(profileButton).toHaveAccessibleName("个人中心 · 已登录");
    expect(within(profileButton).queryByText("未登录")).not.toBeInTheDocument();
  });

  test("shows a Fluent tooltip beside an icon-only module entry", async () => {
    const user = userEvent.setup();
    render(
      <ActivityBar
        activeView="library"
        onSelectView={vi.fn()}
      />
    );

    await user.hover(screen.getByRole("button", { name: "文献库" }));

    expect(await screen.findByRole("tooltip")).toHaveTextContent("文献库");
  });
});


test("double clicking the library keeps the normal dock layout", async () => {
  const expand = vi.fn(); const select = vi.fn();
  render(<ActivityBar activeView="library" onSelectView={select} onExpandLibrary={expand} />);
  await userEvent.dblClick(screen.getByRole("button", { name: "文献库" }));
  expect(expand).not.toHaveBeenCalled();
  expect(select).toHaveBeenCalledExactlyOnceWith("library");
});

test("keeps the seven activities in workspace order", () => {
  render(<ActivityBar activeView={undefined} onSelectView={vi.fn()} />);
  expect(screen.getAllByRole("button").map(button => button.getAttribute("aria-label"))).toEqual([
    "文献库", "产物库", "笔记与白板", "AI 对话", "站内信", "个人中心 · 已登录", "设置与帮助"
  ]);
});
