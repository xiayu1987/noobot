/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { HOOK_POINT } from "@noobot/hook-protocol";
import { text } from "@noobot/shared/value";
import { readHarnessBucket } from "../capabilities/handlers/shared/bucket-utils.js";
import { HARNESS_RUN_STATUS } from "../core/constants.js";

export const HARNESS_FSM_STATES = Object.freeze({
  IDLE: "idle",
  PLANNING: "planning",
  PLANNED: "planned",
  HUMAN_APPROVAL: "human_approval",
  EXECUTING: "executing",
  VERIFYING: "verifying",
  DONE: "done",
  FAILED: "failed",
});

const HARNESS_FSM_STATE_SET = new Set(Object.values(HARNESS_FSM_STATES));

const HARNESS_FSM_ALLOWED_TRANSITIONS = Object.freeze({
  [HARNESS_FSM_STATES.IDLE]: new Set([HARNESS_FSM_STATES.PLANNING]),
  [HARNESS_FSM_STATES.PLANNING]: new Set([
    HARNESS_FSM_STATES.PLANNED,
    HARNESS_FSM_STATES.VERIFYING,
  ]),
  [HARNESS_FSM_STATES.PLANNED]: new Set([
    HARNESS_FSM_STATES.EXECUTING,
    HARNESS_FSM_STATES.HUMAN_APPROVAL,
    HARNESS_FSM_STATES.VERIFYING,
  ]),
  [HARNESS_FSM_STATES.HUMAN_APPROVAL]: new Set([HARNESS_FSM_STATES.EXECUTING]),
  [HARNESS_FSM_STATES.EXECUTING]: new Set([HARNESS_FSM_STATES.VERIFYING]),
});

const RUN_COMPLETIONS = new Map([
  [HOOK_POINT.AGENT.AFTER_TURN, HARNESS_RUN_STATUS.SUCCESS],
  [HOOK_POINT.AGENT.ON_ABORT, HARNESS_RUN_STATUS.ABORT],
  [HOOK_POINT.AGENT.ON_ERROR, HARNESS_RUN_STATUS.ERROR],
  [HOOK_POINT.AGENT.CONTEXT_BUILD_ERROR, HARNESS_RUN_STATUS.ERROR],
]);

export function resolveRunCompletion(point) {
  return RUN_COMPLETIONS.get(point);
}

function isTerminalFsmState(state) {
  return state === HARNESS_FSM_STATES.DONE || state === HARNESS_FSM_STATES.FAILED;
}

export const HARNESS_FSM_EFFECTS = Object.freeze({
  AUDIT_RESUME: "audit_resume",
  AUDIT_TRANSITION: "audit_transition",
  AUDIT_REJECTED: "audit_rejected",
});

export function normalizeFsmState(state = "") {
  const value = text(state).toLowerCase();
  return HARNESS_FSM_STATE_SET.has(value) ? value : HARNESS_FSM_STATES.IDLE;
}

function isAllowedFsmTransition(from, to) {
  if (from === to) return true;
  if (isTerminalFsmState(from)) return false;
  if (isTerminalFsmState(to)) return true;
  return HARNESS_FSM_ALLOWED_TRANSITIONS[from]?.has(to) === true;
}

function hasPlanText(ctx = {}) {
  return Boolean(text(readHarnessBucket(ctx)?.planText));
}

function hasToolCalls(ctx) {
  return ctx.calls.length > 0;
}

const FSM_TARGET_RULES = Object.freeze([
  {
    points: new Set([HOOK_POINT.AGENT.BEFORE_FINAL_OUTPUT]),
    resolve: () => HARNESS_FSM_STATES.VERIFYING,
  },
  {
    points: new Set([
      HOOK_POINT.AGENT.BEFORE_TOOL_CALLS,
      HOOK_POINT.AGENT.AFTER_TOOL_CALLS,
      HOOK_POINT.AGENT.BEFORE_TOOL_CALL,
    ]),
    resolve: () => HARNESS_FSM_STATES.EXECUTING,
  },
  {
    points: new Set([HOOK_POINT.AGENT.BEFORE_STATE_COMMIT, HOOK_POINT.AGENT.AFTER_STATE_COMMIT]),
    resolve: ({ ctx = {} }) => {
      const commitHint = String(ctx?.commitType || "").toLowerCase();
      return commitHint.includes("approval") ? HARNESS_FSM_STATES.HUMAN_APPROVAL : null;
    },
  },
  {
    points: new Set([HOOK_POINT.AGENT.AFTER_LLM_CALL]),
    resolve: ({ ctx = {}, currentState = HARNESS_FSM_STATES.IDLE }) => {
      if (
        currentState !== HARNESS_FSM_STATES.IDLE &&
        currentState !== HARNESS_FSM_STATES.PLANNING
      ) {
        return null;
      }
      return hasPlanText(ctx) || hasToolCalls(ctx)
        ? HARNESS_FSM_STATES.PLANNED
        : HARNESS_FSM_STATES.PLANNING;
    },
  },
  {
    points: new Set([
      HOOK_POINT.AGENT.BEFORE_CONTEXT_BUILD,
      HOOK_POINT.AGENT.AFTER_CONTEXT_BUILD,
      HOOK_POINT.AGENT.BEFORE_TURN,
      HOOK_POINT.AGENT.BEFORE_LLM_CALL,
    ]),
    resolve: ({ currentState = HARNESS_FSM_STATES.IDLE }) =>
      currentState === HARNESS_FSM_STATES.IDLE ? HARNESS_FSM_STATES.PLANNING : null,
  },
]);

export function resolveFsmTargetByHook(point, ctx = {}, currentState = HARNESS_FSM_STATES.IDLE) {
  const completion = resolveRunCompletion(point);
  if (completion) {
    return completion === HARNESS_RUN_STATUS.SUCCESS
      ? HARNESS_FSM_STATES.DONE
      : HARNESS_FSM_STATES.FAILED;
  }
  for (const rule of FSM_TARGET_RULES) {
    if (!rule.points.has(point)) continue;
    return rule.resolve({ point, ctx, currentState }) ?? null;
  }
  return null;
}

export function buildFsmTransitionPlan(point, ctx = {}, currentState, resumed = false) {
  const actions = [];
  if (resumed) {
    actions.push({
      type: HARNESS_FSM_EFFECTS.AUDIT_RESUME,
      payload: {
        point,
        accepted: true,
        from: currentState,
        to: currentState,
        reason: "resume_from_checkpoint",
      },
    });
  }

  const target = resolveFsmTargetByHook(point, ctx, currentState);
  if (!target) {
    return {
      state: currentState,
      changed: false,
      rejected: false,
      resumed,
      attempted: null,
      actions,
    };
  }

  if (!isAllowedFsmTransition(currentState, target)) {
    actions.push({
      type: HARNESS_FSM_EFFECTS.AUDIT_REJECTED,
      payload: {
        point,
        accepted: false,
        from: currentState,
        to: target,
        reason: "illegal_transition",
      },
    });
    return {
      state: currentState,
      changed: false,
      rejected: true,
      resumed,
      attempted: target,
      actions,
    };
  }

  if (currentState !== target) {
    actions.push({
      type: HARNESS_FSM_EFFECTS.AUDIT_TRANSITION,
      payload: {
        point,
        accepted: true,
        from: currentState,
        to: target,
        reason: "accepted",
      },
    });
  }

  return {
    state: target,
    changed: currentState !== target,
    rejected: false,
    resumed,
    attempted: null,
    actions,
  };
}
