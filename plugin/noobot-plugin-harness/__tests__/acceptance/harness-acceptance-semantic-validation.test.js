/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  createTestHookContext,
  createTestHookManager as createAgentHookManager,
  createTestModelResponse,
  TestModelMessageRuntimeHelpers as ModelMessageRuntimeHelpers,
} from "../helpers/public-runtime-fixtures.js";
import { registerHarnessCore } from "../helpers/runtime-params-fixture.js";
import { createAcceptanceHandler } from "../helpers/context-aware-handler-fixtures.js";
import { readContextMessageField } from "@noobot/context-protocol/message/codec";

function assertFlatCapabilityMessages(messages = []) {
  assert.equal(Array.isArray(messages), true);
  assert.equal(messages.length >= 1, true);
  const roles = messages.map((item = {}) => String(item?.role || "").trim());
  assert.equal(
    roles.every((role) => ["system", "user", "assistant", "tool"].includes(role)),
    true,
  );
  const first = messages[0] || {};
  const last = messages[messages.length - 1] || {};
  assert.equal(["system", "user", "assistant", "tool"].includes(String(first.role || "")), true);
  assert.equal(["system", "user", "assistant", "tool"].includes(String(last.role || "")), true);
}

test("harness acceptance semantic validation uses separate model when enabled", async () => {
  const hookManager = createAgentHookManager();
  const invocations = [];
  const runtimeHelpers = new ModelMessageRuntimeHelpers();
  registerHarnessCore(
    { hookManager },
    {
      trace: false,
      promptPolicy: false,
      acceptance: { semanticValidation: true },
      resolveModelMessages: runtimeHelpers.createResolveModelMessages(),
      capabilityModelInvoker: async (payload) => {
        invocations.push(payload);
        return createTestModelResponse(
          JSON.stringify({
            status: "pass",
            consistent: true,
            missingItems: [],
            unsupportedClaims: [],
            checklistCoverage: [
              {
                index: 1,
                task: "执行核心任务",
                covered: true,
                evidence: "final output",
                risk: "low",
              },
            ],
            suggestions: [],
          }),
        );
      },
    },
  );

  const agentContext = {
    bindings: {
      extensions: {
        harness: {
          state: {
            flags: { planningCaptured: true, acceptanceRequested: false },
            counters: { llmTurns: 0, consecutiveToolFailures: 0, totalToolFailures: 0 },
            signals: {
              parsedAttachment: false,
              successfulToolCount: 1,
            },
            pending: { guidance: null, summary: false },
          },
          logs: { planning: [], guidance: [], acceptance: [], review: [] },
        },
      },
    },
  };
  const result = { output: "done: 执行核心任务" };

  const finalContext = createTestHookContext(
    {
      userId: "u19",
      sessionId: "s19",
      dialogProcessId: "dp19",
      result,
      agentContext,
    },
    {
      messageBlocks: {
        system: [{ role: "system", content: "系统上下文：必须保留" }],
        history: [
          {
            role: "user",
            content: "用户原始需求：执行核心任务",
            messageOrigin: "natural",
            dialogProcessId: "dp-history",
          },
          {
            role: "assistant",
            content: "执行过程上下文：已完成核心任务",
            dialogProcessId: "dp-history",
          },
        ],
        incremental: [],
      },
    },
  );
  await hookManager.emit("agent.before_final_output", finalContext);

  assert.equal(invocations.length, 2);
  assert.equal(invocations[0].purpose, "phase_acceptance_before_final");
  assert.match(
    invocations[0].messages.map((item = {}) => String(item.content || "")).join("\n"),
    /用户原始需求：执行核心任务/,
  );
  assert.match(
    invocations[0].messages.map((item = {}) => String(item.content || "")).join("\n"),
    /执行过程上下文：已完成核心任务/,
  );
  assert.equal(invocations[1].purpose, "acceptance_semantic_validation");
  assert.equal(invocations[1].promptVersion, "v1");
  assert.equal(invocations[1].envelopeType, "structured_v1");
  assertFlatCapabilityMessages(invocations[1].messages);
  const semanticValidationPrompt = invocations[1].messages
    .map((item = {}) => String(item.content || ""))
    .join("\n");
  assert.match(semanticValidationPrompt, /"acceptanceState"/);
  assert.doesNotMatch(semanticValidationPrompt, /"acceptanceReport"/);
  assert.doesNotMatch(semanticValidationPrompt, /"finalPlanChecklist"/);
  assert.equal(
    Array.isArray(agentContext.bindings.extensions.harness.phaseAcceptanceReports),
    true,
  );
  assert.equal(agentContext.bindings.extensions.harness.phaseAcceptanceReports.length, 1);
  assert.equal(
    agentContext.bindings.extensions.harness.lastAcceptanceReport.semanticValidation.status,
    "pass",
  );
  assert.equal(
    agentContext.bindings.extensions.harness.lastAcceptanceReport.semanticValidation.consistent,
    true,
  );
  assert.doesNotMatch(String(result.output), /"semanticValidation"|acceptanceReport|完整计划清单/);
  assert.equal(
    agentContext.bindings.extensions.harness.logs.acceptance.some(
      (log) => log.event === "acceptance_semantic_validation_completed",
    ),
    true,
  );
});

test("acceptance semantic validation relays via unified ctx.modelContext.messages protocol", async () => {
  const handler = createAcceptanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const modelMessages = [{ role: "assistant", content: "任务完成", type: "message" }];
  const ctx = {
    userId: "relay-u",
    sessionId: "relay-s",
    dialogProcessId: "relay-dp",
    messageBlocks: { system: [], history: [], incremental: modelMessages },
    result: {
      output: "任务完成",
      traces: [],
      modelLoopRound: 0,
      modelMessages,
      turnMessages: [
        { messageUid: "mu-final", role: "assistant", content: "任务完成", type: "message" },
      ],
    },
    agentContext: {
      bindings: {
        runtime: {
          systemRuntime: { userId: "relay-u", sessionId: "relay-s" },
        },
        extensions: {
          harness: {
            planText: "1. 核对输出",
            state: {
              flags: { planningCaptured: true, acceptanceRequested: false },
              counters: {},
              signals: {},
              pending: {},
            },
            logs: { planning: [], guidance: [], acceptance: [], review: [] },
          },
        },
      },
    },
  };
  const meta = {
    harness: {
      planningGuidanceMode: "separate_model",
      acceptance: { semanticValidation: true },
      capabilityModelInvoker: async ({ purpose }) => {
        if (purpose === "acceptance_semantic_validation") {
          return createTestModelResponse("ADD 1 验收通过，输出与计划一致");
        }
        return createTestModelResponse("");
      },
    },
  };

  const res = await handler({
    capability: "acceptance",
    point: "agent.before_final_output",
    ctx,
    meta,
  });
  assert.equal(res.status, "active");
  assert.equal(Array.isArray(ctx.modelContext.messages), true);
  assert.equal(
    ctx.modelContext.messages.some(
      (item = {}) =>
        item.additional_kwargs?.injectedMessage === true &&
        readContextMessageField(item, "injectedBy") === "harness-plugin" &&
        String(item.role || "") === "user" &&
        String(item.content || "").includes("acceptance_semantic_validation"),
    ),
    true,
  );
});

test("harness acceptance semantic validation failure does not block active acceptance", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      trace: false,
      promptPolicy: false,
      acceptance: { semanticValidation: true },
      resolveModelMessages: new ModelMessageRuntimeHelpers().createResolveModelMessages(),
      capabilityModelInvoker: async () => {
        throw new Error("semantic model unavailable");
      },
    },
  );
  const agentContext = {
    bindings: {
      tools: [],
      extensions: {
        harness: {
          planText: "1. 执行核心任务",
          state: {
            flags: {},
            counters: {},
            signals: { successfulToolCount: 1 },
            pending: {},
          },
          logs: { planning: [], guidance: [], acceptance: [], review: [] },
        },
      },
    },
  };

  await hookManager.emit("agent.before_turn", createTestHookContext({ agentContext }));
  const tool = agentContext.bindings.tools.find((item) => item.name === "request_task_acceptance");
  const raw = await tool.invoke(
    { mode: "active" },
    {
      signal: new AbortController().signal,
      configurable: {
        noobotHookContext: createTestHookContext({ agentContext, result: { output: "done" } }),
      },
    },
  );
  const result = typeof raw === "string" ? JSON.parse(raw) : raw;

  assert.equal(result.ok, true);
  assert.equal(result.phaseAcceptanceTriggered, false);
  assert.equal(result.report, undefined);
  assert.deepEqual(result.acceptance.summary, {
    total: 1,
    completed: 0,
    inProgress: 1,
    pending: 0,
  });
  assert.equal(result.acceptance.semanticValidation, undefined);
  assert.equal(
    agentContext.bindings.extensions.harness.lastAcceptanceReport.semanticValidation,
    undefined,
  );
  assert.equal(
    agentContext.bindings.extensions.harness.logs.acceptance.some(
      (log) => log.event === "phase_acceptance_failed",
    ),
    true,
  );
  assert.equal(
    agentContext.bindings.extensions.harness.logs.acceptance.some(
      (log) => log.event === "acceptance_semantic_validation_failed",
    ),
    true,
  );
});

test("request_task_acceptance returns a compact receipt while retaining the full report", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      planningGuidanceMode: "inject",
      trace: false,
      promptPolicy: false,
      acceptance: { semanticValidation: false },
    },
  );
  const agentContext = {
    bindings: {
      tools: [],
      extensions: {
        harness: {
          planText: Array.from(
            { length: 300 },
            (_, index) => `${index + 1}. 执行验收任务 ${index + 1} ${"完整证据上下文 ".repeat(20)}`,
          ).join("\n"),
          state: {
            flags: {},
            counters: {},
            signals: { successfulToolCount: 1 },
            pending: {},
          },
          logs: { planning: [], guidance: [], acceptance: [], review: [] },
        },
      },
    },
  };

  await hookManager.emit("agent.before_turn", createTestHookContext({ agentContext }));
  const tool = agentContext.bindings.tools.find((item) => item.name === "request_task_acceptance");
  const raw = await tool.invoke(
    { mode: "active" },
    {
      signal: new AbortController().signal,
      configurable: {
        noobotHookContext: createTestHookContext({ agentContext, result: { output: "done" } }),
      },
    },
  );
  const result = typeof raw === "string" ? JSON.parse(raw) : raw;
  const fullReport = agentContext.bindings.extensions.harness.lastAcceptanceReport;

  assert.equal(JSON.stringify(fullReport).length > 40000, true);
  assert.equal(JSON.stringify(result).length < 2000, true);
  assert.equal(result.report, undefined);
  assert.equal(result.acceptance.summary.total, 300);
  assert.equal(fullReport.finalPlanChecklist.length, 300);
  assert.equal(agentContext.bindings.extensions.harness.acceptanceReports.at(-1), fullReport);
});

test("acceptance handler inject mode schedules and captures semantic validation without invoker", async () => {
  const handler = createAcceptanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = {
    bindings: {
      extensions: {
        harness: {
          planText: "1. 执行核心任务",
          state: {
            flags: { planningCaptured: true, acceptanceRequested: false },
            counters: { llmTurns: 0, consecutiveToolFailures: 0, totalToolFailures: 0 },
            signals: { successfulToolCount: 1 },
            pending: { guidance: null, summary: false },
          },
          logs: { planning: [], guidance: [], acceptance: [], review: [] },
        },
      },
    },
  };
  const meta = {
    harness: {
      planningGuidanceMode: "inject",
      capabilityModelInvoker: null,
      acceptance: { semanticValidation: true },
    },
  };

  const finalCtx = {
    agentContext,
    result: {
      output: "done",
      traces: [],
      modelLoopRound: 0,
      modelMessages: [],
      turnMessages: [],
    },
  };
  await handler({
    capability: "acceptance",
    point: "agent.before_final_output",
    ctx: finalCtx,
    meta,
  });
  assert.equal(
    agentContext.bindings.extensions.harness.logs.acceptance.some(
      (item) => item.event === "acceptance_semantic_validation_scheduled_by_inject",
    ),
    true,
  );

  const injectCtx = {
    agentContext,
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "continue" }],
    },
  };
  await handler({ capability: "acceptance", point: "agent.before_llm_call", ctx: injectCtx, meta });
  assert.equal(
    injectCtx.modelContext.messages.some((item) =>
      String(item?.content || "").includes("harness-acceptance-semantic-validation"),
    ),
    true,
  );

  const captureCtx = {
    agentContext,
    modelResponse: {
      text: JSON.stringify({
        status: "pass",
        consistent: true,
        missingItems: [],
        unsupportedClaims: [],
        checklistCoverage: [
          { index: 1, task: "执行核心任务", covered: true, evidence: "done", risk: "low" },
        ],
        suggestions: [],
      }),
    },
    calls: [],
  };
  await handler({ capability: "acceptance", point: "agent.after_llm_call", ctx: captureCtx, meta });
  assert.equal(
    agentContext.bindings.extensions.harness.lastAcceptanceReport.semanticValidation.status,
    "pass",
  );
  assert.equal(
    agentContext.bindings.extensions.harness.lastAcceptanceReport.semanticValidation.consistent,
    true,
  );
  assert.equal(
    agentContext.bindings.extensions.harness.logs.acceptance.some(
      (item) => item.event === "acceptance_semantic_validation_completed_inject",
    ),
    true,
  );
});
