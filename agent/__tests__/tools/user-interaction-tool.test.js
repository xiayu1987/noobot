/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createConfigSnapshot } from "@noobot/agent-config-protocol";

import { createUserInteractionTool } from "../../src/tools/collaboration/user-interaction-tool.js";

function parseToolJson(raw = "") {
  return JSON.parse(String(raw || "{}"));
}

function toolAgentContext(runtime, identity = {}) {
  runtime.configSnapshot = createConfigSnapshot();
  return {
    context: {
      identity: {
        userId: "user-1",
        sessionId: "session-1",
        parentSessionId: "parent-1",
        dialogProcessId: "dialog-1",
        turnScopeId: "turn-1",
        ...identity,
      },
    },
    bindings: { tools: [{ name: "user_interaction" }], runtime },
  };
}

test("user_interaction: should forward pending lifecycle to bridge", async () => {
  const calls = [];
  const tools = createUserInteractionTool({
    agentContext: toolAgentContext({
      userInteractionBridge: {
        async requestUserInteraction(payload = {}) {
          calls.push(payload);
          return {
            confirmTest: "yes",
            response: "ok",
          };
        },
      },
      systemRuntime: {
        persistenceScope: {
          scopeId: "agent:child",
          parentSessionId: "parent-1",
          relativeDir: "runtime/agent/session/session-1",
          allowedRoot: "runtime/agent/session",
        },
      },
    }),
  });

  const tool = tools.find((item) => item?.name === "user_interaction");
  assert.ok(tool, "user_interaction tool should exist");

  const result = parseToolJson(
    await tool.invoke(
      {
        content: "please confirm",
        fields: {
          fields: [
            {
              name: "confirmTest",
              displayName: "确认",
              required: true,
              description: "",
            },
          ],
        },
      },
      {
        configurable: {
          noobotHookContext: { call: { id: "call-stable-1" } },
        },
      },
    ),
  );

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(String(calls[0]?.lifecycle || ""), "pending");
  assert.equal(Object.hasOwn(calls[0], "ackMode"), false);
  assert.equal(String(calls[0]?.resolvedBy || ""), "");
  assert.equal(String(calls[0]?.interactionId || ""), "call-stable-1");
  assert.deepEqual(calls[0]?.authority, {
    session: { userId: "user-1", sessionId: "session-1", parentSessionId: "parent-1" },
    turn: { dialogProcessId: "dialog-1", turnScopeId: "turn-1" },
    persistenceScope: {
      scopeId: "agent:child",
      parentSessionId: "parent-1",
      relativeDir: "runtime/agent/session/session-1",
      allowedRoot: "runtime/agent/session",
    },
  });
});

test("user_interaction: should forward explicit timeoutMs to bridge", async () => {
  const calls = [];
  const tools = createUserInteractionTool({
    agentContext: toolAgentContext({
      userInteractionBridge: {
        async requestUserInteraction(payload = {}) {
          calls.push(payload);
          return { response: "ok" };
        },
      },
      systemRuntime: { persistenceScope: null },
    }),
  });

  const tool = tools.find((item) => item?.name === "user_interaction");
  assert.ok(tool, "user_interaction tool should exist");

  const result = parseToolJson(await tool.invoke({ content: "please confirm", timeoutMs: 3000 }));

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.timeoutMs, 3000);
});

test("user_interaction: routes valid JSON fields through the object schema and rejects malformed JSON", async () => {
  const calls = [];
  const tools = createUserInteractionTool({
    agentContext: toolAgentContext({
      userInteractionBridge: {
        async requestUserInteraction(payload = {}) {
          calls.push(payload);
          return {
            contentPath: "/workspace/primary-user/input.pdf",
            response: "ok",
          };
        },
      },
      systemRuntime: { persistenceScope: null },
    }),
  });

  const tool = tools.find((item) => item?.name === "user_interaction");
  assert.ok(tool, "user_interaction tool should exist");

  const description = '可选：如"提取文本内容"、"提取音频中的语音"';
  const field = { name: "contentPath", displayName: "内容来源路径", required: true, description };
  const malformed = `{"fields":[{"name":"contentPath","displayName":"路径","required":true,"description":"${description}"}]}`;
  for (const fields of [malformed, "null", JSON.stringify([field]), ""]) {
    await assert.rejects(tool.invoke({ content: "请提供内容来源信息", fields }), {
      code: "RECOVERABLE_INVALID_TOOL_INPUT",
    });
  }
  assert.equal(calls.length, 0);
  const result = parseToolJson(
    await tool.invoke({
      content: "请提供内容来源信息",
      fields: JSON.stringify({ fields: [field] }),
    }),
  );

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].fields, [field]);
});
