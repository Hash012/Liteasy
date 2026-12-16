import assert from "node:assert/strict";
import { Readable, Writable } from "node:stream";
import test from "node:test";
import { IdentityError } from "./identityVerifier.mjs";
import { LibraryAuthorizationError } from "./libraryAuthorization.mjs";
import { LibraryRepositoryError } from "./libraryRepository.mjs";
import { ModelProxyError } from "./modelProxyService.mjs";
import { PdfUploadError } from "./pdfUploadService.mjs";
import { createCloudRequestHandler } from "./server.mjs";
import { VisualizationServiceError } from "./visualizationService.mjs";
import { DeviceControlService, emptyDeviceState } from "../../../packages/device-control/src/service.mjs";
import { randomBytes, randomUUID } from "node:crypto";

function request(method, url, body, authorization = "Bearer valid") {
  const stream = Readable.from(body === undefined ? [] : [JSON.stringify(body)]);
  stream.method = method;
  stream.url = url;
  stream.headers = {
    authorization,
    ...(/^\/v1\/model\/generate(?:-stream)?$/.test(url) ? { "x-idempotency-key": randomUUID() } : {}),
    ...(body === undefined ? {} : { "content-type": "application/json" })
  };
  return stream;
}

function response() {
  const result = new Writable({
    write(chunk, _encoding, callback) {
      this.body = Buffer.concat([this.body, Buffer.from(chunk)]);
      callback();
    }
  });
  result.body = Buffer.alloc(0);
  result.writeHead = function writeHead(status, headers) {
    this.status = status;
    this.headers = headers;
  };
  return result;
}

function jsonBody(result) {
  return JSON.parse(result.body.toString("utf8"));
}

test("supplier configuration uses the admin client, platform role and fresh MFA", async () => {
  const instance = runtime();
  const config = internalConfig();
  config.identity.adminClientId = "admin-client";
  instance.identityVerifier.verifyAuthorizationHeader = async (header, audience, clientId) => {
    assert.equal(audience, "liteasy-admin");
    assert.equal(clientId, "admin-client");
    const subject = header.split(" ")[1];
    return { subject, audience, authenticationMethods: ["mfa"], authTime: Date.now() / 1000 - (subject === "stale" ? 3660 : 0) };
  };
  instance.platformAdminRepository.principal = async ({ subject }) => ({
    subjectId: subject, roles: subject === "reader" ? ["feedback_operator"] : ["platform_admin"]
  });
  let written = 0;
  instance.providerCredentials = {
    list: async () => ({ available: true, connections: [{ configured: true }] }),
    mutate: async (action, input, actorId) => {
      written++;
      assert.equal(actorId, "current");
      assert.equal(action, "credential_set");
      assert.equal(input.apiKey, "sample-retrieval-key");
      return { saved: true };
    }
  };
  const handler = createCloudRequestHandler(instance, config);
  const base = "/v1/admin/provider-connections";
  const input = { action: "credential_set", reference: "retrieval:semantic-scholar", expectedRevision: 0,
    apiKey: "sample-retrieval-key", reason: "Add retrieval key", idempotencyKey: randomUUID() };
  const send = async (subject, method, path, body) => {
    const result = response();
    await handler(request(method, path, body, "Bearer " + subject), result);
    return result;
  };
  assert.equal((await send("reader", "GET", base)).status, 403);
  assert.equal((await send("stale", "POST", base + "/mutate", input)).status, 403);
  assert.equal((await send("current", "POST", base + "/mutate", { ...input, unknown: true })).status, 400);
  assert.deepEqual(jsonBody(await send("current", "POST", base + "/mutate", input)), { saved: true });
  assert.equal(written, 1);
  assert.deepEqual(jsonBody(await send("current", "GET", base)), { available: true, connections: [{ configured: true }] });
});

test("inbox routes bind desktop subject and separately authorize admin actions with fresh MFA", async () => {
  const instance = runtime();
  const config = internalConfig();
  config.identity.desktopClientId = "desktop-client";
  config.identity.adminClientId = "admin-client";
  const seen = [];
  instance.identityVerifier.verifyAuthorizationHeader = async (header, audience, clientId) => {
    assert.equal(clientId, audience === "liteasy-admin" ? "admin-client" : "desktop-client");
    const subject = header?.split(" ")[1];
    if (!subject || (audience === "liteasy-admin") === (subject === "desktop")) throw new IdentityError("access_token_audience_mismatch", 403);
    return { subject, audience, authenticationMethods: ["mfa"], authTime: Date.now() / 1000 - (subject === "stale" ? 3660 : 0) };
  };
  instance.platformAdminRepository.principal = async ({ subject }) => ({ subjectId: subject, roles: [subject === "feedback" ? "feedback_operator" : "notification_publisher"] });
  instance.inboxRepository = {
    summary: async (subject) => { seen.push(subject); return { unreadCount: 2 }; },
    changeNotice: async (actor, input, action) => { seen.push([actor.subjectId, input, action]); return { notice: {} }; },
    adminFeedback: async () => ({ items: [], next: null })
  };
  const handler = createCloudRequestHandler(instance, config);
  async function send(subject, path, body) {
    const reply = response();
    await handler(request(body === undefined ? "GET" : "POST", path, body, `Bearer ${subject}`), reply);
    return { status: reply.status, body: jsonBody(reply) };
  }
  const payload = { id: randomUUID(), expectedRevision: 1 };
  const publishPath = "/v1/admin/inbox/notices/publish";
  assert.deepEqual(await send("desktop", "/v1/inbox/summary?subjectId=somebody-else"), { status: 200, body: { unreadCount: 2 } });
  assert.equal((await send("desktop", publishPath, payload)).status, 403);
  assert.equal((await send("feedback", publishPath, payload)).body.code, "inbox_permission_required");
  assert.equal((await send("publisher", "/v1/admin/inbox/feedback")).body.code, "inbox_permission_required");
  assert.equal((await send("stale", publishPath, payload)).body.code, "fresh_authentication_required");
  assert.equal((await send("publisher", publishPath, { ...payload, actorId: "forged" })).body.code, "inbox_input_invalid");
  assert.equal((await send("desktop", "/v1/inbox/feedback?after=9223372036854775808")).body.code, "inbox_cursor_invalid");
  assert.equal((await send("publisher", publishPath, payload)).status, 200);
  assert.equal((await send("feedback", "/v1/admin/inbox/feedback")).status, 200);
  assert.deepEqual(seen, ["desktop", ["publisher", payload, "publish"]]);
});

test("staging admin identity and inbox writes agree on the one-hour MFA window", async () => {
  const instance = runtime();
  const config = { ...internalConfig(), environment: "staging" };
  const authTime = Date.now() / 1000;
  const sessions = {
    recent: { authenticationMethods: ["pwd", "mfa"], authTime: authTime - 3540 },
    stale: { authenticationMethods: ["pwd", "mfa"], authTime: authTime - 3660 },
    password: { authenticationMethods: ["pwd"], authTime }
  };
  instance.identityVerifier.verifyAuthorizationHeader = async (header, audience) => {
    const subject = header.split(" ")[1];
    return { ...sessions[subject], audience, subject };
  };
  instance.platformAdminRepository.principal = async ({ subject }) => ({ subjectId: subject, roles: ["notification_publisher"] });
  instance.inboxRepository = { changeNotice: async () => ({ notice: {} }) };
  const handler = createCloudRequestHandler(instance, config);

  for (const [subject, code] of [["recent", null], ["stale", "fresh_authentication_required"], ["password", "mfa_required"]]) {
    const token = `Bearer ${subject}`;
    const identity = response();
    await handler(request("GET", "/v1/admin/me", undefined, token), identity);
    assert.equal(identity.status, 200);
    assert.equal(jsonBody(identity).authentication.fresh, code === null);

    const mutation = response();
    await handler(request("POST", "/v1/admin/inbox/notices/publish", { id: randomUUID(), expectedRevision: 1 }, token), mutation);
    assert.equal(mutation.status, code ? 403 : 200);
    if (code) assert.equal(jsonBody(mutation).code, code);
  }
});

test("device routes bind audience, client, account and per-device proof before pairing or claiming tasks", async () => {
  const states = new Map(); const instance = runtime();
  instance.deviceControlService = new DeviceControlService({ async transaction(subject, operation) {
    const state = structuredClone(states.get(subject) ?? emptyDeviceState()); const result = operation(state); states.set(subject, state); return result;
  } });
  instance.identityVerifier.verifyAuthorizationHeader = async (header, audience, clientId) => {
    assert.equal(clientId, `${audience}-public`);
    if (header !== `Bearer ${audience}`) throw new IdentityError("access_token_audience_mismatch", 403);
    return { subject: "owner" };
  };
  const config = internalConfig(); config.identity.desktopClientId = "liteasy-desktop-public"; config.identity.mobileClientId = "liteasy-mobile-public";
  const handler = createCloudRequestHandler(instance, config);
  const desktop = { deviceId: randomUUID(), secret: randomBytes(32).toString("base64url"), name: "Desktop", capabilities: ["sync-library"] };
  const mobile = { deviceId: randomUUID(), secret: randomBytes(32).toString("base64url"), name: "Phone", capabilities: [] };
  async function invoke(kind, path, body, device, token = `liteasy-${kind}`) {
    const input = request(body === undefined ? "GET" : "POST", `/v1/${kind}/${path}`, body, `Bearer ${token}`);
    if (device) { input.headers["x-liteasy-device-id"] = device.deviceId; input.headers["x-liteasy-device-secret"] = device.secret; }
    const output = response(); await handler(input, output); return output;
  }
  assert.equal((await invoke("desktop", "devices/register", desktop)).status, 200);
  assert.equal((await invoke("mobile", "devices/register", mobile)).status, 200);
  const code = jsonBody(await invoke("desktop", "devices/pair-code", {}, desktop)).code;
  assert.equal((await invoke("mobile", "pairs", { code }, mobile)).status, 200);
  const created = await invoke("mobile", "tasks", { operationId: randomUUID(), desktopId: desktop.deviceId, kind: "sync-library" }, mobile);
  assert.equal(created.status, 200);
  assert.equal((await invoke("desktop", "tasks/claim", {}, desktop, "liteasy-mobile")).status, 403);
  assert.equal((await invoke("desktop", "tasks/claim", {}, { ...desktop, secret: mobile.secret })).status, 403);
  const claimed = jsonBody(await invoke("desktop", "tasks/claim", {}, desktop)); assert.equal(claimed.task.taskId, jsonBody(created).task.taskId);
  assert.equal(jsonBody(await invoke("mobile", `tasks/${claimed.task.taskId}`, undefined, mobile)).task.taskId, claimed.task.taskId);
  assert.equal((await invoke("mobile", `tasks/${claimed.task.taskId}`, undefined, { ...mobile, secret: "invalid" })).status, 403);
  const listed = jsonBody(await invoke("mobile", "tasks", undefined, mobile));
  assert.equal("leaseToken" in listed.tasks[0], false); assert.equal(JSON.stringify(listed).includes(desktop.secret), false);
});

function internalConfig() {
  return {
    allowedOrigins: [],
    database: { sslMode: "verify-full" },
    environment: "production",
    identity: {
      intuechoServiceClientId: "intuecho-organization-service",
      visualizationServiceClientId: "liteasy-visualization-service"
    },
    s3: { region: "test" }
  };
}

function runtime() {
  const calls = [];
  return {
    accountLifecycleService: {
      async setStatus(principal, identity, input) {
        calls.push({ accountStatus: input, identity, principal });
        return {
          account: { status: input.status, subjectId: input.subjectId },
          sessionRevocation: { allSessionsRevoked: input.status !== "active", audiences: [] }
        };
      }
    },
    agentArtifactRepository: {
      async get(subjectId, artifactId) {
        calls.push({ agentArtifactGet: artifactId, subjectId });
        if (artifactId === "other-owner") throw new LibraryRepositoryError("agent_artifact_not_found", 404);
        return { artifact: { artifactId }, revision: 7 };
      },
      async list(subjectId) {
        calls.push({ agentArtifactList: true, subjectId });
        return { artifacts: [] };
      },
      async remove(subjectId, artifactId, traceId) {
        calls.push({ agentArtifactRemove: artifactId, subjectId, traceId });
        return { artifactId, deleted: true, path: `liteasy://agent-artifacts/${artifactId}` };
      },
      async rename(subjectId, artifactId, title, traceId) {
        calls.push({ agentArtifactRename: { artifactId, title }, subjectId, traceId });
        return { artifact: { artifactId, title }, revision: 2 };
      },
      async save(subjectId, body, traceId) {
        calls.push({ agentArtifactSave: body, subjectId, traceId });
        return {
          artifact: body,
          path: `liteasy://agent-artifacts/${body.artifactId}`,
          revision: 1
        };
      }
    },
    calls,
    identityVerifier: {
      async verifyAuthorizationHeader(header, audience) {
        calls.push({ audience, header });
        return {
          audience,
          authenticationMethods: ["pwd", "mfa"],
          authTime: Math.floor(Date.now() / 1000) - 10,
          emailVerified: true,
          subject: audience === "liteasy-admin" ? "admin_1" : "user_1"
        };
      },
      async verifyServiceAuthorizationHeader(header, requirement) {
        calls.push({ requirement, serviceHeader: header });
        return {
          audience: "liteasy-internal",
          clientId: requirement.clientId,
          scopes: [requirement.requiredScope],
          subject: "intuecho-service"
        };
      }
    },
    externalKnowledgeService: {
      async download(principal, input) {
        calls.push({ externalPdf: input, principal });
        return {
          byteLength: 9,
          bytesBase64: Buffer.from("%PDF-test").toString("base64"),
          contentHash: "a".repeat(64),
          contentType: "application/pdf",
          finalUrl: "https://papers.example/paper.pdf",
          sourceId: input.sourceId
        };
      },
      async search(principal, input) {
        calls.push({ externalKnowledge: input, principal });
        return { retrieval: { attempts: 1, id: "retrieval_1", reused: false, status: "completed" }, sources: [] };
      },
      async relations(principal, input, signal) {
        calls.push({ externalRelations: input, principal, signal });
        return { edges: [], warnings: [] };
      }
    },
    libraryRepository: {
      async copyEntry(sourceScope, targetScope, input) {
        calls.push({ copy: input, sourceScope, targetScope });
        return { entry: { documentId: "document_copy" }, revision: 1 };
      },
      async createFolder(scope, input) { calls.push({ input, scope }); return { folder: { folderId: "folder_1" }, revision: 1 }; },
      async createMetadataEntry() { throw new Error("not used"); },
      async updateEntry(scope, input) {
        calls.push({ libraryEntryUpdate: input, scope });
        return { document: { documentId: input.documentId, metadata: { literature: input.literature } }, revision: 2 };
      },
      async getDownloadablePdf(scope, documentId) {
        calls.push({ documentId, scope });
        if (typeof documentId !== "string" || !documentId) {
          throw new LibraryRepositoryError("library_document_invalid");
        }
        if (documentId !== "document_1") throw new LibraryRepositoryError("library_document_not_found", 404);
        return {
          byteLength: 14,
          contentHash: "a".repeat(64),
          documentId,
          fileName: "paper.pdf",
          mediaType: "application/pdf",
          metadata: {},
          revision: 3,
          storageKey: "private/objects/aa/hash"
        };
      },
      async getTree(scope) { calls.push({ scope }); return { tree: { entries: [], folders: [], revision: 0, ...scope } }; },
      async recordDocumentAccess(scope, input) { calls.push({ access: input, scope }); }
    },
    literatureAuthorityClient: {
      async confirm(input) {
        calls.push({ literatureConfirm: input });
        return { literature: { literatureId: "literature-private", revision: 1, status: "confirmed" } };
      },
      async relations(literatureId) {
        calls.push({ literatureRelations: literatureId });
        return { claims: [], literatureId, versions: [] };
      },
      async resolve(input) {
        calls.push({ literatureResolve: input });
        return { candidates: [], status: "not_found", unavailableProviders: [] };
      },
      async verifyProjection(input) {
        calls.push({ literatureVerify: input });
        return { literatureId: input.literatureId, revision: input.revision, status: "confirmed" };
      }
    },
    modelProxyService: {
      async generate(input, context) {
        calls.push({ modelGenerate: input, modelContext: context });
        return {
          answer: "Live answer",
          execution: { backend: "cloud", mode: "live", provider: input.provider }
        };
      },
      async *generateStream(input, context) {
        calls.push({ modelContext: context, modelStream: input });
        yield "Live ";
        yield "stream";
      }
    },
    objectStore: {
      async openObject(storageKey) {
        calls.push({ storageKey });
        return {
          body: Readable.from([Buffer.from("%PDF-content\n")]),
          byteLength: 14,
          mediaType: "application/pdf",
          metadata: { sha256: "a".repeat(64) }
        };
      }
    },
    organizationGovernanceRepository: {
      async authorizeIntuechoAccess(input) {
        calls.push({ authorizeIntuechoAccess: input });
        return { allowed: input.userSubject === "member_1", role: input.userSubject === "member_1" ? "member" : null };
      },
      async acceptInvitation(identity, input) {
        calls.push({ organizationAcceptInvitation: input, identity });
        return {
          membership: { revision: 0, role: "member", status: "active", subject: identity.subject },
          organizationId: "organization_1",
          organizationRevision: 2
        };
      },
      async invite(identity, input) {
        calls.push({ organizationInvite: input, identity });
        return {
          invitation: {
            invitationToken: "orginv_test",
            organizationId: input.organizationId,
            role: input.role,
            targetSubject: input.targetSubject
          },
          organizationRevision: 1
        };
      },
      async inviteFromIntuecho(identity, input) {
        calls.push({ identity, inviteFromIntuecho: input });
        return {
          invitation: {
            invitationId: "orginvite_1",
            invitationToken: "orginv_token",
            organizationId: input.organizationId,
            revision: 0,
            role: input.role,
            targetSubject: input.targetSubject
          },
          organizationRevision: 2
        };
      },
      async listForIntuecho(input) {
        calls.push({ organizationListForIntuecho: input });
        return {
          activeOrganizationId: "organization_1",
          organizations: [{ myRole: "member", name: "研究组织", organizationId: "organization_1" }]
        };
      },
      async list(identity) {
        calls.push({ organizationList: true, identity });
        return { activeOrganizationId: "", organizations: [] };
      },
      async summary(identity, input) {
        calls.push({ organizationSummary: input, identity });
        return { summary: { organizationId: input.organizationId } };
      }
    },
    organizationPolicyRepository: {
      async get(scope) {
        calls.push({ organizationPolicyGet: true, scope });
        return {
          exportPolicy: "disabled", revision: 0, role: scope.role,
          updatedAt: "2026-08-06T00:00:00.000Z", updatedBy: "owner_1",
          uploadPolicy: "owner_admins"
        };
      },
      async update(scope, input) {
        calls.push({ organizationPolicyUpdate: input, scope });
        if (scope.role !== "owner") {
          throw new LibraryRepositoryError("organization_policy_owner_required", 403);
        }
        return {
          exportPolicy: input.exportPolicy, revision: input.expectedRevision + 1,
          role: scope.role, updatedAt: "2026-08-06T00:00:00.000Z",
          updatedBy: input.actorId, uploadPolicy: input.uploadPolicy
        };
      }
    },
    personalizationRepository: {
      async get(subjectId) {
        calls.push({ personalizationGet: true, subjectId });
        return { enabled: true, personalizationVersion: 0, profile: {}, tags: [] };
      },
      async recordSignal(subjectId, input) {
        calls.push({ personalizationSignal: input, subjectId });
        if (input.disabledForTest) {
          throw new LibraryRepositoryError("personalization_disabled", 409);
        }
        return { enabled: true, personalizationVersion: 1, profile: {}, tags: [] };
      },
      async syncLocalManifest(subjectId, input) {
        calls.push({ manifestSync: input, subjectId });
        if (input.disabledForTest) {
          throw new LibraryRepositoryError("personalization_disabled", 409);
        }
        return { acceptedCount: input.documents.length, personalizationVersion: 1, syncId: "sync_1" };
      }
    },
    platformAdminRepository: {
      async hasRole(subjectId, role) {
        calls.push({ hasRole: role, subjectId });
        return true;
      },
      async getModelPolicy(principal) {
        calls.push({ getModelPolicy: true, principal });
        return {
          cloudProxyEndpoint: "https://models.example.com/liteasy",
          defaultProvider: "openai",
          policyVersion: "policy-1",
          revision: 1,
          syncedAt: "2026-08-07T00:00:00.000Z",
          updatedBy: "admin_1"
        };
      },
      async getQuota(principal, input) {
        calls.push({ getQuota: input, principal });
        return {
          quota: {
            configured: true,
            limitBytes: 1048576,
            revision: 1,
            scopeId: input.scopeId,
            scopeType: input.scopeType,
            usedBytes: 0
          }
        };
      },
      async grantRole(principal, input) {
        calls.push({ grantRole: input, principal });
        return { grant: { grantId: "rolegrant_1", role: input.role, subjectId: input.subjectId } };
      },
      async listRetrievalSources(principal) {
        calls.push({ listRetrievalSources: true, principal });
        return { sources: [] };
      },
      async listGovernance(principal) {
        calls.push({ listGovernance: true, principal });
        return { accountStatuses: [], organizations: [], roleGrants: [], supportGrants: [] };
      },
      async loadModelPolicy() {
        calls.push({ loadModelPolicy: true });
        return {
          cloudProxyEndpoint: "https://models.example.com/liteasy",
          defaultProvider: "openai",
          policyVersion: "policy-1",
          revision: 1,
          syncedAt: "2026-08-07T00:00:00.000Z",
          updatedBy: "admin_1"
        };
      },
      async principal(identity) {
        calls.push({ adminPrincipal: identity });
        return { roles: ["platform_admin"], subjectId: identity.subject };
      },
      async resolveSupportScope(principal, input) {
        calls.push({ principal, resolveSupportScope: input });
        return {
          actorId: principal.subjectId,
          grant: {
            documentId: input.documentId,
            grantId: input.grantId,
            reason: "Investigate user reported PDF corruption"
          },
          role: "support",
          scopeId: "user_1",
          scopeType: "user"
        };
      },
      async setQuota(principal, input) {
        calls.push({ principal, setQuota: input });
        return {
          quota: {
            configured: true,
            limitBytes: input.limitBytes,
            revision: input.expectedRevision + 1,
            scopeId: input.scopeId,
            scopeType: input.scopeType,
            usedBytes: 0
          }
        };
      },
      async setModelPolicy(principal, input) {
        calls.push({ principal, setModelPolicy: input });
        return { policy: { ...input, revision: input.expectedRevision + 1 } };
      },
      async saveRetrievalSource(principal, input) {
        calls.push({ principal, saveRetrievalSource: input });
        return { source: { ...input, revision: input.expectedRevision + 1 } };
      },
      async removeRetrievalSource(principal, input) {
        calls.push({ principal, removeRetrievalSource: input });
        return { removed: true, sourceId: input.sourceId };
      },
      async setOrganizationStatus(principal, input) {
        calls.push({ principal, setOrganizationStatus: input });
        return { organization: { organizationId: input.organizationId, revision: input.expectedRevision + 1, status: input.status } };
      }
    },
    pool: {},
    readiness: { identity: "ready", migrations: "current", objectStorage: "ready", postgres: "ready" },
    recommendationRepository: {
      async clearCache(subjectId, input) {
        calls.push({ recommendationCacheClear: input, subjectId });
        return { cleared: true };
      },
      async recordFeedback(subjectId, input) {
        calls.push({ recommendationFeedback: input, subjectId });
        return { feedback: { action: input.action }, invalidatedCacheEntries: 1 };
      }
    },
    recommendationService: {
      async generate(subjectId, input) {
        calls.push({ recommendationGenerate: input, subjectId });
        return { recommendations: [] };
      },
      async issuePdfGrant(subjectId, input) {
        calls.push({ recommendationPdfGrant: input, subjectId });
        return {
          fullTextGrantId: "pdfgrant_12345678-abcd",
          fullTextUrl: "https://publisher.example/paper.pdf",
          sourceId: input.candidateId
        };
      }
    },
    teamAnnotationRepository: {
      async create(scope, input) {
        calls.push({ annotationCreate: input, scope });
        return {
          annotationId: "annotation_1",
          body: input.body,
          documentId: input.documentId,
          organizationId: scope.scopeId,
          revision: 1,
          uploadedBy: input.actorId
        };
      }
    },
    visualizationOrchestrationService: {
      async cancel(subjectId, requestId, input, traceId) {
        calls.push({ subjectId, traceId, visualizationCancel: { input, requestId } });
        return { reasonCode: "cancelled", requestId, resultArtifactIds: [], status: "cancelled" };
      },
      async start(subjectId, input, traceId) {
        calls.push({ subjectId, traceId, visualizationStart: input });
        return { requestId: input.requestId, resultArtifactIds: [], retryAfterMs: 500, status: "queued" };
      },
      async status(subjectId, requestId) {
        calls.push({ subjectId, visualizationStatus: requestId });
        return {
          artifacts: [{ artifactId: "result-1", artifactVersion: "liteasy.visualization/v1" }],
          requestId,
          resultArtifactIds: ["result-1"],
          status: "succeeded"
        };
      }
    },
    visualizationService: {
      async accountCapability(subjectId) {
        calls.push({ visualizationCapability: true, subjectId });
        return {
          allowed: true,
          availableModalities: ["semantic_graph"],
          enabled: true,
          quota: { available: true, remainingBand: "available" },
          serviceAvailable: true
        };
      },
      async listAudit(principal, input) {
        calls.push({ principal, visualizationAudit: input });
        return { rows: [] };
      },
      async setEntitlement(principal, input) {
        calls.push({ principal, visualizationEntitlement: input });
        return { entitlement: { allowed: input.allowed, subjectId: input.subjectId } };
      },
      async setPreference(subjectId, input) {
        calls.push({ subjectId, visualizationPreference: input });
        return { allowed: true, availableModalities: [], enabled: input.enabled, quota: { available: true }, serviceAvailable: true };
      },
      async testProviderRoute(principal, input) {
        calls.push({ principal, visualizationProviderProbe: input });
        throw new VisualizationServiceError("visualization_provider_unavailable", 503);
      },
      async generate(subjectId, input, context) {
        calls.push({ context, subjectId, visualizationGenerate: input });
        return { reservation: { reservationId: "reservation-1" }, result: { text: "validated" } };
      },
      async openRasterAsset(subjectId, sha256) {
        calls.push({ rasterAsset: sha256, subjectId });
        return {
          body: Readable.from([Buffer.from([137, 80, 78, 71])]),
          byteLength: 4,
          mediaType: "image/png",
          metadata: { sha256 }
        };
      }
    }
  };
}

test("proxies private literature identity operations without forwarding the desktop subject", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, internalConfig());

  for (const [method, url, body] of [
    ["POST", "/v1/literature:resolve", { purpose: "liteasy_pdf_annotation", query: "Private paper" }],
    ["POST", "/v1/literature:confirm", { candidateKey: "crossref:doi:10.1000/private", mode: "candidate" }],
    ["POST", "/v1/literature:verify", { literatureId: "literature-private", revision: 1 }],
    ["GET", "/v1/literature/literature-private/relations", undefined]
  ]) {
    const result = response();
    await handler(request(method, url, body), result);
    assert.equal(result.status, 200, `${method} ${url}: ${result.body}`);
  }

  const authorityCalls = instance.calls.filter((call) =>
    call.literatureResolve || call.literatureConfirm || call.literatureVerify || call.literatureRelations);
  assert.equal(authorityCalls.length, 4);
  assert.equal(JSON.stringify(authorityCalls).includes("user_1"), false);
  assert.equal(instance.calls.filter((call) => call.audience === "liteasy-desktop").length, 4);
});

test("authenticates formal model generation and derives the subject from the desktop token", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/model/generate", {
    prompt: "Explain this paper"
  }), result);

  assert.equal(result.status, 200);
  assert.equal(jsonBody(result).answer, "Live answer");
  const call = instance.calls.find((item) => item.modelGenerate);
  assert.equal(call.modelContext.subjectId, "user_1");
  assert.match(call.modelContext.requestId, /^[0-9a-f-]{36}$/);
  assert.match(call.modelContext.traceId, /^trace_/);
  assert.equal(instance.calls.some((item) => item.audience === "liteasy-desktop"), true);
});

test("passes a bounded capability to the formal model accounting layer", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, internalConfig());
  const accepted = response();
  await handler(request("POST", "/v1/model/generate", { prompt: "Make slides", capability: "ppt" }), accepted);
  assert.equal(accepted.status, 200);
  const invalid = response();
  await handler(request("POST", "/v1/model/generate", { prompt: "Make slides", capability: "anything" }), invalid);
  assert.equal(invalid.status, 200);
});

test("binds cloud usage to the caller and checks admin MFA before changing a quota", async () => {
  const instance = runtime();
  const seen = [];
  const verify = instance.identityVerifier.verifyAuthorizationHeader;
  instance.identityVerifier.verifyAuthorizationHeader = async (header, audience) => {
    if (header === "Bearer desktop" && audience !== "liteasy-desktop") throw new IdentityError("access_token_audience_mismatch", 403);
    const identity = await verify(header, audience);
    return header === "Bearer no-mfa" ? { ...identity, authenticationMethods: ["pwd"] } : identity;
  };
  instance.cloudModelUsage = { async overview(subject) { seen.push(subject); return { days: [] }; } };
  instance.cloudUsageStatistics = { capabilityUsage: async (params) => ({ from: params.get("from"), to: params.get("to"), rows: [] }) };
  instance.platformAdminRepository.getCloudModelUsage = (_principal, usage, input) => usage.overview(input?.subject);
  instance.platformAdminRepository.setCloudModelQuota = async (_principal, _usage, input) => {
    seen.push(input.limitTokens); return { today: {} };
  };
  const handler = createCloudRequestHandler(instance, internalConfig());
  async function invoke(method, path, body, token) {
    const output = response();
    await handler(request(method, path, body, token), output);
    return output;
  }
  assert.equal((await invoke("GET", "/v1/model/usage?subject=other", undefined, "Bearer desktop")).status, 200);
  assert.equal((await invoke("GET", "/v1/admin/model-usage", undefined, "Bearer desktop")).status, 403);
  assert.equal((await invoke("GET", "/v1/admin/model/usage/by-capability", undefined, "Bearer desktop")).status, 403);
  assert.equal((await invoke("GET", "/v1/admin/model/usage/by-capability?from=2026-12-01&to=2026-12-02", undefined, "Bearer admin")).status, 200);
  assert.equal((await invoke("GET", "/v1/admin/model-usage", undefined, "Bearer admin")).status, 200);
  assert.equal((await invoke("POST", "/v1/admin/model-usage/set", { limitTokens: 20 }, "Bearer no-mfa")).status, 403);
  assert.equal((await invoke("POST", "/v1/admin/model-usage/set", { limitTokens: 20 }, "Bearer admin")).status, 200);
  assert.deepEqual(seen, ["user_1", undefined, 20]);
});

test("permits bounded image-sized model requests while retaining the normal JSON limit elsewhere", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, internalConfig());
  const body = { prompt: "Figure",
    images: [{ mediaType: "image/png", label: "Figure", base64: "a".repeat(2 * 1024 * 1024) }] };
  for (const path of ["/v1/model/generate", "/v1/model/generate-stream"]) {
    const result = response();
    await handler(request("POST", path, body), result);
    assert.equal(result.status, 200);
  }
  const ordinary = response();
  await handler(request("POST", "/v1/library/tree", body), ordinary);
  assert.equal(ordinary.status, 413);
  const excessive = response();
  await handler(request("POST", "/v1/model/generate", { ...body, prompt: "a".repeat(8 * 1024 * 1024) }), excessive);
  assert.equal(excessive.status, 413);
});

test("streams an owned raster asset through the private desktop account route", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, internalConfig());
  const result = response();
  const sha256 = "a".repeat(64);

  await handler(request("GET", `/v1/account/visualization/assets/${sha256}`), result);

  assert.equal(result.status, 200);
  assert.equal(result.headers["cache-control"], "private, no-store");
  assert.equal(result.headers["content-length"], "4");
  assert.equal(result.headers["content-type"], "image/png");
  assert.deepEqual(result.body, Buffer.from([137, 80, 78, 71]));
  assert.deepEqual(instance.calls.find((item) => item.rasterAsset), {
    rasterAsset: sha256,
    subjectId: "user_1"
  });
  assert.equal(instance.calls.some((item) => item.audience === "liteasy-desktop"), true);
});

test("binds formal Agent artifact operations to the desktop token subject", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const artifact = {
    agent: { runId: "run_1", status: "completed" },
    answer: "analysis",
    artifactId: "artifact_1",
    artifactType: "tree",
    citations: [],
    createdAt: "2026-08-07T00:00:00.000Z",
    papers: [],
    title: "Tree",
    version: "liteasy.agent-artifact/v1"
  };
  const saved = response();
  await handler(request("POST", "/v1/agent-artifacts", artifact), saved);
  const listed = response();
  await handler(request("GET", "/v1/agent-artifacts"), listed);
  const removed = response();
  await handler(request("DELETE", "/v1/agent-artifacts/artifact_1"), removed);
  const fetched = response();
  await handler(request("GET", "/v1/agent-artifacts/artifact_1?subject=other"), fetched);
  const foreign = response();
  await handler(request("GET", "/v1/agent-artifacts/other-owner"), foreign);

  assert.equal(saved.status, 201);
  assert.equal(jsonBody(saved).path, "liteasy://agent-artifacts/artifact_1");
  assert.equal(listed.status, 200);
  assert.deepEqual(jsonBody(listed).artifacts, []);
  assert.equal(removed.status, 200);
  assert.equal(fetched.status, 200);
  assert.equal(jsonBody(fetched).revision, 7);
  assert.equal(foreign.status, 404);
  assert.equal(instance.calls.find((item) => item.agentArtifactGet).subjectId, "user_1");
  const previousReads = instance.calls.filter((item) => item.agentArtifactGet).length;
  instance.identityVerifier.verifyAuthorizationHeader = async () => { throw new IdentityError("session_revoked", 401); };
  const revoked = response();
  await handler(request("GET", "/v1/agent-artifacts/artifact_1"), revoked);
  assert.equal(revoked.status, 401);
  assert.equal(instance.calls.filter((item) => item.agentArtifactGet).length, previousReads);
  assert.equal(instance.calls.find((item) => item.agentArtifactSave).subjectId, "user_1");
  assert.equal(instance.calls.find((item) => item.agentArtifactList).subjectId, "user_1");
  assert.equal(instance.calls.find((item) => item.agentArtifactRemove).subjectId, "user_1");
});

test("authenticates formal external retrieval and derives PDF grant ownership from the token", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const searchResult = response();
  await handler(request("POST", "/v1/research/external-knowledge", {
    artifactId: "artifact_1",
    query: "retrieval evidence"
  }), searchResult);
  const pdfResult = response();
  await handler(request("POST", "/v1/research/external-pdf", {
    grantId: "pdfgrant_12345678-abcd",
    sourceId: "crossref:10.1000/test"
  }), pdfResult);

  assert.equal(searchResult.status, 200);
  assert.equal(pdfResult.status, 200);
  assert.equal(instance.calls.find((item) => item.externalKnowledge).principal.subjectId, "user_1");
  assert.equal(instance.calls.find((item) => item.externalPdf).principal.subjectId, "user_1");
  assert.equal(instance.calls.filter((item) => item.audience === "liteasy-desktop").length, 2);
});

test("authenticates formal paper relations and rejects anonymous access", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const body = {
    artifactId: "artifact_relations",
    papers: [{ id: "paper-a", provider: "openalex", sourceId: "W1" }]
  };
  const authenticated = response();
  await handler(request("POST", "/v1/research/paper-relations", body), authenticated);
  assert.equal(authenticated.status, 200);
  assert.equal(instance.calls.find((item) => item.externalRelations).principal.subjectId, "user_1");

  const anonymousInstance = runtime();
  anonymousInstance.identityVerifier.verifyAuthorizationHeader = async () => {
    throw new IdentityError("authentication_required", 401);
  };
  const anonymous = response();
  await createCloudRequestHandler(anonymousInstance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  })(request("POST", "/v1/research/paper-relations", body), anonymous);
  assert.equal(anonymous.status, 401);
});

test("streams the desktop NDJSON contract through the authenticated cloud route", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/model/generate-stream", {
    prompt: "Stream this answer"
  }), result);

  assert.equal(result.status, 200);
  assert.equal(result.headers["content-type"], "application/x-ndjson; charset=utf-8");
  const events = result.body.toString("utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(events.map((event) => event.type), ["delta", "delta", "completed"]);
  assert.equal(events.at(-1).answer, "Live stream");
  assert.equal(events.at(-1).execution.mode, "live");
  assert.equal(events.at(-1).execution.provider, "cloud");
});

test("finishes an already-started model stream with a stable error event", async () => {
  const instance = runtime();
  instance.modelProxyService.generateStream = async function* generateStream() {
    yield "Partial";
    throw new ModelProxyError("model_provider_timeout", 504);
  };
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/model/generate-stream", {
    prompt: "Do not echo this input"
  }), result);

  assert.equal(result.status, 200);
  const events = result.body.toString("utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(events.map((event) => event.type), ["delta", "error"]);
  assert.equal(events[1].code, "model_provider_timeout");
  assert.match(events[1].traceId, /^trace_/);
  assert.equal(result.body.includes(Buffer.from("Do not echo this input")), false);
});

test("returns stable model errors without exposing upstream details", async () => {
  const instance = runtime();
  instance.modelProxyService.generate = async () => {
    throw new ModelProxyError("model_provider_unavailable", 503);
  };
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/model/generate", {
    prompt: "Sensitive source text"
  }), result);

  assert.equal(result.status, 503);
  assert.equal(jsonBody(result).code, "model_provider_unavailable");
  assert.equal(result.body.includes(Buffer.from("Sensitive source text")), false);
  assert.match(jsonBody(result).traceId, /^trace_/);
});

test("keeps health public but authenticates and derives personal library scope", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: ["http://tauri.localhost"], database: { sslMode: "verify-full" },
    environment: "production", s3: { region: "test" }
  });
  const healthResponse = response();
  await handler(request("GET", "/healthz"), healthResponse);
  assert.equal(healthResponse.status, 200);
  assert.equal(instance.calls.length, 0);

  const treeResponse = response();
  await handler(request("POST", "/v1/library/tree", { scopeId: "user_1", scopeType: "user" }), treeResponse);
  assert.equal(treeResponse.status, 200);
  assert.deepEqual(instance.calls.at(-1).scope, {
    actorId: "user_1", role: "owner", scopeId: "user_1", scopeType: "user"
  });
});

test("publishes only audience-specific desktop and admin public-client OIDC configuration", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: ["http://tauri.localhost"],
    database: { sslMode: "verify-full" },
    environment: "production",
    identity: {
      adminClientId: "liteasy-admin-public",
      clientId: "liteasy-cloud",
      clientSecret: "must-not-leak",
      desktopClientId: "liteasy-desktop-public",
      issuer: "https://identity.internal",
      revocationUrl: "https://identity.internal/oauth2/revoke"
    },
    s3: { region: "test" }
  });
  const result = response();
  await handler(request("GET", "/v1/identity/desktop-config"), result);
  assert.equal(result.status, 200);
  assert.deepEqual(jsonBody(result), {
    audience: "liteasy-desktop",
    authorizationFlow: "authorization_code_pkce",
    clientId: "liteasy-desktop-public",
    issuer: "https://identity.internal",
    revocationUrl: "https://identity.internal/oauth2/revoke"
  });
  assert.equal(result.body.includes("must-not-leak"), false);
  const adminResult = response();
  await handler(request("GET", "/v1/identity/admin-config"), adminResult);
  assert.equal(adminResult.status, 200);
  assert.deepEqual(jsonBody(adminResult), {
    audience: "liteasy-admin",
    authorizationFlow: "authorization_code_pkce",
    clientId: "liteasy-admin-public",
    issuer: "https://identity.internal"
  });
  assert.equal(adminResult.body.includes("must-not-leak"), false);
  assert.equal(instance.calls.length, 0);
});

test("mobile identity is optional and its session response is audience/client bound without returning tokens", async () => {
  const instance = runtime(); const config = internalConfig();
  const disabled = response(); await createCloudRequestHandler(instance, config)(request("GET", "/v1/identity/mobile-config"), disabled);
  assert.equal(disabled.status, 503);
  config.identity = { ...config.identity, mobileClientId: "mobile-public", issuer: "https://identity.example", revocationUrl: "https://identity.example/revoke" };
  instance.identityVerifier.verifyAuthorizationHeader = async (header, audience, clientId) => {
    assert.equal(audience, "liteasy-mobile"); assert.equal(clientId, "mobile-public");
    if (header !== "Bearer mobile") throw new IdentityError("access_token_audience_mismatch", 403);
    return { subject: "mobile-user", token: "must-not-leak" };
  };
  const handler = createCloudRequestHandler(instance, config);
  const settings = response(); await handler(request("GET", "/v1/identity/mobile-config"), settings);
  assert.equal(jsonBody(settings).redirectUri, "com.liteasy.mobile://oauth/callback");
  const denied = response(); await handler(request("GET", "/v1/mobile/session", undefined, "Bearer desktop"), denied);
  assert.equal(denied.status, 403);
  const session = response(); await handler(request("GET", "/v1/mobile/session", undefined, "Bearer mobile"), session);
  assert.deepEqual(jsonBody(session), { subject: "mobile-user", issuer: "https://identity.example", audience: "liteasy-mobile" });
  assert.equal(session.body.includes("must-not-leak"), false);
});

test("enables desktop diagnostics only outside production after a database role check", async () => {
  const productionRuntime = runtime();
  const productionHandler = createCloudRequestHandler(productionRuntime, {
    allowedOrigins: [], database: { sslMode: "verify-full" },
    environment: "production", s3: { region: "test" }
  });
  const productionResult = response();
  await productionHandler(
    request("GET", "/v1/account/capabilities"),
    productionResult
  );
  assert.equal(productionResult.status, 200);
  assert.deepEqual(jsonBody(productionResult), {
    developerDiagnostics: false,
    multimodalVisualization: {
      allowed: true,
      availableModalities: ["semantic_graph"],
      enabled: true,
      quota: { available: true, remainingBand: "available" },
      serviceAvailable: true
    }
  });
  assert.equal(productionRuntime.calls.some((item) => item.hasRole), false);
  assert.equal(productionRuntime.calls[0].audience, "liteasy-desktop");

  const stagingRuntime = runtime();
  const stagingHandler = createCloudRequestHandler(stagingRuntime, {
    allowedOrigins: [], database: { sslMode: "verify-full" },
    environment: "staging", s3: { region: "test" }
  });
  const stagingResult = response();
  await stagingHandler(request("GET", "/v1/account/capabilities"), stagingResult);
  assert.equal(stagingResult.status, 200);
  assert.equal(jsonBody(stagingResult).developerDiagnostics, true);
  assert.equal(jsonBody(stagingResult).multimodalVisualization.enabled, true);
  assert.deepEqual(
    stagingRuntime.calls.find((item) => item.hasRole),
    { hasRole: "developer_diagnostics", subjectId: "user_1" }
  );
});

test("persists the signed-in user's visualization preference", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, internalConfig());
  const result = response();
  await handler(request("POST", "/v1/account/preferences/multimodal-visualization/set", {
    enabled: false,
    idempotencyKey: "preference-0001"
  }), result);
  assert.equal(result.status, 200, result.body.toString("utf8"));
  const mutation = instance.calls.find((item) => item.visualizationPreference);
  assert.equal(mutation.subjectId, "user_1");
  assert.match(mutation.visualizationPreference.traceId, /^trace_/);
});

test("requires fresh platform administrator authorization for visualization entitlement changes", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, internalConfig());
  const result = response();
  await handler(request("POST", "/v1/admin/visualization/entitlements/set", {
    allowed: true,
    allowedModalities: ["semantic_graph"],
    expectedRevision: 0,
    explicitRequestsAllowed: true,
    idempotencyKey: "entitlement-0001",
    reason: "Approved for the research account",
    subjectId: "user_2"
  }), result);
  assert.equal(result.status, 200, result.body.toString("utf8"));
  assert.equal(instance.calls[0].audience, "liteasy-admin");
  const mutation = instance.calls.find((item) => item.visualizationEntitlement);
  assert.equal(mutation.principal.subjectId, "admin_1");
  assert.match(mutation.visualizationEntitlement.traceId, /^trace_/);

  const staleInstance = runtime();
  staleInstance.identityVerifier.verifyAuthorizationHeader = async (_header, audience) => ({
    audience,
    authenticationMethods: ["pwd", "mfa"],
    authTime: Math.floor(Date.now() / 1000) - 3660,
    subject: "admin_1"
  });
  const staleResult = response();
  await createCloudRequestHandler(staleInstance, internalConfig())(request(
    "POST",
    "/v1/admin/visualization/entitlements/set",
    {
      allowed: true,
      allowedModalities: ["semantic_graph"],
      expectedRevision: 0,
      explicitRequestsAllowed: true,
      idempotencyKey: "entitlement-0002",
      reason: "Approved for the research account",
      subjectId: "user_2"
    }
  ), staleResult);
  assert.equal(staleResult.status, 403);
  assert.equal(staleInstance.calls.some((item) => item.visualizationEntitlement), false);
});

test("returns a stable provider probe failure through the fresh admin route", async () => {
  const instance = runtime();
  const result = response();
  await createCloudRequestHandler(instance, internalConfig())(request(
    "POST",
    "/v1/admin/visualization/providers/test",
    {
      expectedRevision: 3,
      idempotencyKey: "probe-failure-1",
      reason: "verify provider route",
      routeId: "route-1",
      providerRequest: { modality: "semantic_graph", dataClass: "paper" }
    }
  ), result);
  assert.equal(result.status, 503);
  assert.equal(jsonBody(result).code, "visualization_provider_unavailable");
  const probe = instance.calls.find((item) => item.visualizationProviderProbe);
  assert.equal(probe.principal.subjectId, "admin_1");
  assert.match(probe.visualizationProviderProbe.traceId, /^trace_/);
});

test("returns a replayable cancellation status through the fresh admin route", async () => {
  const instance = runtime();
  instance.visualizationService.testProviderRoute = async (principal, input) => {
    instance.calls.push({ principal, visualizationProviderProbe: input });
    throw new VisualizationServiceError("visualization_request_aborted", 499);
  };
  const result = response();
  await createCloudRequestHandler(instance, internalConfig())(request(
    "POST",
    "/v1/admin/visualization/providers/test",
    {
      expectedRevision: 3,
      idempotencyKey: "probe-cancel-1",
      reason: "verify provider route",
      routeId: "route-1",
      providerRequest: { modality: "semantic_graph", dataClass: "paper" }
    }
  ), result);
  assert.equal(result.status, 499);
  assert.equal(jsonBody(result).code, "visualization_request_aborted");
});

test("applies strict platform administrator visualization audit filters", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, internalConfig());
  const filtered = response();
  await handler(request(
    "GET",
    "/v1/admin/visualization/audit?subjectId=user-1&action=visualization_entitlement_updated&from=2026-08-01&to=2026-08-09&limit=25"
  ), filtered);
  assert.equal(filtered.status, 200, filtered.body.toString("utf8"));
  assert.deepEqual(instance.calls.find((item) => item.visualizationAudit).visualizationAudit, {
    action: "visualization_entitlement_updated",
    from: "2026-08-01",
    limit: 25,
    subjectId: "user-1",
    to: "2026-08-09"
  });

  const malformed = response();
  await handler(request("GET", "/v1/admin/visualization/audit?from=2026-08-10&to=2026-08-09"), malformed);
  assert.equal(malformed.status, 400);
  assert.equal(instance.calls.filter((item) => item.visualizationAudit).length, 1);
});

test("internal visualization generation requires the dedicated service identity", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, internalConfig());
  const result = response();
  await handler(request("POST", "/v1/internal/visualization/generate", {
    input: { providerRequest: {}, reservation: {} },
    subjectId: "user_1"
  }), result);
  assert.equal(result.status, 200, result.body.toString("utf8"));
  assert.deepEqual(instance.calls.find((item) => item.requirement).requirement, {
    clientId: "liteasy-visualization-service",
    requiredScope: "visualization:generate"
  });
  assert.equal(instance.calls.find((item) => item.visualizationGenerate).subjectId, "user_1");
});

test("serves subject-bound account visualization start, status, and cancellation", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, internalConfig());
  const started = response();
  await handler(request("POST", "/v1/account/visualization/requests", {
    artifactId: "artifact-1",
    nodeId: "node-1",
    requestId: "request-1",
    requestedArtifactCount: 1
  }), started);
  assert.equal(started.status, 202, started.body.toString("utf8"));
  assert.equal(instance.calls.find((item) => item.visualizationStart).subjectId, "user_1");

  const status = response();
  await handler(request("GET", "/v1/account/visualization/requests/request-1"), status);
  assert.equal(status.status, 200, status.body.toString("utf8"));
  assert.deepEqual(jsonBody(status).artifacts, [
    { artifactId: "result-1", artifactVersion: "liteasy.visualization/v1" }
  ]);
  assert.equal(instance.calls.find((item) => item.visualizationStatus).subjectId, "user_1");

  const cancelled = response();
  await handler(request("POST", "/v1/account/visualization/requests/request-1/cancel", {
    idempotencyKey: "request-1:cancel:user"
  }), cancelled);
  assert.equal(cancelled.status, 200, cancelled.body.toString("utf8"));
  assert.equal(instance.calls.find((item) => item.visualizationCancel).subjectId, "user_1");
});

test("keeps desktop account and confidential visualization identities non-interchangeable", async () => {
  const instance = runtime();
  instance.identityVerifier.verifyAuthorizationHeader = async (header, audience) => {
    if (header === "Bearer service" || audience !== "liteasy-desktop") {
      throw new IdentityError("access_token_invalid", 401);
    }
    return { audience, subject: "user_1" };
  };
  instance.identityVerifier.verifyServiceAuthorizationHeader = async (header) => {
    if (header === "Bearer desktop") throw new IdentityError("service_client_mismatch", 403);
    return { clientId: "liteasy-visualization-service", scopes: ["visualization:generate"] };
  };
  const handler = createCloudRequestHandler(instance, internalConfig());

  const serviceAtAccountRoute = response();
  await handler(request("POST", "/v1/account/visualization/requests", {
    artifactId: "artifact-1",
    nodeId: "node-1",
    requestId: "request-1",
    requestedArtifactCount: 1,
    subjectId: "user_2"
  }, "Bearer service"), serviceAtAccountRoute);
  assert.equal(serviceAtAccountRoute.status, 401);
  assert.equal(instance.calls.some((item) => item.visualizationStart), false);

  const desktopAtInternalRoute = response();
  await handler(request("POST", "/v1/internal/visualization/generate", {
    input: { providerRequest: {}, reservation: {} },
    subjectId: "user_2"
  }, "Bearer desktop"), desktopAtInternalRoute);
  assert.equal(desktopAtInternalRoute.status, 403);
  assert.equal(instance.calls.some((item) => item.visualizationGenerate), false);
});

test("passes identity-derived actor and server trace into a mutation", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: ["http://tauri.localhost"], database: { sslMode: "verify-full" },
    environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/library/folders/create", {
    expectedRevision: 0,
    idempotencyKey: "folder-create-0001",
    name: "Research",
    scopeId: "user_1",
    scopeType: "user"
  }), result);
  assert.equal(result.status, 200);
  const mutation = instance.calls.at(-1);
  assert.equal(mutation.input.actorId, "user_1");
  assert.match(mutation.input.traceId, /^trace_/);
});

test("requires the admin audience and fresh MFA before a platform role mutation", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: ["http://tauri.localhost"], database: { sslMode: "verify-full" },
    environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/admin/roles/grant", {
    idempotencyKey: "grant-role-0001",
    reason: "Add the security operations administrator",
    role: "platform_admin",
    subjectId: "admin_2"
  }), result);
  assert.equal(result.status, 200, result.body.toString("utf8"));
  assert.equal(instance.calls[0].audience, "liteasy-admin");
  const mutation = instance.calls.find((call) => call.grantRole);
  assert.equal(mutation.principal.subjectId, "admin_1");
  assert.match(mutation.grantRole.traceId, /^trace_/);

  const withoutMfa = runtime();
  withoutMfa.identityVerifier.verifyAuthorizationHeader = async (_header, audience) => ({
    audience,
    authenticationMethods: ["pwd"],
    authTime: Math.floor(Date.now() / 1000) - 10,
    subject: "admin_1"
  });
  const denied = response();
  await createCloudRequestHandler(withoutMfa, {
    allowedOrigins: ["http://tauri.localhost"], database: { sslMode: "verify-full" },
    environment: "production", s3: { region: "test" }
  })(request("POST", "/v1/admin/roles/grant", {
    idempotencyKey: "grant-role-0002",
    reason: "Add the security operations administrator",
    role: "platform_admin",
    subjectId: "admin_2"
  }), denied);
  assert.equal(denied.status, 403);
  assert.equal(jsonBody(denied).code, "mfa_required");
  assert.equal(withoutMfa.calls.some((call) => call.grantRole), false);
});

test("requires the admin audience and fresh MFA for account lifecycle changes", async () => {
  const instance = runtime();
  const result = response();
  await createCloudRequestHandler(instance, {
    allowedOrigins: ["http://tauri.localhost"], database: { sslMode: "verify-full" },
    environment: "production", s3: { region: "test" }
  })(request("POST", "/v1/admin/accounts/status", {
    idempotencyKey: "disable-user-0001",
    reason: "Approved security suspension",
    status: "disabled",
    subjectId: "user_2"
  }), result);
  assert.equal(result.status, 200, result.body.toString("utf8"));
  const call = instance.calls.find((item) => item.accountStatus);
  assert.equal(call.principal.subjectId, "admin_1");
  assert.equal(call.accountStatus.subjectId, "user_2");
  assert.match(call.accountStatus.traceId, /^trace_/);
  assert.equal(instance.calls[0].audience, "liteasy-admin");
});

test("reads and updates storage quotas through the administrator audience", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: ["http://tauri.localhost"], database: { sslMode: "verify-full" },
    environment: "production", s3: { region: "test" }
  });
  const readResult = response();
  await handler(request("POST", "/v1/admin/quotas/get", {
    scopeId: "user_2",
    scopeType: "user"
  }), readResult);
  assert.equal(readResult.status, 200, readResult.body.toString("utf8"));
  assert.equal(instance.calls.find((item) => item.getQuota).principal.subjectId, "admin_1");

  const updateResult = response();
  await handler(request("POST", "/v1/admin/quotas/set", {
    expectedRevision: 1,
    idempotencyKey: "set-quota-0001",
    limitBytes: 2097152,
    reason: "Approved storage increase",
    scopeId: "user_2",
    scopeType: "user"
  }), updateResult);
  assert.equal(updateResult.status, 200, updateResult.body.toString("utf8"));
  const mutation = instance.calls.find((item) => item.setQuota);
  assert.equal(mutation.principal.subjectId, "admin_1");
  assert.match(mutation.setQuota.traceId, /^trace_/);
  assert.equal(instance.calls.filter((item) => item.audience === "liteasy-admin").length, 2);
});

test("lists governance metadata and requires fresh MFA for organization suspension", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: ["http://tauri.localhost"], database: { sslMode: "verify-full" },
    environment: "production", s3: { region: "test" }
  });
  const listResult = response();
  await handler(request("GET", "/v1/admin/governance"), listResult);
  assert.equal(listResult.status, 200, listResult.body.toString("utf8"));
  assert.equal(instance.calls.find((item) => item.listGovernance).principal.subjectId, "admin_1");

  const statusResult = response();
  await handler(request("POST", "/v1/admin/organizations/status", {
    expectedRevision: 2,
    idempotencyKey: "suspend-organization-0001",
    organizationId: "organization_1",
    reason: "Approved security response suspension",
    status: "suspended"
  }), statusResult);
  assert.equal(statusResult.status, 200, statusResult.body.toString("utf8"));
  const mutation = instance.calls.find((item) => item.setOrganizationStatus);
  assert.equal(mutation.principal.subjectId, "admin_1");
  assert.equal(mutation.setOrganizationStatus.status, "suspended");
  assert.match(mutation.setOrganizationStatus.traceId, /^trace_/);
});

test("serves desktop model policy and protects control-plane administration", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: ["http://tauri.localhost"], database: { sslMode: "verify-full" },
    environment: "production", s3: { region: "test" }
  });

  const desktopResult = response();
  await handler(request("GET", "/v1/model-policy"), desktopResult);
  assert.equal(desktopResult.status, 200, desktopResult.body.toString("utf8"));
  assert.equal(instance.calls[0].audience, "liteasy-desktop");
  assert.equal(jsonBody(desktopResult).cloudProxyEndpoint, "https://models.example.com/liteasy");

  const adminResult = response();
  await handler(request("GET", "/v1/admin/retrieval-sources"), adminResult);
  assert.equal(adminResult.status, 200, adminResult.body.toString("utf8"));
  assert.equal(instance.calls.find((item) => item.listRetrievalSources).principal.subjectId, "admin_1");

  const policyResult = response();
  await handler(request("POST", "/v1/admin/model-policy/set", {
    cloudProxyEndpoint: "https://models.example.com/liteasy",
    defaultProvider: "openai",
    expectedRevision: 1,
    idempotencyKey: "set-model-policy-0001",
    reason: "Approved model proxy rotation"
  }), policyResult);
  assert.equal(policyResult.status, 200, policyResult.body.toString("utf8"));
  const policyMutation = instance.calls.find((item) => item.setModelPolicy);
  assert.equal(policyMutation.principal.subjectId, "admin_1");
  assert.match(policyMutation.setModelPolicy.traceId, /^trace_/);

  const sourceResult = response();
  await handler(request("POST", "/v1/admin/retrieval-sources/save", {
    baseUrl: "https://api.openalex.org",
    enabled: true,
    expectedRevision: 0,
    idempotencyKey: "save-source-0001",
    name: "OpenAlex",
    reason: "Approved scholarly retrieval source",
    sourceKind: "database"
  }), sourceResult);
  assert.equal(sourceResult.status, 200, sourceResult.body.toString("utf8"));
  const sourceMutation = instance.calls.find((item) => item.saveRetrievalSource);
  assert.equal(sourceMutation.principal.subjectId, "admin_1");
  assert.match(sourceMutation.saveRetrievalSource.traceId, /^trace_/);
});

test("routes support grant listings and requires fresh admin MFA to inspect a scoped PDF", async () => {
  const instance = runtime();
  const config = internalConfig();
  config.identity.adminClientId = "admin-client";
  instance.identityVerifier.verifyAuthorizationHeader = async (header, audience, clientId) => {
    assert.equal(audience, "liteasy-admin");
    assert.equal(clientId, "admin-client");
    const stale = header === "Bearer stale";
    return { audience, subject: "admin_1", authenticationMethods: ["mfa"], authTime: Date.now() / 1000 - (stale ? 3660 : 0) };
  };
  instance.platformAdminRepository.listSupportGrants = async (principal, params) => {
    assert.equal(principal.subjectId, "admin_1");
    assert.equal(params.get("mine"), "true");
    return { grants: [], next: null };
  };
  const inspect = { documentId: "doc_1", scopeId: "org_1", scopeType: "organization" };
  let calls = 0;
  instance.platformAdminRepository.inspectSupportDocument = async (principal, input, libraryRepository) => {
    calls += 1;
    assert.equal(principal.subjectId, "admin_1");
    assert.deepEqual(input, inspect);
    assert.equal(libraryRepository, instance.libraryRepository);
    return { document: { documentId: input.documentId, fileName: "sample.pdf" } };
  };
  const handler = createCloudRequestHandler(instance, config);
  const list = response();
  await handler(request("GET", "/v1/admin/support-access?mine=true", undefined, "Bearer stale"), list);
  assert.equal(list.status, 200);
  const rejected = response();
  const inspectPath = "/v1/admin/support/documents/inspect";
  await handler(request("POST", inspectPath, inspect, "Bearer stale"), rejected);
  assert.equal(rejected.status, 403);
  assert.equal(calls, 0);
  const accepted = response();
  await handler(request("POST", inspectPath, inspect, "Bearer fresh"), accepted);
  assert.equal(accepted.status, 200);
  assert.equal(calls, 1);
  assert.deepEqual(jsonBody(accepted), { document: { documentId: "doc_1", fileName: "sample.pdf" } });
});

test("streams a scope-bound support document and records the grant in admin audit", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: ["http://tauri.localhost"], database: { sslMode: "verify-full" },
    environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/admin/support/documents/download", {
    documentId: "document_1",
    grantId: "supportgrant_1"
  }), result);
  assert.equal(result.status, 200, result.body.toString("utf8"));
  assert.equal(result.headers["content-type"], "application/pdf");
  assert.equal(result.body.toString("utf8"), "%PDF-content\n");
  const access = instance.calls.find((call) => call.access);
  assert.equal(access.access.action, "support_document_accessed");
  assert.equal(access.access.supportGrantId, "supportgrant_1");
  assert.equal(access.scope.role, "support");
});

test("returns stable safe errors without internal exception text", async () => {
  const instance = runtime();
  instance.identityVerifier.verifyAuthorizationHeader = async () => {
    throw new IdentityError("access_token_invalid");
  };
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: ["http://tauri.localhost"], database: { sslMode: "verify-full" },
    environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/library/tree", { scopeType: "user" }), result);
  assert.equal(result.status, 401);
  assert.equal(result.body.includes("access_token_invalid"), true);
  assert.match(jsonBody(result).traceId, /^trace_/);
});

test("maps PDF scanner rejection and outage to stable upload errors", async () => {
  for (const [code, status] of [
    ["pdf_security_rejected", 422],
    ["pdf_security_scanner_unavailable", 503]
  ]) {
    const instance = runtime();
    instance.pdfUploadService = {
      async upload() { throw new PdfUploadError(code, status); }
    };
    const handler = createCloudRequestHandler(instance, {
      allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
    });
    const upload = Readable.from(["%PDF-test"]);
    upload.method = "POST";
    upload.url = "/v1/library/documents/upload";
    upload.headers = {
      authorization: "Bearer valid",
      "content-type": "application/pdf",
      "x-idempotency-key": "pdf-upload-0001",
      "x-liteasy-expected-revision": "0",
      "x-liteasy-file-name": "paper.pdf",
      "x-liteasy-scope-id": "user_1",
      "x-liteasy-scope-type": "user"
    };
    const result = response();
    await handler(upload, result);

    assert.equal(result.status, status);
    assert.equal(jsonBody(result).code, code);
    assert.equal(JSON.stringify(jsonBody(result)).includes("scanner.internal"), false);
  }
});

test("allows only exact configured CORS origins and returns a bounded preflight", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: ["http://tauri.localhost", "tauri://localhost"], database: { sslMode: "verify-full" },
    environment: "production", s3: { region: "test" },
    identity: { desktopClientId: "liteasy-desktop-public", issuer: "https://identity.example", revocationUrl: "https://identity.example/revoke" }
  });
  for (const origin of ["http://tauri.localhost", "tauri://localhost"]) {
    const allowedRequest = request("OPTIONS", "/v1/library/tree");
    allowedRequest.headers.origin = origin;
    const allowedResponse = response();
    await handler(allowedRequest, allowedResponse);
    assert.equal(allowedResponse.status, 204);
    assert.equal(allowedResponse.headers["access-control-allow-origin"], origin);
    assert.equal(allowedResponse.headers["access-control-allow-credentials"], undefined);
    assert.match(allowedResponse.headers["access-control-allow-headers"], /x-liteasy-session-id/);
    assert.equal(allowedResponse.headers["access-control-allow-methods"], "DELETE, GET, PATCH, POST, OPTIONS");

    const identityRequest = request("GET", "/v1/identity/desktop-config");
    identityRequest.headers.origin = origin;
    const identityResponse = response();
    await handler(identityRequest, identityResponse);
    assert.equal(identityResponse.status, 200);
    assert.equal(identityResponse.headers["access-control-allow-origin"], origin);
    assert.equal(jsonBody(identityResponse).clientId, "liteasy-desktop-public");
  }

  for (const origin of ["https://untrusted.example", "null", "tauri://localhost.attacker.example"]) {
    const deniedRequest = request("OPTIONS", "/v1/library/tree");
    deniedRequest.headers.origin = origin;
    const deniedResponse = response();
    await handler(deniedRequest, deniedResponse);
    assert.equal(deniedResponse.status, 403);
    assert.equal(deniedResponse.headers["access-control-allow-origin"], undefined);
  }
});

test("authorizes a document by scope-bound id without exposing or opening its object", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/library/documents/authorize", {
    documentId: "document_1", scopeId: "user_1", scopeType: "user"
  }), result);

  assert.equal(result.status, 200);
  const authorization = jsonBody(result);
  assert.equal(authorization.document.documentId, "document_1");
  assert.equal(authorization.document.contentHash, "a".repeat(64));
  assert.equal(authorization.revision, 3);
  assert.match(authorization.serverNow, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(Date.parse(authorization.expiresAt) > Date.parse(authorization.serverNow));
  assert.equal(instance.calls.some((call) => call.storageKey), false);
  assert.equal(instance.calls.some((call) => call.access?.action === "authorize_pdf_read"), true);
});

test("cannot address an object by storage key or content hash", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/library/documents/download", {
    contentHash: "a".repeat(64),
    scopeId: "user_1",
    scopeType: "user",
    storageKey: "private/objects/aa/hash"
  }), result);

  assert.equal(result.status, 400);
  assert.equal(jsonBody(result).code, "library_document_invalid");
  assert.equal(instance.calls.some((call) => call.storageKey), false);
});

test("returns not found when a document id is absent from the authorized scope", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/library/documents/download", {
    documentId: "document_in_another_scope", scopeId: "user_1", scopeType: "user"
  }), result);

  assert.equal(result.status, 404);
  assert.equal(jsonBody(result).code, "library_document_not_found");
  assert.equal(instance.calls.some((call) => call.storageKey), false);
});

test("enforces organization export policy before every PDF byte stream lookup", async () => {
  for (const route of ["download", "export"]) {
    const instance = runtime();
    instance.pool.query = async () => ({ rows: [{
      export_policy: "disabled",
      member_role: "member",
      member_status: "active",
      organization_status: "active",
      owner_subject: "owner_1",
      upload_policy: "owner_admins"
    }] });
    const handler = createCloudRequestHandler(instance, {
      allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
    });
    const result = response();
    await handler(request("POST", `/v1/library/documents/${route}`, {
      documentId: "document_1", scopeId: "organization_1", scopeType: "organization"
    }), result);

    assert.equal(result.status, 403);
    assert.equal(jsonBody(result).code, "organization_export_forbidden");
    assert.equal(instance.calls.some((call) => call.documentId), false);
  }
});

test("streams verified PDF bytes with inline and attachment response modes", async () => {
  for (const [route, disposition, auditAction] of [
    ["download", "inline", "download_pdf"],
    ["export", "attachment", "export_pdf"]
  ]) {
    const instance = runtime();
    const handler = createCloudRequestHandler(instance, {
      allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
    });
    const result = response();
    await handler(request("POST", `/v1/library/documents/${route}`, {
      documentId: "document_1", scopeId: "user_1", scopeType: "user"
    }), result);

    assert.equal(result.status, 200);
    assert.equal(result.headers["content-type"], "application/pdf");
    assert.equal(result.headers["content-length"], "14");
    assert.match(result.headers["content-disposition"], new RegExp(`^${disposition};`));
    assert.equal(result.body.toString("utf8"), "%PDF-content\n");
    assert.equal(instance.calls.some((call) => call.access?.action === auditAction), true);
  }
});

test("refuses an object whose length, media type, or hash metadata differs from PostgreSQL", async () => {
  for (const mismatch of [
    { byteLength: 13, mediaType: "application/pdf", metadata: { sha256: "a".repeat(64) } },
    { byteLength: 14, mediaType: "application/octet-stream", metadata: { sha256: "a".repeat(64) } },
    { byteLength: 14, mediaType: "application/pdf", metadata: { sha256: "b".repeat(64) } }
  ]) {
    const instance = runtime();
    instance.objectStore.openObject = async () => ({ body: Readable.from([]), ...mismatch });
    const handler = createCloudRequestHandler(instance, {
      allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
    });
    const result = response();
    await handler(request("POST", "/v1/library/documents/download", {
      documentId: "document_1", scopeId: "user_1", scopeType: "user"
    }), result);
    assert.equal(result.status, 500);
    assert.equal(jsonBody(result).code, "storage_object_integrity_mismatch");
  }
});

test("authorizes both source export and target upload for a cross-scope copy", async () => {
  const instance = runtime();
  instance.pool.query = async (_sql, values) => {
    const organizationId = values[0];
    return { rows: [{
      export_policy: organizationId === "org_source" ? "all_members" : "disabled",
      member_role: "member",
      member_status: "active",
      organization_status: "active",
      owner_subject: "owner_1",
      upload_policy: organizationId === "org_target" ? "all_members" : "owner_admins"
    }] };
  };
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/library/entries/copy", {
    documentId: "document_1",
    expectedRevision: 0,
    idempotencyKey: "entry-copy-0001",
    source: { scopeId: "org_source", scopeType: "organization" },
    target: { folderId: "folder_target", scopeId: "org_target", scopeType: "organization" }
  }), result);

  assert.equal(result.status, 200);
  const call = instance.calls.find((item) => item.copy);
  assert.equal(call.sourceScope.scopeId, "org_source");
  assert.equal(call.targetScope.scopeId, "org_target");
  assert.equal(call.copy.folderId, "folder_target");
});

test("does not call the copy repository when target organization upload is forbidden", async () => {
  const instance = runtime();
  instance.pool.query = async (_sql, values) => {
    const organizationId = values[0];
    return { rows: [{
      export_policy: organizationId === "org_source" ? "all_members" : "disabled",
      member_role: "member",
      member_status: "active",
      organization_status: "active",
      owner_subject: "owner_1",
      upload_policy: "owner_admins"
    }] };
  };
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/library/entries/copy", {
    documentId: "document_1",
    expectedRevision: 0,
    idempotencyKey: "entry-copy-denied-0001",
    source: { scopeId: "org_source", scopeType: "organization" },
    target: { folderId: "folder_target", scopeId: "org_target", scopeType: "organization" }
  }), result);

  assert.equal(result.status, 403);
  assert.equal(jsonBody(result).code, "organization_upload_forbidden");
  assert.equal(instance.calls.some((item) => item.copy), false);
});

test("lets an organization owner update storage policy with identity-derived actor data", async () => {
  const instance = runtime();
  instance.pool.query = async () => ({ rows: [{
    export_policy: "disabled",
    member_role: null,
    member_status: null,
    organization_status: "active",
    owner_subject: "user_1",
    upload_policy: "owner_admins"
  }] });
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/org/storage-policy/update", {
    actorId: "attacker",
    expectedRevision: 2,
    exportPolicy: "all_members",
    idempotencyKey: "policy-update-0001",
    organizationId: "organization_1",
    uploadPolicy: "all_members"
  }), result);

  assert.equal(result.status, 200);
  const call = instance.calls.find((item) => item.organizationPolicyUpdate);
  assert.equal(call.scope.role, "owner");
  assert.equal(call.organizationPolicyUpdate.actorId, "user_1");
  assert.match(call.organizationPolicyUpdate.traceId, /^trace_/);
});

test("denies an organization member policy mutation before repository persistence", async () => {
  const instance = runtime();
  instance.pool.query = async () => ({ rows: [{
    export_policy: "all_members",
    member_role: "member",
    member_status: "active",
    organization_status: "active",
    owner_subject: "owner_1",
    upload_policy: "all_members"
  }] });
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/org/storage-policy/update", {
    expectedRevision: 0,
    exportPolicy: "disabled",
    idempotencyKey: "policy-update-0002",
    organizationId: "organization_1",
    uploadPolicy: "owner_admins"
  }), result);

  assert.equal(result.status, 403);
  assert.equal(jsonBody(result).code, "organization_manage_forbidden");
  assert.equal(instance.calls.some((item) => item.organizationPolicyUpdate), false);
});

test("derives personalization ownership only from the verified access token", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/personalization/signal", {
    actorId: "attacker",
    idempotencyKey: "signal-create-0001",
    subjectId: "attacker",
    type: "document_opened"
  }), result);

  assert.equal(result.status, 200);
  const call = instance.calls.find((item) => item.personalizationSignal);
  assert.equal(call.subjectId, "user_1");
  assert.equal(call.personalizationSignal.actorId, "user_1");
});

test("returns a stable conflict when disabled personalization rejects new data", async () => {
  for (const [route, body] of [
    ["/v1/personalization/signal", { disabledForTest: true, idempotencyKey: "signal-disabled-0001" }],
    ["/v1/documents/metadata-sync", { disabledForTest: true, documents: [], idempotencyKey: "manifest-disabled-0001" }]
  ]) {
    const instance = runtime();
    const handler = createCloudRequestHandler(instance, {
      allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
    });
    const result = response();
    await handler(request("POST", route, body), result);
    assert.equal(result.status, 409);
    assert.equal(jsonBody(result).code, "personalization_disabled");
    assert.match(jsonBody(result).traceId, /^trace_/);
  }
});

test("wraps metadata synchronization results in the desktop response contract", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/documents/metadata-sync", {
    documents: [{ syncDocumentId: "sync_document_1", title: "Paper" }],
    idempotencyKey: "manifest-sync-0001",
    subjectId: "attacker"
  }), result);

  assert.equal(result.status, 200);
  assert.deepEqual(jsonBody(result), {
    result: { acceptedCount: 1, personalizationVersion: 1, syncId: "sync_1" }
  });
  const call = instance.calls.find((item) => item.manifestSync);
  assert.equal(call.subjectId, "user_1");
});

test("derives recommendation ownership from the Bearer token and ignores forged session ids", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const generated = response();
  await handler(request("POST", "/v1/recommendations", {
    selectedDocuments: [{ id: "document_1", title: "Target paper" }],
    sessionId: "attacker"
  }), generated);
  const feedback = response();
  await handler(request("POST", "/v1/recommendations/feedback", {
    action: "dismissed",
    candidate: { id: "candidate_1", source: "Crossref", title: "Candidate" },
    idempotencyKey: "recommendation-feedback-0001",
    sessionId: "attacker"
  }), feedback);

  assert.equal(generated.status, 200);
  assert.equal(feedback.status, 200);
  assert.equal(instance.calls.find((item) => item.recommendationGenerate).subjectId, "user_1");
  assert.equal(instance.calls.find((item) => item.recommendationFeedback).subjectId, "user_1");
  assert.match(instance.calls.find((item) => item.recommendationGenerate).recommendationGenerate.traceId, /^trace_/);
});

test("issues recommendation PDF grants for the verified desktop subject", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/recommendations/pdf-grant", {
    candidateId: "reading-candidate:doi:10.1000/test"
  }), result);

  assert.equal(result.status, 200);
  assert.equal(jsonBody(result).sourceId, "reading-candidate:doi:10.1000/test");
  const call = instance.calls.find((item) => item.recommendationPdfGrant);
  assert.equal(call.subjectId, "user_1");
  assert.deepEqual(call.recommendationPdfGrant, {
    candidateId: "reading-candidate:doi:10.1000/test"
  });
});

test("creates a team annotation with organization membership and token-derived authorship", async () => {
  const instance = runtime();
  instance.pool.query = async () => ({ rows: [{
    export_policy: "disabled",
    member_role: "member",
    member_status: "active",
    organization_status: "active",
    owner_subject: "owner_1",
    upload_policy: "owner_admins"
  }] });
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/org/annotations/create", {
    actorId: "attacker",
    body: {
      clientAnnotationId: "local_annotation_1",
      excerpt: "Evidence",
      kind: "note",
      page: 3,
      rects: [],
      text: "Shared note",
      updatedAt: "2026-08-06T00:00:00.000Z"
    },
    documentId: "document_1",
    idempotencyKey: "annotation-create-0001",
    organizationId: "organization_1"
  }), result);

  assert.equal(result.status, 200);
  const call = instance.calls.find((item) => item.annotationCreate);
  assert.equal(call.scope.role, "member");
  assert.equal(call.annotationCreate.actorId, "user_1");
  assert.match(call.annotationCreate.traceId, /^trace_/);
});

test("derives organization invitation actors from the access token and ignores client identity fields", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/org/invite", {
    actorId: "attacker",
    displayName: "Forged administrator",
    expectedRevision: 0,
    idempotencyKey: "organization-invite-0001",
    organizationId: "organization_1",
    role: "member",
    sessionId: "untrusted-session",
    targetSubject: "user_2"
  }), result);

  assert.equal(result.status, 200);
  const call = instance.calls.find((item) => item.organizationInvite);
  assert.equal(call.identity.subject, "user_1");
  assert.equal(call.organizationInvite.actorId, "attacker");
  assert.match(call.organizationInvite.traceId, /^trace_/);
});

test("accepts an organization invitation only as the verified token subject", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const result = response();
  await handler(request("POST", "/v1/org/join", {
    expectedInvitationRevision: 0,
    idempotencyKey: "organization-accept-0001",
    invitationToken: `orginv_${"a".repeat(43)}`,
    subject: "attacker"
  }), result);

  assert.equal(result.status, 200);
  const call = instance.calls.find((item) => item.organizationAcceptInvitation);
  assert.equal(call.identity.subject, "user_1");
  assert.equal(call.organizationAcceptInvitation.subject, "attacker");
});

test("routes organization list and summary through the same desktop token audience", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, {
    allowedOrigins: [], database: { sslMode: "verify-full" }, environment: "production", s3: { region: "test" }
  });
  const listResponse = response();
  await handler(request("POST", "/v1/org/list", { sessionId: "ignored" }), listResponse);
  const summaryResponse = response();
  await handler(request("POST", "/v1/org/summary", {
    organizationId: "organization_1", sessionId: "ignored"
  }), summaryResponse);

  assert.equal(listResponse.status, 200);
  assert.equal(summaryResponse.status, 200);
  assert.equal(instance.calls.find((item) => item.organizationList).identity.subject, "user_1");
  assert.equal(instance.calls.find((item) => item.organizationSummary).identity.subject, "user_1");
  assert.equal(instance.calls.filter((item) => item.audience === "liteasy-desktop").length, 2);
});

test("authorizes Intuecho organization visibility only through the dedicated service audience", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, internalConfig());
  const result = response();
  await handler(request("POST", "/v1/internal/intuecho/organizations/access", {
    organizationId: "organization_1",
    userSubject: "member_1"
  }, "Bearer service-token"), result);

  assert.equal(result.status, 200);
  assert.deepEqual(jsonBody(result), { allowed: true, role: "member" });
  assert.deepEqual(instance.calls.find((item) => item.requirement).requirement, {
    clientId: "intuecho-organization-service",
    requiredScope: "organization:authorize"
  });
  assert.deepEqual(instance.calls.find((item) => item.authorizeIntuechoAccess).authorizeIntuechoAccess, {
    organizationId: "organization_1",
    userSubject: "member_1"
  });

  const memberships = response();
  await handler(request("POST", "/v1/internal/intuecho/organizations/memberships", {
    userSubject: "member_1"
  }, "Bearer service-token"), memberships);
  assert.equal(memberships.status, 200);
  assert.equal(jsonBody(memberships).organizations[0].organizationId, "organization_1");
  assert.deepEqual(instance.calls.find((item) => item.organizationListForIntuecho).organizationListForIntuecho, {
    userSubject: "member_1"
  });
});

test("creates Intuecho invitation cards through Liteasy authority without trusting a Web token", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, internalConfig());
  const result = response();
  await handler(request("POST", "/v1/internal/intuecho/organizations/invitations", {
    actorSubject: "admin_1",
    idempotencyKey: "intuecho-message-0001",
    organizationId: "organization_1",
    role: "member",
    targetSubject: "user_2"
  }, "Bearer service-token"), result);

  assert.equal(result.status, 201);
  assert.equal(jsonBody(result).invitation.invitationId, "orginvite_1");
  const call = instance.calls.find((item) => item.inviteFromIntuecho);
  assert.equal(call.identity.audience, "liteasy-internal");
  assert.equal(call.inviteFromIntuecho.actorSubject, "admin_1");
  assert.match(call.inviteFromIntuecho.traceId, /^trace_/);
  assert.equal(instance.calls.some((item) => item.audience === "liteasy-desktop"), false);
});

test("forwards literature metadata through the managed library mutation boundary", async () => {
  const instance = runtime();
  const handler = createCloudRequestHandler(instance, internalConfig());
  const result = response();
  const literature = {
    authors: ["Ada Lovelace"],
    identifiers: [{ kind: "doi", source: "manual", value: "10.1000/liteasy" }],
    literatureId: "literature:doi:10.1000/liteasy",
    provenance: { confirmedAt: "2026-08-09T00:00:00.000Z", mode: "manual" },
    title: "Cloud Literature Metadata",
    year: 2026
  };

  await handler(request("POST", "/v1/library/documents/update", {
    documentId: "document_1",
    expectedRevision: 1,
    idempotencyKey: "literature-route-1",
    literature,
    scopeType: "user"
  }), result);

  assert.equal(result.status, 200);
  const call = instance.calls.find((item) => item.libraryEntryUpdate);
  assert.deepEqual(call.libraryEntryUpdate.literature, literature);
  assert.equal(call.libraryEntryUpdate.actorId, "user_1");
  assert.deepEqual(call.scope, {
    actorId: "user_1", role: "owner", scopeId: "user_1", scopeType: "user"
  });
});

test("rejects organization literature writes from a member before repository access", async () => {
  const instance = runtime();
  instance.pool.query = async () => ({ rows: [{
    export_policy: "all_members",
    member_role: "member",
    member_status: "active",
    organization_status: "active",
    owner_subject: "owner_1",
    upload_policy: "all_members"
  }] });
  const handler = createCloudRequestHandler(instance, internalConfig());
  const result = response();

  await handler(request("POST", "/v1/library/documents/update", {
    documentId: "document_1",
    expectedRevision: 1,
    idempotencyKey: "literature-org-member-1",
    literature: {
      authors: ["Ada Lovelace"],
      identifiers: [{ kind: "doi", source: "manual", value: "10.1000/liteasy" }],
      literatureId: "literature:doi:10.1000/liteasy",
      provenance: { confirmedAt: "2026-08-09T00:00:00.000Z", mode: "manual" },
      title: "Cloud Literature Metadata"
    },
    scopeId: "organization_1",
    scopeType: "organization"
  }), result);

  assert.equal(result.status, 403);
  assert.equal(jsonBody(result).code, "organization_manage_forbidden");
  assert.equal(instance.calls.some((item) => item.libraryEntryUpdate), false);
});

test("AI diagnostics retain pre-stream and post-200 model failures while preserving the HTTP response", async () => {
  const instance = runtime();
  const records = [];
  instance.aiDiagnosticsRepository = { record: async (subject, origin, events) => records.push({ subject, origin, event: events[0] }) };
  instance.identityVerifier.verifyAuthorizationHeader = async () => ({ subject: "reader", emailVerified: true });
  instance.modelProxyService = {
    async generate() { throw new ModelProxyError("model_platform_quota_exhausted", 429); },
    async *generateStream(body) {
      if (body.prompt === "pre-stream") throw new ModelProxyError("model_provider_timeout", 504);
      yield "preview";
      throw new ModelProxyError("model_provider_response_invalid", 502);
    }
  };
  const handler = createCloudRequestHandler(instance, internalConfig());
  for (const [stream, prompt, status, code] of [
    [false, "demo-secret", 429, "model_platform_quota_exhausted"],
    [true, "pre-stream", 504, "model_provider_timeout"],
    [true, "mid-stream", 200, "model_provider_response_invalid"]
  ]) {
    const call = request("POST", stream ? "/v1/model/generate-stream" : "/v1/model/generate", { prompt });
    call.headers["x-liteasy-ai-context"] = `thin_reading;${randomUUID()};0.1.64;;0`;
    const reply = response();
    await handler(call, reply);
    await new Promise(setImmediate);
    assert.equal(reply.status, status);
    const frame = status === 200 ? JSON.parse(reply.body.toString().trim().split("\n").at(-1)) : jsonBody(reply);
    assert.equal(frame.code, code);
    const { subject, origin, event } = records.at(-1);
    assert.equal(subject, "reader");
    assert.equal(origin, "server");
    assert.equal(event.trace_id, frame.traceId);
    assert.equal(event.attempt_id, call.headers["x-idempotency-key"]);
    assert.equal(event.feature, "thin_reading");
    assert.equal(event.client_version, "0.1.64");
    assert.equal(event.code, code);
    assert.equal(event.http_status, status);
    assert(!JSON.stringify(event).includes(prompt));
  }
  assert.equal(records.length, 3);
});

test("AI diagnostic uploads bind the account token and queries require the admin audience and active platform role", async () => {
  const instance = runtime();
  const config = internalConfig();
  config.identity = { ...config.identity, desktopClientId: "desktop-client", adminClientId: "admin-client" };
  instance.identityVerifier.verifyAuthorizationHeader = async (header, audience, clientId) => {
    const subject = header.split(" ")[1];
    assert.equal(clientId, audience === "liteasy-admin" ? "admin-client" : "desktop-client");
    if ((subject === "desktop") !== (audience === "liteasy-desktop")) throw new IdentityError("access_token_audience_mismatch", 403);
    return { subject, audience };
  };
  instance.platformAdminRepository.principal = async ({ subject }) => ({
    subjectId: subject, roles: subject === "operator" ? ["platform_admin"] : ["developer_diagnostics"]
  });
  const records = [];
  instance.aiDiagnosticsRepository = {
    record: async (...args) => records.push(args),
    query: async (input) => ({ subject: input.subjectId, view: input.view })
  };
  const handler = createCloudRequestHandler(instance, config);
  async function send(subject, path, body) {
    const reply = response();
    await handler(request("POST", path, body, `Bearer ${subject}`), reply);
    return { status: reply.status, body: jsonBody(reply) };
  }
  const upload = "/v1/account/diagnostics/ai";
  const query = "/v1/admin/diagnostics/ai/query";
  const event = {
    id: randomUUID(), attemptId: randomUUID(), operationId: randomUUID(), outcome: "failed", feature: "quick_ask",
    mode: "direct", phase: "provider", code: "direct_limit", httpStatus: 429, occurredAt: new Date().toISOString(), version: "0.1.64"
  };
  const privateEvent = { ...event, id: randomUUID(), apiKey: "api-secret", subjectId: "other" };
  assert.equal((await send("operator", upload, { schemaVersion: 1, events: [event] })).status, 403);
  assert.deepEqual(await send("desktop", upload, { schemaVersion: 1, events: [event, privateEvent] }),
    { status: 200, body: { acknowledged: [event.id, privateEvent.id] } });
  assert.equal(records.length, 1);
  assert.equal(records[0][0], "desktop");
  assert.equal(records[0][2].length, 1);
  assert.equal(records[0][2][0].code, "direct_limit");
  assert(!JSON.stringify(records).includes("api-secret"));
  assert.equal((await send("desktop", query, { view: "details" })).status, 403);
  assert.equal((await send("limited", query, { view: "details" })).status, 403);
  assert.equal((await send("operator", query, { view: "details", traceId: "unstructured" })).status, 400);
  assert.deepEqual(await send("operator", query, { view: "details", subjectId: "desktop" }),
    { status: 200, body: { subject: "desktop", view: "details" } });
});
