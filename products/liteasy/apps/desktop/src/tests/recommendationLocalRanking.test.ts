import { expect, test, vi } from "vitest";

const calls = vi.hoisted(() => ({ index: vi.fn(), embed: vi.fn(), rerank: vi.fn() }));
vi.mock("../app/features/semantic-index/semanticIndexClient", () => ({
  contentFingerprint: vi.fn(async () => "fingerprint"),
  createSemanticIndex: calls.index,
}));
vi.mock("../app/features/semantic-index/embeddingProvider", () => ({
  embeddingFingerprint: vi.fn(() => "model"), localEmbedding: vi.fn(() => false),
  embedTexts: calls.embed, rerankTexts: calls.rerank,
}));
import { rankContextRecommendations } from "../app/features/recommendations/recommendationHybridPipeline";
import { defaultRecommendationPreferences } from "../app/features/recommendations/recommendationPreferences";
import type { RecommendationItem } from "../app/features/recommendations/recommendation.types";

test("default recommendation ranking stays local and does not touch semantic indexes or remote models", async () => {
  const item = { id: "paper", title: "Database transaction ordering", abstract: "Serializable database transaction scheduling", source: "crossref",
    sourceKind: "live", discoveredAt: "", relatedDocumentTitle: "Database seed", relevanceScore: .8, relevanceBand: "high", reason: "" } as RecommendationItem;
  const result = await rankContextRecommendations({ items: [item], context: { documents: [], warnings: [], views: [
    { id: "paper:seed", kind: "document", title: "Database seed", text: "database transaction scheduling", revision: "1", private: false, provenance: "metadata" },
  ] }, preferences: defaultRecommendationPreferences, scope: "local", workspace: "workspace", style: "balanced", signal: new AbortController().signal, active: () => true });
  expect(result.items[0].id).toBe("paper");
  expect(result.items[0].contextEvidence?.[0]).toMatchObject({ viewId: "paper:seed", kind: "document" });
  expect(calls.index).not.toHaveBeenCalled();
  expect(calls.embed).not.toHaveBeenCalled();
  expect(calls.rerank).not.toHaveBeenCalled();
});
