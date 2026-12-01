import type { ForumAnnotationPublicationOperation } from "../../../../../../packages/reading-core/src/annotationPublication";
export type { ForumAnnotationPublicationOperation, PublicationAuthorProfile } from "../../../../../../packages/reading-core/src/annotationPublication";

export type ForumPaperIdentity = {
  id: string;
  kind: "doi" | "arxiv_id" | "semantic_scholar_id" | "openalex_id" | "openreview_id" | "dblp_key" | "pmlr_id" | "title_authors_year_hash";
  source: "inferred" | "metadata";
  value: string;
};

export type ForumLiteratureReference = {
  literatureId: string;
};

export type ForumAnnotationTarget =
  | { kind: "whole_document"; literature: ForumLiteratureReference }
  | {
      anchorHash: string;
      excerpt: string;
      kind: "source_passage";
      literature: ForumLiteratureReference;
      page?: number;
      rects: Array<Record<string, unknown>>;
    }
  | {
      derivedContent: {
        artifactId: string;
        excerpt: string;
        nodeId?: string;
        version: string;
      };
      evidence: Array<{
        anchorHash: string;
        excerpt: string;
        literature: ForumLiteratureReference;
        page?: number;
        rects: Array<Record<string, unknown>>;
      }>;
      kind: "derived_passage";
      literature: ForumLiteratureReference;
    };

export type ForumContext = {
  body?: string;
  organizationId?: string;
  shareToPlaza?: boolean;
  tags?: string[];
  targets: ForumAnnotationTarget[];
  visibility?: "private" | "organization" | "mutual_followers" | "public";
};

export type ForumDraftUpdate = {
  body: string;
  tags?: string[];
};

export type ForumFeedQuery = {
  anchorHash?: string;
  literatureId: string;
};

export type ForumPost = {
  author_name: string;
  body: string;
  created_at: string;
  helpful: number;
  id: string;
  tags: string[];
  title: string | null;
  viewer_saved: boolean;
  work_id: string | null;
};

export type ForumAnnotationPublicationReceipt = {
  annotationId: string;
  queueKey: string;
  remoteAnnotationId: string;
  remoteRevision: number;
  sourceRevision: number;
  state: "published" | "retracted";
  syncedAt: string;
};

export type ForumAnnotationPublicationFailure = {
  annotationId: string;
  code?: string;
  error: string;
  message?: string;
  notApplied?: true;
  pendingOperation: ForumAnnotationPublicationOperation;
  queueKey: string;
  state: "failed";
  status?: number;
  traceId?: string;
};

export type ForumAnnotationPublicationResult =
  | ForumAnnotationPublicationReceipt
  | ForumAnnotationPublicationFailure;
