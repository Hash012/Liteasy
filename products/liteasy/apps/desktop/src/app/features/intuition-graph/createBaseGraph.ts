import { validateKnowledgeOutline } from "../artifact-workflow/authoredArtifact";
import type { CompletedMultiPaperAnalysis } from "../paper-analysis/analysis.types";
import type { IntuitionGraphDocument, IntuitionGraphEdge, IntuitionGraphNode } from "./intuitionGraph.types";

function graphId(value: string) { return `graph-${value.replace(/[^A-Za-z0-9_-]/g, "-").replace(/^-+/, "g-")}`.slice(0, 120); }

export function createEvidenceBackedBaseGraph(input: {
  analysis: CompletedMultiPaperAnalysis;
  artifactId: string;
  workId: string;
}): IntuitionGraphDocument {
  const claims = input.analysis.claims.filter((claim) => claim.evidenceIds.length > 0).slice(0, 5);
  const fallbackEvidence = input.analysis.evidence.slice(0, 5);
  const rootEvidenceIds = claims[0]?.evidenceIds ?? fallbackEvidence.map((evidence) => evidence.id);
  const rootLabel = claims[0]?.text ?? input.analysis.run.query;
  const rootNode: IntuitionGraphNode = {
    id: "Thesis", status: "complete", kind: "thesis", baseLevel: 0, label: rootLabel,
    summary: claims[0]?.text ?? "当前检索到的论文证据摘要。", evidenceIds: rootEvidenceIds,
    source: { type: "paper", analysisRunId: input.analysis.run.id },
    expandable: true, tags: ["core-conclusion"]
  };
  const supportingClaims = claims.slice(1).map((claim, index): IntuitionGraphNode => ({
    id: `Claim-${index + 1}`, status: "complete", kind: "concept", baseLevel: 1, label: claim.text,
    summary: claim.text, evidenceIds: claim.evidenceIds, source: { type: "paper", analysisRunId: input.analysis.run.id },
    expandable: true, tags: [claim.stance]
  }));
  const evidenceNodes = (supportingClaims.length ? [] : fallbackEvidence).map((evidence, index): IntuitionGraphNode => ({
    id: `Evidence-${index + 1}`, status: "complete", kind: "evidence", baseLevel: 1, label: evidence.summary,
    summary: evidence.quote, evidenceIds: [evidence.id], source: { type: "paper", analysisRunId: input.analysis.run.id },
    expandable: false, tags: evidence.terms.slice(0, 4)
  }));
  const nodes = [rootNode, ...supportingClaims, ...evidenceNodes];
  const edges: IntuitionGraphEdge[] = nodes.slice(1).map((node, index) => ({
    id: `thesis-expands-${index + 1}`, sourceNodeId: "Thesis", targetNodeId: node.id, kind: "expands",
    label: "来源线索", evidenceIds: node.status === "complete" ? node.evidenceIds : []
  }));
  return {
    version: "liteasy-intuition-graph/v1", id: graphId(input.artifactId), workId: input.workId,
    rootNodeId: "Thesis", revision: 1, nodes, edges,
    provenance: { createdAt: input.analysis.run.completedAt, generatedBy: "rule", analysisRunId: input.analysis.run.id, traceId: input.artifactId }
  };
}

export function createOutlineGraph(input: {
  analysis: CompletedMultiPaperAnalysis;
  artifactId: string;
  workId: string;
  outline: Extract<import("../artifact-workflow/authoredArtifact").AuthoredArtifact, { kind: "outline" }>;
}): IntuitionGraphDocument {
  validateKnowledgeOutline(input.outline, input.analysis.evidence.map(evidence => evidence.quote).join("\n"));
  const allowed = new Set(input.analysis.evidence.map(evidence => evidence.id));
  if (input.outline.nodes.some(node => !node.evidenceIds.length || node.evidenceIds.some(id => !allowed.has(id)))) {
    throw new Error("图节点缺少有效的论文证据，请重试。");
  }
  const roots = input.outline.nodes.filter(node => node.parentId === null);
  const syntheticRoot = roots.length !== 1;
  const ids = new Map(input.outline.nodes.map((node, index) => [node.id, `node-${index + 1}`]));
  const depths = new Map<string, number>();
  const nodeById = new Map(input.outline.nodes.map(node => [node.id, node]));
  const depth = (id: string): number => {
    const cached = depths.get(id);
    if (cached !== undefined) return cached;
    const parent = nodeById.get(id)?.parentId;
    const value = parent ? depth(parent) + 1 : Number(syntheticRoot);
    depths.set(id, value);
    return value;
  };
  const nodes: IntuitionGraphNode[] = input.outline.nodes.map(node => ({
    id: ids.get(node.id)!, status: "complete", kind: node.parentId || syntheticRoot ? "concept" : "thesis",
    baseLevel: Math.min(4, depth(node.id)) as 0 | 1 | 2 | 3 | 4,
    label: node.label, summary: node.label, evidenceIds: node.evidenceIds,
    source: { type: "paper", analysisRunId: input.analysis.run.id }, expandable: true, tags: []
  }));
  if (syntheticRoot) nodes.unshift({
    id: "root", status: "complete", kind: "thesis", baseLevel: 0, label: input.outline.title,
    summary: input.outline.title, evidenceIds: [...new Set(roots.flatMap(node => node.evidenceIds))].slice(0, 100),
    source: { type: "paper", analysisRunId: input.analysis.run.id }, expandable: true, tags: []
  });
  const edges: IntuitionGraphEdge[] = input.outline.nodes.flatMap((node, index) => {
    const sourceNodeId = node.parentId ? ids.get(node.parentId) : syntheticRoot ? "root" : undefined;
    return sourceNodeId ? [{ id: `edge-${index + 1}`, sourceNodeId, targetNodeId: ids.get(node.id)!, kind: depth(node.id) > 4 ? "explains" as const : "expands" as const, evidenceIds: node.evidenceIds }] : [];
  });
  return {
    version: "liteasy-intuition-graph/v1", id: graphId(input.artifactId), workId: input.workId,
    rootNodeId: syntheticRoot ? "root" : ids.get(roots[0].id)!, revision: 1, nodes, edges,
    provenance: { createdAt: input.analysis.run.completedAt, generatedBy: "model", analysisRunId: input.analysis.run.id, traceId: input.artifactId }
  };
}
