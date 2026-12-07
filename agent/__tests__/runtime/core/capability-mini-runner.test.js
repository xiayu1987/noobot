/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { createAgentCapabilityModelInvoker } from "../../../src/runtime/capability-runner/index.js";
import { createModelResponse, MODEL_CONTEXT_SEQUENCE_POLICY } from "@noobot/model-protocol";
import { createTestRuntimeContext } from "../../helpers/test-runtime-context.js";
import { createTestAgentExecutionScope } from "../../helpers/agent-execution-scope.js";
import { createConfigSnapshot } from "@noobot/agent-config-protocol";
import { createTestModelHost } from "../../helpers/test-model-host.js";

test("capability mini-runner requires and uses the host ModelPort", async () => {
  const calls = [];
  const invocationAbortController = new AbortController();
  let resolvedConfig = null;
  const invoker = createAgentCapabilityModelInvoker({
    maxTurns: 5,
    enableToolBinding: false,
    pluginId: "noobot-plugin-test",
    configSnapshot: createConfigSnapshot({ config: { selectedModel: "GLM_5_1" } }),
    resolveEffectiveProviderFn: (modelName, effectiveConfig) => {
      resolvedConfig = effectiveConfig;
      return {
        alias: modelName,
        model: "glm-5.1",
        reasoning_effort_parameter: "reasoning_effort",
        reasoning_effort_options: ["none", "low", "medium", "high"],
        providerId: "zhipu",
        adapterId: "openai-compatible",
      };
    },
  });

  const runtime = createTestRuntimeContext({
    runConfig: { streaming: false, hookManager: null },
    globalConfig: {},
    userConfig: {},
    systemRuntime: {},
    modelHost: createTestModelHost({
      modelPort: {
        async invoke(request) {
          calls.push(request);
          const output = {
            text: "ok",
            reasoning: "",
            toolCalls: [],
            finishReason: "stop",
            usage: {},
          };
          return createModelResponse({
            invocation: {
              requestId: "request-1",
              invocationId: "invocation-1",
              sessionId: "session-1",
              parentSessionId: "",
              dialogProcessId: "dialog-1",
              turnScopeId: "turn-1",
              runId: "agent:turn-1",
              flow: request.invocation.flow,
              purpose: request.invocation.purpose,
              domain: request.invocation.domain,
              contextSequencePolicy:
                request.invocation.contextSequencePolicy ||
                MODEL_CONTEXT_SEQUENCE_POLICY.INDEPENDENT_REQUEST,
            },
            output,
            attempts: [
              {
                attempt: 1,
                status: "completed",
                kind: "response",
                streaming: false,
                output,
              },
            ],
            model: request.model,
            provider: { operatorId: "zhipu", adapterId: "openai-compatible" },
          });
        },
      },
      modelSpec: null,
    }),
  });

  const result = await invoker({
    model: "GLM_5_1",
    reasoning_effort_parameter: "reasoning_effort",
    reasoning_effort_options: ["none", "low", "medium", "high"],
    purpose: "workflow_semantic",
    domain: "botPlugin",
    signal: invocationAbortController.signal,
    ctx: {
      agentContext: createTestAgentExecutionScope(runtime, {
        identity: {
          sessionId: "session-1",
          dialogProcessId: "dialog-1",
          turnScopeId: "turn-1",
          runId: "agent:turn-1",
          userId: "u-test",
          rootSessionId: "session-1",
          parentSessionId: "",
          presentationMessageId: "m-1",
        },
      }),
    },
    messages: [{ role: "user", content: "你好" }],
  });

  assert.equal(result.output.text, "ok");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.model?.alias, "GLM_5_1");
  assert.deepEqual(resolvedConfig, { selectedModel: "GLM_5_1" });
  assert.equal(calls[0]?.invocation?.purpose, "workflow_semantic");
  assert.equal(calls[0]?.options?.signal, invocationAbortController.signal);
  assert.equal(calls[0]?.options?.headers?.["X-Plugin-Session-Id"], "session-1");
});

test("capability mini-runner requires a non-empty pluginId flow prefix", () => {
  for (const pluginId of [undefined, "", "@@@"]) {
    assert.throws(
      () =>
        createAgentCapabilityModelInvoker({
          maxTurns: 5,
          enableToolBinding: false,
          pluginId,
          configSnapshot: createConfigSnapshot(),
        }),
      /capability model invoker requires pluginId/,
    );
  }
});

test("capability mini-runner fails closed without a versioned config snapshot", () => {
  assert.throws(
    () =>
      createAgentCapabilityModelInvoker({
        maxTurns: 5,
        enableToolBinding: false,
        pluginId: "noobot-plugin-test",
      }),
    /agent config snapshot must be an object/,
  );
  assert.throws(
    () =>
      createAgentCapabilityModelInvoker({
        maxTurns: 5,
        enableToolBinding: false,
        pluginId: "noobot-plugin-test",
        configSnapshot: { protocol: "noobot.agent-config", version: 2 },
      }),
    /unsupported agent config protocol version/,
  );
});
