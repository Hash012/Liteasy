import type { ThinReadingVisualizationGenerationRequest } from "../app/features/artifacts/artifact.types";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { useThinReadingVisualizationController } from "../app/controllers/useThinReadingVisualizationController";
import { VisualizationOrchestrationClientError } from "../app/features/visualization/visualizationOrchestrationClient";
import {
  availableCapability,
  cancelGeneration,
  documentWithNode,
  generateVisualization,
  nodeWithIntent,
  readyArtifact,
  resetVisualizationControllerSpies,
  saveThinReadingDocument
} from "./fixtures/visualizationControllerFixtures";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function renderController(overrides: Record<string, unknown> = {}, initialDocument = documentWithNode()) {
  let currentDocument = initialDocument;
  const onDocumentUpdated = vi.fn((document) => {
    currentDocument = document;
  });
  const hook = renderHook(() => useThinReadingVisualizationController({
    cancelGeneration,
    generateVisualization,
    getCapability: () => availableCapability,
    getThinReadingDocument: () => currentDocument,
    initialReadyArtifacts: [readyArtifact],
    onDocumentUpdated,
    saveThinReadingDocument,
    ...overrides
  }));
  return { ...hook, getDocument: () => currentDocument, onDocumentUpdated };
}

beforeEach(() => {
  resetVisualizationControllerSpies();
});

test("turning off visualization during planning prevents intent saves and remote generation", async () => {
  const node = {
    ...nodeWithIntent, visualizationDecision: undefined,
    source: { kind: "selected_text", excerpt: "a passage", quickCommand: "visualize_flow" } as const
  };
  const document = documentWithNode(node);
  const planning = deferred<typeof nodeWithIntent.visualizationDecision>();
  const planVisualization = vi.fn(() => planning.promise.then((decision) => decision!.intent));
  const { result } = renderController({ planVisualization }, document);
  const start = () => result.current.visualizeSavedNode({ artifactId: document.artifactId, document, node });
  let running!: Promise<void>;
  await act(async () => {
    running = start();
    await start();
  });
  expect(planVisualization).toHaveBeenCalledTimes(1);
  await act(async () => {
    await result.current.setEnabled(false);
    planning.resolve(nodeWithIntent.visualizationDecision);
    await running;
  });
  expect(saveThinReadingDocument).not.toHaveBeenCalled();
  expect(generateVisualization).not.toHaveBeenCalled();
  expect(cancelGeneration).not.toHaveBeenCalled();
  expect(result.current.statuses[node.id]).toEqual({ status: "omitted", reasonCode: "preference_disabled" });
});

test.each(["generate", "omit", "quota_exhausted"] as const)("automatic visualization obeys the decision and quota (%s)", async (outcome) => {
  const node = {
    ...nodeWithIntent, visualizationDecision: undefined,
    evidence: { ...nodeWithIntent.evidence, readingReview: { mode: "fast", note: "Review", status: "unverified" } as const }
  };
  const document = documentWithNode(node);
  const planVisualization = vi.fn(async () => outcome === "generate" ? nodeWithIntent.visualizationDecision!.intent : null);
  const { result } = renderController({
    automaticPlanningEnabled: true,
    getCapability: () => ({ ...availableCapability, explicitRequestsAllowed: false, quota: { available: outcome !== "quota_exhausted" } }),
    planVisualization
  }, document);
  await act(async () => { await result.current.visualizeSavedNode({ artifactId: document.artifactId, document, node }); });
  expect(planVisualization).toHaveBeenCalledTimes(outcome === "quota_exhausted" ? 0 : 1);
  expect(generateVisualization).toHaveBeenCalledTimes(outcome === "generate" ? 1 : 0);
  if (outcome === "generate") expect(generateVisualization).toHaveBeenCalledWith(expect.objectContaining({ requestedArtifactCount: 1 }));
});

test("persists prose before starting an eligible visualization request", async () => {
  const { result } = renderController();

  await act(async () => {
    await result.current.commitGeneratedNode({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });

  expect(saveThinReadingDocument).toHaveBeenCalledBefore(generateVisualization);
});

test("cancels a request while its visualization result is waiting to persist", async () => {
  const save = deferred<void>();
  const persist = vi.fn(() => save.promise);
  const { result } = renderController({
    saveThinReadingDocument: persist
  });
  generateVisualization.mockResolvedValueOnce([readyArtifact]);

  act(() => {
    void result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });
  await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
  await act(async () => {
    await result.current.cancelVisualization(nodeWithIntent.id, "preference_disabled");
    save.resolve();
    await Promise.resolve();
  });

  expect(cancelGeneration).toHaveBeenCalledWith(expect.objectContaining({
    reason: "preference_disabled"
  }));
  expect(result.current.statuses[nodeWithIntent.id]).toEqual({
    reasonCode: "preference_disabled",
    status: "omitted"
  });
});

test("passes the request AbortSignal into durable visualization persistence", async () => {
  const save = vi.fn(async (_artifactId: string, _document: unknown, signal?: AbortSignal) => {
    if (!signal) {
      throw new Error("missing_abort_signal");
    }
    await new Promise<void>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("save_aborted")), { once: true });
    });
  });
  const { result } = renderController({ saveThinReadingDocument: save });
  let generation!: Promise<unknown>;
  await act(async () => {
    generation = result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  await act(async () => {
    await result.current.cancelVisualization(nodeWithIntent.id, "preference_disabled");
    await generation;
  });

  expect(save.mock.calls[0]?.[2]).toBeInstanceOf(AbortSignal);
  expect((save.mock.calls[0]?.[2] as AbortSignal).aborted).toBe(true);
});

test("reports generation failure when visualization persistence fails", async () => {
  const acknowledgeVisualization = vi.fn();
  const { result } = renderController({
    acknowledgeVisualization,
    saveThinReadingDocument: vi.fn(async () => {
      throw new Error("persistence unavailable");
    })
  });

  let outcome;
  await act(async () => {
    outcome = await result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });

  expect(outcome).toEqual({ reasonCode: "generation_failed", status: "omitted" });
  expect(result.current.statuses[nodeWithIntent.id]).toEqual(outcome);
  expect(acknowledgeVisualization).not.toHaveBeenCalled();
});

test("preserves public orchestration omission reasons", async () => {
  const { result } = renderController({
    generateVisualization: vi.fn(async () => {
      throw new VisualizationOrchestrationClientError("service_unavailable");
    })
  });

  let outcome;
  await act(async () => {
    outcome = await result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });

  expect(outcome).toEqual({ reasonCode: "service_unavailable", status: "omitted" });
});

test("recovery cannot replace a live generation with a poll for the same request", async () => {
  const generation = deferred<readonly [typeof readyArtifact]>();
  const generate = vi.fn((_request: ThinReadingVisualizationGenerationRequest) => generation.promise);
  const resumeVisualization = vi.fn(async () => []);
  const { result, onDocumentUpdated } = renderController({ generateVisualization: generate, resumeVisualization });
  await act(async () => {
    const running = result.current.startVisualization({ artifactId: "thin-1", document: documentWithNode(), node: nodeWithIntent });
    const request = generate.mock.calls[0][0];
    await result.current.resumePendingVisualization({
      artifactId: request.artifactId, nodeId: request.nodeId, requestId: request.requestId,
      requestedArtifactCount: 1, createdAt: new Date().toISOString()
    });
    expect(request.signal.aborted).toBe(false);
    expect(resumeVisualization).not.toHaveBeenCalled();
    generation.resolve([readyArtifact]);
    await running;
  });
  expect(onDocumentUpdated).toHaveBeenCalledTimes(1);
});

test("resumes with the original request id through strict parsing and persistence", async () => {
  const resumeVisualization = vi.fn(async () => [readyArtifact]);
  const { result, onDocumentUpdated } = renderController({ resumeVisualization });
  const pending = {
    artifactId: "thin-1",
    createdAt: "2026-08-10T08:00:00.000Z",
    nodeId: nodeWithIntent.id,
    requestId: "visualization-request-recovered",
    requestedArtifactCount: 1 as const
  };

  let outcome;
  await act(async () => {
    outcome = await result.current.resumePendingVisualization(pending);
  });

  expect(resumeVisualization).toHaveBeenCalledWith(pending, expect.any(AbortSignal));
  expect(saveThinReadingDocument).toHaveBeenCalledWith(
    "thin-1",
    expect.objectContaining({
      nodes: expect.objectContaining({
        [nodeWithIntent.id]: expect.objectContaining({ visualizations: [readyArtifact] })
      })
    }),
    expect.any(AbortSignal)
  );
  expect(onDocumentUpdated).toHaveBeenCalledTimes(1);
  expect(outcome).toEqual({ artifacts: [readyArtifact], status: "ready" });
});

test("cancels recovered requests whose document or node is unavailable", async () => {
  const { result } = renderController({
    getThinReadingDocument: () => undefined,
    resumeVisualization: vi.fn()
  });

  let outcome;
  await act(async () => {
    outcome = await result.current.resumePendingVisualization({
      artifactId: "thin-missing",
      createdAt: "2026-08-10T08:00:00.000Z",
      nodeId: "node-missing",
      requestId: "visualization-request-missing",
      requestedArtifactCount: 1
    });
  });

  await waitFor(() => expect(cancelGeneration).toHaveBeenCalledWith({
    artifactId: "thin-missing",
    nodeId: "node-missing",
    reason: "workflow_disposed",
    requestId: "visualization-request-missing"
  }));
  expect(outcome).toEqual({ reasonCode: "stale_request", status: "omitted" });
});

test("fails closed and cancels when recovered request count conflicts with intent", async () => {
  const resumeVisualization = vi.fn();
  const { result } = renderController({ resumeVisualization });

  let outcome;
  await act(async () => {
    outcome = await result.current.resumePendingVisualization({
      artifactId: "thin-1",
      createdAt: "2026-08-10T08:00:00.000Z",
      nodeId: nodeWithIntent.id,
      requestId: "visualization-request-conflict",
      requestedArtifactCount: 2
    });
  });

  await waitFor(() => expect(cancelGeneration).toHaveBeenCalledWith(expect.objectContaining({
    reason: "workflow_disposed",
    requestId: "visualization-request-conflict"
  })));
  expect(resumeVisualization).not.toHaveBeenCalled();
  expect(outcome).toEqual({ reasonCode: "stale_request", status: "omitted" });
});

test.each([
  ["missing capability", undefined],
  ["disabled preference", { ...availableCapability, enabled: false }],
  ["unavailable service", { ...availableCapability, serviceAvailable: false }],
  ["empty quota", { ...availableCapability, quota: { available: false } }],
  ["unsupported modality", { ...availableCapability, availableModalities: [] }]
])("fails closed for %s", async (_label, capability) => {
  const { result } = renderController({ getCapability: () => capability });

  let outcome;
  await act(async () => {
    outcome = await result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });

  expect(outcome).toEqual(expect.objectContaining({ status: "omitted" }));
  expect(generateVisualization).not.toHaveBeenCalled();
});

test("turning off cancels uncommitted requests and keeps ready artifacts", async () => {
  const pending = deferred<readonly [typeof readyArtifact]>();
  generateVisualization.mockReturnValueOnce(pending.promise);
  const { result } = renderController();

  act(() => {
    void result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });
  await act(async () => {
    await Promise.resolve();
    await result.current.setEnabled(false);
  });

  expect(cancelGeneration).toHaveBeenCalledWith(expect.objectContaining({
    nodeId: nodeWithIntent.id,
    reason: "preference_disabled"
  }));
  expect(result.current.readyArtifacts).toEqual([readyArtifact]);
});

test("persists a disabled preference even when remote cancellation fails", async () => {
  const pending = deferred<readonly [typeof readyArtifact]>();
  generateVisualization.mockReturnValueOnce(pending.promise);
  cancelGeneration.mockRejectedValueOnce(new Error("cancel route unavailable"));
  const setVisualizationPreference = vi.fn(async () => ({
    ...availableCapability,
    enabled: false
  }));
  const { result } = renderController({ setVisualizationPreference });

  act(() => {
    void result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });
  await act(async () => {
    await Promise.resolve();
  });

  await act(async () => {
    await result.current.setEnabled(false);
  });
  expect(setVisualizationPreference).toHaveBeenCalledWith(false);
});

test("propagates one AbortController signal to generation and cancellation", async () => {
  const pending = deferred<readonly [typeof readyArtifact]>();
  generateVisualization.mockReturnValueOnce(pending.promise);
  const { result } = renderController();

  act(() => {
    void result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });
  await act(async () => {
    await Promise.resolve();
  });
  const signal = generateVisualization.mock.calls[0]?.[0].signal;
  expect(signal).toBeInstanceOf(AbortSignal);
  expect(signal.aborted).toBe(false);

  await act(async () => {
    await result.current.cancelVisualization(nodeWithIntent.id, "user_cancelled");
  });

  expect(signal.aborted).toBe(true);
});

test("does not trust a cached preference capability for a late result", async () => {
  const pending = deferred<readonly [typeof readyArtifact]>();
  generateVisualization.mockReturnValueOnce(pending.promise);
  let capability: unknown = availableCapability;
  const { result, onDocumentUpdated } = renderController({
    getCapability: () => capability,
    setVisualizationPreference: vi.fn(async () => availableCapability)
  });

  await act(async () => {
    await result.current.setEnabled(true);
  });

  act(() => {
    void result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });
  await act(async () => {
    await Promise.resolve();
  });
  capability = { ...availableCapability, serviceAvailable: false };
  await act(async () => {
    pending.resolve([readyArtifact]);
    await Promise.resolve();
  });

  expect(onDocumentUpdated).not.toHaveBeenCalled();
  expect(result.current.statuses[nodeWithIntent.id]).toEqual({
    reasonCode: "stale_request",
    status: "omitted"
  });
});

test("persists a generated result that spends the last available quota", async () => {
  let capability = availableCapability;
  generateVisualization.mockImplementationOnce(async () => {
    capability = { ...availableCapability, quota: { available: false } };
    return [readyArtifact];
  });
  const { result, onDocumentUpdated } = renderController({ getCapability: () => capability });
  await act(async () => {
    await result.current.startVisualization({ artifactId: "thin-1", document: documentWithNode(), node: nodeWithIntent });
  });
  expect(onDocumentUpdated).toHaveBeenCalledTimes(1);
  expect(result.current.statuses[nodeWithIntent.id]).toEqual({ artifacts: [readyArtifact], status: "ready" });
});

test("ignores a late result after cancellation", async () => {
  const pending = deferred<readonly [typeof readyArtifact]>();
  generateVisualization.mockReturnValueOnce(pending.promise);
  const { result, onDocumentUpdated } = renderController();

  let generation!: Promise<unknown>;
  act(() => {
    generation = result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });
  await act(async () => {
    await Promise.resolve();
    await result.current.cancelVisualization(nodeWithIntent.id, "user_cancelled");
    pending.resolve([readyArtifact]);
    await generation;
  });

  expect(onDocumentUpdated).not.toHaveBeenCalled();
  expect(saveThinReadingDocument).not.toHaveBeenCalled();
});

test("aborts and cancels active work without persisting after the controller unmounts", async () => {
  const pending = deferred<readonly [typeof readyArtifact]>();
  generateVisualization.mockReturnValueOnce(pending.promise);
  const { result, unmount } = renderController();

  act(() => {
    void result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });
  await act(async () => {
    await Promise.resolve();
  });
  unmount();
  pending.resolve([readyArtifact]);
  await Promise.resolve();

  expect(cancelGeneration).toHaveBeenCalledWith(expect.objectContaining({
    reason: "workflow_disposed"
  }));
  expect(saveThinReadingDocument).not.toHaveBeenCalled();
});

test("marks active nodes omitted when workflow disposal happens while mounted", async () => {
  const pending = deferred<readonly [typeof readyArtifact]>();
  generateVisualization.mockReturnValueOnce(pending.promise);
  const { result } = renderController();
  act(() => {
    void result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });
  await act(async () => {
    await Promise.resolve();
  });
  act(() => {
    result.current.dispose();
  });
  expect(result.current.statuses[nodeWithIntent.id]).toEqual({
    reasonCode: "stale_request",
    status: "omitted"
  });
});

test("can reset statuses while disposing a workflow account", async () => {
  const pending = deferred<readonly [typeof readyArtifact]>();
  generateVisualization.mockReturnValueOnce(pending.promise);
  const { result } = renderController();
  act(() => {
    void result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });
  await act(async () => {
    await Promise.resolve();
  });
  act(() => {
    result.current.dispose("workflow_disposed", { resetStatuses: true });
  });
  expect(result.current.statuses).toEqual({});
});

test("does not wait for a hanging remote cancellation before persisting preference", async () => {
  generateVisualization.mockReturnValueOnce(new Promise<readonly unknown[]>(() => undefined));
  cancelGeneration.mockImplementationOnce(() => new Promise<void>(() => undefined));
  const setVisualizationPreference = vi.fn(async () => ({
    ...availableCapability,
    enabled: false
  }));
  const { result } = renderController({ setVisualizationPreference });
  act(() => {
    void result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(),
      node: nodeWithIntent
    });
  });
  await act(async () => {
    await Promise.resolve();
  });

  let outcome: "disabled" | "timeout" | undefined;
  await act(async () => {
    outcome = await Promise.race([
      result.current.setEnabled(false).then(() => "disabled" as const),
      new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 30))
    ]);
  });
  expect(outcome).toBe("disabled");
  expect(setVisualizationPreference).toHaveBeenCalledWith(false);
});

test("ignores a result when the node intent changed while generation was in flight", async () => {
  const pending = deferred<readonly [typeof readyArtifact]>();
  generateVisualization.mockReturnValueOnce(pending.promise);
  let currentDocument = documentWithNode();
  const onDocumentUpdated = vi.fn();
  const { result } = renderHook(() => useThinReadingVisualizationController({
    cancelGeneration,
    generateVisualization,
    getCapability: () => availableCapability,
    getThinReadingDocument: () => currentDocument,
    onDocumentUpdated,
    saveThinReadingDocument
  }));

  let generation!: Promise<unknown>;
  act(() => {
    generation = result.current.startVisualization({
      artifactId: "thin-1",
      document: currentDocument,
      node: nodeWithIntent
    });
  });
  currentDocument = documentWithNode({
    ...nodeWithIntent,
    visualizationDecision: undefined
  });
  await act(async () => {
    pending.resolve([readyArtifact]);
    await generation;
  });

  expect(onDocumentUpdated).not.toHaveBeenCalled();
  expect(saveThinReadingDocument).not.toHaveBeenCalled();
  expect(result.current.statuses[nodeWithIntent.id]).toEqual({
    reasonCode: "stale_request",
    status: "omitted"
  });
});

test("requests a single artifact for an explicit visualization intent", async () => {
  const explicitNode = {
    ...nodeWithIntent,
    visualizationDecision: {
      ...nodeWithIntent.visualizationDecision!,
      intent: {
        ...nodeWithIntent.visualizationDecision!.intent,
        requestedBy: "explicit_user_request" as const
      }
    }
  };
  const { result } = renderController({}, documentWithNode(explicitNode));

  await act(async () => {
    await result.current.startVisualization({
      artifactId: "thin-1",
      document: documentWithNode(explicitNode),
      node: explicitNode
    });
  });

  expect(generateVisualization).toHaveBeenCalledWith(expect.objectContaining({
    requestedArtifactCount: 1
  }));
});

test("hydrates ready artifacts from restored V2 documents", () => {
  const { result } = renderController({ initialReadyArtifacts: [] });
  act(() => {
    result.current.hydrateReadyArtifacts([readyArtifact]);
  });
  expect(result.current.readyArtifacts).toEqual([readyArtifact]);
});

test("serializes concurrent node saves without dropping either visualization", async () => {
  const secondArtifact = { ...readyArtifact, artifactId: "visual-ready-2", nodeId: "node-second" };
  const secondNode = {
    ...nodeWithIntent,
    id: "node-second",
    visualizationDecision: {
      ...nodeWithIntent.visualizationDecision!,
      intent: { ...nodeWithIntent.visualizationDecision!.intent, nodeId: "node-second" }
    }
  };
  let currentDocument = {
    ...documentWithNode(),
    nodes: { ...documentWithNode().nodes, [secondNode.id]: secondNode }
  };
  const updates: typeof currentDocument[] = [];
  const firstSave = deferred<void>();
  let saveCount = 0;
  const save = vi.fn(async (_artifactId: string, document: typeof currentDocument) => {
    saveCount += 1;
    updates.push(document);
    if (saveCount === 1) {
      await firstSave.promise;
    }
    currentDocument = document;
  });
  const { result } = renderHook(() => useThinReadingVisualizationController({
    cancelGeneration,
    generateVisualization: vi.fn(async (request) => (
      request.nodeId === nodeWithIntent.id ? [readyArtifact] : [secondArtifact]
    )),
    getCapability: () => availableCapability,
    getThinReadingDocument: () => currentDocument,
    onDocumentUpdated: (document) => { currentDocument = document; },
    saveThinReadingDocument: save
  }));

  act(() => {
    void result.current.startVisualization({ artifactId: "thin-1", document: currentDocument, node: nodeWithIntent });
    void result.current.startVisualization({ artifactId: "thin-1", document: currentDocument, node: secondNode });
  });
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  firstSave.resolve();
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(updates.at(-1)?.nodes[secondNode.id].visualizations).toHaveLength(1));

  expect(updates.at(-1)?.nodes[nodeWithIntent.id].visualizations).toHaveLength(1);
  expect(updates.at(-1)?.nodes[secondNode.id].visualizations).toHaveLength(1);
});

test("manual planning requires explicit access and auto is off by default", async () => {
  const node = { ...nodeWithIntent, visualizationDecision: undefined };
  const document = documentWithNode(node);
  const planVisualization = vi.fn(async () => null);
  const { result } = renderController({ planVisualization }, document);
  const input = { artifactId: document.artifactId, document, node };
  await act(async () => { await result.current.visualizeSavedNode(input); });
  expect(planVisualization).not.toHaveBeenCalled();
  await act(async () => { await result.current.visualizeSavedNode({ ...input, manual: true }); });
  expect(planVisualization).toHaveBeenCalledTimes(1);
  expect(result.current.statuses[node.id]).toMatchObject({ status: "omitted", reasonCode: "intent_unavailable" });
  expect(generateVisualization).not.toHaveBeenCalled();
});
