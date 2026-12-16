import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createExternalRetrievalConnectors } from "../src/externalRetrievalConnectors.mjs";
import { PostgresCloudModelUsageRepository } from "../src/cloudModelUsageRepository.mjs";
import { ModelProxyService } from "../src/modelProxyService.mjs";
import { createModelUpstreamProviders, probeMeteredModel } from "../src/modelUpstreamProviders.mjs";
import { PostgresProviderCredentialRepository, retrievalCredentialRef } from "../src/providerCredentialRepository.mjs";
import { createProviderSecretCipher } from "../src/providerSecretCipher.mjs";
import { VisualizationProviderGateway } from "../src/visualizationProviderGateway.mjs";
import { PostgresVisualizationRepository } from "../src/visualizationRepository.mjs";
import { VisualizationService } from "../src/visualizationService.mjs";
import { productionVisualizationProviderAdapters } from "../src/visualizationStructuredProviderAdapter.mjs";

export async function verifyProviderConfiguration(pool) {
  const masterKey = randomBytes(32).toString("base64");
  const credentials = new PostgresProviderCredentialRepository(pool, createProviderSecretCipher(masterKey));
  const secondInstance = new PostgresProviderCredentialRepository(pool, createProviderSecretCipher(masterKey));
  const principal = { subjectId: "provider-test-admin", roles: ["platform_admin"] };
  const metadata = () => ({ idempotencyKey: randomUUID(), reason: "Verify provider configuration", traceId: "trace_provider_integration" });
  const route = {
    circuitFailures: 0, circuitOpenUntil: null, circuitState: "closed",
    enabled: true, endpoint: "https://legacy.example/v1/responses",
    dataClasses: ["paper"], modalities: ["semantic_graph"], operations: ["structured_generation", "validation"],
    providerId: "openai", routeId: "verified-legacy-route", model: "legacy-model", priority: 1000,
    maxConcurrency: 1, timeoutMs: 5000, region: "global", secretRef: "viz-secret:legacy-route", revision: 1
  };
  await new PostgresVisualizationRepository(pool).saveProviderRoute({
    ...metadata(), route, expectedRevision: 0, updatedBy: principal.subjectId
  });
  const imports = await Promise.all([credentials, secondInstance].map((instance) => instance.importLegacy(() => ({
    visualization: { [route.secretRef]: "legacy-viz-key" }, allowedHostnames: ["legacy.example"],
    chat: { apiKey: "legacy-chat-key", baseUrl: "https://chat.example/v1", model: "legacy-chat" },
    retrieval: "legacy-retrieval-key"
  }))));
  assert.equal(imports.filter(({ imported }) => imported).length, 1);
  assert.equal(await secondInstance.resolve(route.secretRef, route.endpoint, "llm"), "legacy-viz-key");
  assert.equal((await secondInstance.resolveChat()).model, "legacy-chat");
  assert.equal(await secondInstance.resolveOptionalRetrieval(), "legacy-retrieval-key");

  const requestKeys = [];
  const meteredProvider = (connection) => createModelUpstreamProviders({ providers: { openai: connection } }, {
    async fetchImpl(endpoint, init) {
      const request = JSON.parse(init.body);
      requestKeys.push(init.headers.Authorization);
      const usage = { input_tokens: 10, output_tokens: 5, input_tokens_details: { cached_tokens: 1 } };
      if (endpoint.endsWith("/input_tokens")) return Response.json({ input_tokens: 10 });
      const result = { status: "completed", output_text: request.model, usage };
      if (!request.stream) return Response.json(result);
      return new Response([
        { type: "response.output_text.delta", delta: "OK" },
        { type: "response.completed", response: result }
      ].map((event) => "data: " + JSON.stringify(event) + "\n\n").join(""));
    }
  }).openai;
  const transport = { validateEndpoint: async (url) => assert.equal(url.origin, "https://managed.example"),
    probeChat: (connection) => probeMeteredModel(meteredProvider(connection)) };
  const mutate = (action, fields, envelope = metadata()) =>
    credentials.mutate(action, { ...envelope, ...fields }, principal.subjectId, transport);

  const input = { name: "New connection", apiKey: "first-managed-key", baseUrl: "https://managed.example/v1", purpose: "llm" };
  const createEnvelope = metadata();
  await mutate("connection_create", input, createEnvelope);
  await mutate("connection_create", input, createEnvelope);
  await assert.rejects(mutate("connection_create", { ...input, apiKey: "different-key" }, createEnvelope),
    { code: "idempotency_key_reused" });
  const state = await credentials.list();
  const connection = state.connections.find(({ name }) => name === input.name);
  assert.equal(connection.configured, true);
  assert.equal(state.connections.filter(({ name }) => name === input.name).length, 1);
  const { reference, origin, revision } = connection;
  await assert.rejects(credentials.resolve(reference, "https://other.example/v1/responses", "llm"), { code: "provider_credential_not_found" });
  await assert.rejects(mutate("connection_create", { ...input, name: "Duplicate image", purpose: "image" }), { code: "provider_secret_purpose_conflict" });
  await mutate("connection_create", { ...input, name: "Image connection", purpose: "image", apiKey: "image-managed-key" });
  const imageConnection = (await credentials.list()).connections.find(({ name }) => name === "Image connection");
  await assert.rejects(credentials.resolve(imageConnection.reference, origin + "/v1/responses", "llm"), { code: "provider_credential_not_found" });

  await mutate("chat_create", { reference, origin, model: "new-chat" });
  let candidate = (await credentials.list()).chatModels.find(({ model }) => model === "new-chat");
  await assert.rejects(mutate("chat_enable", { id: candidate.id, expectedRevision: candidate.revision }), { code: "provider_model_test_required" });
  const result = await mutate("chat_test", { id: candidate.id, expectedRevision: candidate.revision });
  assert.equal(result.passed, true);
  assert.deepEqual(requestKeys.splice(0), Array(3).fill("Bearer first-managed-key"));
  candidate = (await credentials.list()).chatModels.find(({ model }) => model === "new-chat");
  await mutate("chat_enable", { id: candidate.id, expectedRevision: candidate.revision });
  const model = new ModelProxyService({
    loadPolicy: async () => ({ defaultProvider: "openai" }),
    resolveProvider: async () => meteredProvider(await secondInstance.resolveChat()),
    usageRepository: {
      reserve: async () => ({ reservedTokens: 1000 }), submit: async () => {},
      finish: async (_id, usage) => assert.equal(usage.cachedTokens, 1)
    }
  });
  assert.equal((await model.generate({ prompt: "public fixture" }, { requestId: randomUUID(), subjectId: "test-user" })).answer, "new-chat");
  assert.deepEqual(requestKeys.splice(0), Array(2).fill("Bearer first-managed-key"));

  const initiallyActive = (await credentials.list()).chatModels.find(({ id }) => id === candidate.id);
  await assert.rejects(mutate("chat_delete", { id: initiallyActive.id, expectedRevision: initiallyActive.revision }), { code: "provider_model_in_use" });
  await mutate("chat_create", { reference, origin, model: "delete-chat" });
  const disposable = (await credentials.list()).chatModels.find(({ model }) => model === "delete-chat");
  await mutate("chat_test", { id: disposable.id, expectedRevision: disposable.revision });
  requestKeys.splice(0);
  await mutate("chat_enable", { id: disposable.id, expectedRevision: disposable.revision + 1 });
  const activeChat = (await credentials.list()).chatModels.find(({ id }) => id === disposable.id);
  const meter = new PostgresCloudModelUsageRepository(pool, { meteringEnabled: true });
  const activeRequest = randomUUID();
  await meter.reserve({ requestId: activeRequest, subject: "delete-model-test", chatModelId: activeChat.id });
  await mutate("chat_disable", { id: activeChat.id, expectedRevision: activeChat.revision });
  const removeChat = { id: activeChat.id, expectedRevision: activeChat.revision + 1 };
  await assert.rejects(mutate("chat_delete", removeChat), { code: "provider_model_in_use" });
  await meter.finish(activeRequest);
  const deleteEnvelope = metadata();
  assert.deepEqual(await mutate("chat_delete", removeChat, deleteEnvelope), await mutate("chat_delete", removeChat, deleteEnvelope));
  assert.equal((await credentials.list()).chatModels.some(({ id }) => id === activeChat.id), false);
  assert.equal((await pool.query("SELECT chat_model_id FROM cloud_model_requests WHERE request_id = $1", [activeRequest])).rows[0].chat_model_id, activeChat.id);

  const previousChat = (await credentials.list()).chatModels.find(({ id }) => id === candidate.id);
  await mutate("chat_enable", { id: previousChat.id, expectedRevision: previousChat.revision });

  const repository = new PostgresVisualizationRepository(pool, { managedConnections: true });
  const providerCalls = [];
  const gateway = new VisualizationProviderGateway({
    managedConnections: true, adapters: productionVisualizationProviderAdapters, secretStore: secondInstance,
    dnsLookup: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async (url, { headers, body }) => {
      providerCalls.push({ url, authorization: headers.Authorization, model: JSON.parse(body).model });
      const result = url.endsWith("/images/generations")
        ? { data: [{ b64_json: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64") }] }
        : { output_text: "{}" };
      const response = Response.json(result);
      Object.defineProperty(response, "peerAddress", { value: "8.8.8.8" });
      return response;
    }
  });
  const service = new VisualizationService({
    repository, gateway, authorizeDocument: async () => ({ allowed: false }),
    validateArtifact: async () => ({ outcome: "pass" })
  });
  const imageRoute = {
    ...route, routeId: "verified-image-route", enabled: false, model: "illustration",
    endpoint: origin + "/v1/images/generations", secretRef: imageConnection.reference,
    operations: ["image_generation", "validation"], modalities: ["raster_illustration"]
  };
  await service.saveProviderRoute(principal, { ...metadata(), route: imageRoute, expectedRevision: 0 });
  const enableImage = () => service.saveProviderRoute(principal, {
    ...metadata(), route: { ...imageRoute, enabled: true }, expectedRevision: 1
  });
  await assert.rejects(enableImage(), { code: "visualization_route_test_required" });
  const testImage = () => service.testProviderRoute(principal, { ...metadata(), routeId: imageRoute.routeId, expectedRevision: 1 });
  assert.ok((await testImage()).probe.capabilities.includes("image_generation"));
  assert.deepEqual(providerCalls.pop(), { url: imageRoute.endpoint, authorization: "Bearer image-managed-key", model: "illustration" });

  await mutate("credential_set", { reference: imageConnection.reference, expectedRevision: imageConnection.revision, apiKey: "rotated-image-key" });
  await assert.rejects(enableImage(), { code: "visualization_route_test_required" });
  await mutate("credential_set", { reference, expectedRevision: revision, apiKey: "rotated-managed-key" });
  assert.equal((await model.generate({ prompt: "public fixture" }, { requestId: randomUUID(), subjectId: "test-user" })).answer, "new-chat");
  assert.deepEqual(requestKeys.splice(0), Array(2).fill("Bearer rotated-managed-key"));
  assert.ok((await testImage()).probe.reachable);
  assert.equal(providerCalls.pop().authorization, "Bearer rotated-image-key");
  assert.equal((await enableImage()).route.enabled, true);

  const structuredRoute = {
    ...route, routeId: "verified-structured-route", enabled: false,
    endpoint: origin + "/v1/responses", secretRef: reference, priority: 10
  };
  await service.saveProviderRoute(principal, { ...metadata(), route: structuredRoute, expectedRevision: 0 });
  const enableStructured = () => service.saveProviderRoute(principal, {
    ...metadata(), route: { ...structuredRoute, enabled: true }, expectedRevision: 1
  });
  // A simple transport success is no longer sufficient.
  assert.equal((await service.testProviderRoute(principal, {
    ...metadata(), routeId: structuredRoute.routeId, expectedRevision: 1
  })).probe.reachable, true);
  await assert.rejects(enableStructured(), { code: "visualization_route_test_required" });
  const contractProbe = { ...metadata(), actorId: principal.subjectId, routeId: structuredRoute.routeId, expectedRevision: 1 };
  const claim = await repository.claimProviderProbe(contractProbe);
  const proof = await repository.recordProviderProbe({
    ...contractProbe,
    credentialRevision: claim.credentialRevision,
    result: {
      authenticated: true, reachable: true, capabilities: ["structured_generation", "validation"],
      checks: [{ modality: "semantic_graph", version: 2, passed: true }]
    }
  });
  assert.equal(proof.probe.checks[0].passed, true);
  assert.equal((await enableStructured()).route.enabled, true);

  const visualizationSubject = "provider-test-visualization-user";
  await repository.setEntitlement(visualizationSubject, {
    ...metadata(), grantedBy: principal.subjectId, expectedRevision: 0,
    allowed: true, explicitRequestsAllowed: true, allowedModalities: ["semantic_graph", "raster_illustration"]
  });
  await repository.setQuotaPolicy(visualizationSubject, {
    ...metadata(), updatedBy: principal.subjectId, expectedRevision: 0,
    dailyUnits: 10, monthlyUnits: 100, maxConcurrency: 1, timezone: "Asia/Shanghai"
  });
  const capability = await repository.capability(visualizationSubject);
  assert.deepEqual(capability.availableModalities, ["semantic_graph"]);
  assert.equal(capability.serviceAvailable, true);

  const higherPriorityRoute = {
    ...structuredRoute, routeId: "verified-ineligible-route", providerId: "openai-compatible", priority: 1
  };
  const unmanagedRepository = new PostgresVisualizationRepository(pool);
  await unmanagedRepository.saveProviderRoute({
    ...metadata(), route: { ...higherPriorityRoute, enabled: true }, expectedRevision: 0, updatedBy: principal.subjectId
  });
  await pool.query(
    "UPDATE visualization_cost_policies SET enabled = false WHERE provider_id = $1 AND modality = $2 AND operation = $3 AND data_class = $4",
    [higherPriorityRoute.providerId, "semantic_graph", "structured_generation", "paper"]
  );
  const allocation = await repository.reserve(visualizationSubject, {
    ...metadata(), modality: "semantic_graph", operation: "structured_generation", dataClass: "paper", requestedBy: "explicit"
  });
  assert.equal(allocation.reservation.routeId, structuredRoute.routeId);
  assert.equal(allocation.reservation.reservedUnits, 1);

  const retrievalHeaders = [];
  const retrieval = createExternalRetrievalConnectors({
    contactEmail: "provider-test@example.com", timeoutMs: 1000,
    resolveSemanticScholarKey: () => secondInstance.resolveOptionalRetrieval()
  }, { fetchImpl: async (_url, init) => {
    retrievalHeaders.push(init.headers["x-api-key"]);
    return Response.json({ data: [] });
  } });
  const search = () => retrieval.semantic_scholar({ baseUrl: "https://api.semanticscholar.org/graph/v1/paper/search" },
    { query: "public fixture", limit: 1 });
  await search();
  await mutate("credential_set", {
    reference: retrievalCredentialRef, expectedRevision: (await credentials.list()).retrieval.revision, apiKey: null
  });
  await search();
  assert.deepEqual(retrievalHeaders, ["legacy-retrieval-key", undefined]);
  await secondInstance.importLegacy(() => assert.fail("legacy configuration read after import"));
  assert.equal(await secondInstance.resolveOptionalRetrieval(), undefined);
  const persisted = await pool.query(
    "SELECT (SELECT jsonb_agg(p) FROM provider_credentials p) AS credentials, " +
    "(SELECT jsonb_agg(a) FROM audit_events a WHERE action LIKE 'provider_%') AS audit, " +
    "(SELECT jsonb_agg(i) FROM idempotency_records i WHERE operation LIKE 'provider-%') AS replay"
  );
  const projection = JSON.stringify({ admin: await credentials.list(), persisted: persisted.rows[0] });
  for (const key of [input.apiKey, "image-managed-key", "rotated-image-key", "rotated-managed-key", "legacy-viz-key", "legacy-chat-key", "legacy-retrieval-key"]) {
    assert.equal(projection.includes(key), false);
  }
}
