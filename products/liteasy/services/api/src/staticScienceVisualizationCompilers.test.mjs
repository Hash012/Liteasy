import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { VisualizationArtifactCompilerRegistry } from "./visualizationArtifactCompiler.mjs";
import { productionStaticScienceVisualizationCompilers } from "./staticScienceVisualizationCompilers.mjs";

const fixture = JSON.parse(await readFile(new URL(
  "../../../../../development/test-data/thin-reading-multimodal/static-science-conformance.v1.json",
  import.meta.url
), "utf8"));

const staticModalities = ["biology_structure", "circuit", "physics_diagram", "semantic_graph"];
const catalog = {
  entries: staticModalities.map((modality) => ({
    enabled: true,
    generated: true,
    modality,
    skillId: productionStaticScienceVisualizationCompilers[modality]?.implementation?.skillId
  })),
  version: "liteasy.visualization-builtins/v1"
};

const reservation = {
  artifactId: "artifact-static-1",
  policyRevision: 1,
  reservationId: "reservation-static-1",
  reservedUnits: 1,
  routeId: "route-static-1"
};

function mergePatch(base, patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const output = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    output[key] = value && typeof value === "object" && !Array.isArray(value)
      ? mergePatch(base?.[key], value)
      : value;
  }
  return output;
}

function input(modality, proposal) {
  return {
    locale: "zh-CN",
    modality,
    nodeId: fixture.source.nodeId,
    proposal,
    reservation: { ...reservation, artifactId: `artifact-${modality}` },
    source: fixture.source
  };
}

test("provides a production compiler for every static catalog candidate", () => {
  assert.deepEqual(Object.keys(productionStaticScienceVisualizationCompilers).sort(), staticModalities);
});

test("compiles valid static science conformance proposals", async () => {
  const registry = new VisualizationArtifactCompilerRegistry({
    catalog,
    compilers: productionStaticScienceVisualizationCompilers,
    now: () => new Date("2026-08-10T08:00:00.000Z")
  });
  assert.deepEqual(registry.availableModalities().sort(), staticModalities);
  for (const modality of staticModalities) {
    const artifact = await registry.compile(input(modality, fixture.modalities[modality].valid));
    assert.equal(artifact.modality, modality);
    assert.equal(artifact.validation.outcome, "pass");
    assert.equal(artifact.implementation.skillId, catalog.entries.find((entry) => entry.modality === modality).skillId);
  }
});

test("rejects schema-valid proposals that fail static domain hard gates", async () => {
  const registry = new VisualizationArtifactCompilerRegistry({
    catalog,
    compilers: productionStaticScienceVisualizationCompilers,
    now: () => new Date("2026-08-10T08:00:00.000Z")
  });
  for (const modality of staticModalities) {
    const invalid = fixture.modalities[modality].invalid.domain;
    const proposal = mergePatch(fixture.modalities[modality].valid, invalid.patch);
    await assert.rejects(
      () => registry.compile(input(modality, proposal)),
      /visualization_hard_validation_failed/
    );
  }
});

test("honors explicit graph types and accepts evidence-supported feedback", async () => {
  const registry = new VisualizationArtifactCompilerRegistry({ catalog, compilers: productionStaticScienceVisualizationCompilers });
  const proposal = structuredClone(fixture.modalities.semantic_graph.valid);
  proposal.spec.payload.subtype = "architecture_diagram";
  proposal.spec.payload.edges.push({ id: "feedback", from: "end", to: "start", kind: "content", label: "feedback", evidenceClaimIds: ["claim-1"] });
  const request = input("semantic_graph", proposal);
  request.source = { ...request.source, intent: { ...request.source.intent, graphSubtype: "architecture_diagram" } };
  assert.match(registry.providerPayload("semantic_graph", request.source).prompt, /architecture_diagram/);
  const artifact = await registry.compile(request);
  assert.equal(artifact.spec.payload.subtype, "architecture_diagram");
  assert.equal(artifact.spec.payload.edges.length, 2);
  request.source.intent.graphSubtype = "concept_graph";
  assert.throws(() => registry.prepareProposal(request), /visualization_proposal_subtype_mismatch/);
});

test("checks mindmap roots and timeline order in the compiler", async () => {
  const registry = new VisualizationArtifactCompilerRegistry({ catalog, compilers: productionStaticScienceVisualizationCompilers });
  const mindmap = structuredClone(fixture.modalities.semantic_graph.valid);
  mindmap.spec.payload.subtype = "mindmap";
  await assert.rejects(() => registry.compile(input("semantic_graph", mindmap)), /visualization_hard_validation_failed/);
  mindmap.spec.payload.hierarchy = [{ parentId: "start", childId: "end" }];
  assert.equal((await registry.compile(input("semantic_graph", mindmap))).spec.payload.subtype, "mindmap");
  const timeline = structuredClone(fixture.modalities.semantic_graph.valid);
  timeline.spec.payload.subtype = "timeline";
  timeline.spec.payload.timeOrder = ["end", "start"];
  await assert.rejects(() => registry.compile(input("semantic_graph", timeline)), /visualization_hard_validation_failed/);
});
