import { useMemo, useSyncExternalStore } from "react";
import { z } from "zod";
import { resolveLocalAccountKey } from "../library/localAccountKey";
const provider = z.object({ endpoint: z.string().max(2048).default(""), model: z.string().max(200).default(""), dimensions: z.number().int().min(1).max(4096).optional(), revision: z.string().max(200).optional(), task: z.string().max(100).optional(), normalization: z.string().max(100).optional() });
const schema = z.object({ version: z.literal(3), consentEpoch: z.number().int().min(0).default(0), generationEnabled: z.boolean().default(false),
  externalTopics: z.array(z.string().min(1).max(100)).max(6).default([]),
  feed: z.object({ displayCount: z.number().int().min(1).max(5).default(3), automaticHours: z.union([z.literal(0), z.number().min(6).max(168)]).default(24), unreadCap: z.number().int().min(1).max(100).default(9) }).default({ displayCount: 3, automaticHours: 24, unreadCap: 9 }),
  signals: z.object({ readingActivity: z.boolean().default(false), userQuestions: z.boolean().default(false), annotations: z.boolean().default(false), notes: z.boolean().default(false) }).default({ readingActivity: false, userQuestions: false, annotations: false, notes: false }),
  privacy: z.object({ externalDerivedQueries: z.boolean().default(false), externalPrivateVectors: z.boolean().default(false) }).default({ externalDerivedQueries: false, externalPrivateVectors: false }), hybridEnabled: z.boolean(), useAnnotations: z.boolean(), useProfile: z.boolean(), sendPrivateText: z.boolean(),
  embedding: provider, reranker: provider });
export type RecommendationPreferences = z.infer<typeof schema>;
export const recommendationPreferencesEvent = "liteasy-recommendation-preferences";
export const defaultRecommendationPreferences = schema.parse({ version: 3, hybridEnabled: false, useAnnotations: true, useProfile: false, sendPrivateText: false,
  signals: { readingActivity: false, userQuestions: false, annotations: false, notes: false },
  embedding: { endpoint: "", model: "" }, reranker: { endpoint: "", model: "" } });
export function addRecommendationExternalTopic(topics: readonly string[], input: string): { topics: string[]; error?: string } {
  const topic = input.normalize("NFKC").trim();
  if (!topic) return { topics: [...topics], error: "联网检索主题不能为空。" };
  if (topic.length > 100) return { topics: [...topics], error: "联网检索主题最多 100 个字符。" };
  if (topics.some(value => value.normalize("NFKC").toLocaleLowerCase() === topic.toLocaleLowerCase())) return { topics: [...topics], error: "该联网检索主题已存在。" };
  if (topics.length >= 6) return { topics: [...topics], error: "最多添加 6 个联网检索主题。" };
  return { topics: [...topics, topic] };
}
const key = () => `liteasy.recommendation-preferences.v1:${resolveLocalAccountKey()}`;
const read = () => { try { return localStorage.getItem(key()) ?? ""; } catch { return ""; } };
export function parseRecommendationPreferences(raw: string) {
  try { const value = JSON.parse(raw); return schema.parse(value?.version === 1 || value?.version === 2 ? { ...value, version: 3, useProfile: false } : value); } catch { return defaultRecommendationPreferences; }
}
export function loadRecommendationPreferences() { return parseRecommendationPreferences(read()); }
export function saveRecommendationPreferences(value: RecommendationPreferences) {
  let existing: { version?: number } = {};
  try { existing = JSON.parse(read() || "{}"); } catch { /* An explicitly saved setting can replace invalid local JSON. */ }
  if (typeof existing?.version === "number" && existing.version > 3) throw new Error("推荐设置来自更新版本，请升级应用；原数据已保留。");
  const previous = parseRecommendationPreferences(read());
  const permissionsChanged = JSON.stringify([previous.signals, previous.sendPrivateText, previous.useAnnotations, previous.useProfile, previous.privacy, previous.externalTopics]) !== JSON.stringify([value.signals, value.sendPrivateText, value.useAnnotations, value.useProfile, value.privacy, value.externalTopics]);
  const next = schema.parse({ ...value, version: 3, consentEpoch: Math.max(value.consentEpoch, previous.consentEpoch + Number(permissionsChanged)) }); localStorage.setItem(key(), JSON.stringify(next));
  window.dispatchEvent(new Event(recommendationPreferencesEvent));
}
const subscribe = (fn: () => void) => { window.addEventListener(recommendationPreferencesEvent, fn); window.addEventListener("storage", fn);
  return () => { window.removeEventListener(recommendationPreferencesEvent, fn); window.removeEventListener("storage", fn); }; };
export function useRecommendationPreferences() {
  const raw = useSyncExternalStore(subscribe, read, () => "");
  return useMemo(() => parseRecommendationPreferences(raw), [raw]);
}
