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

test("final acceptance separate model receives revised plan, all phase checklists, then final request", async () => {
  const handler = createAcceptanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const invocations = [];
  const ctx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "assistant", content: "最终输出：done" }],
    },
    result: {
      output: "最终输出：done",
      traces: [],
      modelLoopRound: 0,
      modelMessages: [],
      turnMessages: [],
    },
    agentContext: {
      bindings: {
        extensions: {
          harness: {
            planText: "1. 核心实现\n2. 验证交付",
            phaseAcceptanceReports: [
              { acceptedAt: "2026-05-27T00:00:00.000Z", content: "阶段验收清单一：pass" },
              { acceptedAt: "2026-05-27T00:10:00.000Z", content: "阶段验收清单二：warn" },
            ],
            state: {
              flags: { planningCaptured: true, acceptanceRequested: false },
              counters: {},
              signals: { successfulToolCount: 1 },
              pending: {},
            },
            logs: { planning: [], guidance: [], acceptance: [], review: [] },
          },
        },
      },
    },
  };

  await handler({
    capability: "acceptance",
    point: "agent.before_final_output",
    ctx,
    meta: {
      harness: {
        planningGuidanceMode: "separate_model",
        acceptance: { semanticValidation: true },
        capabilityModelInvoker: async (payload) => {
          invocations.push(payload);
          return createTestModelResponse("ADD A1 plan=1 status=pass 总体验收通过");
        },
      },
    },
  });

  assert.equal(invocations.length, 2);
  const semanticInvocation = invocations.find(
    (item = {}) => item.purpose === "acceptance_semantic_validation",
  );
  assert.equal(Boolean(semanticInvocation), true);
  const messages = semanticInvocation.messages;
  assert.equal(Array.isArray(messages), true);
  assert.equal(messages.length >= 4, true);
  const planIndex = messages.findIndex((item = {}) =>
    String(item.content || "").includes("harness-acceptance-main-plan"),
  );
  const phaseIndexes = messages
    .map((item = {}, index) =>
      String(item.content || "").includes("harness-phase-acceptance-reports") ? index : -1,
    )
    .filter((index) => index >= 0);
  const requestIndex = messages.findIndex((item = {}) =>
    String(item.content || "").includes("harness-acceptance-semantic-validation"),
  );
  const protocolIndex = messages.findIndex((item = {}) =>
    String(item.content || "").includes("acceptance_patch_v1"),
  );
  assert.equal(messages[protocolIndex].role, "system");
  assert.equal(messages[planIndex].role, "user");
  assert.equal(phaseIndexes.length >= 2, true);
  assert.equal(messages[phaseIndexes[0]].role, "user");
  assert.equal(messages[phaseIndexes[1]].role, "user");
  assert.equal(messages[requestIndex].role, "user");
  assert.doesNotMatch(String(messages[requestIndex].content || ""), /acceptance_patch_v1/);
  assert.equal(
    planIndex > -1 &&
      phaseIndexes[0] > planIndex &&
      phaseIndexes[1] > phaseIndexes[0] &&
      requestIndex > phaseIndexes[1],
    true,
  );
  assert.match(String(messages[phaseIndexes[0]].content), /阶段验收清单一/);
  assert.match(String(messages[phaseIndexes[1]].content), /阶段验收清单二/);
  assert.match(String(messages[protocolIndex].content), /acceptance_patch_v1/);
  assert.match(
    String(messages[protocolIndex].content),
    /ADD A\[验收ID\] plan=计划ID status=\[pass\|warn\|fail\]/,
  );
  assert.match(String(messages[protocolIndex].content), /risk=\[low\|medium\|high\]/);
});

test("harness active request_task_acceptance semantic validation receives agent ctx via tool config", async () => {
  const hookManager = createAgentHookManager();
  const invocations = [];
  registerHarnessCore(
    { hookManager },
    {
      trace: false,
      promptPolicy: false,
      acceptance: { semanticValidation: true },
      resolveModelMessages: new ModelMessageRuntimeHelpers().createResolveModelMessages(),
      capabilityModelInvoker: async (payload) => {
        invocations.push(payload);
        return createTestModelResponse(
          JSON.stringify({
            status: "pass",
            consistent: true,
            checklistCoverage: [],
            missingItems: [],
            unsupportedClaims: [],
            suggestions: [],
          }),
        );
      },
    },
  );
  const agentContext = {
    bindings: {
      tools: [],
      extensions: {
        harness: {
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
  assert.equal(invocations.length, 2);
  assert.equal(invocations[0].purpose, "phase_acceptance");
  assert.equal(invocations[1].purpose, "acceptance_semantic_validation");
  assert.equal(invocations[1].promptVersion, "v1");
  assert.equal(invocations[1].envelopeType, "structured_v1");
  assertFlatCapabilityMessages(invocations[1].messages);
  assert.equal(result.phaseAcceptanceTriggered, true);
  assert.equal(result.report, undefined);
  assert.equal(result.acceptance.semanticValidation.status, "pass");
  assert.equal(result.acceptance.semanticValidation.consistent, true);
  assert.equal(
    result.acceptance.statusAuthority,
    agentContext.bindings.extensions.harness.lastAcceptanceReport.statusAuthority,
  );
  assert.equal(
    agentContext.bindings.extensions.harness.lastAcceptanceReport.semanticValidation.consistent,
    true,
  );
});

test("task acceptance clears queued summary, pauses only during review, and is exposed once per turn", async () => {
  const hookManager = createAgentHookManager();
  const invocations = [];
  const acceptanceReviewingStates = [];
  registerHarnessCore(
    { hookManager },
    {
      trace: false,
      promptPolicy: false,
      acceptance: { semanticValidation: true },
      resolveModelMessages: new ModelMessageRuntimeHelpers().createResolveModelMessages(),
      capabilityModelInvoker: async (payload) => {
        invocations.push(payload);
        acceptanceReviewingStates.push(
          agentContext.bindings.extensions.harness.state.flags.acceptanceReviewing,
        );
        return createTestModelResponse(
          payload.purpose === "acceptance_semantic_validation"
            ? JSON.stringify({
                status: "pass",
                consistent: true,
                checklistCoverage: [],
                missingItems: [],
                unsupportedClaims: [],
                suggestions: [],
              })
            : "phase acceptance completed",
        );
      },
    },
  );
  let state = {
    flags: { summaryByCharsPrompted: true },
    counters: { summaryTurns: 0 },
    signals: { successfulToolCount: 1 },
    pending: {
      summary: true,
      summaryCheckpointMessageKeys: ["stale-checkpoint-message"],
    },
  };
  const agentContext = {
    bindings: {
      tools: [],
      extensions: {
        harness: {
          state,
          logs: { planning: [], guidance: [], acceptance: [], review: [] },
        },
      },
    },
  };
  await hookManager.emit("agent.before_turn", createTestHookContext({ agentContext }));
  state = agentContext.bindings.extensions.harness.state;
  state.pending.summary = true;
  state.pending.summaryCheckpointMessageKeys = ["stale-checkpoint-message"];
  state.flags.summaryByCharsPrompted = true;
  const tool = agentContext.bindings.tools.find((item) => item.name === "request_task_acceptance");
  const toolCtx = createTestHookContext({
    agentContext,
    result: { output: "work is not complete" },
  });
  await tool.invoke(
    { mode: "active" },
    { signal: new AbortController().signal, configurable: { noobotHookContext: toolCtx } },
  );

  assert.equal(state.flags.acceptanceRequested, true);
  assert.equal(state.flags.acceptanceReviewing, false);
  assert.equal(state.pending.summary, false);
  assert.equal(state.pending.summaryCheckpointMessageKeys, null);
  assert.equal(state.flags.summaryByCharsPrompted, false);
  assert.equal(
    agentContext.bindings.tools.some((item) => item.name === "request_task_acceptance"),
    false,
  );
  assert.deepEqual(acceptanceReviewingStates, [true, true]);

  const summaryInvocationCountAfterAcceptance = invocations.filter(
    (item) => item.purpose === "summary",
  ).length;
  await hookManager.emit(
    "agent.before_llm_call",
    createTestHookContext({
      agentContext,
      turn: 1,
      messageBlocks: { system: [], history: [], incremental: [] },
    }),
  );
  assert.equal(
    invocations.filter((item) => item.purpose === "summary").length,
    summaryInvocationCountAfterAcceptance,
  );
  assert.equal(
    agentContext.bindings.tools.some((item) => item.name === "request_task_acceptance"),
    false,
  );
});

test("harness active request_task_acceptance falls back to closure meta when configurable meta lacks harness", async () => {
  const hookManager = createAgentHookManager();
  const invocations = [];
  registerHarnessCore(
    { hookManager },
    {
      trace: false,
      promptPolicy: false,
      acceptance: { semanticValidation: true },
      resolveModelMessages: new ModelMessageRuntimeHelpers().createResolveModelMessages(),
      capabilityModelInvoker: async (payload) => {
        invocations.push(payload);
        return createTestModelResponse(
          JSON.stringify({
            status: "pass",
            consistent: true,
            checklistCoverage: [],
            missingItems: [],
            unsupportedClaims: [],
            suggestions: [],
          }),
        );
      },
    },
  );
  const agentContext = {
    bindings: {
      tools: [],
      extensions: {
        harness: {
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
  assert.equal(invocations.length, 2);
  assert.equal(invocations[0].purpose, "phase_acceptance");
  assert.equal(invocations[1].purpose, "acceptance_semantic_validation");
  assert.equal(result.phaseAcceptanceTriggered, true);
  assert.equal(result.report, undefined);
  assert.equal(result.acceptance.semanticValidation.status, "pass");
  assert.equal(
    agentContext.bindings.extensions.harness.lastAcceptanceReport.semanticValidation.status,
    "pass",
  );
});
