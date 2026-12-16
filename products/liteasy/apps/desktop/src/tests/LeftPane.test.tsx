import { mockFocusLayout } from "./fixtures/mockFocusLayout";
import { selectPickerValue } from "./helpers/selectPickerValue";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { OrganizationSummary } from "../app/features/organization/organization.types";
import { createSeededSettingsStore } from "../app/features/settings/settingsStateHelpers";
import type { CloudLibraryTree } from "../app/features/library/cloudLibraryStorageClient";
import type { ArtifactExportRecord } from "../app/features/artifacts/artifactExport.types";
import type { RecommendationItem } from "../app/features/recommendations/recommendation.types";
import { LeftPane, type LeftPaneProps } from "../app/layout/LeftPane";

const cloudTrees = vi.hoisted(() => ({
  organization: {
    message: "",
    refresh: vi.fn(async () => undefined),
    status: "ready" as "error" | "idle" | "loading" | "ready",
    trashTree: null,
    tree: null as CloudLibraryTree | null
  },
  user: {
    message: "",
    refresh: vi.fn(async () => undefined),
    status: "ready" as "error" | "idle" | "loading" | "ready",
    trashTree: null,
    tree: null as CloudLibraryTree | null
  }
}));

vi.mock("../app/features/library/useCloudLibraryTree", () => ({
  useCloudLibraryTree: (input: { scopeType: "organization" | "user" }) =>
    cloudTrees[input.scopeType]
}));

function organizationSummary(overrides: Partial<OrganizationSummary> = {}): OrganizationSummary {
  return {
    auditEvents: [],
    memberCount: 1,
    members: [],
    myRole: "member",
    name: "研究组织",
    notifications: [],
    organizationId: "org-1",
    policy: { exportPolicy: "all_members", uploadPolicy: "all_members" },
    quota: {
      periodEndsAt: "2026-09-01T00:00:00.000Z",
      storageLimitGb: 100,
      storageUsedGb: 12
    },
    sharedLibrary: {
      documentCount: 0,
      documents: [],
      name: "组织文献库",
      status: "available"
    },
    taskSummary: { failed: 0, running: 0 },
    ...overrides
  };
}

function createProps(overrides: Partial<LeftPaneProps> = {}): LeftPaneProps {
  return {
    accountScopeId: "user-1",
    accountSession: {
      email: "researcher@liteasy.dev",
      expiresAt: "2026-09-01T00:00:00.000Z",
      membershipTier: "pro",
      name: "Researcher",
      sessionId: "session-1",
      userId: "user-1"
    },
    academicProfile: {
      age: "未设置",
      disciplines: [],
      gender: "未设置",
      preferredLanguages: "",
      researchDatasets: "",
      researchMethods: "",
      researchTopics: "",
      stage: "未设置"
    },
    agentMemories: [],
    agentRecentState: "",
    artifactCatalog: [],
    artifactCatalogLoadState: { status: "ready" },
    cloudEndpoint: "http://127.0.0.1:8787",
    documentMetadataSyncMessage: "等待同步。",
    documentMetadataSyncResult: null,
    documentMetadataSyncStatus: "unauthenticated",
    exportRecords: [],
    exportStatus: "ready",
    governanceMessage: "等待组织空间。",
    governanceStatus: "waiting",
    governanceSummary: null,
    importJobs: {},
    leftRailView: "settings",
    list: null,
    listMessage: "",
    listStatus: "idle",
    localLibrarySnapshot: {
      entries: [],
      folders: [],
      libraryId: "library-1",
      revision: 1,
      rootPath: "/home/test/LiteasyLibrary",
      trashEntries: []
    },
    onClearProfile: vi.fn(),
    onClearRecommendations: vi.fn(),
    onDeleteArtifact: vi.fn(async () => ({ message: "已删除", status: "success" as const })),
    onDismissRecommendation: vi.fn(),
    onLoginRequired: vi.fn(),
    onLogout: vi.fn(),
    onOpenAcademicArchive: vi.fn(),
    onOpenArtifact: vi.fn(),
    onOpenExport: vi.fn(async () => undefined),
    onOpenOrganizationDialog: vi.fn(),
    onReturnToLocalWorkspace: vi.fn(),
    onReloadArtifactCatalog: vi.fn(async () => undefined),
    onRemoveExport: vi.fn(async () => undefined),
    onRenameArtifact: vi.fn(async () => ({ message: "已重命名", status: "success" as const })),
    onRefreshExports: vi.fn(async () => undefined),
    onRevealExport: vi.fn(async () => undefined),
    onToggleLock: vi.fn(),
    onToggleProfileSampling: vi.fn(),
    onToggleSelection: vi.fn(),
    onUpdateAcademicProfile: vi.fn(),
    onUpdateAgentMemories: vi.fn(),
    onUpdateAgentRecentState: vi.fn(),
    organizationSummary: null,
    organizationSummaryMessage: "",
    organizationSummaryStatus: "idle",
    papers: [],
    profileReadPaperCount: 0,
    profileSamplingEnabled: false,
    profileTags: [],
    readNotificationIds: [],
    recommendationItems: [],
    recommendationMessage: "暂无关联推荐",
    recommendationPending: false,
    recommendationStatus: "idle",
    selectedPaperIds: [],
    selectionLocked: false,
    settings: createSeededSettingsStore().getState(),
    summary: null,
    workspaceLabel: "本地文献库",
    workspaceSourceType: "local_library",
    ...overrides
  };
}

beforeEach(() => {
  window.localStorage.clear();
  cloudTrees.user.message = "";
  cloudTrees.user.status = "ready";
  cloudTrees.user.tree = null;
  cloudTrees.organization.message = "";
  cloudTrees.organization.status = "ready";
  cloudTrees.organization.tree = null;
  cloudTrees.user.refresh.mockClear();
  cloudTrees.organization.refresh.mockClear();
});

let restoreFocusLayout: () => void;
beforeEach(() => { restoreFocusLayout = mockFocusLayout(); });
afterEach(() => {
  restoreFocusLayout();
  vi.unstubAllEnvs();
});

describe("LeftPane", () => {
  test("keeps cached recommendations visible while refreshing and forwards manual refresh", async () => {
    const user = userEvent.setup();
    const onRefreshRecommendations = vi.fn();
    const props = createProps({
      leftRailView: "library",
      recommendationPending: true,
      recommendationMessage: "正在阅读候选摘要：2 / 5",
      onRefreshRecommendations,
      recommendationItems: [{
        id: "cached-paper", title: "Cached attention paper", discoveredAt: "2026-09-21T00:00:00Z",
        relatedDocumentTitle: "Attention methods", relevanceBand: "high", relevanceScore: 0.8,
        reason: "与当前文献主题相关。", source: "Crossref", sourceKind: "cache"
      }]
    });
    const { rerender } = render(<LeftPane {...props} />);
    const panel = within(screen.getByRole("region", { name: "关联推荐" }));
    expect(panel.getByRole("button", { name: "查看推荐 Cached attention paper" })).toBeInTheDocument();
    expect(panel.getByRole("status")).toHaveTextContent("正在阅读候选摘要：2 / 5");
    expect(panel.getByRole("button", { name: "检查新论文" })).toBeDisabled();

    rerender(<LeftPane {...props} recommendationPending={false} recommendationMessage="" />);
    expect(panel.queryByRole("status")).not.toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "检查新论文" }));
    expect(onRefreshRecommendations).toHaveBeenCalledOnce();

    rerender(<LeftPane {...props} accountSession={null} recommendationPending={false} />);
    expect(panel.queryByRole("button", { name: "检查新论文" })).not.toBeInTheDocument();
    expect(panel.queryByText("Cached attention paper")).not.toBeInTheDocument();
  });

  test("announces first recommendation loading without an empty-result message", async () => {
    await act(async () => {
      render(<LeftPane {...createProps({ leftRailView: "library", recommendationPending: true, recommendationMessage: "" })} />);
    });
    const panel = within(screen.getByRole("region", { name: "关联推荐" }));
    expect(panel.getByRole("status")).toHaveTextContent("正在获取推荐…");
    expect(panel.queryByText("暂无关联推荐")).not.toBeInTheDocument();
  });

  test.each([
    { publishedAt: "2024-02-29T00:00:00Z", publishedYear: 2024, citationCount: 0, dateLabel: "2024-02" },
    { publishedAt: "2024-02-30", publishedYear: 2024, citationCount: -1, dateLabel: "2024" },
    { publishedAt: "invalid-date", publishedYear: Number.NaN, citationCount: Number.NaN, dateLabel: "日期未知" }
  ])("uses compact publication dates safely: $publishedAt", async ({ dateLabel, ...metadata }) => {
    const paper: RecommendationItem = {
      id: "dated-paper", title: "Publication date paper", discoveredAt: "2026-09-21T00:00:00Z",
      relatedDocumentTitle: "Attention methods", relevanceBand: "high", relevanceScore: 0.8,
      reason: "与当前文献主题相关。", source: "Crossref", sourceKind: "live", ...metadata
    };
    await act(async () => {
      render(<LeftPane {...createProps({ leftRailView: "library", recommendationItems: [paper] })} />);
    });
    const panel = within(screen.getByRole("region", { name: "关联推荐" }));
    const row = within(panel.getByRole("button", { name: `查看推荐 ${paper.title}` }));
    expect(row.getByText(dateLabel)).toBeInTheDocument();
    expect(panel.queryByText(/^引用 /)).not.toBeInTheDocument();
    await userEvent.click(panel.getByText("推荐详情"));
    expect(panel.getByText(paper.reason)).toBeInTheDocument();
    expect(panel.queryByText(/2026-09-21|2024-02-29|2024-02-30|invalid-date|NaN/)).not.toBeInTheDocument();
  });

  test("keeps recommendation rows compact and forwards inspection and detail opening with full metadata", async () => {
    const user = userEvent.setup();
    const onRecommendationStyleChange = vi.fn();
    const onInspectRecommendation = vi.fn();
    const onOpenRecommendation = vi.fn();
    const recommendation: RecommendationItem = {
      id: "classic-paper",
      title: "Foundations of attention",
      publishedYear: 2017,
      citationCount: 1200,
      discoveredAt: "2026-09-21T00:00:00.000Z",
      relatedDocumentTitle: "Attention methods",
      relevanceBand: "high",
      relevanceScore: 0.8,
      reason: "主题相关，并有长期引用积累。",
      source: "Crossref",
      sourceKind: "live",
      sourceUrl: "https://doi.org/10.1234/example"
    };
    render(<LeftPane {...createProps({
      leftRailView: "library",
      onRecommendationStyleChange,
      onInspectRecommendation,
      onOpenRecommendation,
      recommendationStyle: "balanced",
      recommendationStatus: "ready",
      recommendationItems: [recommendation]
    })} />);
    const panel = within(screen.getByRole("region", { name: "关联推荐" }));
    await user.click(panel.getByRole("button", { name: "推荐筛选" }));
    await selectPickerValue(screen.getByRole("combobox", { name: "推荐风格" }), "classic");
    await user.keyboard("{Escape}");
    expect(onRecommendationStyleChange).toHaveBeenCalledWith("classic");
    const row = panel.getByRole("button", { name: `查看推荐 ${recommendation.title}` });
    expect(within(row).getByText("2017")).toBeInTheDocument();
    expect(panel.queryByText("引用 1,200")).not.toBeInTheDocument();
    expect(panel.getByText(recommendation.reason)).toBeInTheDocument();
    expect(panel.queryByRole("link", { name: "Crossref" })).not.toBeInTheDocument();
    await user.click(row);
    expect(onInspectRecommendation).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...recommendation, fullText: { status: "unknown" } }));
    expect(onOpenRecommendation).not.toHaveBeenCalled();
    await user.dblClick(row);
    expect(onOpenRecommendation).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...recommendation, fullText: { status: "unknown" } }));
  });

  test("uses task-specific pane headers", () => {
    const { rerender } = render(<LeftPane {...createProps({ leftRailView: "library" })} />);
    expect(screen.getByText("文献库", { selector: ".pane-header" })).toBeInTheDocument();
    rerender(<LeftPane {...createProps({ leftRailView: "organization" })} />);
    expect(screen.getByText("组织", { selector: ".pane-header" })).toBeInTheDocument();
    rerender(<LeftPane {...createProps({ leftRailView: "profile" })} />);
    expect(screen.getByText("个人中心", { selector: ".pane-header" })).toBeInTheDocument();
    rerender(<LeftPane {...createProps({ leftRailView: "settings" })} />);
    expect(screen.getByRole("heading", { name: "设置与帮助", level: 1 })).toBeInTheDocument();
    rerender(<LeftPane {...createProps({ leftRailView: "artifact-library" })} />);
    expect(screen.getByText("产物库", { selector: ".pane-header" })).toBeInTheDocument();
  });

  test("composes saved and exported artifact models and forwards actions", async () => {
    const user = userEvent.setup();
    const onOpenArtifact = vi.fn();
    const onOpenPaper = vi.fn();
    const onOpenExport = vi.fn(async () => undefined);
    const exportRecord: ArtifactExportRecord = {
      artifactId: "artifact-saved",
      exportedAt: "2026-08-09T03:00:00.000Z",
      fileName: "Saved artifact.md",
      format: "markdown",
      id: "export-1",
      location: "desktop",
      path: "/tmp/Saved artifact.md",
      status: "available",
      title: "Saved artifact"
    };
    render(<LeftPane {...createProps({
      artifactCatalog: [{
        artifactId: "artifact-saved",
        papers: [{ id: "paper-1", title: "Attention Is All You Need" }],
        title: "Saved artifact",
        type: "mindmap"
      }],
      exportRecords: [exportRecord],
      leftRailView: "artifact-library",
      activePaperId: "paper-1",
      papers: [{ id: "paper-1", title: "Attention Is All You Need" }],
      onOpenPaper,
      onOpenArtifact,
      onOpenExport
    })} />);

    expect(screen.getByRole("region", { name: "产物库" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "打开产物：Saved artifact" }));
    expect(onOpenArtifact).toHaveBeenCalledWith("artifact-saved");

    await user.click(screen.getByRole("button", { name: "当前论文" }));
    await user.click(screen.getByRole("button", { name: "筛选产物" }));
    expect(screen.getByRole("combobox", { name: "按来源论文筛选" })).toHaveTextContent("Attention Is All You Need");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "产物操作：Saved artifact" }));
    await user.click(screen.getByRole("menuitem", { name: "阅读来源：Attention Is All You Need" }));
    expect(onOpenPaper).toHaveBeenCalledWith("paper-1");
    await user.click(screen.getByRole("tab", { name: "已导出" }));
    await user.click(screen.getByRole("button", { name: "打开文件：Saved artifact.md" }));
    expect(onOpenExport).toHaveBeenCalledWith("export-1");
  });

  test("renders four independent resource regions in the designed order", async () => {
    const user = userEvent.setup();
    render(<LeftPane {...createProps({ leftRailView: "library" })} />);
    const regions = screen.getAllByRole("region");
    expect(regions.map((region) => region.getAttribute("aria-label"))).toEqual([
      "本地文献库",
      "收藏",
      "关联推荐",
      "组织文献库"
    ]);

    await user.click(screen.getByRole("button", { name: "收起本地文献库" }));
    expect(screen.getByRole("button", { name: "展开本地文献库" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    expect(screen.getByRole("button", { name: "收起收藏" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
  });

  test("does not expose a standalone selected-paper import action", () => {
    render(<LeftPane {...createProps({ leftRailView: "library" })} />);

    expect(screen.queryByRole("button", { name: "导入选中文献" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "锁定选中文献集" })).not.toBeInTheDocument();
  });

  test("renders the real local folder hierarchy, PDFs, and metadata-only entries", async () => {
    const user = userEvent.setup();
    render(<LeftPane {...createProps({
      leftRailView: "library",
      localLibrarySnapshot: {
        entries: [
          {
            contentHash: "a".repeat(64),
            id: "paper-1",
            path: "/library/课程/Paper.pdf",
            relativePath: "课程/Paper.pdf",
            title: "Paper"
          },
          {
            contentHash: null,
            id: "metadata-1",
            path: null,
            relativePath: null,
            title: "Metadata Paper"
          }
        ],
        folders: [{ name: "课程", parentPath: null, path: "/library/课程" }],
        libraryId: "library-1",
        revision: 2,
        rootPath: "/library",
        trashEntries: []
      }
    })} />);

    expect(screen.getByRole("button", { name: "展开课程" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "展开课程" }));
    expect(screen.getByRole("button", { name: "Paper" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "展开仅元数据" }));
    fireEvent.contextMenu(screen.getByRole("button", { name: "Metadata Paper" }));
    expect(await screen.findByRole("menuitem", { name: "打开" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    expect(screen.getByText("仅元数据", { selector: ".library-entry-status" })).toBeInTheDocument();
  });

  test("opens document actions on right click without a persistent trash button", async () => {
    const onOpenPaper = vi.fn();
    render(<LeftPane {...createProps({
      leftRailView: "library",
      localLibrarySnapshot: {
        entries: [{
          contentHash: "c".repeat(64),
          id: "paper-menu",
          path: "/library/Paper.pdf",
          relativePath: "Paper.pdf",
          title: "Paper menu"
        }],
        folders: [],
        libraryId: "library-1",
        revision: 2,
        rootPath: "/library",
        trashEntries: []
      },
      onOpenPaper
    })} />);

    expect(screen.queryByRole("button", { name: "删除 Paper menu" })).not.toBeInTheDocument();
    fireEvent.contextMenu(screen.getByRole("button", { name: "Paper menu" }));
    expect(await screen.findByRole("menuitem", { name: "移到回收站" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "打开" })).toBeInTheDocument();
    expect(onOpenPaper).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("menuitem", { name: "打开" }));
    expect(onOpenPaper).toHaveBeenCalledWith("paper-menu");
  });

  test("imports PDFs into the local folder selected before opening the picker", async () => {
    const onAddDroppedPdfFiles = vi.fn(async () => {});
    const onRefreshLocalLibrary = vi.fn(async () => {});
    const { container } = render(<LeftPane {...createProps({
      leftRailView: "library",
      localLibrarySnapshot: {
        entries: [],
        folders: [{ name: "课程", parentPath: null, path: "/library/课程" }],
        libraryId: "library-1",
        revision: 2,
        rootPath: "/library",
        trashEntries: []
      },
      onAddDroppedPdfFiles,
      onRefreshLocalLibrary
    })} />);

    const folderButton = screen.getByRole("button", { name: "课程" });
    await userEvent.click(folderButton);
    expect(folderButton).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "导入 PDF" }));

    const input = container.querySelector<HTMLInputElement>(
      'section[aria-label="本地文献库"] input[type="file"][multiple]:not([webkitdirectory])'
    );
    expect(input).not.toBeNull();
    const file = new File(["%PDF-1.7\nbody"], "paper.pdf", { type: "application/pdf" });
    fireEvent.change(input!, { target: { files: [file] } });

    await waitFor(() => {
      expect(onAddDroppedPdfFiles).toHaveBeenCalledWith([file], "/library/课程");
    });
  });

  test("imports PDFs into the local library root when no folder is selected", async () => {
    const onAddDroppedPdfFiles = vi.fn(async () => {});
    const { container } = render(<LeftPane {...createProps({
      leftRailView: "library",
      onAddDroppedPdfFiles,
      onRefreshLocalLibrary: vi.fn(async () => {})
    })} />);

    await userEvent.click(screen.getByRole("button", { name: "导入 PDF" }));
    const input = container.querySelector<HTMLInputElement>(
      'section[aria-label="本地文献库"] input[type="file"][multiple]:not([webkitdirectory])'
    );
    const file = new File(["%PDF-1.7\nbody"], "root-paper.pdf", { type: "application/pdf" });
    fireEvent.change(input!, { target: { files: [file] } });

    await waitFor(() => {
      expect(onAddDroppedPdfFiles).toHaveBeenCalledWith([file], "/home/test/LiteasyLibrary");
    });
  });

  test("does not inject fixture nodes into an empty local library", () => {
    render(<LeftPane {...createProps({ leftRailView: "library" })} />);
    expect(screen.getByText("本地文献库为空")).toBeInTheDocument();
    expect(screen.queryByText("My Library")).not.toBeInTheDocument();
    expect(screen.queryByText("Courses")).not.toBeInTheDocument();
    expect(screen.queryByText("Vector Search")).not.toBeInTheDocument();
  });

  test("lets the user choose among legacy libraries from the library error state", async () => {
    const onSelectLegacyLibraryRoot = vi.fn(async () => {});
    render(<LeftPane {...createProps({
      leftRailView: "library",
      loadLegacyLibraryRoots: async () => ["/library/account-a", "/library/account-b"],
      localLibraryError: "检测到多个旧账号本地库，请先选择一个当前库：internal paths",
      localLibrarySnapshot: null,
      onSelectLegacyLibraryRoot
    })} />);

    const candidates = await screen.findByLabelText("检测到的旧文献库");
    expect(candidates).toHaveTextContent("/library/account-a");
    expect(candidates).toHaveTextContent("/library/account-b");
    expect(screen.queryByText(/internal paths/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "本地文献库更多操作" }));
    expect(screen.getByRole("menuitem", { name: "新建本地目录" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "导入 PDF" })).toBeDisabled();

    await userEvent.click(screen.getAllByRole("button", { name: "设为当前库" })[0]);
    expect(onSelectLegacyLibraryRoot).toHaveBeenCalledWith("/library/account-a");
  });

  test("opens a local PDF without changing a locked selection", async () => {
    const user = userEvent.setup();
    const onOpenPaper = vi.fn();
    const onToggleSelection = vi.fn();
    render(<LeftPane {...createProps({
      leftRailView: "library",
      localLibrarySnapshot: {
        entries: [{
          contentHash: "b".repeat(64),
          id: "paper-1",
          path: "/library/Paper.pdf",
          relativePath: "Paper.pdf",
          title: "Paper"
        }],
        folders: [],
        libraryId: "library-1",
        revision: 2,
        rootPath: "/library",
        trashEntries: []
      },
      onOpenPaper,
      onToggleSelection,
      selectedPaperIds: ["paper-1"],
      selectionLocked: true
    })} />);

    expect(screen.getByRole("checkbox", { name: "选择 Paper" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Paper" }));
    expect(onOpenPaper).not.toHaveBeenCalled();
    await user.dblClick(screen.getByRole("button", { name: "Paper" }));
    expect(onOpenPaper).toHaveBeenCalledWith("paper-1");
    expect(onToggleSelection).not.toHaveBeenCalled();
  });

  test("shows local trash size and expiry without exposing internal paths", async () => {
    const user = userEvent.setup();
    const purgeAfter = Math.floor(new Date("2026-09-05T00:00:00.000Z").getTime() / 1000);
    render(<LeftPane {...createProps({
      leftRailView: "library",
      localLibrarySnapshot: {
        entries: [],
        folders: [],
        libraryId: "library-1",
        revision: 3,
        rootPath: "/library",
        trashEntries: [{
          byteLength: 2048,
          name: "Removed.pdf",
          nodeType: "document",
          originalRelativePath: "Removed.pdf",
          purgeAfter,
          trashId: "trash-1",
          trashedAt: purgeAfter - 100
        }]
      }
    })} />);

    await user.click(screen.getByRole("button", { name: "回收站" }));
    expect(screen.getByText(/2\.0 KB/)).toBeInTheDocument();
    expect(screen.getByText(/到期/)).toBeInTheDocument();
    expect(screen.queryByText("/library/.liteasy/trash")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "恢复 Removed.pdf" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "永久删除 Removed.pdf" })).toBeInTheDocument();
  });

  test("keeps the local region usable while cloud regions require login", async () => {
    const user = userEvent.setup();
    const onLoginRequired = vi.fn();
    render(<LeftPane {...createProps({
      accountSession: null,
      leftRailView: "library",
      onLoginRequired
    })} />);

    expect(screen.getByText("本地文献库为空")).toBeInTheDocument();
    const collection = screen.getByRole("region", { name: "收藏" });
    const recommendation = screen.getByRole("region", { name: "关联推荐" });
    const organization = screen.getByRole("region", { name: "组织文献库" });
    expect(within(collection).getByText("将文件拖到这里，保存到本地收藏。")).toBeInTheDocument();
    expect(within(collection).queryByRole("button", { name: "登录" })).not.toBeInTheDocument();
    expect(within(recommendation).getByRole("button", { name: "登录" })).toBeInTheDocument();
    expect(within(organization).getByRole("button", { name: "登录" })).toBeInTheDocument();
    await user.click(within(organization).getByRole("button", { name: "登录" }));
    expect(onLoginRequired).toHaveBeenCalledOnce();
  });

  test("shows cloud loading and retry states from the real tree boundary", async () => {
    vi.stubEnv("VITE_LITEASY_PERSONAL_CLOUD_COLLECTION", "1");
    const user = userEvent.setup();
    cloudTrees.user.status = "error";
    cloudTrees.user.message = "收藏加载失败";
    render(<LeftPane {...createProps({ leftRailView: "library" })} />);
    const collection = screen.getByRole("region", { name: "收藏" });
    expect(within(collection).getByRole("alert")).toHaveTextContent("收藏加载失败");
    await user.click(within(collection).getByRole("button", { name: "重试" }));
    expect(cloudTrees.user.refresh).toHaveBeenCalledOnce();
  });

  test.each(["local", "cloud"] as const)("routes recommendation bookmarks into the %s collection", async (mode) => {
    if (mode === "cloud") vi.stubEnv("VITE_LITEASY_PERSONAL_CLOUD_COLLECTION", "1");
    const user = userEvent.setup();
    const onResourceTransfer = vi.fn(async () => undefined);
    cloudTrees.user.tree = {
      entries: [],
      folders: [],
      revision: 3,
          scopeId: "user-1",
      scopeType: "user"
    };
    const recommendation = {
      discoveredAt: "2026-08-07T00:00:00.000Z",
      id: "recommendation-1",
      reason: "Related work",
      relatedDocumentTitle: "Target paper",
      relevanceBand: "high" as const,
      relevanceScore: 0.9,
      source: "Crossref",
      sourceKind: "live" as const,
      sourceUrl: "https://doi.org/10.1000/test",
      title: "Recommended paper"
    };
    const props = createProps({
      leftRailView: "library",
      onResourceTransfer,
      recommendationItems: [recommendation]
    });
    const localCollectionPath = "/home/test/LiteasyLibrary/收藏";
    props.localLibrarySnapshot?.folders.push({ name: "收藏", path: localCollectionPath, parentPath: null });
    render(<LeftPane {...props} />);

    await user.click(screen.getByRole("button", { name: "推荐操作 Recommended paper" }));
    await user.click(screen.getByRole("menuitem", { name: "收藏论文" }));
    expect(onResourceTransfer).not.toHaveBeenCalled();
    const preview = await screen.findByRole("dialog", { name: "确认资料转移" });
    expect(preview).toHaveTextContent("Recommended paper");
    await user.click(within(preview).getByRole("button", { name: "确认复制" }));

    expect(onResourceTransfer).toHaveBeenCalledWith(
      { area: "recommendation", recommendation: expect.objectContaining({ ...recommendation, fullText: { status: "unknown" } }) },
      mode === "cloud"
        ? { area: "collection", expectedRevision: 3, folderId: undefined, scope: { scopeId: "user-1", scopeType: "user" } }
        : { area: "local", localFolderPath: localCollectionPath }
    );
  });

  test("keeps the complete folder subtree in drag data while search filters descendants", async () => {
    vi.stubEnv("VITE_LITEASY_PERSONAL_CLOUD_COLLECTION", "1");
    const user = userEvent.setup();
    cloudTrees.user.tree = {
      entries: [
        {
          createdAt: "2026-08-11T00:00:00.000Z",
          documentId: "matching-document",
          entryKind: "metadata_only",
          folderId: "reading-folder",
          scopeId: "user:user-1",
          scopeType: "user",
          status: "active",
          title: "Matching paper",
          updatedAt: "2026-08-11T00:00:00.000Z"
        },
        {
          createdAt: "2026-08-11T00:00:00.000Z",
          documentId: "nonmatching-document",
          entryKind: "metadata_only",
          folderId: "reading-folder",
          scopeId: "user:user-1",
          scopeType: "user",
          status: "active",
          title: "Hidden paper",
          updatedAt: "2026-08-11T00:00:00.000Z"
        }
      ],
      folders: [{
        createdAt: "2026-08-11T00:00:00.000Z",
        folderId: "reading-folder",
        name: "Reading",
        status: "active",
        updatedAt: "2026-08-11T00:00:00.000Z"
      }],
      revision: 3,
      scopeId: "user:user-1",
      scopeType: "user"
    };
    render(<LeftPane {...createProps({ leftRailView: "library" })} />);

    await user.type(screen.getByRole("textbox", { name: "搜索文献资源" }), "Matching");
    expect(screen.getByRole("button", { name: "Matching paper" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Hidden paper" })).not.toBeInTheDocument();

    const setData = vi.fn();
    const folderRow = screen
      .getByRole("button", { name: "Reading" })
      .closest(".library-folder-row");
    expect(folderRow).not.toBeNull();
    fireEvent.dragStart(folderRow!, {
      dataTransfer: { effectAllowed: "", setData }
    });

    const transferCall = setData.mock.calls.find(([type]) =>
      type === "application/x-liteasy-library-resource-v2"
    );
    expect(transferCall).toBeDefined();
    const payload = JSON.parse(transferCall![1]);
    expect(payload.tree.entries.map((entry: { entry: { documentId: string } }) =>
      entry.entry.documentId
    ).sort()).toEqual(["matching-document", "nonmatching-document"]);
  });

  test("forwards explicit negative feedback from a live recommendation", async () => {
    const user = userEvent.setup();
    const onDismissRecommendation = vi.fn();
    const recommendation = {
      discoveredAt: "2026-08-06T00:00:00.000Z",
      id: "recommendation-1",
      reason: "主题相关",
      relatedDocumentTitle: "Source",
      relevanceBand: "high" as const,
      relevanceScore: 0.9,
      source: "OpenAlex",
      sourceKind: "live" as const,
      sourceUrl: "https://openalex.org/W1",
      title: "Candidate Paper"
    };
    render(<LeftPane {...createProps({
      leftRailView: "library",
      onDismissRecommendation,
      recommendationItems: [recommendation],
      recommendationStatus: "ready"
    })} />);

    await user.click(screen.getByRole("button", { name: "推荐操作 Candidate Paper" }));
    await user.click(screen.getByRole("menuitem", { name: "不感兴趣" }));
    expect(onDismissRecommendation).toHaveBeenCalledWith(expect.objectContaining({ ...recommendation, fullText: { status: "unknown" } }));
  });

  test("disables organization writes when policy state is unavailable", async () => {
    render(<LeftPane {...createProps({
      leftRailView: "library",
      organizationId: "org-1",
      organizationSummary: organizationSummary({ policy: undefined })
    })} />);
    await userEvent.click(screen.getByRole("button", { name: /组织文献库.*更多操作/ }));
    expect(screen.getByRole("menuitem", { name: "新建组织目录" })).toHaveAttribute("aria-disabled", "true");
  });

  test("renders the settings storage boundary", () => {
    render(<LeftPane {...createProps({
      leftRailView: "settings",
      libraryRootPath: "/library"
    })} />);
    expect(screen.getByLabelText("应用设置")).toBeInTheDocument();
    expect(screen.getByLabelText("文献元数据同步")).toBeInTheDocument();
  });

  test("keeps the local personal center editable while logged out", () => {
    render(<LeftPane {...createProps({ accountSession: null, leftRailView: "profile" })} />);
    expect(screen.getByLabelText("个人中心")).toBeInTheDocument();
    expect(screen.getByText("未登录 · 本机档案可用")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "登录", exact: true })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存学术档案" })).toBeEnabled();
  });

  test("forwards logout from the authenticated personal center", async () => {
    const user = userEvent.setup();
    const onLogout = vi.fn();
    render(<LeftPane {...createProps({ leftRailView: "profile", onLogout })} />);
    await user.click(screen.getByRole("button", { name: "退出登录" }));
    expect(onLogout).toHaveBeenCalledOnce();
  });

  test("keeps organization management in its dedicated pane", () => {
    render(<LeftPane {...createProps({
      leftRailView: "organization",
      organizationSummary: organizationSummary(),
      summary: organizationSummary()
    })} />);
    expect(screen.getByLabelText("左边栏组织")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "返回文献库" })).not.toBeInTheDocument();
  });
});
