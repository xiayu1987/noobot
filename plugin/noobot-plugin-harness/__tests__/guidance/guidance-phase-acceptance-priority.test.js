/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { harnessRuntimeParams } from "../helpers/runtime-params-fixture.js";

import {
  createPlanningHandler,
  FULL_PLAN_UPDATE_TRIGGER_TURNS_THRESHOLD,
  FULL_PHASE_ACCEPTANCE_TRIGGER_TURNS_THRESHOLD,
  createPlanningAgentContext,
} from "../helpers/guidance-plan-update-threshold-helper.js";

test("phase acceptance is deferred (not lost) when same-turn plan update has higher priority", async () => {
  const planningHandler = createPlanningHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createPlanningAgentContext({
    counters: {
      llmTurns: 0,
      planUpdateTurns: FULL_PLAN_UPDATE_TRIGGER_TURNS_THRESHOLD - 1,
      phaseAcceptanceTurns: FULL_PHASE_ACCEPTANCE_TRIGGER_TURNS_THRESHOLD - 1,
    },
  });
  agentContext.bindings.extensions.harness.state.flags = {
    ...agentContext.bindings.extensions.harness.state.flags,
    planningCaptured: true,
  };

  const firstCtx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "继续任务" }],
    },
    agentContext,
  };
  await planningHandler({
    capability: "planning",
    point: "agent.before_llm_call",
    ctx: firstCtx,
    meta: {},
  });
  assert.equal(agentContext.bindings.extensions.harness.state.pending.planRevision, true);
  assert.equal(agentContext.bindings.extensions.harness.state.pending.phaseAcceptance, false);
  assert.equal(
    agentContext.bindings.extensions.harness.state.counters.phaseAcceptanceTurns,
    FULL_PHASE_ACCEPTANCE_TRIGGER_TURNS_THRESHOLD,
  );

  agentContext.bindings.extensions.harness.state.pending.planRevision = false;
  agentContext.bindings.extensions.harness.state.pending.planRevisionContext = null;
  const secondCtx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "继续任务" }],
    },
    agentContext,
  };
  await planningHandler({
    capability: "planning",
    point: "agent.before_llm_call",
    ctx: secondCtx,
    meta: {},
  });
  assert.equal(agentContext.bindings.extensions.harness.state.pending.phaseAcceptance, true);
  assert.equal(agentContext.bindings.extensions.harness.state.counters.phaseAcceptanceTurns, 0);
});

test("planning and phase acceptance use registered thresholds", async () => {
  const handler = createPlanningHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createPlanningAgentContext({
    counters: { llmTurns: 0, planUpdateTurns: 0, phaseAcceptanceTurns: 0 },
  });
  agentContext.bindings.extensions.harness.state.flags = {
    ...agentContext.bindings.extensions.harness.state.flags,
    planningCaptured: true,
  };

  await handler({
    capability: "planning",
    point: "agent.before_llm_call",
    ctx: {
      messageBlocks: {
        system: [],
        history: [],
        incremental: [{ role: "user", content: "继续任务" }],
      },
      agentContext,
    },
    meta: {
      harness: {
        runtimeParams: {
          ...harnessRuntimeParams,
          fullPlanUpdateTriggerTurns: 1,
          fullPhaseAcceptanceTriggerTurns: 1,
        },
      },
    },
  });

  const planningEvent = agentContext.bindings.extensions.harness.logs.planning.find(
    (item = {}) => item?.event === "planning_revision_scheduled_by_turn_threshold",
  );
  assert.equal(planningEvent?.detail?.triggerTurns, 1);
  assert.equal(planningEvent?.detail?.thresholdSource, "registered");
  assert.equal(agentContext.bindings.extensions.harness.state.counters.phaseAcceptanceTurns, 1);

  agentContext.bindings.extensions.harness.state.pending.planRevision = false;
  agentContext.bindings.extensions.harness.state.pending.planRevisionContext = null;
  await handler({
    capability: "planning",
    point: "agent.before_llm_call",
    ctx: {
      turn: 2,
      messageBlocks: {
        system: [],
        history: [],
        incremental: [{ role: "user", content: "继续任务" }],
      },
      agentContext,
    },
    meta: {
      harness: {
        runtimeParams: {
          ...harnessRuntimeParams,
          fullPlanUpdateTriggerTurns: 99,
          fullPhaseAcceptanceTriggerTurns: 1,
        },
      },
    },
  });
  const acceptanceEvent = agentContext.bindings.extensions.harness.logs.acceptance.find(
    (item = {}) => item?.event === "phase_acceptance_scheduled_by_turn_threshold",
  );
  assert.equal(acceptanceEvent?.detail?.triggerTurns, 1);
  assert.equal(acceptanceEvent?.detail?.thresholdSource, "registered");
});
