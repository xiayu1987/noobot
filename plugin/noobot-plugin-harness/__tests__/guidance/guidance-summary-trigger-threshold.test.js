/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { harnessRuntimeParams } from "../helpers/runtime-params-fixture.js";

import {
  createGuidanceHandler,
  createPlanningHandler,
  LLM_SUMMARY_MESSAGE_CHARS_THRESHOLD,
  FULL_SUMMARY_TRIGGER_TURNS_THRESHOLD,
  FULL_PLAN_UPDATE_TRIGGER_TURNS_THRESHOLD,
  FULL_PHASE_ACCEPTANCE_TRIGGER_TURNS_THRESHOLD,
  createPlanningAgentContext,
} from "../helpers/guidance-plan-update-threshold-helper.js";

test("guidance summary threshold by turns is independent from plan update attempts", async () => {
  const guidanceHandler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const planningHandler = createPlanningHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createPlanningAgentContext({
    counters: { summaryTurns: FULL_SUMMARY_TRIGGER_TURNS_THRESHOLD + 1 },
  });
  const ctx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "继续任务" }],
    },
    agentContext,
  };
  await guidanceHandler({ capability: "guidance", point: "agent.before_llm_call", ctx, meta: {} });
  assert.equal(
    agentContext.bindings.extensions.harness.logs.guidance.some(
      (item = {}) => item?.event === "summary_scheduled_by_turn_threshold",
    ),
    true,
  );
  agentContext.bindings.extensions.harness.state.pending.summary = false;
  await planningHandler({ capability: "planning", point: "agent.before_llm_call", ctx, meta: {} });
  assert.equal(agentContext.bindings.extensions.harness.state.pending.summary, false);
  assert.equal(
    Object.hasOwn(agentContext.bindings.extensions.harness.state.counters, "planUpdateAttempts"),
    false,
  );
  const planningLogs = agentContext.bindings.extensions.harness.logs.planning;
  assert.equal(
    planningLogs.some((item = {}) => item?.event === "workflow_priority_decision"),
    true,
  );
  assert.equal(
    planningLogs.some((item = {}) => item?.event === "workflow_execution_result"),
    true,
  );
});

test("task acceptance pauses planning and guidance only while its review is running", async () => {
  const guidanceHandler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const planningHandler = createPlanningHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createPlanningAgentContext({
    counters: {
      summaryTurns: FULL_SUMMARY_TRIGGER_TURNS_THRESHOLD + 1,
      planUpdateTurns: FULL_PLAN_UPDATE_TRIGGER_TURNS_THRESHOLD,
      phaseAcceptanceTurns: FULL_PHASE_ACCEPTANCE_TRIGGER_TURNS_THRESHOLD,
    },
  });
  agentContext.bindings.extensions.harness.state.flags = {
    planningCaptured: true,
    acceptanceRequested: true,
    acceptanceReviewing: true,
  };
  const ctx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "tool", content: "acceptance completed" }],
    },
    agentContext,
  };

  await planningHandler({ capability: "planning", point: "agent.before_llm_call", ctx, meta: {} });
  await guidanceHandler({ capability: "guidance", point: "agent.before_llm_call", ctx, meta: {} });

  const state = agentContext.bindings.extensions.harness.state;
  assert.equal(state.pending.summary, false);
  assert.equal(state.pending.planRevision, false);
  assert.equal(state.pending.phaseAcceptance, false);
  assert.equal(state.pending.analysis, false);
  assert.equal(
    agentContext.bindings.extensions.harness.logs.guidance.some((item = {}) =>
      String(item?.event || "").includes("scheduled_by_turn_threshold"),
    ),
    false,
  );
  assert.equal(
    agentContext.bindings.extensions.harness.logs.planning.some((item = {}) =>
      String(item?.event || "").includes("scheduled_by_turn_threshold"),
    ),
    false,
  );

  state.flags.acceptanceReviewing = false;
  await planningHandler({ capability: "planning", point: "agent.before_llm_call", ctx, meta: {} });
  await guidanceHandler({ capability: "guidance", point: "agent.before_llm_call", ctx, meta: {} });
  assert.equal(
    [
      ...agentContext.bindings.extensions.harness.logs.guidance,
      ...agentContext.bindings.extensions.harness.logs.planning,
    ].some((item = {}) => String(item?.event || "").includes("scheduled_by_turn_threshold")),
    true,
  );
});

test("guidance summary uses the registered threshold and records its source", async () => {
  const handler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createPlanningAgentContext({ counters: { summaryTurns: 1 } });
  const ctx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "继续任务" }],
    },
    agentContext,
  };

  await handler({
    capability: "guidance",
    point: "agent.before_llm_call",
    ctx,
    meta: {
      harness: {
        runtimeParams: { ...harnessRuntimeParams, fullSummaryTurns: 1 },
      },
    },
  });

  const event = agentContext.bindings.extensions.harness.logs.guidance.find(
    (item = {}) => item?.event === "summary_scheduled_by_turn_threshold",
  );
  assert.equal(event?.detail?.triggerTurns, 1);
  assert.equal(event?.detail?.thresholdSource, "registered");
});

test("guidance summary threshold by chars is independent from plan update attempts", async () => {
  const guidanceHandler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const planningHandler = createPlanningHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createPlanningAgentContext();
  const ctx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [
        {
          role: "assistant",
          content: "",
          tool_calls: [{ id: "read", name: "read_file", args: {} }],
        },
        {
          role: "tool",
          tool_call_id: "read",
          toolName: "read_file",
          content: "x".repeat(LLM_SUMMARY_MESSAGE_CHARS_THRESHOLD + 1),
        },
      ],
    },
    agentContext,
  };
  await guidanceHandler({ capability: "guidance", point: "agent.before_llm_call", ctx, meta: {} });
  assert.equal(
    agentContext.bindings.extensions.harness.logs.guidance.some(
      (item = {}) => item?.event === "summary_scheduled_by_char_threshold",
    ),
    true,
  );
  agentContext.bindings.extensions.harness.state.pending.summary = false;
  await planningHandler({ capability: "planning", point: "agent.before_llm_call", ctx, meta: {} });
  assert.equal(agentContext.bindings.extensions.harness.state.pending.summary, false);
  assert.equal(
    Object.hasOwn(agentContext.bindings.extensions.harness.state.counters, "planUpdateAttempts"),
    false,
  );
});

test("large retained summary and system context do not schedule summary for small new evidence", async () => {
  const handler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createPlanningAgentContext();
  const large = "x".repeat(LLM_SUMMARY_MESSAGE_CHARS_THRESHOLD + 1);
  const ctx = {
    messageBlocks: {
      system: [{ role: "system", content: large }],
      history: [
        {
          role: "user",
          content: large,
          injectedMessage: true,
          injectedMessageType: "noobot.phase_summary_result",
        },
      ],
      incremental: [
        { role: "user", content: large },
        {
          role: "assistant",
          content: "",
          tool_calls: [{ id: "read", name: "read_file", args: {} }],
        },
        { role: "tool", tool_call_id: "read", toolName: "read_file", content: "small evidence" },
      ],
    },
    agentContext,
  };
  await handler({ capability: "guidance", point: "agent.before_llm_call", ctx, meta: {} });
  assert.equal(agentContext.bindings.extensions.harness.state.pending.summary, false);
  assert.equal(
    agentContext.bindings.extensions.harness.logs.guidance.some(
      (item) => item.event === "summary_scheduled_by_char_threshold",
    ),
    false,
  );
});

test("guidance schedules summary after a single model tool burst reaches summary threshold when enabled", async () => {
  const planningHandler = createPlanningHandler({ shouldProcessPrimaryToolHooks: () => true });
  const guidanceHandler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createPlanningAgentContext({
    counters: { llmTurns: 1 },
  });
  const calls = Array.from({ length: FULL_SUMMARY_TRIGGER_TURNS_THRESHOLD }, (_item, index) => ({
    id: `call_${index}`,
    name: `tool_${index}`,
    args: {},
  }));

  await planningHandler({
    capability: "planning",
    point: "agent.after_tool_calls",
    ctx: {
      messageBlocks: {
        system: [],
        history: [],
        incremental: [{ role: "user", content: "继续任务" }],
      },
      calls,
      agentContext,
    },
    meta: { harness: { summaryOnToolBurstThreshold: true } },
  });
  assert.equal(agentContext.bindings.extensions.harness.state.pending.summary, false);

  await guidanceHandler({
    capability: "guidance",
    point: "agent.after_tool_calls",
    ctx: {
      messageBlocks: {
        system: [],
        history: [],
        incremental: [{ role: "user", content: "继续任务" }],
      },
      calls,
      agentContext,
    },
    meta: { harness: { summaryOnToolBurstThreshold: true } },
  });

  assert.equal(agentContext.bindings.extensions.harness.state.pending.summary, true);
  assert.equal(agentContext.bindings.extensions.harness.state.flags.summaryByCharsPrompted, false);
  assert.equal(
    agentContext.bindings.extensions.harness.logs.guidance.some(
      (item = {}) => item?.event === "summary_scheduled_by_tool_burst_threshold",
    ),
    true,
  );

  const nextCtx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [
        { role: "assistant", content: "", tool_calls: calls },
        ...calls.map((call) => ({
          role: "tool",
          tool_call_id: call.id,
          toolName: call.name,
          content: `{"toolName":"${call.name}","ok":true}`,
        })),
      ],
    },
    agentContext,
  };
  await guidanceHandler({
    capability: "guidance",
    point: "agent.before_llm_call",
    ctx: nextCtx,
    meta: { harness: { planningGuidanceMode: "inject", capabilityModelInvoker: null } },
  });

  assert.equal(agentContext.bindings.extensions.harness.state.pending.summary, true);
  assert.equal(
    nextCtx.modelContext.messages.some((msg = {}) =>
      String(msg?.content || "").includes("harness-guidance-summary"),
    ),
    false,
  );
});

test("planning does not schedule tool-burst summary by default", async () => {
  const planningHandler = createPlanningHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createPlanningAgentContext({
    counters: { llmTurns: 1 },
  });
  const calls = Array.from({ length: FULL_SUMMARY_TRIGGER_TURNS_THRESHOLD }, (_item, index) => ({
    id: `call_default_off_${index}`,
    name: `tool_${index}`,
    args: {},
  }));

  await planningHandler({
    capability: "planning",
    point: "agent.after_tool_calls",
    ctx: {
      messageBlocks: {
        system: [],
        history: [],
        incremental: [{ role: "user", content: "继续任务" }],
      },
      calls,
      agentContext,
    },
    meta: {},
  });

  assert.equal(agentContext.bindings.extensions.harness.state.pending.summary, false);
  assert.equal(
    agentContext.bindings.extensions.harness.logs.planning.some(
      (item = {}) => item?.event === "summary_scheduled_by_tool_burst_threshold",
    ),
    false,
  );
});

test("planning does not schedule tool-burst summary when summary is already pending or task_summary is returned", async () => {
  const planningHandler = createPlanningHandler({ shouldProcessPrimaryToolHooks: () => true });
  const alreadyPendingContext = createPlanningAgentContext({
    counters: { llmTurns: FULL_SUMMARY_TRIGGER_TURNS_THRESHOLD },
  });
  alreadyPendingContext.bindings.extensions.harness.state.pending.summary = true;
  const burstCalls = Array.from(
    { length: FULL_SUMMARY_TRIGGER_TURNS_THRESHOLD },
    (_item, index) => ({
      id: `call_pending_${index}`,
      name: `tool_${index}`,
      args: {},
    }),
  );

  await planningHandler({
    capability: "planning",
    point: "agent.after_tool_calls",
    ctx: {
      messageBlocks: {
        system: [],
        history: [],
        incremental: [{ role: "user", content: "继续任务" }],
      },
      calls: burstCalls,
      agentContext: alreadyPendingContext,
    },
    meta: { harness: { summaryOnToolBurstThreshold: true } },
  });
  assert.equal(
    alreadyPendingContext.bindings.extensions.harness.logs.planning.some(
      (item = {}) => item?.event === "summary_scheduled_by_tool_burst_threshold",
    ),
    false,
  );

  const taskSummaryContext = createPlanningAgentContext({
    counters: { llmTurns: 1 },
  });
  await planningHandler({
    capability: "planning",
    point: "agent.after_tool_calls",
    ctx: {
      messageBlocks: {
        system: [],
        history: [],
        incremental: [{ role: "user", content: "继续任务" }],
      },
      calls: [{ id: "summary_call", name: "task_summary", args: {} }, ...burstCalls.slice(1)],
      agentContext: taskSummaryContext,
    },
    meta: { harness: { summaryOnToolBurstThreshold: true } },
  });
  assert.equal(taskSummaryContext.bindings.extensions.harness.state.pending.summary, false);
  assert.equal(
    taskSummaryContext.bindings.extensions.harness.logs.planning.some(
      (item = {}) => item?.event === "summary_scheduled_by_tool_burst_threshold",
    ),
    false,
  );
});
