import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { ArtifactLibraryPane } from "../app/features/artifacts/ArtifactLibraryPane";
import type { ArtifactExportRecord } from "../app/features/artifacts/artifactExport.types";
import type { ArtifactTab } from "../app/features/artifacts/artifact.types";

const savedArtifacts: ArtifactTab[] = [{
  artifactId: "artifact-thin-reading",
  createdAt: "2026-08-09T01:00:00.000Z",
  papers: [{ id: "paper-attention", title: "Attention Is All You Need" }],
  title: "薄读",
  type: "thin_reading"
}, {
  artifactId: "artifact-other-map",
  createdAt: "2026-08-09T00:00:00.000Z",
  papers: [{ id: "paper-other", title: "Other Paper" }],
  title: "Other Paper Map",
  type: "mindmap"
}];

const desktopExport: ArtifactExportRecord = {
  artifactId: "artifact-thin-reading",
  exportedAt: "2026-08-09T03:00:00.000Z",
  fileName: "薄读.md",
  format: "markdown",
  id: "export-desktop",
  location: "desktop",
  path: "/home/user/Documents/薄读.md",
  status: "available",
  title: "薄读"
};

function props() {
  return {
    accountAvailable: true,
    artifactCatalog: savedArtifacts,
    artifactCatalogLoadState: { status: "ready" as const },
    exportError: undefined,
    exportRecords: [] as ArtifactExportRecord[],
    exportStatus: "ready" as const,
    onDeleteArtifact: vi.fn(async () => ({ message: "已删除", status: "success" as const })),
    onOpenArtifact: vi.fn(),
    onOpenExport: vi.fn(async () => undefined),
    onReloadArtifactCatalog: vi.fn(async () => undefined),
    onRefreshExports: vi.fn(async () => undefined),
    onRemoveExport: vi.fn(async () => undefined),
    onRenameArtifact: vi.fn(async () => ({ message: "已重命名", status: "success" as const })),
    onRevealExport: vi.fn(async () => undefined)
  };
}

describe("ArtifactLibraryPane", () => {
  test("prompts unauthenticated users to sign in without exposing saved rows", () => {
    render(<ArtifactLibraryPane {...props()} accountAvailable={false} />);

    expect(screen.getByText("登录后查看账号中保存的产物")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /打开产物/ })).not.toBeInTheDocument();
  });

  test("opens device results without a session and hides them when the catalog scope changes", async () => {
    const input = { ...props(), accountAvailable: false };
    const { rerender } = render(<ArtifactLibraryPane {...input} artifactCatalogLoadState={{ status: "ready", deviceLocal: true }} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "打开产物：Other Paper Map" }));
    expect(input.onOpenArtifact).toHaveBeenCalledWith("artifact-other-map");
    rerender(<ArtifactLibraryPane {...input} artifactCatalogLoadState={{ status: "loading" }} />);
    expect(screen.queryByRole("button", { name: /打开产物/ })).not.toBeInTheDocument();
  });

  test("shows accessible loading, error, and empty saved states", async () => {
    const { rerender } = render(
      <ArtifactLibraryPane
        {...props()}
        artifactCatalog={[]}
        artifactCatalogLoadState={{ status: "loading" }}
      />
    );
    expect(screen.getByRole("progressbar", { name: "正在加载已保存产物" })).toBeInTheDocument();

    const retry = vi.fn(async () => undefined);
    rerender(
      <ArtifactLibraryPane
        {...props()}
        artifactCatalog={[]}
        artifactCatalogLoadState={{ message: "network unavailable", status: "error" }}
        onReloadArtifactCatalog={retry}
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent("network unavailable");
    await userEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(retry).toHaveBeenCalledTimes(1);

    rerender(
      <ArtifactLibraryPane
        {...props()}
        artifactCatalog={[]}
        artifactCatalogLoadState={{ status: "ready" }}
      />
    );
    expect(screen.getByText("暂无已保存产物")).toBeInTheDocument();
  });

  test("filters saved artifacts by title, type label, and source paper", async () => {
    const user = userEvent.setup();
    render(<ArtifactLibraryPane {...props()} />);
    const search = screen.getByRole("searchbox", { name: "搜索产物" });

    await user.type(search, "Attention");
    expect(screen.getByRole("button", { name: "打开产物：薄读" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "打开产物：Other Paper Map" })).not.toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "思维导图");
    expect(screen.getByRole("button", { name: "打开产物：Other Paper Map" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "打开产物：薄读" })).not.toBeInTheDocument();
  });

  test("opens saved artifacts from the row and action menu", async () => {
    const user = userEvent.setup();
    const paneProps = props();
    render(<ArtifactLibraryPane {...paneProps} />);

    await user.click(screen.getByRole("button", { name: "打开产物：薄读" }));
    expect(paneProps.onOpenArtifact).toHaveBeenCalledWith("artifact-thin-reading");

    await user.click(screen.getByRole("button", { name: "产物操作：薄读" }));
    await user.click(screen.getByRole("menuitem", { name: "打开" }));
    expect(paneProps.onOpenArtifact).toHaveBeenCalledTimes(2);
    await waitFor(() => {
      expect(screen.queryByRole("menuitem", { name: "打开" })).not.toBeInTheDocument();
    });
  });

  test("renames a saved artifact after its action menu closes", async () => {
    const user = userEvent.setup();
    const paneProps = props();
    render(<ArtifactLibraryPane {...paneProps} />);

    await user.click(screen.getByRole("button", { name: "产物操作：薄读" }));
    await user.click(await screen.findByRole("menuitem", { name: "重命名" }));
    await waitFor(() => {
      expect(screen.queryByRole("menuitem", { name: "重命名" })).not.toBeInTheDocument();
    });
    const dialog = await screen.findByRole("dialog", { name: "重命名产物" });
    const nameInput = within(dialog).getByRole("textbox", { name: "产物名称" });
    await user.clear(nameInput);
    await user.type(nameInput, "新的薄读");
    expect(dialog).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "保存" }));
    expect(paneProps.onRenameArtifact).toHaveBeenCalledWith(
      "artifact-thin-reading",
      "新的薄读"
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "重命名产物" })).not.toBeInTheDocument();
    });
  });

  test("deletes a saved artifact after its action menu closes", async () => {
    const user = userEvent.setup();
    const paneProps = props();
    render(<ArtifactLibraryPane {...paneProps} />);

    await user.click(screen.getByRole("button", { name: "产物操作：薄读" }));
    await user.click(screen.getByRole("menuitem", { name: "删除" }));
    await waitFor(() => {
      expect(screen.queryByRole("menuitem", { name: "删除" })).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("dialog", { name: "删除产物" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "确认删除" }));
    expect(paneProps.onDeleteArtifact).toHaveBeenCalledWith("artifact-thin-reading");
  });

  test("keeps the rename dialog open when the workflow returns an error", async () => {
    const user = userEvent.setup();
    render(
      <ArtifactLibraryPane
        {...props()}
        onRenameArtifact={vi.fn(async () => ({
          message: "重命名多模态产物失败：network unavailable",
          status: "error" as const
        }))}
      />
    );

    await user.click(screen.getByRole("button", { name: "产物操作：薄读" }));
    await user.click(screen.getByRole("menuitem", { name: "重命名" }));
    await user.click(await screen.findByRole("button", { name: "保存" }));

    expect(screen.getByRole("dialog", { name: "重命名产物" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("network unavailable");
  });

  test("keeps the delete dialog open when the workflow returns an error", async () => {
    const user = userEvent.setup();
    render(
      <ArtifactLibraryPane
        {...props()}
        onDeleteArtifact={vi.fn(async () => ({
          message: "删除多模态产物失败：network unavailable",
          status: "error" as const
        }))}
      />
    );

    await user.click(screen.getByRole("button", { name: "产物操作：薄读" }));
    await user.click(screen.getByRole("menuitem", { name: "删除" }));
    await user.click(await screen.findByRole("button", { name: "确认删除" }));

    expect(screen.getByRole("dialog", { name: "删除产物" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("network unavailable");
  });

  test("refreshes export availability when entering the exported view", async () => {
    const user = userEvent.setup();
    const paneProps = props();
    render(<ArtifactLibraryPane {...paneProps} exportRecords={[desktopExport]} />);

    await user.click(screen.getByRole("tab", { name: "已导出" }));

    expect(paneProps.onRefreshExports).toHaveBeenCalledTimes(1);
  });

  test("offers open, reveal, and remove actions for available desktop exports", async () => {
    const user = userEvent.setup();
    const paneProps = props();
    render(<ArtifactLibraryPane {...paneProps} exportRecords={[desktopExport]} />);
    await user.click(screen.getByRole("tab", { name: "已导出" }));

    await user.click(screen.getByRole("button", { name: "打开文件：薄读.md" }));
    await user.click(screen.getByRole("button", { name: "在文件夹中显示：薄读.md" }));
    await user.click(screen.getByRole("button", { name: "移除导出记录：薄读.md" }));

    expect(paneProps.onOpenExport).toHaveBeenCalledWith("export-desktop");
    expect(paneProps.onRevealExport).toHaveBeenCalledWith("export-desktop");
    expect(paneProps.onRemoveExport).toHaveBeenCalledWith("export-desktop");
    expect(screen.getByText(desktopExport.fileName)).toBeInTheDocument();
    expect(screen.getByText(desktopExport.path)).toBeInTheDocument();
  });

  test("marks missing files and omits path actions for browser-managed exports", async () => {
    const user = userEvent.setup();
    const missing: ArtifactExportRecord = { ...desktopExport, id: "missing", status: "missing" };
    const browser: ArtifactExportRecord = {
      artifactId: "artifact-browser",
      exportedAt: "2026-08-09T04:00:00.000Z",
      fileName: "网页产物.html",
      format: "html",
      id: "browser",
      location: "browser",
      status: "browser_managed",
      title: "网页产物"
    };
    render(<ArtifactLibraryPane {...props()} exportRecords={[missing, browser]} />);
    await user.click(screen.getByRole("tab", { name: "已导出" }));

    expect(screen.getByText("文件不可用")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "打开文件：薄读.md" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "在文件夹中显示：薄读.md" })).toBeDisabled();
    expect(screen.getByText("由浏览器管理")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "打开文件：网页产物.html" }))
      .not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "在文件夹中显示：网页产物.html" }))
      .not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "移除导出记录：网页产物.html" }))
      .toBeInTheDocument();
  });
});

test("links multi-paper artifacts to each source without duplicating rows and opens an available paper", async () => {
  const user = userEvent.setup();
  const onOpenPaper = vi.fn();
  const comparison: ArtifactTab = { artifactId: "comparison", title: "两篇论文对比", type: "comparison_table", papers: savedArtifacts.flatMap((artifact) => artifact.papers ?? []) };
  render(<ArtifactLibraryPane {...props()} artifactCatalog={[...savedArtifacts, comparison]}
    activePaperId="paper-other" availablePaperIds={["paper-other"]} onOpenPaper={onOpenPaper} />);
  expect(screen.getAllByRole("button", { name: "打开产物：两篇论文对比" })).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: "当前论文" }));
  await user.click(screen.getByRole("button", { name: "筛选产物" }));
  expect(screen.getByRole("combobox", { name: "按来源论文筛选" })).toHaveTextContent("Other Paper");
  expect(screen.queryByRole("button", { name: "打开产物：薄读" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("combobox", { name: "按产物类型筛选" }));
  await user.click(screen.getByRole("option", { name: "文献对比" }));
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("button", { name: "打开产物：Other Paper Map" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "产物操作：两篇论文对比" }));
  expect(screen.queryByRole("menuitem", { name: "阅读来源：Attention Is All You Need" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("menuitem", { name: "阅读来源：Other Paper" }));
  expect(onOpenPaper).toHaveBeenCalledWith("paper-other");
  await user.click(screen.getByRole("button", { name: "清除筛选" }));
  expect(screen.getByRole("button", { name: "打开产物：薄读" })).toBeInTheDocument();
});

test("searches saved and exported artifacts through their source metadata and preserves orphan exports", async () => {
  const user = userEvent.setup();
  const paneProps = props();
  const enriched = { ...savedArtifacts[0], papers: [{ id: "paper-attention", title: "Attention Is All You Need", authors: ["Ashish Vaswani"], doi: "10.1000/attention" }] };
  render(<ArtifactLibraryPane {...paneProps} artifactCatalog={[enriched]} exportRecords={[desktopExport, { ...desktopExport, id: "orphan", artifactId: "removed", fileName: "独立导出.md" }]} />);
  const search = screen.getByRole("searchbox", { name: "搜索产物" });
  await user.type(search, "Vaswani");
  expect(screen.getByRole("button", { name: "打开产物：薄读" })).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "已导出" }));
  expect(screen.getByText("薄读.md")).toBeInTheDocument();
  expect(screen.queryByText("独立导出.md")).not.toBeInTheDocument();
  await user.clear(search);
  await user.type(search, "10.1000/attention");
  expect(screen.getByText("薄读.md")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "查看原产物" }));
  expect(paneProps.onOpenArtifact).toHaveBeenCalledWith("artifact-thin-reading");
  await user.click(screen.getByRole("button", { name: "清除筛选" }));
  await user.click(screen.getByRole("button", { name: "筛选产物" }));
  await user.click(screen.getByRole("combobox", { name: "按来源论文筛选" }));
  await user.click(screen.getByRole("option", { name: "未关联论文" }));
  await user.keyboard("{Escape}");
  expect(screen.getByText("独立导出.md")).toBeInTheDocument();
  expect(screen.queryByText("薄读.md")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "查看原产物" })).not.toBeInTheDocument();
});


test.each([false, true])("saved view remains available with invalid export transport data (signed in: %s)", async (accountAvailable) => {
  const user = userEvent.setup();
  render(<ArtifactLibraryPane {...props()} accountAvailable={accountAvailable} exportRecords={[null, { id: "broken" }] as never} />);
  expect(screen.getByRole("searchbox", { name: "搜索产物" })).toBeInTheDocument();
  if (!accountAvailable) expect(screen.getByText("登录后查看账号中保存的产物")).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "已导出" }));
  expect(screen.getAllByText(/不可读的导出记录/)).toHaveLength(2);
  expect(screen.getAllByRole("button", { name: /移除导出记录/ }).every((button) => button.hasAttribute("disabled"))).toBe(true);
});

test("failed refresh keeps saved rows alongside its retry message", () => {
  render(<ArtifactLibraryPane {...props()} artifactCatalogLoadState={{ status: "error", message: "offline" }} />);
  expect(screen.getByRole("button", { name: "打开产物：薄读" })).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("仍显示上次可用目录");
});

test("group collapse survives twenty saved/exported view transitions", async () => {
  const user = userEvent.setup();
  render(<ArtifactLibraryPane {...props()} />);
  const group = screen.getByRole("button", { name: /Attention Is All You Need/ });
  await user.click(group);
  for (let index = 0; index < 20; index += 1) {
    await user.click(screen.getByRole("tab", { name: "已导出" }));
    await user.click(screen.getByRole("tab", { name: "已保存" }));
  }
  expect(screen.getByRole("button", { name: /Attention Is All You Need/ })).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("button", { name: "打开产物：薄读" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /Attention Is All You Need/ }));
  expect(screen.getByRole("button", { name: "打开产物：薄读" })).toBeInTheDocument();
});


test("export history errors offer retry and keep raw record identifiers in explicit details", async () => {
  const base = props();
  render(<ArtifactLibraryPane {...base} exportStatus="error" exportError="export-record-opaque: missing storage entry" />);
  await userEvent.click(screen.getByRole("tab", { name: "已导出" }));
  expect(screen.getByRole("alert")).toHaveTextContent("导出记录暂时无法读取，请重试。");
  expect(screen.getByText("export-record-opaque: missing storage entry")).not.toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "技术详情" }));
  expect(screen.getByText("export-record-opaque: missing storage entry")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(base.onRefreshExports).toHaveBeenCalledTimes(2);
});
