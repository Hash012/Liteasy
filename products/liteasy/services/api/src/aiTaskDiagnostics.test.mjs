import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { desktopDiagnosticBatch } from "./aiDiagnosticsRoutes.mjs";

test("task events are versioned, bounded, deduplicated and never accept free text", () => {
  const event = { id: randomUUID(), operationId: randomUUID(), attemptId: randomUUID(),
    capability: "tree", mode: "cloud", feature: "other", phase: "execution", durationMs: 123,
    version: "0.2.1", outcome: "succeeded", code: "unknown", occurredAt: new Date().toISOString() };
  const report = (events, schemaVersion = 2) => desktopDiagnosticBatch({ schemaVersion, events }).events;
  assert.equal(report([event], 1).length, 0);
  assert.equal(report([event, event]).length, 1);
  assert.equal(report([{ ...event, capability: "paper_variables" }])[0].capability, "paper_variables");
  assert.equal(report([event])[0].duration_ms, 123);
  assert.equal(report([{ ...event, taskStage: "save" }])[0].task_stage, "save");
  for (const patch of [{ taskStage: "private" }, { durationMs: -1 }, { capability: "document title" }, { prompt: "private" }]) {
    assert.equal(report([{ ...event, ...patch }]).length, 0);
  }
  const { capability, durationMs, ...legacy } = event;
  assert.equal(report([{ ...legacy, outcome: "failed" }], 1).length, 1);
});
