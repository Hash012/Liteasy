import type { QuickAskGenerationReceipt } from "./quickAsk";
import { isQuickAskGenerationReceipt } from "./quickAskValidation";
import type { PaperIdentity } from "./paperIdentity";
import { isGuideAnnotation, type GuideAnnotation } from "./literatureGuide.types";
import { isPdfInkStroke, isPdfInkStrokeGroup, type PdfInkStroke } from "./pdfInk";
import { isPdfTextBoxImages, type PdfTextBoxImages } from "./pdfTextBoxImages";
import { normalizePublicationAuthorProfile, normalizePublicationActorBinding, type ForumAnnotationPublicationOperation, type PublicationActorBinding } from "./annotationPublication";

export type PdfAnnotationKind = "highlight" | "underline" | "note" | "text" | "ink";
export const pdfHighlightColors = ["yellow", "red", "blue", "green", "pink", "orange", "purple", "cyan", "gray"] as const;
export type PdfHighlightColor = typeof pdfHighlightColors[number];
export type PdfAnnotationVisibility = "private" | "pending_public";
export type PdfAnnotationSyncState =
  | { error: string; lastAttemptAt: string; status: "failed" }
  | { forumDraftId: string; status: "synced"; syncedAt: string }
  | { intuechoAnnotationId: string; status: "synced"; syncedAt: string };

export type PdfAnnotationRect = {
  height: number;
  left: number;
  top: number;
  width: number;
};

export type PdfAnnotationPublication = {
  actorBinding?: PublicationActorBinding;
  authorProfile?: import("./annotationPublication").PublicationAuthorProfile;
  desiredVisibility: "private" | "public";
  lastError?: string;
  outcome?: "unknown";
  pendingOperation?: ForumAnnotationPublicationOperation;
  pendingCreateOperation?: Extract<ForumAnnotationPublicationOperation, { operation: "upsert" }>;
  remoteAnnotationId?: string;
  remoteRevision?: number;
  state:
    | "not_published"
    | "resolving_identity"
    | "needs_identity_selection"
    | "needs_manual_identity"
    | "pending_create"
    | "published"
    | "pending_update"
    | "pending_retract"
    | "failed";
};

export type PdfAnnotationReview = {
  text: string;
  generatedAt: string;
  updatedAt: string;
  sourceRevision: number;
};

type PdfAnnotationBase = {
  conflictOf?: string;
  conflictReason?: "concurrent-edit" | "delete-edit";
  color?: PdfHighlightColor;
  createdAt: string;
  excerpt: string;
  id: string;
  kind: PdfAnnotationKind;
  note?: string;
  images?: PdfTextBoxImages;
  ink?: PdfInkStroke;
  /** Ordered strokes in one drawing note. `ink` remains the first stroke for old snapshots. */
  inkStrokes?: PdfInkStroke[];
  inkLastStrokeAt?: string;
  review?: PdfAnnotationReview;
  quickAsk?: { question: string; answer: string; pageText: string; abstractText: string; introductionText?: string; receipt?: QuickAskGenerationReceipt };
  aiGuide?: GuideAnnotation;
  lookupKind?: "dictionary" | "translation" | "explanation";
  /** Set only by an actual user change to the annotation body. */
  userEditedAt?: string;
  normalizedStart?: number;
  /** Immutable extracted-text revision; absent on legacy/native-only anchors. */
  textRepresentationRevision?: string;
  sourceHash?: string;
  opacity?: number;
  manualSize?: boolean;
  page: number;
  paperIdentity: PaperIdentity;
  rects: PdfAnnotationRect[];
  text: string;
  updatedAt: string;
};

export type PdfAnnotation = PdfAnnotationBase & {
  publication?: PdfAnnotationPublication;
  revision?: number;
  syncState?: PdfAnnotationSyncState;
  visibility?: PdfAnnotationVisibility;
};

export type PdfAnnotationV2 = PdfAnnotation & {
  publication: PdfAnnotationPublication;
  revision: number;
  syncState?: never;
  visibility?: never;
};

export type PdfAnnotationV1 = PdfAnnotation & {
  syncState?: PdfAnnotationSyncState;
  visibility: PdfAnnotationVisibility;
};

export type PdfAnnotationPrivateState = {
  documentId?: string;
  contentHash?: string;
  sync?: { version: 1; tombstones: Record<string, number> };
  annotations: PdfAnnotationV2[];
  autoPublic: boolean;
  version: 2;
};

export type PdfAnnotationRestartRecovery = PdfAnnotationPrivateState & {
  issues: Array<{ annotationId?: string; message: string }>;
  replayItems: Array<{
    annotationId: string;
    operation: "publish" | "retract" | "update";
    queueKey: string;
    revision: number;
  }>;
};

type PdfAnnotationEdit = Partial<Pick<
  PdfAnnotation,
  "color" | "excerpt" | "kind" | "ink" | "inkStrokes" | "inkLastStrokeAt" | "normalizedStart" | "note" | "review" | "images" | "manualSize" | "opacity" | "page" | "publication" | "rects" | "text"
>> & { updatedAt: string };

type PdfAnnotationPublicationReceipt = {
  annotationId: string;
  queueKey: string;
  remoteAnnotationId: string;
  remoteRevision: number;
  sourceRevision: number;
  state: "published" | "retracted";
  syncedAt: string;
};

const annotationKinds = new Set<PdfAnnotationKind>(["highlight", "underline", "note", "text", "ink"]);
const highlightColors = new Set<PdfHighlightColor>(pdfHighlightColors);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isAnnotationRect(value: unknown): value is PdfAnnotationRect {
  return Boolean(value) && typeof value === "object" &&
    isFiniteNumber((value as PdfAnnotationRect).height) &&
    isFiniteNumber((value as PdfAnnotationRect).left) &&
    isFiniteNumber((value as PdfAnnotationRect).top) &&
    isFiniteNumber((value as PdfAnnotationRect).width);
}

function isPaperIdentity(value: unknown): value is PaperIdentity {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<PaperIdentity>;
  return typeof candidate.paperId === "string" && typeof candidate.title === "string" &&
    Array.isArray(candidate.candidates) && Boolean(candidate.primary) &&
    typeof candidate.primary === "object" && typeof candidate.primary.kind === "string" &&
    typeof candidate.primary.value === "string";
}

function isSyncState(value: unknown): value is PdfAnnotationSyncState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<PdfAnnotationSyncState>;
  const syncedCandidate = candidate as {
    forumDraftId?: unknown;
    intuechoAnnotationId?: unknown;
    syncedAt?: unknown;
  };
  return (candidate.status === "synced" &&
    (typeof syncedCandidate.forumDraftId === "string" || typeof syncedCandidate.intuechoAnnotationId === "string") &&
    typeof syncedCandidate.syncedAt === "string") ||
    (candidate.status === "failed" && typeof candidate.error === "string" && typeof candidate.lastAttemptAt === "string");
}

const publicationStates = new Set<PdfAnnotationPublication["state"]>([
  "not_published",
  "resolving_identity",
  "needs_identity_selection",
  "needs_manual_identity",
  "pending_create",
  "published",
  "pending_update",
  "pending_retract",
  "failed"
]);

function isPendingCreateOperation(
  value: unknown
): value is NonNullable<PdfAnnotationPublication["pendingCreateOperation"]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<NonNullable<PdfAnnotationPublication["pendingCreateOperation"]>>;
  const sourcePassage = candidate.sourcePassage;
  return candidate.operation === "upsert" &&
    (candidate.expectedAuthorProfileRevision === undefined || (Number.isSafeInteger(candidate.expectedAuthorProfileRevision) && candidate.expectedAuthorProfileRevision >= 0)) &&
    typeof candidate.annotationId === "string" && candidate.annotationId.length > 0 &&
    typeof candidate.body === "string" && typeof candidate.literatureId === "string" &&
    candidate.literatureId.length > 0 && typeof candidate.queueKey === "string" &&
    candidate.queueKey.length > 0 && typeof candidate.revision === "number" &&
    Number.isInteger(candidate.revision) && candidate.revision > 0 &&
    typeof candidate.updatedAt === "string" && Number.isFinite(Date.parse(candidate.updatedAt)) &&
    Boolean(sourcePassage) && typeof sourcePassage === "object" &&
    typeof sourcePassage.anchorHash === "string" && sourcePassage.anchorHash.length > 0 &&
    typeof sourcePassage.excerpt === "string" &&
    (sourcePassage.page === undefined || (Number.isInteger(sourcePassage.page) && sourcePassage.page > 0)) &&
    Array.isArray(sourcePassage.rects) && sourcePassage.rects.every(isAnnotationRect);
}

function isPublication(value: unknown): value is PdfAnnotationPublication {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<PdfAnnotationPublication>;
  if (candidate.actorBinding !== undefined && !normalizePublicationActorBinding(candidate.actorBinding)) return false;
  if (candidate.authorProfile !== undefined && (!normalizePublicationAuthorProfile(candidate.authorProfile) ||
      candidate.authorProfile.author.id !== candidate.actorBinding?.subject)) return false;
  if (candidate.outcome !== undefined && candidate.outcome !== "unknown") return false;
  if (candidate.pendingOperation !== undefined) {
    const operation = candidate.pendingOperation;
    if (!operation || typeof operation !== "object" || Array.isArray(operation)) return false;
    const valid = operation.operation === "upsert" ? isPendingCreateOperation(operation) &&
      (operation.expectedAuthorProfileRevision === undefined || (Number.isSafeInteger(operation.expectedAuthorProfileRevision) && operation.expectedAuthorProfileRevision >= 0)) :
      operation.operation === "retract" && typeof operation.annotationId === "string" && Boolean(operation.annotationId) &&
      typeof operation.queueKey === "string" && Boolean(operation.queueKey) &&
      Number.isInteger(operation.revision) && operation.revision > 0 &&
      typeof operation.updatedAt === "string" && Number.isFinite(Date.parse(operation.updatedAt)) &&
      typeof operation.remoteAnnotationId === "string" && Boolean(operation.remoteAnnotationId.trim());
    if (!valid || !candidate.actorBinding) return false;
  }
  const hasRemoteAnnotation = typeof candidate.remoteAnnotationId === "string" && candidate.remoteAnnotationId.trim().length > 0;
  const hasFailureExplanation = typeof candidate.lastError === "string" && candidate.lastError.trim().length > 0;
  const hasPendingCreate = isPendingCreateOperation(candidate.pendingCreateOperation);
  const remoteRequired = candidate.state === "published" || candidate.state === "pending_update" ||
    (candidate.state === "pending_retract" && !hasPendingCreate &&
      candidate.pendingOperation?.operation !== "upsert" && candidate.outcome !== "unknown") ||
    (candidate.desiredVisibility === "private" && candidate.state === "failed" && !hasFailureExplanation);
  const pendingCreateCoherent = candidate.pendingCreateOperation === undefined ||
    (hasPendingCreate && (candidate.state === "failed" || candidate.state === "pending_retract" || candidate.state === "pending_create") &&
      !hasRemoteAnnotation);
  const visibilityCoherent = candidate.state === "failed" ||
    (candidate.desiredVisibility === "private"
      ? candidate.state === "not_published" || candidate.state === "pending_retract"
      : candidate.state !== "not_published" && candidate.state !== "pending_retract");
  return (candidate.desiredVisibility === "private" || candidate.desiredVisibility === "public") &&
    typeof candidate.state === "string" && publicationStates.has(candidate.state as PdfAnnotationPublication["state"]) &&
    (candidate.lastError === undefined || typeof candidate.lastError === "string") &&
    pendingCreateCoherent &&
    (candidate.remoteAnnotationId === undefined || hasRemoteAnnotation) &&
    (!remoteRequired || hasRemoteAnnotation) && visibilityCoherent &&
    (candidate.remoteRevision === undefined ||
      (hasRemoteAnnotation && typeof candidate.remoteRevision === "number" &&
        Number.isInteger(candidate.remoteRevision) && candidate.remoteRevision > 0));
}

export function isPdfAnnotationReview(value: unknown): value is PdfAnnotationReview {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const review = value as Partial<PdfAnnotationReview>;
  return typeof review.text === "string" &&
    typeof review.generatedAt === "string" && Number.isFinite(Date.parse(review.generatedAt)) &&
    typeof review.updatedAt === "string" && Number.isFinite(Date.parse(review.updatedAt)) &&
    typeof review.sourceRevision === "number" && Number.isInteger(review.sourceRevision) && review.sourceRevision > 0;
}

function hasAnnotationFields(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<PdfAnnotation>;
  return typeof candidate.id === "string" && candidate.id.length > 0 &&
    typeof candidate.excerpt === "string" && typeof candidate.text === "string" &&
    typeof candidate.kind === "string" && annotationKinds.has(candidate.kind as PdfAnnotationKind) &&
    typeof candidate.page === "number" && Number.isInteger(candidate.page) && candidate.page > 0 &&
    Array.isArray(candidate.rects) && candidate.rects.every(isAnnotationRect) &&
    (candidate.note === undefined || typeof candidate.note === "string") &&
    (candidate.aiGuide === undefined || isGuideAnnotation(candidate.aiGuide)) &&
    (candidate.quickAsk === undefined || (candidate.quickAsk !== null &&
      typeof candidate.quickAsk.question === "string" && typeof candidate.quickAsk.answer === "string" &&
      typeof candidate.quickAsk.pageText === "string" && typeof candidate.quickAsk.abstractText === "string" &&
      (candidate.quickAsk.introductionText === undefined || typeof candidate.quickAsk.introductionText === "string") &&
      (candidate.quickAsk.receipt === undefined || isQuickAskGenerationReceipt(candidate.quickAsk.receipt)))) &&
    (candidate.textRepresentationRevision === undefined || typeof candidate.textRepresentationRevision === "string" && /^[a-f0-9]{64}$/.test(candidate.textRepresentationRevision)) &&
    (candidate.sourceHash === undefined || typeof candidate.sourceHash === "string") &&
    (candidate.normalizedStart === undefined ||
      (isFiniteNumber(candidate.normalizedStart) && candidate.normalizedStart >= 0)) &&
    (candidate.kind !== "ink" || isPdfInkStroke(candidate.ink)) &&
    (candidate.inkStrokes === undefined || isPdfInkStrokeGroup(candidate.inkStrokes)) &&
    (candidate.inkLastStrokeAt === undefined ||
      (typeof candidate.inkLastStrokeAt === "string" && Number.isFinite(Date.parse(candidate.inkLastStrokeAt)))) &&
    (candidate.images === undefined || isPdfTextBoxImages(candidate.images)) &&
    (candidate.manualSize === undefined || typeof candidate.manualSize === "boolean") &&
    (candidate.opacity === undefined ||
      (isFiniteNumber(candidate.opacity) && candidate.opacity >= 0 && candidate.opacity <= 1)) &&
    (candidate.color === undefined || highlightColors.has(candidate.color as PdfHighlightColor)) &&
    typeof candidate.createdAt === "string" && Number.isFinite(Date.parse(candidate.createdAt)) &&
    typeof candidate.updatedAt === "string" && Number.isFinite(Date.parse(candidate.updatedAt)) &&
    isPaperIdentity(candidate.paperIdentity);
}

function isAnnotation(value: unknown): value is PdfAnnotationV2 {
  if (!hasAnnotationFields(value)) return false;
  const candidate = value as Partial<PdfAnnotation>;
  if (typeof candidate.revision !== "number" || !Number.isInteger(candidate.revision) || candidate.revision <= 0 ||
    !isPublication(candidate.publication)) return false;
  const pendingCreate = candidate.publication.pendingCreateOperation;
  return [pendingCreate, candidate.publication.pendingOperation].every((pending) => !pending || (
    pending.annotationId === candidate.id &&
    pending.queueKey === `${candidate.paperIdentity!.paperId}:${candidate.id}` &&
    pending.revision <= candidate.revision!
  ));
}

function isVersionOneAnnotation(value: unknown): value is PdfAnnotationV1 {
  if (!hasAnnotationFields(value)) return false;
  const candidate = value as Partial<PdfAnnotation>;
  return (candidate.visibility === "private" || candidate.visibility === "pending_public") &&
    (candidate.syncState === undefined || isSyncState(candidate.syncState));
}

function isLegacyAnnotation(value: unknown): value is Omit<
  PdfAnnotationV1,
  "createdAt" | "paperIdentity" | "updatedAt" | "visibility"
> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<PdfAnnotation>;
  return typeof candidate.id === "string" && candidate.id.length > 0 &&
    typeof candidate.excerpt === "string" && typeof candidate.text === "string" &&
    typeof candidate.kind === "string" && annotationKinds.has(candidate.kind as PdfAnnotationKind) &&
    typeof candidate.page === "number" && Number.isInteger(candidate.page) && candidate.page > 0 &&
    Array.isArray(candidate.rects) && candidate.rects.every(isAnnotationRect) &&
    (candidate.note === undefined || typeof candidate.note === "string") &&
    (candidate.quickAsk === undefined || (candidate.quickAsk !== null &&
      typeof candidate.quickAsk.question === "string" && typeof candidate.quickAsk.answer === "string" &&
      typeof candidate.quickAsk.pageText === "string" && typeof candidate.quickAsk.abstractText === "string" &&
      (candidate.quickAsk.introductionText === undefined || typeof candidate.quickAsk.introductionText === "string") &&
      (candidate.quickAsk.receipt === undefined || isQuickAskGenerationReceipt(candidate.quickAsk.receipt)))) &&
    (candidate.kind !== "ink" || isPdfInkStroke(candidate.ink)) &&
    (candidate.inkStrokes === undefined || isPdfInkStrokeGroup(candidate.inkStrokes)) &&
    (candidate.inkLastStrokeAt === undefined ||
      (typeof candidate.inkLastStrokeAt === "string" && Number.isFinite(Date.parse(candidate.inkLastStrokeAt)))) &&
    (candidate.images === undefined || isPdfTextBoxImages(candidate.images)) &&
    (candidate.manualSize === undefined || typeof candidate.manualSize === "boolean") &&
    (candidate.opacity === undefined ||
      (isFiniteNumber(candidate.opacity) && candidate.opacity >= 0 && candidate.opacity <= 1)) &&
    (candidate.color === undefined || highlightColors.has(candidate.color as PdfHighlightColor));
}

export function normalizePdfAnnotations(value: unknown, fallbackPaperIdentity?: PaperIdentity): PdfAnnotationV2[] {
  if (!Array.isArray(value)) return [];
  const now = new Date().toISOString();
  return value.flatMap((annotation) => {
    // A damaged optional extraction receipt must never discard the user's annotation.
    if (annotation && typeof annotation === "object" && !Array.isArray(annotation) && "textRepresentationRevision" in annotation) {
      const { textRepresentationRevision, ...body } = annotation;
      const revision = typeof textRepresentationRevision === "string" ? textRepresentationRevision.replace(/^sha256:/, "") : "";
      annotation = /^[a-f0-9]{64}$/.test(revision) ? { ...body, textRepresentationRevision: revision } : body;
    }
    if (annotation && typeof annotation === "object" && !Array.isArray(annotation) && "sourceHash" in annotation && typeof annotation.sourceHash !== "string") {
      const { sourceHash: _sourceHash, ...body } = annotation; annotation = body;
    }
    // Damage to optional generated content must never discard the user's entry.
    if (annotation && typeof annotation === "object" && !Array.isArray(annotation) &&
      "aiGuide" in annotation && !isGuideAnnotation(annotation.aiGuide)) {
      const { aiGuide: _aiGuide, ...entry } = annotation;
      annotation = entry;
    }
    if (annotation && typeof annotation === "object" && !Array.isArray(annotation) &&
      "review" in annotation && !isPdfAnnotationReview(annotation.review)) {
      const { review: _review, ...entry } = annotation;
      annotation = entry;
    }
    if (isAnnotation(annotation)) {
      const { syncState: _syncState, visibility: _visibility, ...current } = annotation;
      return [{ ...current, publication: { ...annotation.publication! }, rects: annotation.rects.map((rect) => ({ ...rect })) }];
    }
    if (annotation && typeof annotation === "object" && !Array.isArray(annotation) &&
      ("publication" in annotation || "revision" in annotation)) {
      return [];
    }
    if (isVersionOneAnnotation(annotation)) {
      const { syncState, visibility, ...legacy } = annotation;
      let publication: PdfAnnotationPublication;
      if (visibility === "private") {
        publication = { desiredVisibility: "private", state: "not_published" };
      } else if (syncState?.status === "synced" && "intuechoAnnotationId" in syncState) {
        publication = {
          desiredVisibility: "public",
          remoteAnnotationId: syncState.intuechoAnnotationId,
          state: "published"
        };
      } else if (syncState?.status === "synced") {
        publication = {
          desiredVisibility: "public",
          lastError: `旧论坛交接 ${syncState.forumDraftId} 未确认直接发布，请重新发布。`,
          state: "failed"
        };
      } else if (syncState?.status === "failed") {
        publication = { desiredVisibility: "public", lastError: syncState.error, state: "failed" };
      } else {
        publication = { desiredVisibility: "public", state: "pending_create" };
      }
      return [{ ...legacy, publication, rects: annotation.rects.map((rect) => ({ ...rect })), revision: 1 }];
    }
    if (fallbackPaperIdentity && isLegacyAnnotation(annotation)) {
      return [{
        ...annotation,
        createdAt: now,
        paperIdentity: fallbackPaperIdentity,
        publication: { desiredVisibility: "private", state: "not_published" },
        rects: annotation.rects.map((rect) => ({ ...rect })),
        revision: 1,
        updatedAt: now,
      }];
    }
    return [];
  });
}

export function revisePdfAnnotation(annotation: PdfAnnotationV2, edit: PdfAnnotationEdit): PdfAnnotationV2 {
  const currentRevision = annotation.revision;
  if (typeof currentRevision !== "number" || !Number.isInteger(currentRevision) || currentRevision <= 0) {
    throw new Error("PDF 批注缺少可递增的本地修订号。");
  }
  return {
    ...annotation,
    ...edit,
    ...((edit.note !== undefined && edit.note !== annotation.note) ||
      (edit.text !== undefined && edit.text !== annotation.text)
      ? { userEditedAt: edit.updatedAt } : {}),
    ...(edit.publication ? { publication: { ...edit.publication } } : {}),
    ...(edit.rects ? { rects: edit.rects.map((rect) => ({ ...rect })) } : {}),
    revision: currentRevision + 1
  };
}

export function confirmPdfAnnotationPublication(
  annotation: PdfAnnotationV2,
  receipt: PdfAnnotationPublicationReceipt
): PdfAnnotationV2 {
  const queueKey = `${annotation.paperIdentity.paperId}:${annotation.id}`;
  if (receipt.annotationId !== annotation.id || receipt.queueKey !== queueKey || receipt.sourceRevision !== annotation.revision ||
    !Number.isInteger(receipt.remoteRevision) || receipt.remoteRevision <= 0 ||
    !receipt.remoteAnnotationId.trim() ||
    (annotation.publication.remoteAnnotationId !== undefined &&
      annotation.publication.remoteAnnotationId !== receipt.remoteAnnotationId) ||
    (annotation.publication.remoteRevision !== undefined &&
      receipt.remoteRevision < annotation.publication.remoteRevision)) {
    throw new Error("论坛发布回执与本地批注不匹配。");
  }
  return {
    ...annotation,
    publication: {
      ...(annotation.publication.actorBinding ? { actorBinding: annotation.publication.actorBinding } : {}),
      ...(annotation.publication.authorProfile ? { authorProfile: annotation.publication.authorProfile } : {}),
      desiredVisibility: receipt.state === "retracted" ? "private" : "public",
      remoteAnnotationId: receipt.remoteAnnotationId,
      remoteRevision: receipt.remoteRevision,
      state: receipt.state === "retracted" ? "not_published" : "published"
    }
  };
}

export function normalizePdfAnnotationPrivateState(
  value: unknown,
  fallbackPaperIdentity?: PaperIdentity
): PdfAnnotationPrivateState | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const candidate = value as { annotations?: unknown; autoPublic?: unknown; version?: unknown };
  if (!Array.isArray(candidate.annotations) || (candidate.version !== undefined && candidate.version !== 1 && candidate.version !== 2)) {
    return undefined;
  }
  return {
    annotations: normalizePdfAnnotations(candidate.annotations, fallbackPaperIdentity),
    autoPublic: candidate.autoPublic === true,
    version: 2
  };
}

function restartOperation(annotation: PdfAnnotationV2) {
  if (annotation.publication.state === "failed" && annotation.publication.pendingCreateOperation) {
    return annotation.publication.desiredVisibility === "public" ? "publish" as const : "retract" as const;
  }
  if (annotation.publication.state === "pending_create") return "publish" as const;
  if (annotation.publication.state === "pending_update") return "update" as const;
  if (annotation.publication.state === "pending_retract") return "retract" as const;
  return undefined;
}

export function recoverPdfAnnotationPrivateState(
  value: unknown,
  fallbackPaperIdentity?: PaperIdentity
): PdfAnnotationRestartRecovery {
  const candidate = value && typeof value === "object" && !Array.isArray(value)
    ? value as { annotations?: unknown; autoPublic?: unknown; version?: unknown }
    : {};
  if (candidate.version !== undefined && candidate.version !== 1 && candidate.version !== 2) {
    throw new Error("批注由当前应用不支持的数据版本保存，请升级 Liteasy；原始批注未修改。");
  }
  if (value !== undefined && (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(candidate.annotations))) {
    throw new Error("批注文件结构无法识别，已停止保存并保留原始数据。");
  }
  const values = Array.isArray(candidate.annotations) ? candidate.annotations : [];
  const annotations: PdfAnnotationV2[] = [];
  const issues: PdfAnnotationRestartRecovery["issues"] = [];

  for (const value of values) {
    const [normalized] = normalizePdfAnnotations([value], fallbackPaperIdentity);
    if (normalized) {
      if (value && typeof value === "object" && "review" in value &&
        value.review !== undefined && !isPdfAnnotationReview(value.review)) {
        issues.push({ annotationId: normalized.id, message: "AI review 数据损坏；用户批注已保留。" });
      }
      annotations.push(normalized);
      continue;
    }
    if (!hasAnnotationFields(value) || !value || typeof value !== "object" || Array.isArray(value)) {
      issues.push({ message: "PDF 批注记录损坏，无法安全恢复。" });
      continue;
    }
    const damaged = value as PdfAnnotation;
    const revisionValid = typeof damaged.revision === "number" && Number.isInteger(damaged.revision) &&
      damaged.revision > 0;
    const publicationCandidate = damaged.publication as Partial<PdfAnnotationPublication> | undefined;
    const desiredVisibility = publicationCandidate?.desiredVisibility === "public" ? "public" : "private";
    const remoteAnnotationId = typeof publicationCandidate?.remoteAnnotationId === "string" &&
      publicationCandidate.remoteAnnotationId.trim()
      ? publicationCandidate.remoteAnnotationId
      : undefined;
    const remoteRevision = remoteAnnotationId && typeof publicationCandidate?.remoteRevision === "number" &&
      Number.isInteger(publicationCandidate.remoteRevision) && publicationCandidate.remoteRevision > 0
      ? publicationCandidate.remoteRevision
      : undefined;
    const { publication: _publication, syncState: _syncState, visibility: _visibility, ...base } = damaged;
    annotations.push({
      ...base,
      publication: {
        desiredVisibility: revisionValid ? desiredVisibility : "private",
        lastError: revisionValid
          ? "重启恢复队列项损坏，请检查后重试。"
          : "PDF 批注修订号损坏；本地内容已保留，论坛状态需检查。",
        ...(remoteAnnotationId ? { remoteAnnotationId } : {}),
        ...(remoteRevision ? { remoteRevision } : {}),
        state: "failed"
      },
      revision: revisionValid ? damaged.revision! : 1
    } as PdfAnnotationV2);
    issues.push({
      annotationId: damaged.id,
      message: revisionValid
        ? "PDF 批注恢复队列项损坏，已保留本地批注。"
        : "PDF 批注修订号损坏，已保留本地内容并停止论坛重放。"
    });
  }

  return {
    annotations,
    autoPublic: candidate.autoPublic === true,
    issues,
    replayItems: annotations.flatMap((annotation) => {
      const operation = restartOperation(annotation);
      return operation ? [{
        annotationId: annotation.id,
        operation,
        queueKey: `${annotation.paperIdentity.paperId}:${annotation.id}`,
        revision: annotation.revision
      }] : [];
    }),
    version: 2
  };
}
