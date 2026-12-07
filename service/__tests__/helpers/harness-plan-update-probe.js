/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import {
  maybeCapturePlanUpdateByInject,
  maybeInjectPlanUpdatePrompt,
} from "../../../plugin/noobot-plugin-harness/src/capabilities/handlers/guidance/revision-injector.js";
import { runPendingPlanUpdateBySeparateModel } from "../../../plugin/noobot-plugin-harness/src/capabilities/handlers/guidance/model-runner.js";
import { setPendingPlanUpdate } from "../../../plugin/noobot-plugin-harness/src/capabilities/handlers/planning/plan-update-engine.js";
import { createAgentContext } from "../../../plugin/noobot-plugin-harness/__tests__/helpers/guidance-plan-update-threshold-helper.js";
import {
  createTestHookContext,
  createTestModelResponse,
  createTestResolveModelMessages,
  getTestContextMessages,
} from "../../../plugin/noobot-plugin-harness/__tests__/helpers/public-runtime-fixtures.js";

function assertRevisionPrompt(messages) {
  const prompt = messages
    .map(({ content }) => content)
    .find((content) => /成功修订次数：0|Successful revisions: 0/.test(content));
  assert.ok(prompt);
  assert.doesNotMatch(prompt, /(?:成功修订次数：0|Successful revisions: 0)\s*\//);
}

async function verifyStage(mode, stage, limit, runtimeParams) {
  const counter = stage === "revision" ? "planRevisionAttempts" : "planRefinementAttempts";
  const agentContext = createAgentContext({ counters: { [counter]: limit - 1 } });
  const makeContext = () =>
    createTestHookContext({
      agentContext,
      messageBlocks: {
        system: [],
        history: [],
        incremental: [{ role: "user", content: "Continue" }],
      },
    });
  const ctx = makeContext();
  const bucket = agentContext.bindings.extensions.harness;
  const { state } = bucket;
  const schedule = () =>
    setPendingPlanUpdate(state, { active: true, stage, targetMainStepIndexes: [1] });
  const invocations = [];
  const meta = {
    harness: {
      runtimeParams,
      planningGuidanceMode: mode,
      resolveModelMessages: createTestResolveModelMessages(),
      capabilityModelInvoker: async (payload) => {
        invocations.push(payload);
        return createTestModelResponse("");
      },
    },
  };
  schedule();
  if (mode === "inject") {
    assert.equal(maybeInjectPlanUpdatePrompt(ctx, runtimeParams), true);
    assert.equal(state.counters[counter], limit);
    if (stage === "revision") assertRevisionPrompt(getTestContextMessages(ctx));
    ctx.modelResponse = { text: "" };
    await maybeCapturePlanUpdateByInject(ctx, runtimeParams);
    schedule();
    assert.equal(maybeInjectPlanUpdatePrompt(makeContext(), runtimeParams), false);
  } else {
    await runPendingPlanUpdateBySeparateModel(ctx, meta);
    assert.equal(state.counters[counter], limit);
    assert.deepEqual(
      invocations.map(({ purpose }) => purpose),
      [`planning_${stage}`],
    );
    if (stage === "revision") assertRevisionPrompt(invocations[0].messages);
    schedule();
    assert.equal(await runPendingPlanUpdateBySeparateModel(makeContext(), meta), false);
    assert.equal(invocations.length, 1);
  }
  assert.equal(bucket.globalRevisionCount, 0);
  assert.equal(state.counters[counter], limit);
  const blocked = bucket.logs.planning.filter(
    ({ event }) => event === `planning_${stage}_skipped_by_max_attempts`,
  );
  assert.deepEqual(
    blocked.map(({ detail: { stage, current, limit } }) => ({ stage, current, limit })),
    [{ stage, current: limit, limit }],
  );
}

export async function verifyHarnessPlanUpdateLimits(runtimeParams, limits) {
  for (const mode of ["inject", "separate_model"]) {
    for (const [stage, limit] of Object.entries(limits)) {
      await verifyStage(mode, stage, limit, runtimeParams);
    }
  }
}
