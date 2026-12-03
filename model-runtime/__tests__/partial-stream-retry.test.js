/* Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createModelRequestExecutor } from "../src/index.js";
import { invocation } from "./runtime-fixtures.js";

function responseStream(attempt, scenario) {
  const text = attempt === 1 ? "partial" : "complete";
  const item = { type: "message", id: "msg-1", role: "assistant", status: "completed" };
  const frames = [
    { type: "response.output_item.added", output_index: 0, item: { ...item, content: [] } },
    {
      type: "response.content_part.added",
      output_index: 0,
      content_index: 0,
      item_id: item.id,
      part: { type: "output_text", text: "", annotations: [] },
    },
    {
      type: "response.output_text.delta",
      output_index: 0,
      content_index: 0,
      item_id: item.id,
      delta: text,
    },
  ];
  if (scenario === "provider tool")
    frames.push({
      type: "response.output_item.added",
      output_index: 1,
      item: { type: "web_search_call", id: "search-1", status: "in_progress" },
    });
  const success = attempt > 1 && scenario !== "exhaust";
  if (success)
    frames.push({
      type: "response.completed",
      response: {
        id: "resp-1",
        status: "completed",
        output: [{ ...item, content: [{ type: "output_text", text, annotations: [] }] }],
      },
    });
  else if (!["EOF", "body timeout"].includes(scenario))
    frames.push({
      type: "error",
      code: scenario === "quota" ? "insufficient_quota" : "upstream_stream_read_error",
      message: "Upstream response stream was interrupted",
    });
  return new Response(
    new ReadableStream({
      pull(controller) {
        const frame = frames.shift();
        if (frame)
          controller.enqueue(
            new TextEncoder().encode(`event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`),
          );
        else if (!success && scenario === "body timeout")
          controller.error(
            new TypeError("terminated", { cause: { code: "UND_ERR_BODY_TIMEOUT" } }),
          );
        else controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
}

for (const scenario of [
  "recover",
  "EOF",
  "body timeout",
  "exhaust",
  "provider tool",
  "no reset callback",
  "unawaited callback",
  "mixed callbacks",
  "no callbacks",
  "reset failure",
  "cancel",
  "cancel during backoff",
  "total budget",
  "transport budget",
  "quota",
]) {
  test(`Responses partial stream retry: ${scenario}`, async () => {
    const requests = [];
    const events = [];
    const order = [];
    const abort = new AbortController();
    let draft = "";
    let resets = 0;
    const callback = {
      awaitHandlers: scenario !== "unawaited callback",
      handleLLMNewToken(token) {
        draft += token;
        if (scenario === "cancel" && token) abort.abort();
      },
      async handleStreamRetry() {
        if (scenario === "reset failure") throw new Error("reset failed");
        await Promise.resolve();
        draft = "";
        resets += 1;
        order.push("reset");
      },
    };
    if (scenario === "no reset callback") delete callback.handleStreamRetry;
    const callbacks =
      scenario === "no callbacks"
        ? undefined
        : scenario === "mixed callbacks"
          ? [callback, { awaitHandlers: true }]
          : [callback];
    const executor = createModelRequestExecutor({
      credentialPort: { resolve: () => "test-key" },
      observationPort: {
        emit(type, payload) {
          events.push({ type, payload });
          if (type === "model.invocation.retry_scheduled") order.push("retry");
        },
      },
      clock: {
        now: () => 0,
        async sleep(ms, { signal }) {
          order.push(ms);
          if (scenario === "cancel during backoff") abort.abort();
          signal?.throwIfAborted();
        },
      },
      providerRuntime: {
        fetchImpl: async (_url, init) => {
          requests.push(init.body);
          return responseStream(requests.length, scenario);
        },
      },
    });
    const pending = executor.invoke({
      invocation,
      model: {
        model: "gpt-test",
        operatorId: scenario === "quota" ? "openai" : "generic",
        adapterId: "openai-compatible",
        base_url: "https://provider.test/v1",
        use_responses_api: true,
        reasoning_effort: "none",
        reasoning_effort_parameter: "reasoning_effort",
        reasoning_effort_options: ["none"],
      },
      messages: [{ role: "user", content: "hello" }],
      options: { streaming: true, callbacks, signal: abort.signal },
      policies: {
        retry: {
          maxTotalAttempts: scenario === "total budget" ? 1 : 3,
          transport: { maxAttempts: scenario === "transport budget" ? 1 : 2, baseDelayMs: 7 },
        },
      },
    });
    const recovered = ["recover", "EOF", "body timeout", "no callbacks"].includes(scenario);
    const retried = recovered || scenario === "exhaust";
    if (recovered) {
      const result = await pending;
      assert.equal(result.output.text, "complete");
      assert.equal(result.execution.attemptCount, 2);
      if (callbacks) assert.equal(draft, "complete");
    } else {
      await assert.rejects(pending, (error) => {
        if (scenario === "reset failure") assert.equal(error.message, "reset failed");
        if (scenario === "quota") assert.equal(error.code, "insufficient_quota");
        return true;
      });
    }
    assert.equal(requests.length, retried ? 2 : 1);
    assert.ok(requests.every((body) => body === requests[0] && JSON.parse(body).stream === true));
    const scheduled = retried || scenario === "cancel during backoff";
    assert.equal(
      events.filter(({ type }) => type === "model.invocation.retry_scheduled").length,
      scheduled ? 1 : 0,
    );
    assert.equal(resets, scheduled && callbacks ? 1 : 0);
    assert.deepEqual(order, scheduled ? (callbacks ? ["reset", "retry", 7] : ["retry", 7]) : []);
    assert.equal(
      events.filter(({ type }) => type === "model.invocation.streaming_mode_retry").length,
      0,
    );
    const terminal = events.filter(({ type }) =>
      [
        "model.invocation.completed",
        "model.invocation.failed",
        "model.invocation.cancelled",
      ].includes(type),
    );
    assert.equal(terminal.length, 1);
    assert.equal(
      terminal[0].type,
      recovered
        ? "model.invocation.completed"
        : scenario.startsWith("cancel")
          ? "model.invocation.cancelled"
          : "model.invocation.failed",
    );
  });
}
