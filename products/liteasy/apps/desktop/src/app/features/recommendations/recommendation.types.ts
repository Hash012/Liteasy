export type RecommendationStyle = "balanced" | "frontier" | "classic" | "exploratory";

export type RecommendationDownloadOptions = { targetFolderPath?: string; newFolderName?: string; signal?: AbortSignal; onProgress?: (value: { received: number; total?: number }) => void };

export type RecommendationContentEvidence = {
  section: "abstract" | "introduction";
  sourceUrl: string;
  source: "metadata" | "arxiv" | "europe-pmc" | "open-access";
  retrievedAt: string;
  textHash: string;
  truncated?: boolean;
};

export type RecommendationItem = {
  discoveryScore?: number;
  multiSeedSupport?: number;
  rankingVersion?: string;
  feedSnapshotId?: string;
  facetId?: string;
  feedbackState?: import("./recommendationFeedbackProjection").FeedbackProjection[];
  preferencePenalty?: number;
  reasonState?: "grounded" | "heuristic" | "legacy" | "unavailable" | "stale" | "generating" | "failed";
  researchReason?: { score?: number; candidateEvidence?: Array<{ section: "abstract" | "introduction"; text: string; hash: string; sourceUrl?: string; source?: string; retrievedAt?: string }>; candidateHash?: string; contextHash?: string; feedbackRevision?: number; candidateSnapshotId?: string; evaluatedCount?: number; poolCount?: number; basis?: string; limitation?: string; consentEpoch: number; candidateId: string; evidenceIds: string[]; text: string; role: string; model: string; recipe: string; generatedAt: string; evidence: { evidenceId: string; path?: string; revision: string; text: string }[] };
  saved?: boolean;
  resourcePath?: string;
  resourceRevision?: string;
  keywordScores?: Record<string, number>;
  contextEvidence?: import("../../../../../../packages/recommendation-core/index.mjs").Evidence[];
  fullText?: import("../paper-services/paperPdfResolver").PaperFullTextAvailability;
  citationCount?: number;
  publishedAt?: string;
  rankingStyle?: RecommendationStyle;
  styleScore?: number;
  abstract?: string;
  introduction?: string;
  contentEvidence?: RecommendationContentEvidence[];
  keywords?: string[];
  subjects?: string[];
  venue?: string;
  authors?: string[];
  canonicalId?: string;
  discoveredAt: string;
  id: string;
  identityResolution?: {
    aliases: string[];
    arxivId?: string;
    canonicalId: string;
    consistent: boolean;
    doi?: string;
    lineageEvidence?: {
      declaredBy: "arxiv";
      relation: "arxiv_declared_doi";
      sourceId: string;
      sourceRecordUrl?: string;
      targetId: string;
    };
    lineageStatus:
      | "possible_version_family"
      | "provider_declared_publication_link"
      | "same_identifier"
      | "single_record";
    providers: Array<"arxiv" | "crossref" | "openalex">;
    records: Array<{
      id: string;
      arxivId?: string;
      doi?: string;
      provider: "arxiv" | "crossref" | "openalex";
      recordUrl?: string;
      title: string;
      url: string;
      year?: number;
    }>;
    version: string;
  };
  openAccessAvailable?: boolean;
  openAccessPdfUrl?: string;
  publishedYear?: number;
  relatedDocumentTitle: string;
  relatedDocumentTitles?: string[];
  relatedDocumentIds?: string[];
  relatedDocumentEvidence?: Array<{ sourceId: string; title: string; relation: NonNullable<RecommendationItem["relation"]> }>;
  relation?: "cited_by_target" | "cites_target" | "related" | "topic_search";
  relevanceBand: "high" | "medium" | "low";
  relevanceScore: number;
  reason: string;
  qualityGate?: {
    checks: Record<string, boolean>;
    passed: boolean;
    reasons: string[];
    version: string;
  };
  rankingFusion?: {
    calibratedScore: number;
    fusionScore: number;
    k: number;
    routes: Array<{
      contribution: number;
      id: "citation" | "lexical_bm25" | "personalization" | "provider" | "semantic";
      rank: number;
      score: number;
      weight: number;
    }>;
    version: string;
  };
  primaryProvider?: "arxiv" | "crossref" | "openalex";
  scoreComponents?: {
    baseRelevance: number;
    diversityPenalty: number;
    externalRerankerRelevance?: number;
    finalScore: number;
    fusionScore?: number;
    lexicalRelevance?: number;
    multiSeedBoost?: number;
    preference: number;
    preRerankerScore?: number;
    preFusionRelevance?: number;
    profileRelevance?: number;
    providerRelevance?: number;
    semanticRelevance?: number;
    sourceRelevance: number;
  };
  source: string;
  sourceKind: "cache" | "live";
  sourceUrl?: string;
  surfacingTags?: string[];
  title: string;
  externalReranker?: {
    finalScore: number;
    originalScore: number;
    rank: number;
    relevanceScore: number;
    version: string;
    weight: number;
  };
};

export type RecommendationStatus =
  | "idle"
  | "unauthenticated"
  | "disabled"
  | "loading"
  | "ready"
  | "error";

export type RecommendationRequestDocument = {
  abstract?: string;
  authors?: string[];
  doi?: string;
  keywords?: string[];
  subjects?: string[];
  venue?: string;
  year?: number;
  id: string;
  title: string;
};

export type RecommendationResearchProfile = {
  projects?: string[];
  familiarity?: string[];
  datasets: string[];
  languages: string[];
  methods: string[];
  topics: string[];
};
