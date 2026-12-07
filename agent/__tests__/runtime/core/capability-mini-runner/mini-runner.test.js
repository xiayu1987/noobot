/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { initializeCurrentTurnMessageEventProjection } from "../../../../src/events/current-turn-message-event-projection.js";
import { normalizeRuntimeModelSpec } from "@noobot/model-runtime";
import test from "node:test";
import { tool as structuredTool } from "@langchain/core/tools";
import { z } from "zod";
import assert from "node:assert/strict";

import { createAgentCapabilityModelInvoker } from "../../../../src/runtime/capability-runner/index.js";
import { TURN_THRESHOLDS } from "@noobot/shared/turn-thresholds";
import { createTestAgentExecutionScope } from "../../../helpers/agent-execution-scope.js";
import {
  createModelResponse,
  MODEL_CONTEXT_SEQUENCE_POLICY,
  validateModelResponse,
  createToolNameBinding,
  TOOL_CALL_NAME_BINDING,
} from "@noobot/model-protocol";
import { bindAssistantMessageEventStream } from "../../../../src/events/message-event-stream.js";
import { createCanonicalMessageEventSessionManager } from "../../../helpers/canonical-message-event-session-manager.js";
import { createConfigSnapshot } from "@noobot/agent-config-protocol";
import { reduceCanonicalActivityTimeline } from "@noobot/event-protocol/activity-timeline";
import { createTestModelHost } from "../../../helpers/test-model-host.js";
import { createTestRuntimeContext } from "../../../helpers/test-runtime-context.js";
import { executeToolCallInTurn } from "../../../../src/runtime/tool-execution/tool-runner.js";

const modelSpec = Object.freeze(
  normalizeRuntimeModelSpec({
    alias: "test",
    model: "test-model",
    reasoning_effort_parameter: "reasoning_effort",
    reasoning_effort_options: ["none", "low", "medium", "high"],
  }),
);

function createModelPort(outputs = []) {
  let index = 0;
  let responseSequence = 0;
  const requests = [];
  return {
    requests,
    async invoke(request) {
      requests.push(request);
      const output = outputs[index] || outputs.at(-1) || { text: "" };
      for (const token of output.tokens || []) {
        for (const callback of request.options.callbacks || [])
          await callback.handleLLMNewToken(token);
      }
      for (const callback of request.options.callbacks || []) await callback.handleLLMEnd();
      index += 1;
      responseSequence += 1;
      const canonicalOutput = {
        text: String(output.text || ""),
        reasoning: String(output.reasoning || ""),
        toolCalls: Array.isArray(output.toolCalls)
          ? output.toolCalls.map((call) => ({
              ...call,
              [TOOL_CALL_NAME_BINDING]: createToolNameBinding({
                tools: request.tools || [],
              }),
            }))
          : [],
        finishReason: String(output.finishReason || ""),
      };
      return createModelResponse({
        invocation: {
          requestId: `request-${responseSequence}`,
          invocationId: `invocation-${responseSequence}`,
          sessionId: "session-test",
          parentSessionId: "",
          dialogProcessId: "dialog-test",
          turnScopeId: "turn-test",
          runId: "agent:turn-test",
          flow: request.invocation.flow,
          purpose: request.invocation.purpose,
          domain: request.invocation.domain,
          contextSequencePolicy:
            request.invocation.contextSequencePolicy ||
            MODEL_CONTEXT_SEQUENCE_POLICY.INDEPENDENT_REQUEST,
        },
        output: canonicalOutput,
        attempts: [
          {
            attempt: 1,
            status: "completed",
            kind: "response",
            streaming: false,
            output: canonicalOutput,
          },
        ],
        model: modelSpec,
        provider: { operatorId: modelSpec.operatorId, adapterId: modelSpec.adapterId },
      });
    },
  };
}

function createContext({
  modelPort,
  tools = [],
  eventListener = null,
  streaming = false,
  sessionManager = null,
} = {}) {
  const runtime = createTestRuntimeContext({
    eventListener,
    sessionManager,
    runConfig: {
      hookManager: null,
      streaming,
      presentationMessageId: "presentation-test",
      turnScopeId: "turn-test",
      executionId: "agent:turn-test",
    },
    identity: {
      userId: "test-user",
      sessionId: "session-test",
      dialogProcessId: "dialog-test",
      turnScopeId: "turn-test",
    },
    systemRuntime: {},
  });
  runtime.modelHost = createTestModelHost({ modelPort, modelSpec });
  return {
    runtime,
    ctx: {
      agentContext: createTestAgentExecutionScope(runtime, {
        tools,
        identity: {
          userId: "test-user",
          sessionId: "session-test",
          dialogProcessId: "dialog-test",
          turnScopeId: "turn-test",
          runId: "agent:turn-test",
          presentationMessageId: "presentation-test",
          rootSessionId: "session-test",
          parentSessionId: "",
        },
      }),
    },
  };
}

function createInvoker(options = {}) {
  return createAgentCapabilityModelInvoker({
    maxTurns: 5,
    pluginId: "noobot-plugin-test",
    configSnapshot: createConfigSnapshot(),
    resolveEffectiveProviderFn: () => modelSpec,
    ...options,
  });
}

test("mini-runner sends canonical requests through the host ModelPort", async () => {
  const modelPort = createModelPort([{ text: "done" }]);
  const { ctx } = createContext({ modelPort });
  const result = await createInvoker({ enableToolBinding: false })({
    purpose: "planning",
    domain: "workflow",
    messages: [{ role: "user", content: "plan" }],
    ctx,
    signal: new AbortController().signal,
  });

  assert.equal(result.output.text, "done");
  assert.equal(validateModelResponse(result), result);
  assert.equal(modelPort.requests.length, 1);
  assert.equal(modelPort.requests[0].invocation.purpose, "planning");
  assert.equal(modelPort.requests[0].invocation.domain, "workflow");
  assert.equal(modelPort.requests[0].options.streaming, false);
});

test("mini-runner resolves default, explicit, missing and disabled providers from its snapshot", async () => {
  const configSnapshot = createConfigSnapshot({
    config: {
      defaultProvider: "primary",
      providers: {
        primary: { ...modelSpec, alias: "primary", model: "primary-model" },
        review: { ...modelSpec, alias: "review", model: "review-model" },
        disabled: { ...modelSpec, alias: "disabled", model: "disabled-model", enabled: false },
      },
    },
  });
  const originalSnapshot = structuredClone(configSnapshot);
  const modelPort = createModelPort([{ text: "done" }]);
  const { ctx, runtime } = createContext({ modelPort });
  runtime.globalConfig = { defaultProvider: "disabled" };
  runtime.userConfig = { defaultProvider: "disabled" };
  const invoke = createAgentCapabilityModelInvoker({
    maxTurns: 5,
    pluginId: "noobot-plugin-test",
    configSnapshot,
  });
  for (const model of [undefined, "  ", " review ", "missing", "disabled"]) {
    await invoke({ model, ctx, signal: new AbortController().signal });
  }
  assert.deepEqual(
    modelPort.requests.map((request) => request.model?.alias ?? null),
    ["primary", "primary", "review", null, null],
  );
  assert.equal(modelPort.requests[0].model.model, "primary-model");
  assert.equal(modelPort.requests[2].model.model, "review-model");
  assert.deepEqual(configSnapshot, originalSnapshot);
});

test("guidance analysis publishes only the canonical Message Event content field", async () => {
  const modelPort = createModelPort([{ text: "guidance result" }]);
  const committedEvents = [];
  const { ctx, runtime } = createContext({
    modelPort,
    sessionManager: createCanonicalMessageEventSessionManager(),
    eventListener: {
      onEvent(event) {
        committedEvents.push(event);
      },
    },
  });
  bindPresentation(runtime);

  await createInvoker({ enableToolBinding: false })({
    purpose: "guidance",
    activity: { activityKind: "guidance_analysis" },
    domain: "guidance",
    pluginFlow: "analysis",
    chain: "auxiliary",
    messages: [{ role: "user", content: "review" }],
    ctx,
    signal: new AbortController().signal,
  });

  const payload = committedEvents.find((event = {}) => event?.event === "authority_event_committed")
    ?.data?.envelope?.payload;
  assert.equal(payload?.eventType, "thinking");
  assert.equal(payload?.text, "guidance result");
  assert.equal(Object.hasOwn(payload, "output"), false);
});

test("mini-runner appends assistant tool calls and tool results before the next request", async () => {
  const modelPort = createModelPort([
    { text: "need tool", toolCalls: [{ id: "c1", name: "echo", args: { text: "hi" } }] },
    { text: "done" },
  ]);
  const tool = { name: "echo" };
  const { ctx } = createContext({ modelPort, tools: [tool] });
  const executed = [];
  const result = await createInvoker({
    enableToolBinding: true,
    toolAllowlist: ["echo"],
    adaptToolsForBindingFn: () => ({
      tools: [tool],
      bindOptions: { tool_choice: "auto", strict: false },
    }),
    executeToolCallFn: async ({ call }) => {
      executed.push(call);
      return { toolResultText: JSON.stringify({ ok: true, text: "echo:hi" }) };
    },
  })({ messages: [{ role: "user", content: "go" }], ctx, signal: new AbortController().signal });

  assert.equal(result.output.text, "done");
  assert.equal(validateModelResponse(result), result);
  assert.equal(executed[0].name, "echo");
  assert.deepEqual(executed[0].args, { text: "hi" });
  assert.deepEqual(modelPort.requests[0].messages, [{ role: "user", content: "go" }]);
  const secondMessages = modelPort.requests[1].messages;
  assert.equal(secondMessages.length, 3);
  assert.equal(secondMessages[1].role, "assistant");
  assert.equal(secondMessages[1].tool_calls[0].id, "c1");
  assert.equal(secondMessages[2].role, "tool");
  assert.deepEqual(JSON.parse(secondMessages[2].content), { ok: true, text: "echo:hi" });
  assert.deepEqual(modelPort.requests[0].options.toolBinding, {
    tool_choice: "auto",
    strict: false,
  });
});

test("mini-runner returns rejected and missing tool facts to the final model call", async () => {
  const modelPort = createModelPort([
    {
      text: "",
      toolCalls: [
        { id: "blocked", name: "blocked", args: {} },
        { id: "missing", name: "missing", args: {} },
      ],
    },
  ]);
  const { ctx } = createContext({ modelPort, tools: [{ name: "missing" }] });
  let executions = 0;
  const result = await createInvoker({
    enableToolBinding: true,
    maxTurns: 1,
    toolAllowlist: ["missing"],
    adaptToolsForBindingFn: () => ({ tools: [] }),
    executeToolCallFn: async () => {
      executions += 1;
      return { toolResultText: "unexpected" };
    },
  })({ ctx, signal: new AbortController().signal });

  assert.equal(executions, 0);
  assert.equal(validateModelResponse(result), result);
  const finalMessages = modelPort.requests.at(-1).messages;
  assert.match(finalMessages.at(-2).content, /tool not allowed: blocked/);
  assert.match(finalMessages.at(-1).content, /tool not found: missing/);
});

test("mini-runner isolates explicit model selection and plugin headers", async () => {
  const modelPort = createModelPort([{ text: "selected" }]);
  const { ctx } = createContext({ modelPort });
  let resolvedName = "";
  const invoker = createAgentCapabilityModelInvoker({
    maxTurns: 5,
    enableToolBinding: false,
    pluginId: "noobot-plugin-test",
    configSnapshot: createConfigSnapshot(),
    resolveEffectiveProviderFn: (modelName) => {
      resolvedName = modelName;
      return modelSpec;
    },
  });

  await invoker({
    model: "planning-model",
    reasoning_effort_parameter: "reasoning_effort",
    reasoning_effort_options: ["none", "low", "medium", "high"],
    purpose: "planning",
    domain: "workflow",
    pluginFlow: "plan",
    messages: [],
    ctx,
    signal: new AbortController().signal,
  });

  assert.equal(resolvedName, "planning-model");
  assert.equal(modelPort.requests[0].options.headers["X-Plugin-Flow"], "noobot-plugin-test.plan");
  assert.equal(modelPort.requests[0].options.headers["X-Plugin-Purpose"], "planning");
  assert.equal(modelPort.requests[0].options.headers["X-Plugin-Domain"], "workflow");
});

test("mini-runner requires the authoritative host ModelPort", async () => {
  const { ctx } = createContext({ modelPort: null });
  await assert.rejects(
    createInvoker({ enableToolBinding: false })({
      messages: [],
      ctx,
      signal: new AbortController().signal,
    }),
    /model port\.invoke is required/,
  );
});

test("mini-runner enforces the configured tool-turn limit and finalizes through ModelPort", async () => {
  const toolCall = { text: "", toolCalls: [{ id: "c1", name: "echo", args: {} }] };
  const modelPort = createModelPort([
    ...Array.from({ length: TURN_THRESHOLDS.capability.miniRunnerMaxToolTurns }, () => toolCall),
    { text: "finalized" },
  ]);
  const tool = { name: "echo" };
  const { ctx } = createContext({ modelPort, tools: [tool] });
  const result = await createInvoker({
    enableToolBinding: true,
    toolAllowlist: ["echo"],
    adaptToolsForBindingFn: () => ({ tools: [tool] }),
    executeToolCallFn: async () => ({ toolResultText: JSON.stringify({ ok: true }) }),
  })({ messages: [], ctx, signal: new AbortController().signal });

  assert.equal(result.output.text, "finalized");
  assert.equal(validateModelResponse(result), result);
  assert.equal(modelPort.requests.length, TURN_THRESHOLDS.capability.miniRunnerMaxToolTurns + 1);
});

function bindPresentation(runtime) {
  bindAssistantMessageEventStream(runtime, {
    presentationMessageId: "presentation-test",
    parentSessionId: "",
    workflowNodeOwnership: null,
  });
  initializeCurrentTurnMessageEventProjection(runtime);
}

for (const streaming of [false, true]) {
  for (const mode of ["unbound", "tools", "finalize"]) {
    test(`explicit activity owns ${mode} presentation with streaming=${streaming}`, async () => {
      const output = { text: "review result", tokens: ["review ", "result"] };
      const tool = { name: "echo" };
      const outputs =
        mode === "unbound"
          ? [output]
          : [{ text: "", toolCalls: [{ id: "call-1", name: "echo", args: {} }] }, output];
      const modelPort = createModelPort(outputs);
      const events = [];
      const { ctx, runtime } = createContext({
        modelPort,
        tools: [tool],
        streaming,
        sessionManager: createCanonicalMessageEventSessionManager(),
        eventListener: { onEvent: (event) => events.push(event) },
      });
      bindPresentation(runtime);
      const response = await createInvoker({
        enableToolBinding: mode !== "unbound",
        maxTurns: mode === "finalize" ? 1 : 2,
        toolAllowlist: ["echo"],
        adaptToolsForBindingFn: () => ({ tools: [tool] }),
        executeToolCallFn: async () => ({
          toolResultText: JSON.stringify({ ok: true, text: "tool result" }),
        }),
      })({
        purpose: "third_party_review",
        activity: { activityKind: "custom_review" },
        ctx,
        signal: new AbortController().signal,
      });
      assert.equal(response.output.text, "review result");
      assert.ok(modelPort.requests.every((request) => request.options.streaming === streaming));
      const envelopes = events
        .filter((event) => event.event === "authority_event_committed")
        .map((event) => event.data.envelope);
      const payloads = envelopes.map((envelope) => envelope.payload);

      assert.deepEqual(
        payloads.map((payload) => payload.eventType),
        streaming ? ["activity_delta", "activity_delta", "thinking"] : ["thinking"],
      );
      assert.ok(payloads.every((payload) => payload.activityKind === "custom_review"));
      assert.equal(new Set(payloads.map((payload) => payload.activityId)).size, 1);
      const timeline = envelopes.reduce(reduceCanonicalActivityTimeline, []);
      assert.equal(timeline.length, 1);
      assert.equal(timeline[0].text, "review result");
      if (mode === "finalize") assert.equal(modelPort.requests.at(-1).tools, undefined);
    });
  }
}

test("a non-streaming provider result completes the explicitly requested streaming activity once", async () => {
  const modelPort = createModelPort([{ text: "whole result" }]);
  const events = [];
  const { ctx, runtime } = createContext({
    modelPort,
    streaming: true,
    sessionManager: createCanonicalMessageEventSessionManager(),
    eventListener: { onEvent: (event) => events.push(event) },
  });
  bindPresentation(runtime);
  await createInvoker()({
    activity: { activityKind: "custom_review" },
    ctx,
    signal: new AbortController().signal,
  });
  const payloads = events
    .filter((event) => event.event === "authority_event_committed")
    .map((event) => event.data.envelope.payload);
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].eventType, "thinking");
  assert.equal(payloads[0].text, "whole result");
});

test("plugin purpose names never implicitly enable activity publication", async () => {
  const modelPort = createModelPort([{ text: "internal result", tokens: ["internal result"] }]);
  const events = [];
  const { ctx } = createContext({
    modelPort,
    streaming: true,
    eventListener: { onEvent: (event) => events.push(event) },
  });
  await createInvoker()({
    purpose: "workflow_semantic",
    domain: "workflow",
    ctx,
    signal: new AbortController().signal,
  });
  assert.equal(modelPort.requests[0].options.callbacks, undefined);
  assert.deepEqual(events, []);
});

test("capability tool turns cancel the running tool when the plugin signal aborts", async () => {
  const modelPort = createModelPort([
    { text: "", toolCalls: [{ id: "c-hang", name: "hang", args: {} }] },
    { text: "unreachable" },
  ]);
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  const tool = {
    name: "hang",
    invoke() {
      markStarted();
      return new Promise(() => {});
    },
  };
  const { ctx, runtime } = createContext({
    modelPort,
    tools: [tool],
    sessionManager: createCanonicalMessageEventSessionManager(),
  });
  bindPresentation(runtime);
  const controller = new AbortController();
  const invocation = createInvoker({
    enableToolBinding: true,
    toolAllowlist: ["hang"],
    adaptToolsForBindingFn: () => ({ tools: [tool] }),
    executeToolCallFn: executeToolCallInTurn,
  })({ messages: [{ role: "user", content: "go" }], ctx, signal: controller.signal });
  await started;
  controller.abort(new Error("plugin deadline"));
  const outcome = await Promise.race([
    invocation.then(
      () => "resolved",
      () => "rejected",
    ),
    new Promise((resolve) => setTimeout(() => resolve("still-running"), 500)),
  ]);
  assert.equal(outcome, "rejected");
  assert.equal(modelPort.requests.length, 1);
});

test("capability tool turns hand the plugin signal, not the main-turn signal, to tool()", async () => {
  const modelPort = createModelPort([
    { text: "", toolCalls: [{ id: "c-signal", name: "signal_probe", args: {} }] },
    { text: "unreachable" },
  ]);
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  let toolSignal;
  const probe = structuredTool(
    (_input, toolConfig) => {
      toolSignal = toolConfig.signal;
      markStarted();
      return new Promise((_resolve, reject) => {
        toolSignal.addEventListener("abort", () => reject(toolSignal.reason), { once: true });
      });
    },
    { name: "signal_probe", description: "records its invocation signal", schema: z.object({}) },
  );
  const { ctx, runtime } = createContext({
    modelPort,
    tools: [probe],
    sessionManager: createCanonicalMessageEventSessionManager(),
  });
  bindPresentation(runtime);
  const controller = new AbortController();
  const invocation = createInvoker({
    enableToolBinding: true,
    toolAllowlist: ["signal_probe"],
    adaptToolsForBindingFn: () => ({ tools: [probe] }),
    executeToolCallFn: executeToolCallInTurn,
  })({ messages: [{ role: "user", content: "go" }], ctx, signal: controller.signal });
  await started;
  assert.equal(runtime.abortSignal.aborted, false);
  controller.abort(new Error("plugin deadline"));
  await assert.rejects(invocation);
  assert.equal(toolSignal.aborted, true);
  assert.equal(runtime.abortSignal.aborted, false);
  assert.equal(modelPort.requests.length, 1);
});
