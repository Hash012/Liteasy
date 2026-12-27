import { useState } from "react";
import { createRoot } from "react-dom/client";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { RecommendationDiscoveryPage } from "../../../app/features/recommendations/RecommendationDiscoveryPage";
import type { RecommendationItem } from "../../../app/features/recommendations/recommendation.types";
import "../../../app/styles/app.css";

const paper: RecommendationItem = {
  id: "paper-1", title: "Species diversity", authors: ["林佳"], source: "Crossref", sourceKind: "live",
  publishedYear: 2024, discoveredAt: "2026-12-10", reason: "水生生物", relevanceScore: 1,
  relatedDocumentTitle: "海洋", relevanceBand: "high", relation: "topic_search"
};
const noop = () => undefined;
const done = async () => undefined;
function Fixture() {
  const [items, setItems] = useState([paper]);
  return <FluentProvider theme={webLightTheme} style={{ height: "100vh" }}>
    <RecommendationDiscoveryPage mode="daily" modeAvailable={{ daily: true, paper: false, selection: false }} scopeId="demo" items={items}
      selectedId={paper.id} message="" pending={false} style="balanced" onStyleChange={noop} onModeChange={noop}
      onRefresh={() => setItems([paper, { ...paper, id: "paper-2", title: "Reef communities", publishedYear: 2025 }])}
      onExploreSelection={noop} onDaily={noop} onInspect={noop} onOpen={noop} onSave={noop} onDismiss={noop} onFeedback={done}
      onCurate={done} onApplyPreferences={done} onAdoptBrief={done} pendingIds={[]} canSave={false} />
  </FluentProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
