import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RecommendationDiscoveryPage } from "../app/features/recommendations/RecommendationDiscoveryPage";
import type { RecommendationItem } from "../app/features/recommendations/recommendation.types";

vi.mock("../app/features/recommendations/RecommendationList", () => ({
  RecommendationList: ({ items, onInspect }: { items: RecommendationItem[]; onInspect: (item: RecommendationItem) => void }) => <ul aria-label="测试结果">{items.map(item => <li key={item.id}><button onClick={() => onInspect(item)}>{item.title}</button></li>)}</ul>,
}));

const item = (id: string, relation: RecommendationItem["relation"], topic: string): RecommendationItem => ({
  id, title: `Paper ${id}`, authors: ["Researcher"], publishedYear: 2025, source: "Crossref", sourceKind: "live", sourceUrl: "https://doi.org/10.1/test",
  discoveredAt: "2026-01-01", relatedDocumentTitle: topic, relatedDocumentTitles: [topic], relation,
  relevanceBand: "high", relevanceScore: .8, reason: `Related to ${topic}`, abstract: `Abstract ${id}`,
});

describe("RecommendationDiscoveryPage", () => {
  it("filters by relation and topic locally and shows the selected paper in the preview", async () => {
    const user = userEvent.setup();
    render(<RecommendationDiscoveryPage mode="paper" onModeChange={vi.fn()} modeAvailable={{ daily: true, paper: true, selection: true }}
      items={[item("topic", "topic_search", "Neural translation"), item("citation", "cited_by_target", "Machine translation")]} message="就绪" pending={false}
      style="balanced" onStyleChange={vi.fn()} onRefresh={vi.fn()} onExploreSelection={vi.fn()} onDaily={vi.fn()} onInspect={vi.fn()} onOpen={vi.fn()} onSave={vi.fn()} onDismiss={vi.fn()} onFeedback={vi.fn()} onCurate={vi.fn().mockResolvedValue(undefined)} onRestore={vi.fn().mockResolvedValue(undefined)} onApplyPreferences={vi.fn().mockResolvedValue(undefined)} onAdoptBrief={vi.fn().mockResolvedValue(undefined)} pendingIds={[]} canSave />);
    expect(screen.getAllByRole("option", { name: /Machine translation|Neural translation/ })).toHaveLength(2);
    await user.selectOptions(screen.getByRole("combobox", { name: "关联类型筛选" }), "cited_by_target");
    expect(screen.getByRole("button", { name: "Paper citation" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Paper topic" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Paper citation" }));
    expect(screen.getByRole("complementary", { name: "论文预览" })).toHaveTextContent("当前论文引用了这篇论文");
    expect(screen.getByRole("complementary", { name: "论文预览" })).toHaveTextContent("Abstract citation");
  });

  it("uses controlled selection for the preview and keeps citation direction with all related papers", async () => {
    const cite = { ...item("cite", "cites_target", "First seed"), relatedDocumentTitles: ["First seed", "Second seed"] };
    render(<RecommendationDiscoveryPage mode="paper" onModeChange={vi.fn()} modeAvailable={{ daily: false, paper: true, selection: false }}
      items={[cite, item("other", "topic_search", "Second seed")]} message="就绪" pending={false}
      style="balanced" onStyleChange={vi.fn()} onRefresh={vi.fn()} onExploreSelection={vi.fn()} onDaily={vi.fn()} onInspect={vi.fn()} onOpen={vi.fn()} onSave={vi.fn()} onDismiss={vi.fn()} onFeedback={vi.fn()} onCurate={vi.fn().mockResolvedValue(undefined)} onRestore={vi.fn().mockResolvedValue(undefined)} onApplyPreferences={vi.fn().mockResolvedValue(undefined)} onAdoptBrief={vi.fn().mockResolvedValue(undefined)} selectedId="cite" pendingIds={[]} canSave />);
    expect(screen.getByRole("complementary", { name: "论文预览" })).toHaveTextContent("这篇论文引用了当前论文");
    expect(screen.getByRole("complementary", { name: "论文预览" })).toHaveTextContent("First seed、Second seed");
    await userEvent.setup().click(screen.getByRole("button", { name: "更多操作" }));
    expect(screen.getByRole("menuitem", { name: "按选集探索" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menuitem", { name: "返回日常发现" })).toHaveAttribute("aria-disabled", "true");
  });

  it("shows an explicit empty state when filters hide existing candidates", async () => {
    const user = userEvent.setup();
    render(<RecommendationDiscoveryPage mode="paper" onModeChange={vi.fn()} modeAvailable={{ daily: true, paper: true, selection: true }}
      items={[{ ...item("one", "topic_search", "Related paper"), relatedDocumentTitles: ["Seed name"], keywords: ["Database"] }]} message="就绪" pending={false}
      style="balanced" onStyleChange={vi.fn()} onRefresh={vi.fn()} onExploreSelection={vi.fn()} onDaily={vi.fn()} onInspect={vi.fn()} onOpen={vi.fn()} onSave={vi.fn()} onDismiss={vi.fn()} onFeedback={vi.fn()} onCurate={vi.fn().mockResolvedValue(undefined)} onRestore={vi.fn().mockResolvedValue(undefined)} onApplyPreferences={vi.fn().mockResolvedValue(undefined)} onAdoptBrief={vi.fn().mockResolvedValue(undefined)} pendingIds={[]} canSave />);
    await user.selectOptions(screen.getByRole("combobox", { name: "推荐主题筛选" }), "Database");
    expect(screen.getByText("1 / 1 篇")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Paper one" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "推荐主题筛选" })).not.toHaveDisplayValue("Seed name");
    await user.selectOptions(screen.getByRole("combobox", { name: "关联类型筛选" }), "cited_by_target");
    expect(screen.getByText("没有符合条件的论文。")).toBeInTheDocument();
  });

  it("defaults to unread papers and includes read papers after the read filter changes", async () => {
    const user = userEvent.setup();
    const read = { ...item("read", "topic_search", "Seed"), feedbackState: [{ action: "read", paperId: "read", at: 1767312000000, eventId: "event-read", dimension: "read" }] } as RecommendationItem;
    render(<RecommendationDiscoveryPage mode="paper" onModeChange={vi.fn()} modeAvailable={{ daily: true, paper: true, selection: true }}
      items={[read, item("unread", "topic_search", "Seed")]} message="就绪" pending={false}
      style="balanced" onStyleChange={vi.fn()} onRefresh={vi.fn()} onExploreSelection={vi.fn()} onDaily={vi.fn()} onInspect={vi.fn()} onOpen={vi.fn()} onSave={vi.fn()} onDismiss={vi.fn()} onFeedback={vi.fn()} onCurate={vi.fn().mockResolvedValue(undefined)} onRestore={vi.fn().mockResolvedValue(undefined)} onApplyPreferences={vi.fn().mockResolvedValue(undefined)} onAdoptBrief={vi.fn().mockResolvedValue(undefined)} pendingIds={[]} canSave />);
    expect(screen.queryByRole("button", { name: "Paper read" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Paper unread" })).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "推荐阅读状态筛选" }), "yes");
    expect(screen.getByRole("button", { name: "Paper read" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Paper unread" })).not.toBeInTheDocument();
  });
});

it("follows exact names, updates unread work on refresh, and separates accounts", async () => {
  const user = userEvent.setup();
  const first = { ...item("early", "topic_search", "Math"), authors: ["Lin Shu"] };
  const newer = { ...first, id: "later", title: "Later", authors: ["LIN  SHU"], publishedYear: 2026 };
  const other = { ...first, id: "another", title: "Another Person", authors: ["Lin Shuo"] };
  const page = (scope: string, rows: RecommendationItem[]) => <RecommendationDiscoveryPage scopeId={scope}
    mode="paper" onModeChange={vi.fn()} modeAvailable={{ daily: true, paper: true, selection: true }} items={rows}
    message="就绪" pending={false} style="balanced" onStyleChange={vi.fn()} onRefresh={vi.fn()} onExploreSelection={vi.fn()}
    onDaily={vi.fn()} onInspect={vi.fn()} onOpen={vi.fn()} onSave={vi.fn()} onDismiss={vi.fn()} onFeedback={vi.fn()}
    onCurate={vi.fn()} onApplyPreferences={vi.fn()} onAdoptBrief={vi.fn()} pendingIds={[]} canSave />;
  const view = render(page("first", [first, other]));
  await user.click(screen.getByRole("button", { name: first.title }));
  await user.click(screen.getByRole("button", { name: "关注 Lin Shu" }));
  await user.click(screen.getByRole("button", { name: "学者动态 · 1 条未读" }));
  expect(screen.queryByText("Another Person")).toBeNull();
  await user.click(screen.getByRole("button", { name: "全部标为已读" }));
  view.rerender(page("first", [first, newer, newer, other]));
  expect(screen.getByRole("button", { name: "学者动态 · 1 条未读" })).toBeVisible();
  expect(screen.getAllByRole("button", { name: "Later" })).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: "Later" }));
  expect(screen.getByRole("button", { name: "学者动态" })).toBeVisible();
  view.unmount();
  const reopened = render(page("first", [first, newer]));
  await user.click(screen.getByRole("button", { name: "学者动态" }));
  expect(screen.getByRole("button", { name: "取消关注 Lin Shu" })).toBeVisible();
  reopened.rerender(page("second", [first, newer]));
  expect(screen.getByRole("status")).toHaveTextContent("在论文预览中关注作者");
  reopened.rerender(page("first", [first, newer]));
  await user.click(screen.getByRole("button", { name: "取消关注 Lin Shu" }));
  expect(screen.queryByRole("button", { name: "Later" })).toBeNull();
});
