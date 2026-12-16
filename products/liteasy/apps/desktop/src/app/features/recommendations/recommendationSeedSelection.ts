import type { RecommendationRequestDocument } from "./recommendation.types";

const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase();
const terms = (value: string) => new Set(normalize(value).match(/[\p{L}\p{N}]{2,}/gu) ?? []);

/** Select a stable, topic-diverse seed set without depending on library row order. */
export function selectRecommendationSeeds<T extends RecommendationRequestDocument>(
  documents: readonly T[],
  topics: readonly string[] = [],
  limit = 16,
): T[] {
  const topicTerms = topics.map(terms).filter(value => value.size);
  const candidates = documents.map(document => {
    const content = terms([document.title, document.abstract ?? "", ...(document.keywords ?? []), ...(document.subjects ?? [])].join(" "));
    const completeness = Number(Boolean(document.title.trim())) * 0.35 + Number(Boolean(document.abstract?.trim())) * 0.35 + Number(Boolean(document.doi)) * 0.2 + Number(Boolean(document.keywords?.length || document.subjects?.length)) * 0.1;
    const topicScore = topicTerms.length ? Math.max(...topicTerms.map(topic => [...topic].filter(term => content.has(term)).length / topic.size)) : 0;
    return { document, content, score: completeness * 0.65 + topicScore * 0.35 };
  }).sort((left, right) => right.score - left.score || left.document.id.localeCompare(right.document.id));

  const selected: typeof candidates = [];
  const covered = new Set<string>();
  while (selected.length < Math.max(0, limit) && candidates.length) {
    let bestIndex = 0;
    let bestUtility = -Infinity;
    candidates.forEach((candidate, index) => {
      const matchingTopics = topicTerms.flatMap((topic, topicIndex) =>
        [...topic].some(term => candidate.content.has(term)) ? [String(topicIndex)] : []);
      const coverage = matchingTopics.reduce((sum, id) => sum + (covered.has(id) ? 0 : 0.25), 0);
      const utility = candidate.score + coverage;
      if (utility > bestUtility) { bestUtility = utility; bestIndex = index; }
    });
    const [next] = candidates.splice(bestIndex, 1);
    selected.push(next);
    topicTerms.forEach((topic, index) => {
      if ([...topic].some(term => next.content.has(term))) covered.add(String(index));
    });
  }
  return selected.map(value => value.document);
}
