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
  FULL_ANALYSIS_TRIGGER_TURNS_THRESHOLD,
  PROGRAMMING_ANALYSIS_TRIGGER_TURNS_THRESHOLD,
  createAgentContext,
  createPlanningAgentContext,
} from "../helpers/guidance-plan-update-threshold-helper.js";

test("guidance schedules analysis by full-mode turn threshold", async () => {
  const handler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createAgentContext({
    counters: {
      llmTurns: 0,
      analysisTurns: FULL_ANALYSIS_TRIGGER_TURNS_THRESHOLD - 1,
      planUpdateTurns: 0,
      phaseAcceptanceTurns: 0,
    },
  });
  const ctx = {
    messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "继续" }] },
    agentContext,
  };

  await handler({ capability: "guidance", point: "agent.before_llm_call", ctx, meta: {} });

  assert.equal(agentContext.bindings.extensions.harness.state.pending.analysis, true);
  assert.equal(agentContext.bindings.extensions.harness.state.counters.analysisTurns, 0);
  const decisionLog = agentContext.bindings.extensions.harness.logs.guidance.find(
    (item = {}) => item?.event === "workflow_priority_decision",
  );
  assert.equal(decisionLog?.detail?.pending?.analysis?.active, true);
  assert.equal(decisionLog?.detail?.triggeredActions?.includes("analysis"), true);
});

test("planning does not schedule guidance analysis", async () => {
  const handler = createPlanningHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createPlanningAgentContext({
    counters: {
      analysisTurns: FULL_ANALYSIS_TRIGGER_TURNS_THRESHOLD - 1,
      planUpdateTurns: 0,
      phaseAcceptanceTurns: 0,
    },
  });
  const ctx = {
    messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "继续" }] },
    agentContext,
  };

  await handler({ capability: "planning", point: "agent.before_llm_call", ctx, meta: {} });

  assert.notEqual(agentContext.bindings.extensions.harness.state.pending.analysis, true);
  assert.equal(
    agentContext.bindings.extensions.harness.state.counters.analysisTurns,
    FULL_ANALYSIS_TRIGGER_TURNS_THRESHOLD - 1,
  );
});

test("planning counters consume skipped agent turns without owning analysis turns", async () => {
  const handler = createPlanningHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createPlanningAgentContext({
    counters: {
      llmTurns: 1,
      lastPlanningCounterTurn: 1,
      analysisTurns: 1,
      planUpdateTurns: 1,
      phaseAcceptanceTurns: 1,
    },
  });

  await handler({
    capability: "planning",
    point: "agent.before_llm_call",
    ctx: {
      turn: 4,
      messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "继续" }] },
      agentContext,
    },
    meta: {},
  });

  const counters = agentContext.bindings.extensions.harness.state.counters;
  assert.equal(counters.llmTurns, 4);
  assert.equal(counters.analysisTurns, 1);
  assert.equal(counters.planUpdateTurns, 4);
  assert.equal(counters.phaseAcceptanceTurns, 4);
  assert.equal(counters.lastPlanningCounterTurn, 4);
});

test("guidance analysis counter consumes skipped turns and ignores same-turn reentry", async () => {
  const threshold = Math.max(2, FULL_ANALYSIS_TRIGGER_TURNS_THRESHOLD);
  const handler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createAgentContext({
    counters: {
      analysisTurns: threshold - 2,
      lastGuidanceAnalysisCounterTurn: 1,
    },
  });

  const ctx = {
    turn: 2,
    messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "继续" }] },
    agentContext,
  };
  const meta = {
    harness: {
      runtimeParams: {
        ...harnessRuntimeParams,
        analysisTurns: threshold,
      },
    },
  };
  await handler({ capability: "guidance", point: "agent.before_llm_call", ctx, meta });
  await handler({ capability: "guidance", point: "agent.before_llm_call", ctx, meta });

  const counters = agentContext.bindings.extensions.harness.state.counters;
  assert.equal(counters.analysisTurns, threshold - 1);
  assert.equal(counters.lastGuidanceAnalysisCounterTurn, 2);
});

test("guidance analysis waits for captured main plan before scheduling", async () => {
  const handler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createAgentContext({
    planText: "",
    counters: {
      analysisTurns: FULL_ANALYSIS_TRIGGER_TURNS_THRESHOLD - 1,
      lastGuidanceAnalysisCounterTurn: 1,
    },
  });
  agentContext.bindings.extensions.harness.state.flags.planningCaptured = false;

  await handler({
    capability: "guidance",
    point: "agent.before_llm_call",
    ctx: {
      turn: 2,
      messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "继续" }] },
      agentContext,
    },
    meta: {},
  });

  const state = agentContext.bindings.extensions.harness.state;
  assert.notEqual(state.pending.analysis, true);
  assert.equal(state.counters.analysisTurns, FULL_ANALYSIS_TRIGGER_TURNS_THRESHOLD - 1);
  assert.equal(state.counters.lastGuidanceAnalysisCounterTurn, 1);
});

test("guidance analysis does not require captured main plan when planning is disabled", async () => {
  const handler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createAgentContext({
    planText: "",
    counters: {
      analysisTurns: FULL_ANALYSIS_TRIGGER_TURNS_THRESHOLD - 1,
      lastGuidanceAnalysisCounterTurn: 1,
    },
  });
  agentContext.bindings.extensions.harness.state.flags.planningCaptured = false;

  await handler({
    capability: "guidance",
    point: "agent.before_llm_call",
    ctx: {
      turn: 2,
      messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "继续" }] },
      agentContext,
    },
    meta: {
      harness: {
        capabilityProfile: {
          planning: { enabled: false },
          acceptance: { enabled: false },
        },
      },
    },
  });

  const state = agentContext.bindings.extensions.harness.state;
  assert.equal(state.pending.analysis, true);
  assert.equal(state.counters.analysisTurns, 0);
  assert.equal(state.counters.lastGuidanceAnalysisCounterTurn, 2);
});

test("guidance schedules analysis by scenario-specific turn threshold", async () => {
  const handler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const beforeProgrammingThreshold = createAgentContext({
    counters: {
      analysisTurns: 0,
      lastGuidanceAnalysisCounterTurn: 1,
      planUpdateTurns: 0,
      phaseAcceptanceTurns: 0,
    },
  });
  await handler({
    capability: "guidance",
    point: "agent.before_llm_call",
    ctx: {
      turn: 1,
      runConfig: { scenario: "programming" },
      messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "继续" }] },
      agentContext: beforeProgrammingThreshold,
    },
    meta: {},
  });
  assert.equal(
    beforeProgrammingThreshold.bindings.extensions.harness.state.pending.analysis,
    false,
  );
  assert.equal(
    beforeProgrammingThreshold.bindings.extensions.harness.state.counters.analysisTurns,
    0,
  );

  const atProgrammingThreshold = createAgentContext({
    counters: {
      analysisTurns: PROGRAMMING_ANALYSIS_TRIGGER_TURNS_THRESHOLD - 1,
      planUpdateTurns: 0,
      phaseAcceptanceTurns: 0,
    },
  });
  await handler({
    capability: "guidance",
    point: "agent.before_llm_call",
    ctx: {
      runConfig: { scenario: "programming" },
      messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "继续" }] },
      agentContext: atProgrammingThreshold,
    },
    meta: {},
  });
  assert.equal(atProgrammingThreshold.bindings.extensions.harness.state.pending.analysis, true);
  assert.equal(atProgrammingThreshold.bindings.extensions.harness.state.counters.analysisTurns, 0);
});

test("guidance analysis registered scenario threshold is used", async () => {
  const handler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const beforeRuntimeThreshold = createAgentContext({
    counters: {
      analysisTurns: 2,
      planUpdateTurns: 0,
      phaseAcceptanceTurns: 0,
    },
  });

  await handler({
    capability: "guidance",
    point: "agent.before_llm_call",
    ctx: {
      runConfig: { scenario: "programming" },
      messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "继续" }] },
      agentContext: beforeRuntimeThreshold,
    },
    meta: {
      harness: {
        runtimeParams: {
          ...harnessRuntimeParams,
          analysisTurns: 4,
        },
      },
    },
  });

  assert.equal(beforeRuntimeThreshold.bindings.extensions.harness.state.pending.analysis, false);
  assert.equal(beforeRuntimeThreshold.bindings.extensions.harness.state.counters.analysisTurns, 3);

  const atRuntimeThreshold = createAgentContext({
    counters: {
      analysisTurns: 3,
      planUpdateTurns: 0,
      phaseAcceptanceTurns: 0,
    },
  });

  await handler({
    capability: "guidance",
    point: "agent.before_llm_call",
    ctx: {
      runConfig: { scenario: "programming" },
      messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "继续" }] },
      agentContext: atRuntimeThreshold,
    },
    meta: {
      harness: {
        runtimeParams: {
          ...harnessRuntimeParams,
          analysisTurns: 4,
        },
      },
    },
  });

  assert.equal(atRuntimeThreshold.bindings.extensions.harness.state.pending.analysis, true);
  assert.equal(atRuntimeThreshold.bindings.extensions.harness.state.counters.analysisTurns, 0);
});

test("guidance analysis registered threshold schedules after one turn", async () => {
  const handler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createAgentContext({
    counters: {
      analysisTurns: 0,
      planUpdateTurns: 0,
      phaseAcceptanceTurns: 0,
    },
  });

  await handler({
    capability: "guidance",
    point: "agent.before_llm_call",
    ctx: {
      runConfig: { scenario: "programming" },
      messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "继续" }] },
      agentContext,
    },
    meta: {
      harness: {
        runtimeParams: {
          ...harnessRuntimeParams,
          analysisTurns: 1,
        },
      },
    },
  });

  assert.equal(agentContext.bindings.extensions.harness.state.pending.analysis, true);
  assert.equal(agentContext.bindings.extensions.harness.state.counters.analysisTurns, 0);
  const scheduledLog = agentContext.bindings.extensions.harness.logs.guidance.find(
    (item = {}) => item?.event === "guidance_analysis_scheduled_by_turn_threshold",
  );
  assert.equal(scheduledLog?.detail?.triggerTurns, 1);
  assert.equal(scheduledLog?.detail?.thresholdSource, "quickSetting");
});

test("guidance analysis registered threshold schedules after two turns", async () => {
  const handler = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const beforeThreshold = createAgentContext({
    counters: {
      analysisTurns: 0,
      planUpdateTurns: 0,
      phaseAcceptanceTurns: 0,
    },
  });

  await handler({
    capability: "guidance",
    point: "agent.before_llm_call",
    ctx: {
      runConfig: { scenario: "programming" },
      messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "继续" }] },
      agentContext: beforeThreshold,
    },
    meta: {
      harness: {
        runtimeParams: {
          ...harnessRuntimeParams,
          analysisTurns: 2,
        },
      },
    },
  });

  assert.equal(beforeThreshold.bindings.extensions.harness.state.pending.analysis, false);
  assert.equal(beforeThreshold.bindings.extensions.harness.state.counters.analysisTurns, 1);

  const atThreshold = createAgentContext({
    counters: {
      analysisTurns: 1,
      planUpdateTurns: 0,
      phaseAcceptanceTurns: 0,
    },
  });

  await handler({
    capability: "guidance",
    point: "agent.before_llm_call",
    ctx: {
      runConfig: { scenario: "programming" },
      messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "继续" }] },
      agentContext: atThreshold,
    },
    meta: {
      harness: {
        runtimeParams: {
          ...harnessRuntimeParams,
          analysisTurns: 2,
        },
      },
    },
  });

  assert.equal(atThreshold.bindings.extensions.harness.state.pending.analysis, true);
  assert.equal(atThreshold.bindings.extensions.harness.state.counters.analysisTurns, 0);
  const scheduledLog = atThreshold.bindings.extensions.harness.logs.guidance.find(
    (item = {}) => item?.event === "guidance_analysis_scheduled_by_turn_threshold",
  );
  assert.equal(scheduledLog?.detail?.triggerTurns, 2);
  assert.equal(scheduledLog?.detail?.thresholdSource, "quickSetting");
});
