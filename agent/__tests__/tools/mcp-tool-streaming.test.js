/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createNamespacedToolId } from "@noobot/model-protocol/tool-identity-node";

import { createMcpTool } from "../../src/tools/execution/mcp-tool.js";
import { createTestRuntimeContext } from "../helpers/test-runtime-context.js";
import { AGENT_DETACHED_SESSION_ROOT } from "../../src/bot/session/detached-subsession-strategy.js";
import {
  createTestAgentExecutionScope,
  TEST_AGENT_IDENTITY,
} from "../helpers/agent-execution-scope.js";
import { persistSession, useRuntimeEventsUserWorkspace } from "../helpers/runtime-events-env.js";
import { SESSION_CALLER } from "@noobot/shared/session-caller";

function createJsonResponse(payload = {}, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "ERR",
    headers: {
      get(name = "") {
        return headers[String(name || "").toLowerCase()] || "";
      },
    },
    async json() {
      return payload;
    },
    async text() {
      return JSON.stringify(payload);
    },
  };
}

function createMcpFetch() {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    const body = options?.body ? JSON.parse(String(options.body)) : {};
    if (body?.method === "initialize") {
      return createJsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: { protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "fake" } },
      });
    }
    if (body?.method === "notifications/initialized") {
      return createJsonResponse({ ok: true });
    }
    if (body?.method === "tools/list") {
      return createJsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          tools: [
            {
              name: "fake_mcp_tool",
              description: "fake",
              inputSchema: { type: "object", properties: {} },
            },
          ],
        },
      });
    }
    return createJsonResponse({ jsonrpc: "2.0", id: body.id, result: {} });
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

test("call_mcp_task: 透传父 runConfig 显式 streaming=false 到子 session", async () => {
  const runCalls = [];
  const runtime = createTestRuntimeContext({
    botManager: {
      async runDetachedSubSession(payload = {}) {
        runCalls.push(payload);
        return {
          sessionId: "child-session",
          result: { answer: "done", traces: [], dialogProcessId: "dp_child" },
        };
      },
    },
    identity: { sessionId: "parent-session", dialogProcessId: "dp_parent" },
    systemRuntime: {
      config: {
        allowUserInteraction: true,
        streaming: false,
        selectedConnectorIds: [],
      },
    },
    globalConfig: {
      mcpServers: {
        fake: {
          type: "streamableHttp",
          baseUrl: "https://mcp.example.test/rpc",
          isActive: true,
        },
      },
    },
    userConfig: {},
    sharedTools: { fetch: createMcpFetch() },
  });
  const [tool] = createMcpTool({
    agentContext: createTestAgentExecutionScope(runtime, { tools: [{ name: "call_mcp_task" }] }),
  });
  const raw = await tool.invoke(
    { mcpName: "fake", task: "do something" },
    { signal: new AbortController().signal },
  );
  const payload = JSON.parse(String(raw || "{}"));
  assert.equal(payload.ok, true);
  assert.deepEqual(payload.summary, {
    answerLength: 4,
    traceCount: 0,
    usedTools: [],
    dialogProcessId: "dp_child",
  });
  assert.equal(runCalls.length, 1);
  assert.equal(runCalls[0]?.runConfigPatch?.streaming, false);
  assert.deepEqual(runCalls[0]?.runConfigPatch?.pluginPolicy, { mode: "none" });
  assert.deepEqual(
    runCalls[0]?.runConfigPatch?.toolPolicy?.customTools?.map((item) => item?.name),
    [createNamespacedToolId("mcp", "fake", "fake_mcp_tool")],
  );
  assert.equal(
    runCalls[0]?.runConfigPatch?.toolPolicy?.customTools?.some(
      (item) => item?.name === "call_mcp_task",
    ),
    false,
  );
  assert.match(runCalls[0]?.strategy?.sessionId, /^[0-9a-f-]{36}$/);
  assert.match(runCalls[0]?.strategy?.dialogProcessId, /^[0-9a-f-]{36}$/);
  assert.match(runCalls[0]?.strategy?.turnScopeId, /^internal-turn:[0-9a-f-]{36}$/);
  assert.equal(runCalls[0]?.strategy?.executionId, `agent:${runCalls[0].strategy.turnScopeId}`);
  assert.equal(runCalls[0]?.strategy?.allowedRoot, AGENT_DETACHED_SESSION_ROOT);
  assert.equal(
    runCalls[0]?.strategy?.relativeDir,
    `${AGENT_DETACHED_SESSION_ROOT}/${runCalls[0].strategy.sessionId}`,
  );
});

test("call_mcp_task: uncoded transport failures retain a defined protocol code and cause", async (t) => {
  const workspaceRoot = await useRuntimeEventsUserWorkspace(t, TEST_AGENT_IDENTITY.userId);
  await persistSession(workspaceRoot, TEST_AGENT_IDENTITY.userId, {
    sessionId: TEST_AGENT_IDENTITY.sessionId,
    parentSessionId: TEST_AGENT_IDENTITY.parentSessionId,
    caller: SESSION_CALLER.USER,
  });
  const transportError = new TypeError("fetch failed");
  let childStarted = false;
  const runtime = createTestRuntimeContext({
    botManager: {
      async runDetachedSubSession() {
        childStarted = true;
      },
    },
    globalConfig: {
      mcpServers: {
        fake: { type: "streamableHttp", baseUrl: "https://mcp.example.test/rpc", isActive: true },
      },
    },
    sharedTools: {
      fetch: async () => {
        throw transportError;
      },
    },
  });
  const [tool] = createMcpTool({
    agentContext: createTestAgentExecutionScope(runtime, { tools: [{ name: "call_mcp_task" }] }),
  });
  await assert.rejects(
    tool.invoke({ mcpName: "fake", task: "echo" }, { signal: new AbortController().signal }),
    (error) => {
      assert.equal(error.code, "RECOVERABLE_MCP_TASK_FAILED");
      assert.equal(error.message, "fetch failed");
      assert.equal(error.cause, transportError);
      return true;
    },
  );
  assert.equal(childStarted, false);
});

test("call_mcp_task: 未配置的 mcp 服务以可恢复错误失败且不启动子 session", async (t) => {
  const workspaceRoot = await useRuntimeEventsUserWorkspace(t, TEST_AGENT_IDENTITY.userId);
  await persistSession(workspaceRoot, TEST_AGENT_IDENTITY.userId, {
    sessionId: TEST_AGENT_IDENTITY.sessionId,
    parentSessionId: TEST_AGENT_IDENTITY.parentSessionId,
    caller: SESSION_CALLER.USER,
  });
  const runCalls = [];
  const runtime = createTestRuntimeContext({
    botManager: {
      async runDetachedSubSession(payload = {}) {
        runCalls.push(payload);
      },
    },
    identity: { sessionId: "parent-session", dialogProcessId: "dp_parent" },
    systemRuntime: {
      config: { allowUserInteraction: true, selectedConnectorIds: [] },
    },
    globalConfig: { mcpServers: {} },
  });
  const [tool] = createMcpTool({
    agentContext: createTestAgentExecutionScope(runtime, { tools: [{ name: "call_mcp_task" }] }),
  });
  const invocation = tool.invoke(
    { mcpName: "missing", task: "do something" },
    { signal: new AbortController().signal },
  );
  await assert.rejects(invocation, (error) => {
    assert.match(String(error.message), /missing/);
    return true;
  });
  assert.equal(runCalls.length, 0);
});
