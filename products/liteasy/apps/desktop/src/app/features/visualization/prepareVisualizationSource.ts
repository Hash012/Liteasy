import type { AgentArtifactResult, ThinReadingSubmittedSource, ThinReadingVisualizationGenerationRequest } from "../artifacts/artifact.types";
import type { RetrievalChunk } from "../retrieval/retrieval.types";
import type { Paper } from "../workspace/workspace.types";
import { sha256Hex } from "./validators/rasterValidators";
import { VisualizationOrchestrationClientError } from "./visualizationOrchestrationClient";

export async function prepareVisualizationSource(request: ThinReadingVisualizationGenerationRequest, input: {
  list(): Promise<AgentArtifactResult[]>;
  getPaper(id: string): Paper | undefined;
  readPdf(path: string): Promise<Uint8Array>;
  getChunks(id: string): RetrievalChunk[];
}): Promise<ThinReadingSubmittedSource> {
  const sourceFailure = (reasonCode: "source_unavailable" | "source_access_revoked") => new VisualizationOrchestrationClientError(reasonCode);
  const artifact = (await input.list()).find((entry) => entry.artifactId === request.artifactId);
  const document = artifact?.thinReadingDocument;
  if (document?.version !== "liteasy.thin-reading/v2") throw sourceFailure("source_unavailable");
  const node = document.nodes[request.nodeId];
  if (!node || node.id !== request.nodeId || !document.paperIds.includes(node.evidence.paperEvidenceSpans?.find((span) => request.evidenceIds.includes(span.id))?.paperId ?? "")) {
    throw sourceFailure("source_unavailable");
  }
  const decision = node?.visualizationDecision;
  const spans = node?.evidence.paperEvidenceSpans?.filter((span) => request.evidenceIds.includes(span.id)) ?? [];
  const paper = input.getPaper(document.paperIds[0]);
  if (decision?.status !== "accepted" || !paper?.sourcePath || spans.length !== request.evidenceIds.length ||
      spans.some((span) => span.paperId !== paper.id || !span.page)) {
    throw sourceFailure("source_unavailable");
  }
  if (paper.sourcePath.startsWith("org://") || paper.libraryReference?.scopeType === "organization") throw sourceFailure("source_access_revoked");
  const bytes = await input.readPdf(paper.sourcePath).catch(() => {
    throw sourceFailure("source_unavailable");
  });
  const hash = await sha256Hex(bytes);
  const recordedHash = paper.contentHash ?? /^paper-([a-f0-9]{64})$/.exec(paper.id)?.[1];
  if (recordedHash && recordedHash !== hash) throw sourceFailure("source_unavailable");
  const chunks = input.getChunks(paper.id);
  const normalize = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (spans.some((span) => {
    const anchor = span.paperAnchor;
    return anchor?.source.documentHash
      ? anchor.source.documentHash !== hash || normalize(anchor.snapshot.quote ?? "") !== normalize(span.quote)
      : !recordedHash || !chunks.some((chunk) => chunk.page === span.page && normalize(chunk.snippet).includes(normalize(span.quote)));
  })) throw sourceFailure("source_unavailable");
  request.signal.throwIfAborted();
  return {
    kind: paper.libraryReference ? "managed_pdf" : "local_pdf",
    documentHash: hash, paperId: paper.id, locale: document.targetLanguage,
    intent: { ...decision.intent, candidateModalities: request.candidateModalities, ...(request.graphSubtype ? { graphSubtype: request.graphSubtype } : {}) },
    evidence: spans.map(({ id, page, quote }) => ({ id, page: page!, quote }))
  };
}
