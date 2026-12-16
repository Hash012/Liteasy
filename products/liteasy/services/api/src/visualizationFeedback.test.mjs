import test from "node:test";
import assert from "node:assert/strict";
import { handleVisualizationRequest } from "./visualizationRoutes.mjs";

test("feedback binds the authenticated subject and rejects extra source text or unowned results", async () => {
  const calls = [];
  const submit = body => handleVisualizationRequest({
    request: { method: "POST", headers: {} }, url: { pathname: "/v1/account/visualization/feedback" },
    readJsonBody: async () => body, sendJson: (_, status, payload) => calls.push([status, payload]),
    runtime: {
      identityVerifier: { verifyAuthorizationHeader: async () => ({ subject: "reader" }) },
      visualizationGenerationRepository: { feedback: async (...args) => {
        calls.push(args);
        return args[1] === "owned" ? "request-1" : undefined;
      } }
    }
  });
  const input = { artifactId: "owned", action: "helpful" };
  await assert.rejects(submit({ ...input, quote: "private" }), /feedback_invalid/);
  await assert.rejects(submit({ ...input, action: "other" }), /feedback_invalid/);
  assert.equal(calls.length, 0);
  await submit(input);
  assert.deepEqual(calls, [["reader", "owned", "helpful"], [200, { artifactId: "owned", requestId: "request-1" }]]);
  await assert.rejects(submit({ ...input, artifactId: "unowned" }), /artifact_not_found/);
});
