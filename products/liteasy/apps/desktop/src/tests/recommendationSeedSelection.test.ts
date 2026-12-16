import { describe, expect, it } from "vitest";
import { selectRecommendationSeeds } from "../app/features/recommendations/recommendationSeedSelection";
import type { RecommendationRequestDocument } from "../app/features/recommendations/recommendation.types";

const docs: RecommendationRequestDocument[] = [
  { id: "thin", title: "Graph" },
  { id: "topic-b", title: "Neural translation", abstract: "Low resource machine translation transformer", doi: "10.1/b" },
  { id: "full", title: "Neural translation", abstract: "Machine translation transformer methods", doi: "10.1/a", keywords: ["transformer"] },
  { id: "topic-a", title: "Low resource translation", abstract: "Translation with limited parallel corpora", doi: "10.1/c" },
];

describe("selectRecommendationSeeds", () => {
  it("prefers complete records and matches confirmed topics", () => {
    expect(selectRecommendationSeeds(docs, ["low resource machine translation"], 2).map(row => row.id)).toEqual(["topic-b", "topic-a"]);
  });

  it("does not depend on library order and respects the requested limit", () => {
    const first = selectRecommendationSeeds(docs, [], 3).map(row => row.id);
    const second = selectRecommendationSeeds([...docs].reverse(), [], 3).map(row => row.id);
    expect(second).toEqual(first);
    expect(first).toHaveLength(3);
  });
});
