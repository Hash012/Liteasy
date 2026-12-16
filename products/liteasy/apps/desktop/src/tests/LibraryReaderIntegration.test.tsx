import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, test } from "vitest";
import { AppShell } from "../app/layout/AppShell";

afterEach(() => {
  window.localStorage.clear();
});

test("opens local PDFs as independent tabs while the selected set remains editable", async () => {
  const user = userEvent.setup();
  const firstTitle = "Local Retrieval Paper";
  const secondTitle = "Local Storage Paper";

  render(
    <AppShell
      initialPapers={[]}
      localLibraryLoader={async () => ({
        entries: [
          {
            contentHash: "a".repeat(64),
            id: "local-paper-1",
            path: "/library/Research/Retrieval.pdf",
            relativePath: "Research/Retrieval.pdf",
            title: firstTitle
          },
          {
            contentHash: "b".repeat(64),
            id: "local-paper-2",
            path: "/library/Research/Storage.pdf",
            relativePath: "Research/Storage.pdf",
            title: secondTitle
          }
        ],
        folders: [{ name: "Research", parentPath: null, path: "/library/Research" }],
        libraryId: "library-integration",
        revision: 1,
        rootPath: "/library",
        trashEntries: []
      })}
    />
  );

  await user.click(screen.getByRole("button", { name: "跳过，进入本地阅读器" }));
  await user.click(within(screen.getByRole("navigation", { name: "左边栏导航" })).getByRole("button", { name: "文献库" }));
  const library = await screen.findByRole("region", { name: "本地文献库" });
  await user.click(within(library).getByRole("button", { name: "展开Research" }));
  await user.click(within(library).getByRole("checkbox", { name: `选择 ${firstTitle}` }));
  await user.click(within(library).getByRole("checkbox", { name: `选择 ${secondTitle}` }));
  expect(screen.queryByRole("button", { name: "锁定选中文献集" })).not.toBeInTheDocument();

  await user.dblClick(within(library).getByRole("button", { name: secondTitle }));
  await user.dblClick(within(library).getByRole("button", { name: firstTitle }));

  expect(screen.getByRole("tab", { name: firstTitle })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tab", { name: secondTitle })).toBeInTheDocument();
  expect(within(library).getByRole("checkbox", { name: `选择 ${firstTitle}` })).toBeEnabled();
  expect(within(library).getByRole("checkbox", { name: `选择 ${secondTitle}` })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "展开 PDF 左侧栏", exact: true }));
  await user.click(await screen.findByRole("button", { name: "批注选项" }));
  expect(screen.getByRole("checkbox", { name: "新批注自动公开到论坛" })).not.toBeChecked();
  expect(screen.queryByRole("button", { name: "发到论坛" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "立即同步" })).not.toBeInTheDocument();
});
