import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { WorkspaceTrashDialog, type TrashEntry } from "../app/features/notes/WorkspaceTrashDialog";

function fixture(list: () => Promise<TrashEntry[]>) {
  const close = vi.fn();
  render(<WorkspaceTrashDialog close={close} actions={{
    list,
    preview: vi.fn(),
    restore: vi.fn(),
    purge: vi.fn(),
  }} />);
  return { close, dialog: screen.getByRole("dialog", { name: "回收站" }) };
}

test.each(["关闭", "Escape"])("can dismiss with %s while the list is still loading", async (action) => {
  const user = userEvent.setup();
  const { close, dialog } = fixture(() => new Promise(() => {}));
  expect(within(dialog).getByText("正在加载回收站…")).toBeVisible();
  if (action === "Escape") await user.keyboard("{Escape}");
  else await user.click(within(dialog).getByRole("button", { name: action, exact: true }));
  expect(close).toHaveBeenCalledOnce();
});

test("selecting a type shows only the corresponding trash entries", async () => {
  const user = userEvent.setup();
  const { dialog } = fixture(async () => [
    { id: "n", title: "已删除的笔记", kind: "note" },
    { id: "b", title: "已删除的白板", kind: "board" },
  ]);
  await within(dialog).findAllByRole("listitem");
  const filters = within(dialog).getByRole("group", { name: "类型" });
  await user.click(within(filters).getByRole("button", { name: "白板" }));
  expect(within(dialog).getAllByRole("listitem")).toHaveLength(1);
  expect(within(dialog).getByRole("listitem")).toHaveTextContent("已删除的白板");
  await user.click(within(filters).getByRole("button", { name: "笔记" }));
  expect(within(dialog).getAllByRole("listitem")).toHaveLength(1);
  expect(within(dialog).getByRole("listitem")).toHaveTextContent("已删除的笔记");
  await user.click(within(filters).getByRole("button", { name: "全部" }));
  expect(within(dialog).getAllByRole("listitem")).toHaveLength(2);
});
