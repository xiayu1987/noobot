/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { MOCK_MODEL, nextReply } from "./scenario.mjs";

async function readRequest(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw) > 4 * 1024 * 1024) throw new Error("Request too large");
  }
  return raw;
}

async function streamResponse({ res, envelope, message, finishReason, usage, textIntervalMs }) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  const chunk = (delta, finish_reason = null) =>
    res.write(
      `data: ${JSON.stringify({ ...envelope, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
    );
  chunk({ role: "assistant" });
  const tool = message.tool_calls?.[0];
  if (tool) {
    chunk({
      tool_calls: [{ index: 0, ...tool, function: { name: tool.function.name, arguments: "" } }],
    });
    chunk({ tool_calls: [{ index: 0, function: { arguments: tool.function.arguments } }] });
  } else if (textIntervalMs > 0) {
    for (const [fragment] of message.content.matchAll(/\S+\s*|\s+/gu)) {
      await delay(textIntervalMs);
      if (res.destroyed) return;
      chunk({ content: fragment });
    }
  } else chunk({ content: message.content });
  chunk({}, finishReason);
  res.write(
    `data: ${JSON.stringify({ ...envelope, object: "chat.completion.chunk", choices: [], usage })}\n\ndata: [DONE]\n\n`,
  );
  res.end();
}

function writeResponsesResponse(res, response, stream) {
  if (!stream) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(response));
    return;
  }
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  const events = [
    {
      type: "response.output_text.delta",
      item_id: response.output[0].id,
      output_index: 0,
      content_index: 0,
      delta: response.output[0].content[0].text,
    },
    { type: "response.completed", response },
  ];
  for (const [sequence_number, event] of events.entries())
    res.write(`event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number })}\n\n`);
  res.end();
}

export function createMockModelServer({ textIntervalMs = 0 } = {}) {
  if (!Number.isSafeInteger(textIntervalMs) || textIntervalMs < 0 || textIntervalMs > 1000) {
    throw new RangeError("textIntervalMs must be an integer between 0 and 1000");
  }
  return createServer(async (req, res) => {
    if (req.url === "/health") {
      res.end("ok");
      return;
    }
    if (req.url?.startsWith("/search?")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          results: [
            {
              title: "NOOBOT-PERF-SEARCH",
              url: "http://noobot-mock-model:8081/health",
              content: "Hermetic search fixture",
            },
          ],
        }),
      );
      return;
    }
    if (req.method === "POST" && req.url === "/v1/images/generations") {
      await readRequest(req);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          data: [
            {
              b64_json:
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF9sAAAAASUVORK5CYII=",
            },
          ],
        }),
      );
      return;
    }
    if (req.method === "POST" && req.url === "/v1/responses") {
      const body = JSON.parse(await readRequest(req));
      const response = {
        id: `resp_${randomUUID()}`,
        object: "response",
        status: "completed",
        model: body.model,
        output: [
          {
            id: `msg_${randomUUID()}`,
            type: "message",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text: "NOOBOT-PERF-PARSED-IMAGE", annotations: [] }],
          },
        ],
        usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 },
      };
      writeResponsesResponse(res, response, body.stream);
      return;
    }
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
      res.writeHead(404).end();
      return;
    }
    const started = performance.now();
    try {
      const raw = await readRequest(req);
      const body = JSON.parse(raw);
      const reply = nextReply(body, {
        domain: req.headers["x-plugin-domain"],
        purpose: req.headers["x-plugin-purpose"],
      });
      const message = reply.tool
        ? {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: reply.callId || `call_${randomUUID().replaceAll("-", "")}`,
                type: "function",
                function: { name: reply.tool.name, arguments: JSON.stringify(reply.tool.args) },
              },
            ],
          }
        : { role: "assistant", content: reply.content };
      const finishReason = reply.tool ? "tool_calls" : "stop";
      const envelope = {
        id: `chatcmpl-${randomUUID()}`,
        model: body.model,
        created: Math.floor(Date.now() / 1000),
      };
      const usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
      if (body.stream) {
        await streamResponse({ res, envelope, message, finishReason, usage, textIntervalMs });
      } else {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ...envelope,
            object: "chat.completion",
            choices: [{ index: 0, message, finish_reason: finishReason }],
            usage,
          }),
        );
      }
      console.log(
        JSON.stringify({
          event: "mock.request.finished",
          tool: reply.tool?.name || null,
          requestBytes: Buffer.byteLength(raw),
          durationMs: performance.now() - started,
        }),
      );
    } catch (error) {
      console.error(JSON.stringify({ event: "mock.request.failed", message: error.message }));
      if (!res.headersSent) res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: error.message, type: "invalid_request_error" } }));
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createMockModelServer({
    textIntervalMs: Number(process.env.NOOBOT_MOCK_TEXT_INTERVAL_MS ?? 0),
  }).listen(MOCK_MODEL.port, "0.0.0.0");
}
