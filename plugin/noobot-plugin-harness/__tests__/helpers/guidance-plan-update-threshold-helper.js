/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  createGuidanceHandler,
  createPlanningHandler,
} from "../helpers/context-aware-handler-fixtures.js";
import { runPlanUpdateAfterSummary } from "../../src/capabilities/handlers/guidance/model-runner.js";
import { WORKFLOW_PARAMS } from "../../src/core/workflow-params.js";
import { harnessRuntimeParams } from "./runtime-params-fixture.js";
export { WORKFLOW_PARAMS };

export const LLM_SUMMARY_MESSAGE_CHARS_THRESHOLD = harnessRuntimeParams.summaryMessageChars;
export const { planUpdateRevisionMaxAttempts, planUpdateRefinementMaxAttempts } =
  harnessRuntimeParams;
export const FULL_SUMMARY_TRIGGER_TURNS_THRESHOLD = harnessRuntimeParams.fullSummaryTurns;
export const FULL_ANALYSIS_TRIGGER_TURNS_THRESHOLD = harnessRuntimeParams.analysisTurns;
export const FULL_PLAN_UPDATE_TRIGGER_TURNS_THRESHOLD =
  harnessRuntimeParams.fullPlanUpdateTriggerTurns;
export const FULL_PHASE_ACCEPTANCE_TRIGGER_TURNS_THRESHOLD =
  harnessRuntimeParams.fullPhaseAcceptanceTriggerTurns;
export const PROGRAMMING_SUMMARY_TRIGGER_TURNS_THRESHOLD =
  harnessRuntimeParams.programmingSummaryTurns;
export const PROGRAMMING_ANALYSIS_TRIGGER_TURNS_THRESHOLD = harnessRuntimeParams.analysisTurns;
export const PROGRAMMING_PLAN_UPDATE_TRIGGER_TURNS_THRESHOLD =
  harnessRuntimeParams.programmingPlanUpdateTriggerTurns;
export const PROGRAMMING_PHASE_ACCEPTANCE_TRIGGER_TURNS_THRESHOLD =
  harnessRuntimeParams.programmingPhaseAcceptanceTriggerTurns;
export const TEXT_SUMMARY_TRIGGER_TURNS_THRESHOLD = harnessRuntimeParams.textSummaryTurns;
export const TEXT_ANALYSIS_TRIGGER_TURNS_THRESHOLD = harnessRuntimeParams.analysisTurns;
export const TEXT_PLAN_UPDATE_TRIGGER_TURNS_THRESHOLD =
  harnessRuntimeParams.textPlanUpdateTriggerTurns;
export const TEXT_PHASE_ACCEPTANCE_TRIGGER_TURNS_THRESHOLD =
  harnessRuntimeParams.textPhaseAcceptanceTriggerTurns;

export function createAgentContext({ planText = "1. 主任务\n", pending = {}, counters = {} } = {}) {
  return {
    bindings: {
      extensions: {
        harness: {
          planText,
          state: {
            flags: { planningCaptured: true, acceptanceRequested: false },
            counters: {
              llmTurns: 0,
              consecutiveToolFailures: 0,
              totalToolFailures: 0,
              ...counters,
            },
            signals: { successfulToolCount: 1 },
            pending: {
              summary: false,
              guidance: null,
              planRevision: false,
              planRevisionContext: null,
              planRefinement: false,
              planRefinementContext: null,
              ...pending,
            },
          },
          logs: { planning: [], guidance: [], acceptance: [], review: [] },
        },
      },
    },
  };
}

export function createPlanningAgentContext({ counters = {}, scenario = "full" } = {}) {
  return {
    bindings: {
      runtime: {
        runConfig: { scenario },
      },
      tools: [{ name: "read_file", invoke: async () => ({ ok: true }) }],
      extensions: {
        harness: {
          logs: { planning: [], guidance: [], acceptance: [], review: [] },
          state: {
            counters: { llmTurns: 0, ...counters },
            pending: {
              summary: false,
              guidance: null,
              planRevision: false,
              planRevisionContext: null,
              planRefinement: false,
              planRefinementContext: null,
            },
          },
        },
      },
    },
  };
}

export { createGuidanceHandler, createPlanningHandler, runPlanUpdateAfterSummary };
