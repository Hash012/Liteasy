import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { VisualizationArtifactCompilerRegistry } from "./visualizationArtifactCompiler.mjs";
import { productionStaticScienceVisualizationCompilers } from "./staticScienceVisualizationCompilers.mjs";
import { productionProcessRasterVisualizationCompilers } from "./processRasterVisualizationCompilers.mjs";

function providerWire(schema, value) {
  if (schema.anyOf) return value === undefined ? null : providerWire(schema.anyOf[0], value);
  if (schema.type === "array") {
    assert.ok(schema.items);
    return value.map((entry) => providerWire(schema.items, entry));
  }
  if (schema.type !== "object") return value;
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.properties).sort(), [...schema.required].sort());
  return Object.fromEntries(Object.entries(schema.properties)
    .map(([key, field]) => [key, providerWire(field, value[key])]));
}

const descriptors = {
  semantic_graph: productionStaticScienceVisualizationCompilers.semantic_graph,
  physics_process: productionProcessRasterVisualizationCompilers.physics_process,
  raster_illustration: productionProcessRasterVisualizationCompilers.raster_illustration
};
const registry = new VisualizationArtifactCompilerRegistry({
  compilers: descriptors,
  catalog: {
    version: "liteasy.visualization-builtins/v1",
    entries: Object.values(descriptors).map(({ modality, implementation }) => ({
      modality, enabled: true, generated: true, skillId: implementation.skillId
    }))
  }
});

for (const modality of Object.keys(descriptors)) {
  test(`validates and normalizes the actual strict ${modality} provider payload`, () => {
    const prefix = modality === "semantic_graph" ? "static-science" : "process-raster";
    const fixture = JSON.parse(readFileSync(new URL(
      `../../../../../development/test-data/thin-reading-multimodal/${prefix}-conformance.v1.json`, import.meta.url
    )));
    const canonical = fixture.modalities[modality].valid;
    const input = { modality, nodeId: fixture.source.nodeId, source: fixture.source };
    const { schema, schemaName } = registry.providerPayload(modality, input.source);
    assert.equal(schemaName, `liteasy_${modality}_proposal_v2`);
    const payload = structuredClone(canonical);
    if (modality === "physics_process") {
      payload.spec.payload.initialState = Object.entries(payload.spec.payload.initialState)
        .map(([name, value]) => ({ name, value }));
    }
    if (modality === "raster_illustration") {
      canonical.spec.payload.composition.width = payload.spec.payload.composition.width = 1024;
      canonical.spec.payload.composition.height = payload.spec.payload.composition.height = 1024;
      assert.ok(!schema.properties.spec.properties.payload.properties.asset);
    }
    const wire = providerWire(schema, payload);
    function prepare(value) {
      return registry.prepareProviderProposal({ ...input, proposal: JSON.stringify(value) });
    }
    assert.deepEqual(prepare(wire), canonical);
    assert.throws(() => prepare({ ...wire, extra: "invalid" }), /visualization_proposal_invalid/);
    const unsupportedEvidence = structuredClone(wire);
    unsupportedEvidence.evidenceBindings[0].evidenceIds = ["outside_source"];
    assert.throws(() => prepare(unsupportedEvidence), /visualization_proposal_evidence_invalid/);
    if (modality === "physics_process") {
      wire.spec.payload.initialState.push(wire.spec.payload.initialState[0]);
      assert.throws(() => prepare(wire), /visualization_proposal_invalid/);
    }
  });
}

test("managed route probe uses the formal schema and compiles the reply", async () => {
  const { VisualizationProviderGateway } = await import("./visualizationProviderGateway.mjs");
  const { VisualizationService } = await import("./visualizationService.mjs");
  const { productionVisualizationProviderAdapters } = await import("./visualizationStructuredProviderAdapter.mjs");
  const fixture = JSON.parse(readFileSync(new URL(
    "../../../../../development/test-data/thin-reading-multimodal/static-science-conformance.v1.json", import.meta.url
  )));
  const route = {
    routeId: "probe-route", providerId: "openai", endpoint: "https://provider.example/v1/responses",
    model: "fixture-model", operations: ["structured_generation", "validation"], modalities: ["semantic_graph"],
    dataClasses: ["paper"], region: "global", secretRef: "viz-secret:probe", priority: 1, enabled: false,
    timeoutMs: 1000, maxConcurrency: 1, revision: 1, circuitState: "closed", circuitFailures: 0, circuitOpenUntil: null
  };
  let evidenceId = "probe_evidence";
  const gateway = new VisualizationProviderGateway({
    managedConnections: true,
    adapters: productionVisualizationProviderAdapters,
    secretStore: { async resolve() { return "fake-probe-key"; } },
    dnsLookup: async () => [{ address: "8.8.8.8", family: 4 }],
    async fetchImpl(_url, { body }) {
      const { input, text: { format } } = JSON.parse(body);
      assert.equal(format.name, "liteasy_semantic_graph_proposal_v2");
      assert.equal(format.strict, true);
      assert.match(input, /probe_evidence/);
      const proposal = fixture.modalities.semantic_graph.valid;
      const graph = structuredClone(proposal);
      for (const binding of graph.evidenceBindings) binding.evidenceIds = [evidenceId];
      for (const claim of graph.spec.payload.claims) claim.evidenceIds = [evidenceId];
      const response = Response.json({ output_text: JSON.stringify(providerWire(format.schema, graph)) });
      Object.defineProperty(response, "peerAddress", { value: "8.8.8.8" });
      return response;
    }
  });
  const service = new VisualizationService({
    gateway, compilerRegistry: registry, repository: { async getProviderRoute() { return route; } },
    authorizeDocument: async () => ({ allowed: false }), validateArtifact: async () => ({ outcome: "pass" })
  });
  const check = () => service.testProviderRoute({ subjectId: "admin", roles: ["platform_admin"] }, {
    routeId: route.routeId, expectedRevision: 1, reason: "Run contract test", idempotencyKey: "probe-test-0001", traceId: "trace"
  });
  assert.deepEqual((await check()).checks, [{ modality: "semantic_graph", version: 2, passed: true }]);
  evidenceId = "fabricated";
  assert.deepEqual((await check()).checks, [{
    modality: "semantic_graph", version: 2, passed: false, code: "visualization_provider_contract_invalid"
  }]);
});

test("raster route probe compiles an evidence-bound plan and rejects invalid style or dimensions", async () => {
  const { visualizationContractProbe } = await import("./visualizationProviderContractProbe.mjs");
  const probe = visualizationContractProbe(registry, "raster_illustration");
  const plan = JSON.parse(readFileSync(new URL(
    "../../../../../development/test-data/thin-reading-multimodal/process-raster-conformance.v1.json", import.meta.url
  ))).modalities.raster_illustration.valid;
  plan.evidenceBindings[0].evidenceIds = ["probe_evidence"];
  const payload = plan.spec.payload;
  payload.composition.width = payload.composition.height = 1024;
  payload.labels[0].text = plan.semanticObjects[0].label = "FILTER";
  const validate = () => probe.validate(JSON.stringify(providerWire(probe.payload.schema, plan)));
  await validate();
  payload.styleLock.prohibitDecorativeClaims = false;
  await assert.rejects(validate, /visualization_proposal_invalid/);
  payload.styleLock.prohibitDecorativeClaims = true;
  payload.composition.width = 512;
  await assert.rejects(validate, /visualization_proposal_invalid/);
});
