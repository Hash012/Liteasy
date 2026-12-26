import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, onTestFinished, vi } from "vitest";
import { AppShell } from "../app/layout/AppShell";
import { literatureMetadataRepository } from "../app/features/paper-identity/literatureMetadataRepository";
import { mockFocusLayout } from "./fixtures/mockFocusLayout";

const localLibrarySnapshot = {
  entries: [
    {
      contentHash: "a".repeat(64),
      id: "local-paper-1",
      path: "/test-library/Research/Paper.pdf",
      relativePath: "Research/Paper.pdf",
      title: "Paper"
    },
    {
      contentHash: null,
      id: "metadata-paper-1",
      path: null,
      relativePath: null,
      title: "Metadata Paper"
    }
  ],
  folders: [{ name: "Research", parentPath: null, path: "/test-library/Research" }],
  libraryId: "test-local-library",
  revision: 7,
  rootPath: "/test-library",
  trashEntries: []
};

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function enterLocalWorkbench(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "跳过，进入本地阅读器" }));
  await user.click(screen.getByRole("button", { name: "文献库", exact: true }));
  await screen.findByRole("region", { name: "本地文献库" });
}

test("starts behind the real account boundary and keeps the local workbench available", async () => {
  const user = userEvent.setup();
  render(
    <AppShell
      initialPapers={[]}
      localLibraryLoader={async () => localLibrarySnapshot}
    />
  );

  expect(screen.getByRole("dialog", { name: "轻量登录面板" })).toBeInTheDocument();
  await enterLocalWorkbench(user);

  expect(screen.queryByRole("dialog", { name: "轻量登录面板" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /个人中心 ·/ })).toBeEnabled();
});

test("composes the four independent resource regions in their designed order", async () => {
  const user = userEvent.setup();
  render(
    <AppShell
      initialPapers={[]}
      localLibraryLoader={async () => localLibrarySnapshot}
    />
  );
  await enterLocalWorkbench(user);

  const resourceRegionNames = screen.getAllByRole("region")
    .map((region) => region.getAttribute("aria-label"))
    .filter((name) => ["本地文献库", "收藏", "关联推荐", "组织文献库"].includes(name ?? ""));
  expect(resourceRegionNames).toEqual([
    "本地文献库",
    "收藏",
    "关联推荐",
    "组织文献库"
  ]);
});

test("opens the independent artifact library without replacing the center artifact surface", async () => {
  const user = userEvent.setup();
  render(
    <AppShell
      initialPapers={[]}
      localLibraryLoader={async () => localLibrarySnapshot}
    />
  );
  await enterLocalWorkbench(user);

  await user.click(screen.getByRole("button", { name: "产物库" }));

  expect(screen.getByRole("region", { name: "产物库" })).toBeInTheDocument();
  expect(await screen.findByText("暂无已保存产物")).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "已导出" }));
  expect(screen.getByText("暂无导出记录")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "多模态产物区域" })).not.toBeInTheDocument();
});

test("hydrates the resource tree only from the disk snapshot", async () => {
  const user = userEvent.setup();
  render(
    <AppShell
      initialPapers={[]}
      localLibraryLoader={async () => localLibrarySnapshot}
    />
  );
  await enterLocalWorkbench(user);

  const library = screen.getByRole("region", { name: "本地文献库" });
  await user.click(within(library).getByRole("button", { name: "展开Research" }));
  expect(within(library).getByRole("button", { name: "Paper" })).toBeEnabled();
  expect(screen.queryByText("Survey of Vector Database Management Systems")).not.toBeInTheDocument();
  expect(screen.queryByText("ColBERT: Efficient and Effective Passage Search")).not.toBeInTheDocument();
});

test("surfaces recoverable literature hydration failures in the local library UI", async () => {
  const user = userEvent.setup();
  vi.spyOn(literatureMetadataRepository, "load").mockImplementation(async (paperId) => {
    if (paperId === "local-paper-1") throw new Error("文献元数据文件不是有效 JSON");
    return undefined;
  });
  render(
    <AppShell
      initialPapers={[]}
      localLibraryLoader={async () => localLibrarySnapshot}
    />
  );

  await enterLocalWorkbench(user);

  expect(await screen.findByRole("status", { name: "文献身份恢复状态" }))
    .toHaveTextContent("1 篇文献的身份信息暂时无法恢复");
});

test("opens login from a locked cloud region without replacing the local tree", async () => {
  const user = userEvent.setup();
  render(
    <AppShell
      initialPapers={[]}
      localLibraryLoader={async () => localLibrarySnapshot}
    />
  );
  await enterLocalWorkbench(user);

  // Loading the library changes the pane's scope and remounts its controls.
  await screen.findByRole("button", { name: "展开Research" });
  const organization = screen.getByRole("region", { name: "组织文献库" });
  const library = screen.getByRole("region", { name: "本地文献库" });
  // Tabster needs visible geometry to move focus into the dialog in jsdom.
  onTestFinished(mockFocusLayout());
  await user.click(within(organization).getByRole("button", { name: "登录" }));

  const dialog = await screen.findByRole("dialog", { name: "轻量登录面板" });
  await waitFor(() => expect(within(dialog).getByRole("button", { name: "关闭" })).toHaveFocus());
  // The modal hides the background from assistive technology while it is open.
  expect(library).toBeInTheDocument();
  await user.click(within(dialog).getByRole("button", { name: "关闭" }));
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(await screen.findByRole("region", { name: "本地文献库" })).toBe(library);
  await user.click(within(library).getByRole("button", { name: "展开Research" }));
  expect(within(library).getByRole("button", { name: "Paper" })).toBeEnabled();
});

test("renders an empty library without injecting sample documents", async () => {
  const user = userEvent.setup();
  render(
    <AppShell
      initialPapers={[]}
      localLibraryLoader={async () => ({
        ...localLibrarySnapshot,
        entries: [],
        folders: [],
        revision: 8
      })}
    />
  );
  await enterLocalWorkbench(user);

  const library = screen.getByRole("region", { name: "本地文献库" });
  expect(within(library).getByText("本地文献库为空")).toBeInTheDocument();
  expect(within(library).queryAllByRole("button", { name: /\.pdf$/i })).toHaveLength(0);
});

test("wires the PDF reader to direct per-annotation publication controls", async () => {
  const user = userEvent.setup();
  render(
    <AppShell
      initialPapers={[]}
      localLibraryLoader={async () => localLibrarySnapshot}
    />
  );
  await enterLocalWorkbench(user);
  const library = screen.getByRole("region", { name: "本地文献库" });
  await user.click(within(library).getByRole("button", { name: "展开Research" }));
  await user.dblClick(within(library).getByRole("button", { name: "Paper" }));

  await user.click(await screen.findByRole("button", { name: "展开 PDF 左侧栏" }));
  await user.click(await screen.findByRole("button", { name: "批注选项" }));
  expect(await screen.findByRole("checkbox", { name: "新批注自动公开到论坛" })).not.toBeChecked();
  expect(screen.queryByRole("button", { name: "发到论坛" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "立即同步" })).not.toBeInTheDocument();
});


test("opens settings in the main workspace while retaining the library sidebar", async () => {
  const user = userEvent.setup();
  render(<AppShell initialPapers={[]} localLibraryLoader={async () => localLibrarySnapshot} />);
  await enterLocalWorkbench(user);
  await user.click(screen.getByRole("button", { name: "设置与帮助", exact: true }));
  expect(screen.getByRole("region", { name: "应用设置" }).closest('[data-region="main"]')).not.toBeNull();
  expect(screen.getByRole("region", { name: "本地文献库" }).closest('[data-region="left"]')).not.toBeNull();
  expect(screen.getByRole("textbox", { name: "搜索设置" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "设置与帮助", exact: true }));
  expect(screen.getByRole("region", { name: "应用设置" })).toBeVisible();
});

test("persists the local personalization switch from the logged-out personal center", async () => {
  const user = userEvent.setup();
  render(<AppShell initialPapers={[]} localLibraryLoader={async () => localLibrarySnapshot} />);
  await enterLocalWorkbench(user);
  await user.click(screen.getByRole("button", { name: /个人中心 ·/ }));
  const profile = screen.getByRole("region", { name: "个人中心" });
  expect(profile.closest('[data-region="main"]')).not.toBeNull();
  await user.click(within(profile).getByRole("switch", { name: "使用画像个性化" }));
  await waitFor(() => expect(JSON.parse(localStorage.getItem("liteasy.local-literature.v1") ?? "{}")["profile.local_enabled"]).toBe(true));
  await user.click(within(profile).getByRole("tab", { name: "已记偏好", exact: true }));
  expect(within(profile).getByRole("switch", { name: "从对话自动整理偏好" })).toBeEnabled();
});

test("opens the existing organization interface from the personal center", async () => {
  const user = userEvent.setup();
  render(<AppShell initialPapers={[]} localLibraryLoader={async () => localLibrarySnapshot} />);
  await enterLocalWorkbench(user);
  await user.click(screen.getByRole("button", { name: /个人中心 ·/ }));
  const profile = screen.getByRole("region", { name: "个人中心" });
  await user.click(within(profile).getByRole("tab", { name: "我的组织", exact: true }));
  expect(within(profile).getByRole("region", { name: "左边栏组织" })).toBeInTheDocument();
  expect(within(profile).getByRole("button", { name: "登录后使用组织空间" })).toBeEnabled();
});


test("opens the assistant in the right pane and expands it into main without clearing its draft", async () => {
  const user = userEvent.setup();
  render(<AppShell initialPapers={[]} localLibraryLoader={async () => localLibrarySnapshot} />);
  await enterLocalWorkbench(user);
  await user.click(screen.getByRole("button", { name: "AI 对话", exact: true }));
  const input = await screen.findByPlaceholderText("输入你的问题或命令");
  expect(input.closest('[data-region="right"]')).not.toBeNull();
  await user.type(input, "Preserve this research question");
  await user.click(screen.getByRole("button", { name: "更多会话操作" }));
  await user.click(screen.getByRole("menuitem", { name: "在主区打开对话" }));
  expect(screen.getByPlaceholderText("输入你的问题或命令")).toBe(input);
  expect(input).toHaveValue("Preserve this research question");
  expect(input.closest('[data-region="main"]')).not.toBeNull();
});

test("opens the board workspace from the combined notes navigator and routes F1 through settings", async () => {
  const user = userEvent.setup();
  render(<AppShell initialPapers={[]} localLibraryLoader={async () => localLibrarySnapshot} />);
  await user.click(screen.getByRole("button", { name: "跳过，进入本地阅读器" }));
  await user.click(screen.getByRole("button", { name: "笔记与白板", exact: true }));
  const notes = within(await screen.findByRole("region", { name: "笔记" }));
  await user.click(notes.getByRole("treeitem", { name: "白板", exact: true }));
  await user.click(notes.getByRole("button", { name: "打开白板工作区" }));
  expect((await screen.findByRole("region", { name: "研究白板" })).closest('[data-region="main"]')).not.toBeNull();
  await user.keyboard("{F1}");
  const settings = within(await screen.findByRole("region", { name: "应用设置" }));
  expect(settings.getByRole("region", { name: "帮助" })).toBeVisible();
  expect(settings.getByRole("button", { name: "扩展", exact: true })).toHaveClass("settings-subcategory");
  await user.click(settings.getByRole("button", { name: "设置", exact: true }));
  await user.click(settings.getByRole("button", { name: "扩展", exact: true }));
  expect(await settings.findByRole("region", { name: "扩展" })).toBeVisible();
});
