import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppShell } from "../app/layout/AppShell";

test("starts with only the welcome page, uses 1:3 and 1:2:1, closes the entire left column", async () => {
  const user = userEvent.setup();
  const { container } = render(<AppShell initialPapers={[]} />);
  await user.click(screen.getByRole("button", { name: "跳过，进入本地阅读器" }));
  const rail = within(screen.getByRole("navigation", { name: "左边栏导航" }));
  const columns = container.querySelector<HTMLElement>(".dock-workspace-columns")!;
  const regions = () => [...columns.querySelectorAll<HTMLElement>(":scope > [data-region]")].map(el => el.dataset.region);
  expect(regions()).toEqual(["main"]);
  expect(screen.getByRole("button", { name: "恢复自定义布局" })).toBeDisabled();
  await user.click(rail.getByRole("button", { name: "文献库" }));
  expect(regions()).toEqual(["left", "main"]);
  expect(columns.style.gridTemplateColumns).toBe("minmax(0, 25fr) 4px minmax(0, 75fr)");
  await user.click(rail.getByRole("button", { name: "产物库" }));
  await user.click(rail.getByRole("button", { name: "AI 对话" }));
  expect(regions()).toEqual(["left", "main", "right"]);
  expect(columns.style.gridTemplateColumns).toBe("minmax(0, 25fr) 4px minmax(0, 50fr) 4px minmax(0, 25fr)");
  await user.click(screen.getByRole("button", { name: "主内容区面板选项" }));
  expect(screen.queryByText(/新建栏/)).toBeNull();
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "关闭左栏面板中的所有页面" }));
  expect(regions()).toEqual(["main", "right"]);
  expect(columns.style.gridTemplateColumns).toBe("minmax(0, 75fr) 4px minmax(0, 25fr)");
  await user.click(rail.getByRole("button", { name: "文献库" }));
  expect(screen.queryByRole("tab", { name: "产物库" })).toBeNull();
}, 15000);
