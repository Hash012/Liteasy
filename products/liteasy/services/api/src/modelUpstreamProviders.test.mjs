import assert from "node:assert/strict";
import test from "node:test";
import {
  createModelUpstreamProviders,
  ModelUpstreamError
} from "./modelUpstreamProviders.mjs";

function config() {
  return {
    providers: {
      openai: {
        apiKey: "deployment-openai-secret",
        baseUrl: "https://models.example/openai/v1",
        model: "gpt-6.1-terra",
        provider: "openai"
      }
    },
    timeoutMs: 1000
  };
}

test("counts the exact metered Responses input and reads only terminal usage, without counting a cache hit twice", async () => {
  const requests = [];
  const usage = { input_tokens: 90, input_tokens_details: { cached_tokens: 40 }, output_tokens: 20, total_tokens: 110 };
  const providers = createModelUpstreamProviders(config(), {
    async fetchImpl(url, init) {
      const body = JSON.parse(init.body);
      requests.push({ url, body, authorization: init.headers.Authorization, redirect: init.redirect });
      if (url.endsWith("/input_tokens")) return Response.json({ input_tokens: 90 });
      if (body.stream) return new Response(`data: {"type":"response.output_text.delta","delta":"answer"}\n\ndata: ${JSON.stringify({ type: "response.completed", response: { usage } })}\n\n`);
      return Response.json({ status: "completed", output_text: "answer", usage });
    }
  });
  const input = { prompt: "Explain the paper", outputLimit: 42, outputFormat: { strict: true, name: "answer", schema: { type: "object" } } };
  assert.equal(await providers.openai.countInput(input), 90);
  const normalized = { inputTokens: 90, cachedTokens: 40, outputTokens: 20 };
  assert.deepEqual(await providers.openai.generateMetered(input), { answer: "answer", usage: normalized, complete: true });
  assert.deepEqual(await Array.fromAsync(providers.openai.streamMetered(input)), [{ delta: "answer" }, { usage: normalized, complete: true }]);
  const { max_output_tokens, store, ...generation } = requests[1].body;
  assert.deepEqual({ ...generation, reasoning: undefined }, { ...requests[0].body, reasoning: undefined });
  assert.deepEqual(generation.reasoning, { effort: "high" });
  assert.deepEqual(requests[0].body.reasoning, { effort: "high" });
  assert.equal(max_output_tokens, 42);
  assert.equal(store, false);
  assert.deepEqual(requests.map(({ url }) => url), [
    "https://models.example/openai/v1/responses/input_tokens",
    "https://models.example/openai/v1/responses",
    "https://models.example/openai/v1/responses"
  ]);
  assert.ok(requests.every(({ authorization }) => authorization === "Bearer deployment-openai-secret"));
  assert.ok(requests.every(({ redirect }) => redirect === "error"));
});

test("uses the per-model reasoning effort for token counting and all generation modes", async () => {
  const requests = [];
  const providers = createModelUpstreamProviders({ ...config(), providers: { openai: { ...config().providers.openai, reasoningEffort: "low" } } }, {
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      return body.stream
        ? new Response(`data: ${JSON.stringify({ type: "response.completed", response: { usage: { input_tokens: 1, output_tokens: 1, input_tokens_details: { cached_tokens: 0 } } } })}\n\n`)
        : Response.json(body.input && !body.max_output_tokens ? { input_tokens: 1 }
          : { status: "completed", output_text: "answer", usage: { input_tokens: 1, output_tokens: 1, input_tokens_details: { cached_tokens: 0 } } });
    }
  });
  const input = { prompt: "test", outputLimit: 10 };
  await providers.openai.countInput(input);
  await providers.openai.generateMetered(input);
  await Array.fromAsync(providers.openai.streamMetered(input));
  assert.deepEqual(requests.map((body) => body.reasoning), [{ effort: "low" }, { effort: "low" }, { effort: "low" }]);
});

test("uses only the deployment model and credential for OpenAI Responses", async () => {
  let observed;
  const providers = createModelUpstreamProviders(config(), {
    fetchImpl: async (url, init) => {
      observed = { body: JSON.parse(init.body), headers: init.headers, url };
      return new Response(JSON.stringify({ output_text: "Grounded answer" }), {
        headers: { "Content-Type": "application/json" },
        status: 200
      });
    }
  });

  const result = await providers.openai.generateMetered({
    model: "client-value-is-not-forwarded",
    prompt: "Explain the paper",
    outputLimit: 64
  });

  assert.equal(result.answer, "Grounded answer");
  assert.equal(observed.url, "https://models.example/openai/v1/responses");
  assert.equal(observed.body.model, "gpt-6.1-terra");
  assert.deepEqual(observed.body.reasoning, { effort: "high" });
  assert.equal(observed.body.input, "Explain the paper");
  assert.equal(observed.headers.Authorization, "Bearer deployment-openai-secret");
});

test("parses fragmented Responses SSE without returning reasoning fields or guessing missing usage", async () => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"type":"response.reasoning_text.delta","delta":"hidden"}\n\ndata: {"type":"response.output_text.delta","delta":"Hel"}\n'));
      controller.enqueue(encoder.encode('\ndata: {"type":"response.output_text.delta","delta":"lo"}\n\n'));
      controller.enqueue(encoder.encode('data: {"type":"response.incomplete","response":{}}\n\n'));
      controller.close();
    }
  });
  const providers = createModelUpstreamProviders(config(), {
    fetchImpl: async () => new Response(stream, { status: 200 })
  });

  assert.deepEqual(await Array.fromAsync(providers.openai.streamMetered({ prompt: "Summarize", outputLimit: 64 })),
    [{ delta: "Hel" }, { delta: "lo" }, { usage: null, complete: false }]);
});

test("keeps raw upstream errors inside the server boundary", async () => {
  const providers = createModelUpstreamProviders(config(), {
    fetchImpl: async () => new Response(JSON.stringify({
      error: { message: "invalid deployment key sk-private-detail" }
    }), { status: 401 })
  });

  await assert.rejects(
    () => providers.openai.generateMetered({ prompt: "Private paper text", outputLimit: 64 }),
    (error) => {
      assert.equal(error instanceof ModelUpstreamError, true);
      assert.equal(error.code, "model_provider_unavailable");
      assert.equal(error.message.includes("sk-private-detail"), false);
      assert.equal(error.internalDetail.includes("sk-private-detail"), false);
      assert.match(error.internalDetail, /upstream status=401 errorBodyBytes=/);
      return true;
    }
  );
});

test("supplies identical image data URLs to OpenAI Responses in counting, normal and streaming requests", async () => {
  const bodies = [];
  const image = { mediaType: "image/png", base64: "cHJpdmF0ZQ==", label: "Figure 1" };
  const providers = createModelUpstreamProviders(config(), { fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (url.endsWith("/input_tokens")) return Response.json({ input_tokens: 90 });
    return body.stream ? new Response('data: {"type":"response.output_text.delta","delta":"Result"}\n\n')
      : new Response(JSON.stringify({ output_text: "Result" }));
  } });
  const input = { prompt: "Analyze", images: [image], outputLimit: 64 };
  await providers.openai.countInput(input);
  await providers.openai.generateMetered(input);
  await Array.fromAsync(providers.openai.streamMetered(input));
  assert.equal(bodies.length, 3);
  for (const body of bodies) assert.deepEqual(body.input, [{ role: "user", content: [
    { type: "input_text", text: "Analyze" }, { type: "input_text", text: "Figure 1" },
    { type: "input_image", image_url: "data:image/png;base64,cHJpdmF0ZQ==" },
  ] }]);
});

test("classifies timeouts after response headers for JSON, error bodies and streams", async () => {
  const controller = new AbortController();
  let status = 200;
  const { openai } = createModelUpstreamProviders(config(), {
    async fetchImpl() {
      return new Response(new ReadableStream({
        start(stream) { stream.error(new DOMException("late response", "AbortError")); }
      }), { status });
    }
  });
  const input = { prompt: "example", outputLimit: 100, signal: controller.signal };
  const timeout = { code: "model_provider_timeout", status: 504 };
  await assert.rejects(openai.generateMetered(input), timeout);
  await assert.rejects(Array.fromAsync(openai.streamMetered(input)), timeout);
  status = 502;
  await assert.rejects(openai.countInput(input), timeout);
  controller.abort();
  await assert.rejects(openai.generateMetered(input), { code: "model_request_aborted", status: 499 });
});

test("preserves upstream HTTP error status and cancels oversized (>16KB) error response streams", async () => {
  const cases = [
    { expectedCode: "model_provider_rate_limited", expectedStatus: 503, upstreamStatus: 429 },
    { expectedCode: "model_provider_unavailable", expectedStatus: 503, upstreamStatus: 503 },
    { expectedCode: "model_provider_timeout", expectedStatus: 504, upstreamStatus: 504 },
    { expectedCode: "model_provider_rejected", expectedStatus: 502, upstreamStatus: 400 }
  ];

  for (const { expectedCode, expectedStatus, upstreamStatus } of cases) {
    let cancelled = false;
    let pulledChunks = 0;
    const chunk = new Uint8Array(10 * 1024).fill(65);
    const { openai } = createModelUpstreamProviders(config(), {
      async fetchImpl() {
        const stream = new ReadableStream({
          pull(controller) {
            pulledChunks += 1;
            controller.enqueue(chunk);
          },
          cancel() {
            cancelled = true;
          }
        }, { highWaterMark: 0 });
        return new Response(stream, {
          headers: { "Content-Type": "text/html" },
          status: upstreamStatus
        });
      }
    });

    await assert.rejects(
      () => openai.generateMetered({ prompt: "Summarize", outputLimit: 64 }),
      (error) => {
        assert.equal(error instanceof ModelUpstreamError, true);
        assert.equal(error.code, expectedCode);
        assert.equal(error.status, expectedStatus);
        assert.equal(error.internalDetail, `upstream status=${upstreamStatus} errorBodyBytes=16384+`);
        return true;
      }
    );
    assert.equal(cancelled, true, `status ${upstreamStatus} stream should be cancelled`);
    assert.equal(pulledChunks, 2, `status ${upstreamStatus} should stop pulling after exceeding 16KB`);
  }
});

test("still rejects oversized 2xx upstream bodies with 502 model_provider_response_invalid and cancels the stream", async () => {
  let cancelled = false;
  const chunk = new Uint8Array(1024 * 1024).fill(97);
  const { openai } = createModelUpstreamProviders(config(), {
    async fetchImpl() {
      const stream = new ReadableStream({
        pull(controller) {
          controller.enqueue(chunk);
        },
        cancel() {
          cancelled = true;
        }
      });
      return new Response(stream, {
        headers: { "Content-Type": "application/json" },
        status: 200
      });
    }
  });

  await assert.rejects(
    () => openai.generateMetered({ prompt: "Summarize", outputLimit: 64 }),
    { code: "model_provider_response_invalid", status: 502 }
  );
  assert.equal(cancelled, true);
});
