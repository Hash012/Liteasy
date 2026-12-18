import assert from "node:assert/strict";
import test from "node:test";
import { ModelProxyError, ModelProxyService } from "./modelProxyService.mjs";
import { createModelUpstreamProviders, ModelUpstreamError } from "./modelUpstreamProviders.mjs";

const image = { mediaType: "image/png", base64: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]).toString("base64"), label: "Private research figure" };
const context = { requestId: "00000000-0000-4000-8000-000000000001", subjectId: "user_1", traceId: "trace_model_1" };
const usage = { inputTokens: 240, cachedTokens: 200, outputTokens: 41 };
const body = (overrides = {}) => ({ prompt: "private prompt body", ...overrides });

function service({ provider = {}, repository = {}, providerName = "openai" } = {}) {
  const events = [];
  const instance = new ModelProxyService({
    loadPolicy: async () => ({ defaultProvider: providerName }),
    logger: { error(label, detail) { events.push([label, detail]); } },
    providers: { openai: {
      async countInput() { events.push("count"); return 240; },
      async generateMetered(input) { events.push(["generate", input.outputLimit]); return { answer: "Real answer", usage, complete: true }; },
      async *streamMetered() { yield { delta: "Real " }; yield { delta: "answer" }; yield { usage, complete: true }; },
      ...provider
    } },
    usageRepository: {
      async reserve() { events.push("reserve"); return { reservedTokens: 300, resetsAt: "2026-12-01T16:00:00.000Z" }; },
      async submit(requestId, subject, bound) { assert.equal(requestId, context.requestId); assert.equal(subject, context.subjectId); events.push(["submit", bound]); },
      async finish(requestId, actual) { assert.equal(requestId, context.requestId); events.push(["finish", actual]); },
      ...repository
    }
  });
  return { events, instance };
}

test("reserves before counting, bounds output with remaining tokens, and settles before returning a generic result", async () => {
  const { events, instance } = service();
  assert.deepEqual(await instance.generate(body(), context), {
    answer: "Real answer", execution: { backend: "cloud", mode: "live", provider: "cloud" }
  });
  assert.deepEqual(events, ["reserve", "count", ["submit", 300], ["generate", 60], ["finish", usage]]);
  assert.equal(JSON.stringify(events).includes("private prompt body"), false);
});

test("passes a validated capability through to the metering ledger", async () => {
  const calls = [];
  const { instance } = service({ repository: { async reserve(input) { calls.push(input); return { reservedTokens: 300 }; } } });
  await instance.generate(body({ capability: "ppt" }), context);
  assert.equal(calls[0].capability, "ppt");
  await assert.rejects(instance.generate(body({ capability: "prompt injection" }), context), { code: "model_request_invalid" });
});

test("rejects client routing, credentials, oversized prompts and loose schemas before an upstream request", async () => {
  const { events, instance } = service();
  for (const override of [{ model: "arbitrary" }, { provider: "other" }, { apiKey: "secret" }, { url: "https://example.test/" }, { max_output_tokens: 1 }]) {
    await assert.rejects(instance.generate(body(override), context), { code: "model_request_invalid" });
  }
  await assert.rejects(instance.generate(body({ prompt: "x".repeat(240_001) }), context), { code: "model_prompt_too_large" });
  await assert.rejects(instance.generate(body({ outputFormat: { name: "answer", schema: { type: "object" }, strict: false } }), context), { code: "model_output_format_invalid" });
  assert.deepEqual(events, []);
});

test("does not forward when storage is unavailable, a quota is exhausted, or policy selects an unmetered provider", async () => {
  const outage = service({ repository: { async reserve() { throw new Error("database unavailable"); } } });
  await assert.rejects(outage.instance.generate(body(), context), { code: "model_provider_unavailable" });
  assert.deepEqual(outage.events, []);
  const exhausted = service({ repository: { async reserve() { throw new ModelProxyError("model_quota_exhausted", 429); } } });
  await assert.rejects(exhausted.instance.generate(body(), context), { code: "model_quota_exhausted", status: 429 });
  assert.deepEqual(exhausted.events, []);
  const unsupported = service({ providerName: "deepseek" });
  await assert.rejects(unsupported.instance.generate(body(), context), { code: "model_provider_unavailable" });
  assert.deepEqual(unsupported.events, []);
});

test("releases a preflight hold without generating if not enough quota remains for the counted input", async () => {
  const { instance, events } = service({ provider: { async countInput() { return 295; } } });
  await assert.rejects(instance.generate(body(), context), { code: "model_quota_insufficient", status: 429 });
  assert.deepEqual(events, ["reserve", ["finish", undefined]]);
});

test("does not fall back to unmetered generation if a third-party endpoint cannot count input tokens", async () => {
  const requests = [];
  const providers = createModelUpstreamProviders({ providers: { openai: {
    apiKey: "deployment-key", baseUrl: "https://models.example/v1", model: "deployment-model"
  } } }, {
    async fetchImpl(url) {
      requests.push(url);
      return new Response(null, { status: 404 });
    }
  });
  const { instance, events } = service({ provider: providers.openai });
  await assert.rejects(instance.generate(body(), context), { code: "model_provider_rejected", status: 502 });
  assert.deepEqual(requests, ["https://models.example/v1/responses/input_tokens"]);
  assert.deepEqual(events, ["reserve", ["finish", undefined]]);
});

test("maps upstream details to stable errors and leaves unconfirmed requests to accounting", async () => {
  const { instance, events } = service({ provider: {
    async generateMetered() { throw new ModelUpstreamError("model_provider_unavailable", 503, "secret upstream detail"); }
  } });
  await assert.rejects(instance.generate(body(), context), { code: "model_provider_unavailable", message: "model_provider_unavailable" });
  assert.deepEqual(events, ["reserve", "count", ["submit", 300], ["finish", undefined]]);
});

test("streams only deltas and requires real terminal usage", async () => {
  const { events, instance } = service();
  assert.deepEqual(await Array.fromAsync(instance.generateStream(body(), context)), ["Real ", "answer"]);
  assert.deepEqual(events, ["reserve", "count", ["submit", 300], ["finish", usage]]);
  const interrupted = service({ provider: { async *streamMetered() { yield { delta: "Partial" }; } } });
  await assert.rejects(Array.fromAsync(interrupted.instance.generateStream(body(), context)), { code: "model_usage_pending" });
  assert.deepEqual(interrupted.events.at(-1), ["finish", undefined]);
});

test("settles incomplete responses with usage without presenting partial content as a success", async () => {
  const { events, instance } = service({ provider: { async *streamMetered() { yield { delta: "Partial" }; yield { usage, complete: false }; } } });
  await assert.rejects(Array.fromAsync(instance.generateStream(body(), context)), { code: "model_response_incomplete" });
  assert.deepEqual(events.at(-1), ["finish", usage]);
});

test("validates and accounts for images before forwarding them", async () => {
  const inputs = [];
  const { instance } = service({ provider: {
    supportsImages: true,
    async countInput(input) { inputs.push(input.images); return 240; },
    async *streamMetered(input) { inputs.push(input.images); yield { delta: "Image answer" }; yield { usage, complete: true }; }
  } });
  await Array.fromAsync(instance.generateStream(body({ images: [image] }), context));
  assert.deepEqual(inputs, [[image], [image]]);
  for (const images of [null, {}, Array(13).fill(image), [{ ...image, url: "https://untrusted/image.png" }],
    [{ ...image, mediaType: "image/jpeg" }], [{ ...image, base64: "not base64" }], [{ ...image, label: "x".repeat(1001) }]]) {
    await assert.rejects(instance.generate(body({ images }), context), { code: "model_images_invalid" });
  }
  const large = Buffer.alloc(3 * 1024 * 1024);
  Buffer.from(image.base64, "base64").copy(large);
  await assert.rejects(instance.generate(body({ images: Array(2).fill({ ...image, base64: large.toString("base64") }) }), context), { code: "model_images_too_large" });
  await assert.rejects(service().instance.generate(body({ images: [image] }), context), { code: "model_images_unsupported" });
  assert.deepEqual(inputs, [[image], [image]]);
});

test("variable analysis caps output independently of the hold and settles underestimated input once", async () => {
  const actual = { inputTokens: 5568, outputTokens: 1211, cachedTokens: 0 };
  const { events, instance } = service({
    repository: { async reserve() { return { reservedTokens: 40000 }; } },
    provider: { async countInput() { return 1910; }, async generateMetered(input) {
      assert.equal(input.outputLimit, 4096);
      await new Promise(resolve => setImmediate(resolve));
      return { answer: "complete", usage: actual, complete: true };
    } }
  });
  await instance.generate(body({ capability: "paper_variables" }), context);
  assert.deepEqual(events, [["submit", 18294], ["finish", actual]]);
});

test("a variable timeout never triggers a second generation or a fabricated usage receipt", async () => {
  let attempts = 0;
  const { events, instance } = service({ provider: { async generateMetered() {
    attempts++;
    throw new ModelUpstreamError("model_provider_timeout", 504);
  } } });
  await assert.rejects(instance.generate(body({ capability: "paper_variables" }), context), { code: "model_provider_timeout" });
  assert.equal(attempts, 1);
  assert.deepEqual(events.at(-1), ["finish", undefined]);
});

test("a lost settlement acknowledgement retries the same receipt without regenerating", async () => {
  const receipts = [];
  const { instance, events } = service({ repository: {
    async finish(requestId, actual) {
      receipts.push({ requestId, actual });
      if (receipts.length === 1) throw new Error("connection lost after commit");
    }
  } });
  await assert.rejects(instance.generate(body({ capability: "paper_variables" }), context), {
    code: "model_accounting_unavailable"
  });
  const receipt = { requestId: context.requestId, actual: usage };
  assert.deepEqual(receipts, [receipt, receipt]);
  assert.equal(events.filter(event => event[0] === "generate").length, 1);
});
