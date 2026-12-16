import { afterEach, describe, expect, it } from "vitest";
import { addRecommendationExternalTopic, defaultRecommendationPreferences, loadRecommendationPreferences, saveRecommendationPreferences } from "../app/features/recommendations/recommendationPreferences";

afterEach(() => localStorage.clear());

describe("recommendation external topics and privacy preferences", () => {
  it("migrates old settings with no external topics and private text sending disabled", () => {
    localStorage.setItem("liteasy.recommendation-preferences.v1:guest", JSON.stringify({ version: 2, hybridEnabled: false, useAnnotations: true, useProfile: true, sendPrivateText: false, embedding: { endpoint: "", model: "" }, reranker: { endpoint: "", model: "" } }));
    expect(loadRecommendationPreferences()).toMatchObject({ version: 3, externalTopics: [], sendPrivateText: false });
  });

  it("normalizes, de-duplicates, bounds and caps externally searched topics", () => {
    expect(addRecommendationExternalTopic([], "  Ｔｒａｎｓｆｏｒｍｅｒ  ").topics).toEqual(["Transformer"]);
    expect(addRecommendationExternalTopic(["Transformer"], " transformer ").error).toContain("已存在");
    expect(addRecommendationExternalTopic([], " ").error).toContain("不能为空");
    expect(addRecommendationExternalTopic([], "x".repeat(101)).error).toContain("100");
    expect(addRecommendationExternalTopic(["1", "2", "3", "4", "5", "6"], "7").error).toContain("6 个");
  });

  it("advances the consent epoch when the external search terms change", () => {
    saveRecommendationPreferences(defaultRecommendationPreferences);
    const previous = loadRecommendationPreferences().consentEpoch;
    saveRecommendationPreferences({ ...loadRecommendationPreferences(), externalTopics: ["machine translation"] });
    expect(loadRecommendationPreferences().consentEpoch).toBe(previous + 1);
  });
});
