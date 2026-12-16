import { expect, test, vi } from "vitest";
import { prepareVisualizationSource } from "../app/features/visualization/prepareVisualizationSource";
import { documentWithNode } from "./fixtures/visualizationControllerFixtures";

const bytes = new Uint8Array([1, 2, 3]);
const hash = "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81";
const doc = documentWithNode();
const node = Object.values(doc.nodes)[0];
const span = { id: "evidence-1", paperId: "paper-1", page: 1, quote: "quoted evidence" };
const readyNode = {
  ...node,
  visualizationDecision: { status: "accepted" as const, intent: nodeWithIntent.visualizationDecision!.intent },
  evidence: { ...node.evidence, paperEvidence: [span.id], paperEvidenceSpans: [span] }
};
const readyDoc = { ...doc, nodes: { ...doc.nodes, [node.id]: readyNode } };
const paper = { id: "paper-1", sourcePath: "/tmp/paper.pdf", contentHash: hash } as never;
const request = { artifactId: doc.artifactId, candidateModalities: ["semantic_graph"], evidenceIds: [span.id], nodeId: node.id, purpose: "explain_structure", requestId: "req", requestedArtifactCount: 1, signal: new AbortController().signal } as const;

// Keep source-validation tests independent of PDF parser implementations.
import { nodeWithIntent } from "./fixtures/visualizationControllerFixtures";

function deps(overrides: Record<string, unknown> = {}) {
  return {
    list: async () => [{ artifactId: doc.artifactId, thinReadingDocument: readyDoc }],
    getPaper: () => paper,
    readPdf: async () => bytes,
    getChunks: () => [{ page: 1, snippet: "quoted evidence continues" }],
    ...overrides
  };
}

test("binds submitted evidence to the current local PDF hash", async () => {
  const source = await prepareVisualizationSource(request, deps({ readPdf: vi.fn(async () => bytes) }));
  expect(source).toMatchObject({ kind: "local_pdf", paperId: "paper-1", documentHash: hash, evidence: [{ id: "evidence-1", page: 1, quote: "quoted evidence" }] });
});

test("forwards the explicitly selected graph subtype with the submitted evidence", async () => {
  const source = await prepareVisualizationSource({ ...request, graphSubtype: "concept_graph" }, deps());
  expect(source.intent.graphSubtype).toBe("concept_graph");
  expect(source.intent.candidateModalities).toEqual(["semantic_graph"]);
});

test.each([
  ["missing PDF", { readPdf: async () => { throw new Error("missing"); } }],
  ["changed PDF", { readPdf: async () => new Uint8Array([9]) }],
  ["unmatched excerpt", { getChunks: () => [{ page: 2, snippet: "different text" }] }]
])("rejects %s before source submission", async (_label, overrides) => {
  await expect(prepareVisualizationSource(request, deps(overrides as Record<string, unknown>))).rejects.toMatchObject({ reasonCode: "source_unavailable" });
});

test("classifies organization source restrictions as authorization recovery", async () => {
  await expect(prepareVisualizationSource(request, deps({ getPaper: () => ({
    ...paper, sourcePath: "org://private", libraryReference: { scopeType: "organization" }
  }) }))).rejects.toMatchObject({ reasonCode: "source_access_revoked" });
});
