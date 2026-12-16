import { describe, expect, test } from "vitest";
import type { SemanticGraphSpecV1 } from "../app/features/visualization/visualizationArtifact.types";
import { validateSemanticGraph } from "../app/features/visualization/kernels/semanticGraphKernel";

const validFlowchartFixture = {
  subtype: "flowchart",
  nodes: [
    { id: "start", label: "输入", kind: "step", objectPath: ["start"], evidenceClaimIds: ["claim-1"] },
    { id: "end", label: "输出", kind: "step", objectPath: ["end"], evidenceClaimIds: ["claim-1"] }
  ],
  edges: [{ id: "edge-1", from: "start", to: "end", kind: "precedes", evidenceClaimIds: ["claim-1"] }],
  groups: [],
  hierarchy: [],
  timeOrder: [],
  claims: [{ id: "claim-1", text: "输入先于输出", evidenceIds: ["evidence-1"] }]
} as const satisfies SemanticGraphSpecV1;

describe("validateSemanticGraph", () => {
  test("keeps a feedback cycle in a flowchart", () => {
    const result = validateSemanticGraph({
      ...validFlowchartFixture,
      edges: [
        { id: "e1", from: "start", to: "end", kind: "precedes", evidenceClaimIds: ["claim-1"] },
        { id: "e2", from: "end", to: "start", kind: "precedes", evidenceClaimIds: ["claim-1"] }
      ]
    });
    expect(result.layout.edges).toHaveLength(2);
    expect(result.layout.nodes[0].x).not.toBe(result.layout.nodes[1].x);
  });

  test("accepts architecture and concept graphs and keeps mindmap hierarchy a tree", () => {
    for (const subtype of ["architecture_diagram", "concept_graph"] as const) {
      expect(validateSemanticGraph({ ...validFlowchartFixture, subtype }).semanticObjects).toHaveLength(2);
    }
    expect(() => validateSemanticGraph({ ...validFlowchartFixture, subtype: "mindmap", hierarchy: [] })).toThrow("semantic_graph_hierarchy_invalid");
  });

  test("requires factual graph objects to bind to evidence claims", () => {
    expect(() => validateSemanticGraph({
      ...validFlowchartFixture,
      nodes: [{ id: "start", label: "输入", kind: "step", objectPath: ["start"], evidenceClaimIds: [] }]
    })).toThrow("semantic_graph_evidence_missing");
  });
});

test("explicit cross-links do not hide the parent links of a mindmap", () => {
  const graph = validateSemanticGraph({
    ...validFlowchartFixture, subtype: "mindmap",
    nodes: [...validFlowchartFixture.nodes, { ...validFlowchartFixture.nodes[0], id: "mid", objectPath: ["mid"] }],
    hierarchy: [{ parentId: "start", childId: "mid" }, { parentId: "mid", childId: "end" }]
  });
  expect(graph.layout.edges).toHaveLength(3);
});
