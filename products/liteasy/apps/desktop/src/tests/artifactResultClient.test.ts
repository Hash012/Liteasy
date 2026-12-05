import { vi } from "vitest";
import { createArtifactResultClient, isArtifactResult } from "../app/features/artifacts/artifactResultClient";
import { paperAnchorFromEvidence } from "../app/features/paper-anchors/paperAnchorEntity";
import { clearStoredAccountSession, getAccountSessionGeneration, replaceRefreshedAccountSession, storeAccountSession } from "../app/features/account/accountSessionStorage";

const document = {
  agent: {
    apiVersion: "liteasy.agent/v1",
    runId: "run-1",
    sessionId: "session-1",
    status: "completed" as const
  },
  answer: "analysis",
  artifactId: "artifact-1",
  artifactType: "mindmap" as const,
  citations: [],
  createdAt: "2026-07-20T00:00:00.000Z",
  papers: [{ id: "paper-1", title: "Paper 1" }],
  title: "Mind Map",
  uiDsl: {
    actions: [],
    audit: {
      createdAt: "2026-07-20T00:00:00.000Z",
      generatedBy: "rule" as const,
      traceId: "trace-1"
    },
    dataSources: [],
    root: { component: "MindMap" as const, id: "root", props: {} },
    surface: "center_artifact" as const,
    version: "liteasy.ui/v1" as const
  },
  version: "liteasy.agent-artifact/v1" as const
};

test("validates persisted paper anchor entities while accepting legacy documents without them", () => {
  const anchor = paperAnchorFromEvidence({ id: "evidence-1", paperId: "paper-1", page: 2, quote: "Source passage", paperTitle: "Paper 1" });
  expect(isArtifactResult(document)).toBe(true);
  expect(isArtifactResult({ ...document, paperAnchors: [anchor] })).toBe(true);
  expect(isArtifactResult({ ...document, paperAnchors: ["evidence-1"] })).toBe(false);
  expect(isArtifactResult({ ...document, paperAnchors: [{ ...anchor, presentation: { title: "Title only" } }] })).toBe(false);
  expect(isArtifactResult({ ...document, paperAnchors: { [anchor.id]: anchor } })).toBe(false);
});

test("saves and lists account-scoped Agent artifact documents", async () => {
  const transport = vi
    .fn()
    .mockResolvedValueOnce({
      json: async () => ({ path: "development/test-data/agent-results/artifact-1.json" }),
      ok: true,
      status: 201
    })
    .mockResolvedValueOnce({
      json: async () => ({ artifacts: [document] }),
      ok: true,
      status: 200
    })
    .mockResolvedValueOnce({
      json: async () => ({ artifact: { ...document, title: "Renamed map" } }),
      ok: true,
      status: 200
    })
    .mockResolvedValueOnce({
      json: async () => ({ artifactId: "artifact-1", deleted: true }),
      ok: true,
      status: 200
    });
  const client = createArtifactResultClient({
    getAccessToken: () => "session-token",
    getBaseEndpoint: () => "http://127.0.0.1:8787/",
    transport
  });

  await expect(client.save(document)).resolves.toBe(
    "development/test-data/agent-results/artifact-1.json"
  );
  await expect(client.list()).resolves.toEqual([document]);
  await expect(client.rename("artifact-1", "Renamed map")).resolves.toEqual({
    ...document,
    title: "Renamed map"
  });
  await expect(client.delete("artifact-1")).resolves.toBeUndefined();
  expect(transport.mock.calls[0][0]).toBe("http://127.0.0.1:8787/v1/agent-artifacts");
  expect(transport.mock.calls[0][1]).toMatchObject({
    headers: expect.objectContaining({ Authorization: "Bearer session-token" }),
    method: "POST"
  });
  expect(transport.mock.calls[2]).toEqual([
    "http://127.0.0.1:8787/v1/agent-artifacts/artifact-1",
    expect.objectContaining({ method: "PATCH" })
  ]);
  expect(transport.mock.calls[3]).toEqual([
    "http://127.0.0.1:8787/v1/agent-artifacts/artifact-1",
    {
      headers: { Authorization: "Bearer session-token" },
      method: "DELETE"
    }
  ]);
});

test("passes an abort signal through artifact persistence transport", async () => {
  const transport = vi.fn(async () => ({
    json: async () => ({ path: "artifact.json" }),
    ok: true,
    status: 201
  }));
  const client = createArtifactResultClient({
    getAccessToken: () => "session-token",
    getBaseEndpoint: () => "http://127.0.0.1:8787",
    transport
  });
  const controller = new AbortController();

  await client.save(document, controller.signal);

  expect(transport).toHaveBeenCalledWith(
    "http://127.0.0.1:8787/v1/agent-artifacts",
    expect.objectContaining({ signal: controller.signal })
  );
});

test("passes cancellation to catalog reads and rejects invalid authored documents before transport", async () => {
  const malformed = { ...document, artifactType: "ppt" as const, authoredArtifact: { kind: "slides", slides: "invalid" } };
  const transport = vi.fn(async () => ({
    json: async () => ({ artifacts: [document, malformed] }), ok: true, status: 200
  }));
  const client = createArtifactResultClient({
    getAccessToken: () => "session-token", getBaseEndpoint: () => "https://example.test", transport
  });
  const controller = new AbortController();
  await expect(client.list(controller.signal)).resolves.toEqual([document]);
  expect(transport).toHaveBeenCalledWith("https://example.test/v1/agent-artifacts", expect.objectContaining({ signal: controller.signal }));
  await expect(client.save(malformed as unknown as Parameters<typeof client.save>[0])).rejects.toThrow("产物格式无效");
  expect(transport).toHaveBeenCalledTimes(1);
});

test("reports a failed artifact deletion", async () => {
  const client = createArtifactResultClient({
    getAccessToken: () => "session-token",
    getBaseEndpoint: () => "http://127.0.0.1:8787",
    transport: vi.fn(async () => ({
      json: async () => ({ error: "agent_artifact_not_found" }),
      ok: false,
      status: 404
    }))
  });

  await expect(client.delete("artifact-missing")).rejects.toThrow(
    "agent_artifact_not_found"
  );
});

test("lists thin-reading artifacts without requiring a UI DSL", async () => {
  const thinReadingDocument = {
    ...document,
    artifactId: "artifact-thin",
    artifactType: "thin_reading" as const,
    thinReadingDocument: {
      annotationSettings: { autoPublic: false },
      annotations: [],
      artifactId: "artifact-thin",
      activeNodeId: "root",
      nodes: {},
      paperIds: ["paper-1"],
      pendingPublicAnnotationIds: [],
      rootNodeId: "root",
      targetLanguage: "zh-CN",
      title: "Paper 1",
      version: "liteasy.thin-reading/v1" as const
    },
    title: "Paper 1",
    uiDsl: undefined
  };
  const client = createArtifactResultClient({
    getAccessToken: () => "session-token",
    getBaseEndpoint: () => "http://127.0.0.1:8787",
    transport: vi.fn(async () => ({
      json: async () => ({ artifacts: [thinReadingDocument] }),
      ok: true,
      status: 200
    }))
  });

  await expect(client.list()).resolves.toEqual([thinReadingDocument]);
});

test("fails closed before transport when no account session is available", async () => {
  const transport = vi.fn();
  const client = createArtifactResultClient({
    getAccessToken: () => undefined,
    getBaseEndpoint: () => "http://127.0.0.1:8787",
    transport
  });

  await expect(client.list()).rejects.toThrow("请先登录");
  expect(transport).not.toHaveBeenCalled();
});

test("does not return a prior account's artifact response after an account or endpoint switch", async () => {
  let token = "account-a";
  let base = "https://cloud-a.example.test";
  let complete!: (value: unknown) => void;
  const client = createArtifactResultClient({ getAccessToken: () => token, getBaseEndpoint: () => base,
    transport: async () => ({ ok: true, status: 200, json: () => new Promise((resolve) => { complete = resolve; }) }) });
  const pending = client.list();
  await vi.waitFor(() => expect(complete).toBeDefined());
  token = "account-b";
  base = "https://cloud-b.example.test";
  complete({ artifacts: [document] });
  await expect(pending).rejects.toThrow("账号或服务已变化");
});

test("keeps a catalog response when the same account renews its access token", async () => {
  const session = storeAccountSession({
    endpoint: "https://cloud.example.test", issuer: "https://identity.example.test", userId: "reader",
    sessionId: "access-before-renewal", email: "reader@example.test", name: "Reader",
    expiresAt: new Date(Date.now() + 300_000).toISOString()
  });
  try {
    const client = createArtifactResultClient({ getBaseEndpoint: () => session.endpoint!,
      transport: async () => {
        replaceRefreshedAccountSession({ ...session, sessionId: "renewed-access" }, getAccountSessionGeneration());
        return { ok: true, status: 200, json: async () => ({ artifacts: [document] }) };
      }
    });
    await expect(client.list()).resolves.toEqual([document]);
  } finally {
    clearStoredAccountSession();
  }
});


test.each([{}, [null], [{ id: "valid", title: "Readable" }, { id: "invalid", title: 42 }]])("cloud list admission keeps bad metadata read-only: %j", async (papers) => {
  const raw = { ...document, papers };
  const bytes = JSON.stringify(raw);
  const transport = vi.fn(async () => ({ json: async () => ({ artifacts: [raw] }), ok: true, status: 200 }));
  const client = createArtifactResultClient({ getAccessToken: () => "synthetic-token", getBaseEndpoint: () => "https://synthetic.invalid", transport });
  const results = await client.list();
  expect(results).toHaveLength(1);
  expect(client.getReadStatus?.()).toEqual({ issueCount: 1, readOnly: true });
  await expect(client.save(results[0])).rejects.toThrow("只读");
  expect(transport).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(raw)).toBe(bytes);
});

test("cloud backup is off by default and retries a lost receipt without overwriting the cloud revision", async () => {
  const { artifactCloudBackup } = await import("../app/features/artifacts/artifactCloudBackup");
  storeAccountSession({
    email: "artifact@example.test", name: "Test", userId: "a", sessionId: "token",
    issuer: "https://login.example.test", endpoint: "https://api.example.test", expiresAt: "2099-01-01T00:00:00Z"
  });
  const fetch = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 409 }))
    .mockResolvedValueOnce(Response.json({ artifact: document, revision: 4 }));
  vi.stubGlobal("fetch", fetch);
  try {
    const backup = artifactCloudBackup({ scope: "backup-test", preferenceScope: "backup-test", endpoint: "https://api.example.test", issuer: "https://login.example.test", subject: "a", active: () => true });
    expect(backup.enabled()).toBe(false);
    backup.queue(document);
    await backup.flush(async () => [document]);
    expect(fetch).not.toHaveBeenCalled();
    backup.setEnabled(true);
    backup.queue(document);
    await backup.flush(async () => [document]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][0]).toContain("expectedRevision=0");
    await backup.flush(async () => [document]);
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    localStorage.removeItem("liteasy.artifact-backup.v1.backup-test");
    localStorage.removeItem("liteasy.artifact-backup.enabled.v1.backup-test");
    clearStoredAccountSession();
    vi.unstubAllGlobals();
  }
});
