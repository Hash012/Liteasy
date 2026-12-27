import { Button, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Select, Tab, TabList } from "@fluentui/react-components";
import { ArrowClockwiseRegular, SearchRegular } from "@fluentui/react-icons";
import { useEffect, useMemo, useState } from "react";
import type { RecommendationItem, RecommendationStyle } from "./recommendation.types";
import { recommendationReasonText } from "./recommendationReasonPresentation";
import { recommendationSourceUrl } from "./recommendationPresentation";
import { RecommendationList } from "./RecommendationList";
import type { RecommendationFeedbackHandler } from "./recommendationFeedbackProjection";
import type { PaperServiceConfig } from "../paper-services/paperServiceTransport";
import { useScholarFeed } from "./useScholarFeed";
import "./recommendationDiscovery.css";

export type RecommendationMode = "daily" | "paper" | "selection";
const modeLabel: Record<RecommendationMode, string> = { daily: "日常发现", paper: "当前论文", selection: "选集探索" };

function itemTopics(item: RecommendationItem) {
  const topics = [...(item.keywords ?? []), ...(item.subjects ?? [])].filter(Boolean);
  return topics.length ? topics : item.relatedDocumentTitles ?? [item.relatedDocumentTitle];
}

function citationSummary(item: RecommendationItem) {
  const links = item.relatedDocumentEvidence?.filter(row => row.relation === "cites_target" || row.relation === "cited_by_target");
  if (links?.length) return links.map(row => row.relation === "cites_target"
    ? `这篇论文引用了《${row.title}》。` : `《${row.title}》引用了这篇论文。`).join(" ");
  if (item.relation === "cites_target") return "这篇论文引用了当前论文。";
  if (item.relation === "cited_by_target") return "当前论文引用了这篇论文。";
  return "主题相关";
}

export function RecommendationDiscoveryPage({ scopeId = "local", mode, onModeChange, modeAvailable, items, message, pending, service, style, onStyleChange, onRefresh, onExploreSelection, onDaily, onInspect, onOpen, onSave, onDismiss, onFeedback, onCurate, onRestore, onApplyPreferences, onAdoptBrief, selectedId, pendingIds, canSave }: {
  scopeId?: string;
  mode: RecommendationMode;
  onModeChange: (mode: RecommendationMode) => void;
  modeAvailable: Record<RecommendationMode, boolean>;
  items: RecommendationItem[];
  message: string;
  pending: boolean;
  service?: PaperServiceConfig;
  style: RecommendationStyle;
  onStyleChange: (style: RecommendationStyle) => void;
  onRefresh: () => void;
  onExploreSelection: () => void;
  onDaily: () => void;
  onInspect: (item: RecommendationItem) => void;
  onOpen: (item: RecommendationItem) => void;
  onSave: (item: RecommendationItem) => void;
  onDismiss: (item: RecommendationItem) => void;
  onFeedback: RecommendationFeedbackHandler;
  onCurate: (item?: RecommendationItem) => Promise<void>;
  onRestore?: () => Promise<void>;
  onApplyPreferences: () => Promise<void>;
  onAdoptBrief: (item: RecommendationItem) => Promise<unknown>;
  selectedId?: string;
  pendingIds: string[];
  canSave: boolean;
}) {
  const feed = useScholarFeed(scopeId, items);
  const [following, setFollowing] = useState(false);
  const [query, setQuery] = useState("");
  const [previewId, setPreviewId] = useState<string | null>();
  const [relation, setRelation] = useState("all");
  const [topic, setTopic] = useState("all");
  const [source, setSource] = useState("all");
  const [access, setAccess] = useState("all");
  const [saved, setSaved] = useState("all");
  const [read, setRead] = useState("no");
  const [year, setYear] = useState("all");
  const [split, setSplit] = useState(0.6);
  const topics = useMemo(() => [...new Set(items.flatMap(itemTopics).filter(Boolean))].sort(), [items]);
  const sources = useMemo(() => [...new Set(items.map(item => item.source))].sort(), [items]);
  const years = useMemo(() => [...new Set(items.map(item => item.publishedYear).filter((value): value is number => Number.isInteger(value)))].sort((a, b) => b - a), [items]);
  const filtered = useMemo(() => items.filter(item => {
    const q = query.trim().toLocaleLowerCase();
    const searchable = [item.title, ...(item.authors ?? []), item.venue ?? "", item.abstract ?? "", ...(item.keywords ?? []), ...(item.subjects ?? [])].join(" ").toLocaleLowerCase();
    const relations = [item.relation, ...(item.relatedDocumentEvidence ?? []).map(row => row.relation)];
    const relationMatch = relation === "all" || relations.some(value => relation === "topic"
      ? !value || value === "topic_search" || value === "related" : value === relation);
    const topicMatch = topic === "all" || itemTopics(item).includes(topic);
    const sourceMatch = source === "all" || item.source === source;
    const accessMatch = access === "all" || item.fullText?.status === "available" || item.openAccessAvailable;
    const savedMatch = saved === "all" || (saved === "yes" ? item.saved : !item.saved);
    const readMatch = read === "all" || (read === "yes" ? item.feedbackState?.some(value => value.action === "read") : !item.feedbackState?.some(value => value.action === "read"));
    const yearMatch = year === "all" || (year === "recent1" ? Number(item.publishedYear) >= new Date().getFullYear() - 1 : year === "recent3" ? Number(item.publishedYear) >= new Date().getFullYear() - 3 : String(item.publishedYear ?? "") === year);
    return (!q || searchable.includes(q)) && relationMatch && topicMatch && sourceMatch && accessMatch && savedMatch && readMatch && yearMatch;
  }), [items, query, relation, topic, source, access, saved, read, year]);
  const visible = following ? feed.papers : filtered;
  useEffect(() => { setPreviewId(undefined); }, [selectedId]);
  const selectedPreview = visible.find(item => item.id === (previewId === undefined ? selectedId : previewId));
  const sourceUrl = selectedPreview && recommendationSourceUrl(selectedPreview);
  useEffect(() => {
    if (!topics.includes(topic)) setTopic("all");
    if (!sources.includes(source)) setSource("all");
    if (/^\d{4}$/.test(year) && !years.includes(Number(year))) setYear("all");
  }, [topics, sources, years, topic, source, year]);

  return <main className="recommendation-discovery-page" aria-label="关联推荐完整页面">
    <header className="recommendation-discovery-header">
      <div><h1>关联推荐</h1><p>{message || `当前模式：${modeLabel[mode]} · ${items.length} 篇候选`}</p></div>
      <Button icon={<ArrowClockwiseRegular />} disabled={pending} onClick={onRefresh}>检查更新</Button>
      <Menu><MenuTrigger disableButtonEnhancement><Button appearance="subtle">更多操作</Button></MenuTrigger><MenuPopover><MenuList>
        <MenuItem disabled={!modeAvailable.selection} onClick={onExploreSelection}>按选集探索</MenuItem>
        <MenuItem disabled={!modeAvailable.daily} onClick={onDaily}>返回日常发现</MenuItem>
        <MenuItem disabled={pending} onClick={() => onCurate()}>AI 精选</MenuItem>
        {onRestore && <MenuItem onClick={() => void onRestore()}>返回原组</MenuItem>}
        <MenuItem onClick={() => void onApplyPreferences()}>应用反馈</MenuItem>
      </MenuList></MenuPopover></Menu>
    </header>
    <TabList selectedValue={mode} onTabSelect={(_, data) => onModeChange(data.value as RecommendationMode)}>
      {(Object.keys(modeLabel) as RecommendationMode[]).map(value => <Tab key={value} value={value} disabled={!modeAvailable[value]}>{modeLabel[value]}</Tab>)}
    </TabList>
    {feed.warning && <p role="status">{feed.warning}</p>}
    <div className="recommendation-discovery-toolbar">
      <Button appearance={following ? "primary" : "secondary"} aria-pressed={following} onClick={() => { setFollowing(!following); setPreviewId(null); }}>
        学者动态{feed.unread.length ? " · " + feed.unread.length + " 条未读" : ""}
      </Button>
      {following ? <div className="scholar-feed-actions" aria-label="关注的学者" role="group">
        {feed.names.map((name) => <Button key={name} size="small" appearance="subtle" onClick={() => feed.toggle(name)}>取消关注 {name}</Button>)}
        {feed.unread.length > 0 && <Button size="small" onClick={() => feed.markSeen(feed.papers)}>全部标为已读</Button>}
      </div> : <>
      <Input aria-label="搜索推荐论文" placeholder="搜索论文、作者或主题" contentBefore={<SearchRegular />} value={query} onChange={(_, data) => setQuery(data.value)} />
      <label>关联类型 <Select size="small" aria-label="关联类型筛选" value={relation} onChange={event => setRelation(event.currentTarget.value)}>
        <option value="all">全部</option><option value="topic">主题相关</option><option value="cites_target">引用当前论文</option><option value="cited_by_target">被当前论文引用</option>
      </Select></label>
      <label>主题 <Select size="small" aria-label="推荐主题筛选" value={topic} onChange={event => setTopic(event.currentTarget.value)}><option value="all">全部主题</option>{topics.map(value => <option key={value} value={value}>{value}</option>)}</Select></label>
      <label>年份 <Select size="small" aria-label="推荐年份筛选" value={year} onChange={event => setYear(event.currentTarget.value)}><option value="all">全部年份</option><option value="recent1">最近一年</option><option value="recent3">最近三年</option>{years.map(value => <option key={value} value={String(value)}>{value}</option>)}</Select></label>
      <label>全文 <Select size="small" aria-label="推荐全文筛选" value={access} onChange={event => setAccess(event.currentTarget.value)}><option value="all">全部</option><option value="pdf">有全文</option></Select></label>
      <label>收藏 <Select size="small" aria-label="推荐收藏筛选" value={saved} onChange={event => setSaved(event.currentTarget.value)}><option value="all">全部</option><option value="yes">已收藏</option><option value="no">未收藏</option></Select></label>
      <label>阅读 <Select size="small" aria-label="推荐阅读状态筛选" value={read} onChange={event => setRead(event.currentTarget.value)}><option value="all">全部</option><option value="yes">已读</option><option value="no">未读</option></Select></label>
      <label>来源 <Select size="small" aria-label="推荐来源筛选" value={source} onChange={event => setSource(event.currentTarget.value)}><option value="all">全部来源</option>{sources.map(value => <option key={value} value={value}>{value}</option>)}</Select></label>
      <span>{visible.length} / {items.length} 篇</span></>}
    </div>
    <div className="recommendation-discovery-layout" style={{ gridTemplateColumns: `minmax(0, ${split}fr) 4px minmax(280px, ${1 - split}fr)` }}>
      <section className="recommendation-discovery-results" aria-label="推荐论文列表">
        {!pending && !visible.length && <p role="status">{following ? (feed.names.length ? "本组暂无关注学者的论文，可检查更新或切换推荐范围。" : "在论文预览中关注作者，即可在这里查看推荐中的新论文。") : items.length ? "没有符合条件的论文。" : message || "暂无关联推荐"}</p>}
        <RecommendationList fullList onKeyword={setQuery} items={visible} service={service} selectedId={selectedPreview?.id} pendingIds={pendingIds} canSave={canSave} onInspect={item => { if (following) feed.markSeen([item]); setPreviewId(item.id); onInspect(item); }} onOpen={onOpen} onSave={onSave} onDismiss={onDismiss} onFeedback={onFeedback} onCurate={onCurate} onRestore={onRestore} onApplyPreferences={onApplyPreferences} onAdoptBrief={onAdoptBrief} busy={pending} filterOptions={<span>推荐风格 <Select size="small" aria-label="推荐风格" value={style} onChange={event => onStyleChange(event.currentTarget.value as RecommendationStyle)}><option value="balanced">均衡</option><option value="frontier">前沿</option><option value="classic">经典</option><option value="exploratory">探索</option></Select></span>} />
      </section>
      <div role="separator" aria-label="调整推荐列表和预览宽度" aria-orientation="vertical" aria-valuemin={40} aria-valuemax={72} aria-valuenow={Math.round(split * 100)} tabIndex={0} className="recommendation-discovery-resizer" onKeyDown={event => { if (event.key === "ArrowLeft") setSplit(value => Math.max(.4, value - .02)); if (event.key === "ArrowRight") setSplit(value => Math.min(.72, value + .02)); }} onPointerDown={event => { const startX = event.clientX; const start = split; const parent = event.currentTarget.parentElement; if (!parent) return; const move = (next: PointerEvent) => setSplit(Math.max(.4, Math.min(.72, start + (next.clientX - startX) / Math.max(1, parent.clientWidth)))); const end = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); }; window.addEventListener("pointermove", move); window.addEventListener("pointerup", end, { once: true }); }} />
      <aside className="recommendation-discovery-preview" aria-label="论文预览" onKeyDown={event => { if (event.key === "Escape") setPreviewId(null); }}>
        {selectedPreview ? <><h2>{selectedPreview.title}</h2>{selectedPreview.authors?.some((name) => name.trim()) ?
          <div className="scholar-follow-actions" role="group" aria-label="论文作者">
            {[...new Set(selectedPreview.authors.filter((name) => name.trim()))].map((name) =>
              <Button key={name} appearance="subtle" size="small" aria-pressed={feed.isFollowed(name)} onClick={() => feed.toggle(name)}>
                {feed.isFollowed(name) ? "取消关注" : "关注"} {name}
              </Button>)}
          </div> : <p>作者信息暂缺</p>}<p>{[selectedPreview.publishedYear, selectedPreview.venue, selectedPreview.citationCount !== undefined ? `引用 ${selectedPreview.citationCount}` : undefined].filter(Boolean).join(" · ")}</p><h3>推荐理由</h3><p>{recommendationReasonText(selectedPreview)}</p><h3>关联类型与依据</h3><p>{citationSummary(selectedPreview)}</p><p>检索来源：{selectedPreview.source}{sourceUrl ? <> · <a href={sourceUrl} target="_blank" rel="noreferrer">查看来源记录</a></> : null}</p><p>关联资料：{(selectedPreview.relatedDocumentTitles ?? [selectedPreview.relatedDocumentTitle]).filter(Boolean).join("、") || "题录与研究主题"}</p>{selectedPreview.contextEvidence?.some(row => row.kind !== "citation") ? <><h3>匹配资料</h3><ul>{selectedPreview.contextEvidence.filter(row => row.kind !== "citation").slice(0, 8).map((row, index) => <li key={`${row.viewId}:${index}`}>{row.title}{row.matched?.length ? ` · ${row.matched.join("、")}` : " · 语义相关"}</li>)}</ul></> : null}<h3>摘要</h3><p>{selectedPreview.abstract || "暂无摘要。可打开论文详情查看来源和全文获取方式。"}</p><Button onClick={() => onOpen(selectedPreview)}>打开论文详情</Button></> : <p>选择一篇论文查看推荐依据和摘要。</p>}
      </aside>
    </div>
  </main>;
}
