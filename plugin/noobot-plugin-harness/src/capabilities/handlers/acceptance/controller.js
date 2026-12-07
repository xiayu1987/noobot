/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { HOOK_POINT } from "@noobot/hook-protocol";
import {
  ACCEPTANCE_MODE,
  BLOCKED_AGENT_TOOL_NAMES,
  CAPABILITY_DOMAIN,
  LLM_SUMMARY_OVERFLOW_POLICY,
  TASK_ACCEPTANCE_TOOL_NAME,
  disableBlockedCalls,
  disableBlockedToolsInRegistry,
  ensureHarnessBucket,
  translateI18nText,
} from "./deps.js";
import { WORKFLOW_PARAMS } from "../../../core/workflow-params.js";
import {
  ensurePhaseAcceptanceBeforeFinalAcceptance,
  maybeCaptureAcceptanceSemanticValidationByInject,
  maybeInjectAcceptanceSemanticValidationPrompt,
  maybeCapturePhaseAcceptanceByInject,
  maybeInjectPhaseAcceptancePrompt,
  runPhaseAcceptanceBySeparateModel,
} from "./validation-runner.js";
import { appendMessage } from "../../../core/message-store.js";
import {
  maybeAttachChecklistArtifactsAtFinalOutput,
  maybeForceAcceptanceAtFinalOutput,
  maybeRefreshAcceptanceReportBeforeFinalOutput,
} from "./output-finalizer.js";
import { synchronizeTaskAcceptanceTool } from "./tool-injector.js";
import { resolvePlanningGuidanceMode, shouldUseSeparateModel } from "../shared/model/utils.js";
import { runWorkflowLifecycle } from "../shared/workflow/pattern.js";
import { HARNESS_PLANNING_GUIDANCE_MODE } from "../../../core/constants.js";
import {
  ACCEPTANCE_PHASE_BLOCKER_KEYS,
  hasAcceptancePhaseBlockers,
} from "../shared/workflow/policy.js";
import { resolvePendingPlanUpdateForWorkflow } from "../shared/workflow/scheduler.js";
import { enforceWorkflowInvariants } from "../shared/workflow/invariants.js";
import { buildHarnessInjectedMessage } from "../shared/message/injected-message-utils.js";
import { text } from "@noobot/shared/value";
import { assertHarnessState } from "../../../core/bucket-contract.js";

const ACCEPTANCE_DECISION = WORKFLOW_PARAMS.acceptance.decisions;
const ACCEPTANCE_REQUESTED_ACTION = ACCEPTANCE_DECISION.requestedAction;
const ACCEPTANCE_REASON_LABEL_KEY = Object.freeze({
  [ACCEPTANCE_DECISION.reason.overflowForceAcceptance]: "acceptanceReasonOverflowForceAcceptance",
  [ACCEPTANCE_DECISION.reason.phaseAcceptanceBlocked]: "acceptanceReasonPhaseAcceptanceBlocked",
  [ACCEPTANCE_DECISION.reason.phaseAcceptancePending]: "acceptanceReasonPhaseAcceptancePending",
  [ACCEPTANCE_DECISION.reason.acceptanceSemanticValidationPending]:
    "acceptanceReasonSemanticValidationPending",
  [ACCEPTANCE_DECISION.reason.toolGuard]: "acceptanceReasonToolGuard",
  [ACCEPTANCE_DECISION.reason.beforeTurnSetup]: "acceptanceReasonBeforeTurnSetup",
  [ACCEPTANCE_DECISION.reason.finalOutputOverflowFallback]:
    "acceptanceReasonFinalOutputOverflowFallback",
  [ACCEPTANCE_DECISION.reason.finalOutputAcceptanceFallback]:
    "acceptanceReasonFinalOutputAcceptanceFallback",
  [ACCEPTANCE_DECISION.reason.afterLlmCapture]: "acceptanceReasonAfterLlmCapture",
  [ACCEPTANCE_DECISION.reason.idle]: "acceptanceReasonIdle",
});
const ACCEPTANCE_BLOCKED_REASON_LABEL_KEY = Object.freeze({
  phase_acceptance_blocked_by_higher_priority_pending:
    "acceptanceBlockedPhaseAcceptanceHigherPriority",
  acceptance_semantic_validation_deferred_by_primary_choice:
    "acceptanceBlockedSemanticValidationDeferred",
});

function resolveAcceptanceLocale(state = {}) {
  return text(state?.locale) || "zh-CN";
}

function resolveAcceptanceReasonLabel(locale = "zh-CN", reason = "") {
  const key = ACCEPTANCE_REASON_LABEL_KEY[text(reason)];
  if (!key) return text(reason);
  return translateI18nText(locale, key) || text(reason);
}

function resolveAcceptanceBlockedReasonLabel(locale = "zh-CN", reason = "") {
  const key = ACCEPTANCE_BLOCKED_REASON_LABEL_KEY[text(reason)];
  if (!key) return text(reason);
  return translateI18nText(locale, key) || text(reason);
}

function idleAcceptanceChoice() {
  return {
    category: ACCEPTANCE_DECISION.category.workflow,
    chosenAction: ACCEPTANCE_DECISION.action.none,
    chosenReason: ACCEPTANCE_DECISION.reason.idle,
    candidateActions: [],
    blockedActions: [],
    blockedReasons: [],
  };
}

function singleAcceptanceChoice(category, action, reason) {
  return {
    ...idleAcceptanceChoice(),
    category,
    chosenAction: action,
    chosenReason: reason,
    candidateActions: [action],
  };
}

function resolveBeforeLlmAcceptanceChoice(pending, phaseBlocked) {
  const { action, reason } = ACCEPTANCE_DECISION;
  const choice = idleAcceptanceChoice();
  if (pending.phaseAcceptance === true) {
    choice.candidateActions.push(action.phaseAcceptance);
    if (phaseBlocked) {
      choice.blockedActions.push(action.phaseAcceptance);
      choice.blockedReasons.push("phase_acceptance_blocked_by_higher_priority_pending");
      choice.chosenReason = reason.phaseAcceptanceBlocked;
    } else {
      choice.chosenAction = action.phaseAcceptance;
      choice.chosenReason = reason.phaseAcceptancePending;
    }
  }
  if (pending.acceptanceSemanticValidation) {
    choice.candidateActions.push(action.acceptanceSemanticValidation);
    if (choice.chosenAction === action.none) {
      choice.chosenAction = action.acceptanceSemanticValidation;
      choice.chosenReason = reason.acceptanceSemanticValidationPending;
    } else {
      choice.blockedActions.push(action.acceptanceSemanticValidation);
      choice.blockedReasons.push("acceptance_semantic_validation_deferred_by_primary_choice");
    }
  }
  return choice;
}

function resolveAcceptanceChoice(point, pending, phaseBlocked, forceAcceptanceDueToOverflow) {
  const { category, action, reason } = ACCEPTANCE_DECISION;
  const { AGENT } = HOOK_POINT;
  switch (point) {
    case AGENT.BEFORE_LLM_CALL:
      return forceAcceptanceDueToOverflow
        ? singleAcceptanceChoice(
            category.workflow,
            action.forcedAcceptance,
            reason.overflowForceAcceptance,
          )
        : resolveBeforeLlmAcceptanceChoice(pending, phaseBlocked);
    case AGENT.BEFORE_TOOL_CALLS:
    case AGENT.BEFORE_TOOL_CALL:
      return forceAcceptanceDueToOverflow
        ? singleAcceptanceChoice(
            category.guard,
            action.forcedAcceptance,
            reason.overflowForceAcceptance,
          )
        : singleAcceptanceChoice(category.guard, action.acceptanceToolGuard, reason.toolGuard);
    case AGENT.BEFORE_TURN:
      return singleAcceptanceChoice(
        category.guard,
        action.acceptanceToolGuard,
        reason.beforeTurnSetup,
      );
    case AGENT.BEFORE_FINAL_OUTPUT:
      return singleAcceptanceChoice(
        category.guard,
        action.finalOutputAcceptanceGuard,
        forceAcceptanceDueToOverflow
          ? reason.finalOutputOverflowFallback
          : reason.finalOutputAcceptanceFallback,
      );
    case AGENT.AFTER_LLM_CALL:
      return singleAcceptanceChoice(
        category.workflow,
        action.acceptanceCapture,
        reason.afterLlmCapture,
      );
    default:
      return idleAcceptanceChoice();
  }
}

function resolveAcceptanceDecision({
  point = "",
  holder = null,
  forceAcceptanceDueToOverflow = false,
} = {}) {
  const state = assertHarnessState(holder.state);
  const { pending } = state;
  const phaseBlocked = hasAcceptancePhaseBlockers(state);
  const { category, chosenAction, chosenReason, candidateActions, blockedActions, blockedReasons } =
    resolveAcceptanceChoice(point, pending, phaseBlocked, forceAcceptanceDueToOverflow);
  const planUpdate = resolvePendingPlanUpdateForWorkflow(state);
  const locale = resolveAcceptanceLocale(state);
  return {
    category,
    chosenAction,
    chosenReason,
    chosenReasonLabel: resolveAcceptanceReasonLabel(locale, chosenReason),
    candidateActions,
    deferredActions: candidateActions.filter((item) => item !== chosenAction),
    blockedActions,
    blockedReasons,
    blockedReasonLabels: blockedReasons.map((reason) =>
      resolveAcceptanceBlockedReasonLabel(locale, reason),
    ),
    pending: {
      summary: {
        active: pending.summary === true,
        reason:
          pending.summary === true
            ? state?.flags?.summaryByCharsPrompted === true
              ? "summary_overflow"
              : "summary_turns"
            : "",
      },
      guidance: {
        active: Boolean(pending.guidance),
        payload: pending.guidance || null,
      },
      planUpdate: {
        active: planUpdate.active,
        stage: planUpdate.stage,
        context: { targetMainStepIndexes: planUpdate.targetMainStepIndexes },
      },
      phaseAcceptance: {
        active: pending.phaseAcceptance === true,
        blockedBy: phaseBlocked ? ACCEPTANCE_PHASE_BLOCKER_KEYS : [],
      },
      acceptanceSemanticValidation: {
        active: Boolean(pending.acceptanceSemanticValidation),
      },
      flags: {
        planningCaptured: state?.flags?.planningCaptured === true,
        summaryByCharsPrompted: state?.flags?.summaryByCharsPrompted === true,
        overflowForceAcceptancePending: state?.flags?.overflowForceAcceptancePending === true,
      },
    },
  };
}

function resolveAcceptanceRequestedAction({
  point = "",
  mode = "",
  chosenAction = ACCEPTANCE_DECISION.action.none,
  chosenReason = ACCEPTANCE_DECISION.reason.idle,
  forceAcceptanceDueToOverflow = false,
} = {}) {
  const hook = text(point);
  if (hook === HOOK_POINT.AGENT.BEFORE_TURN) {
    return ACCEPTANCE_REQUESTED_ACTION.acceptanceToolGuardBeforeTurn;
  }
  if (hook === HOOK_POINT.AGENT.BEFORE_TOOL_CALLS) {
    return forceAcceptanceDueToOverflow
      ? ACCEPTANCE_REQUESTED_ACTION.forcedAcceptanceBeforeToolCallsRewrite
      : ACCEPTANCE_REQUESTED_ACTION.acceptanceToolGuardBeforeToolCalls;
  }
  if (hook === HOOK_POINT.AGENT.BEFORE_TOOL_CALL) {
    return forceAcceptanceDueToOverflow
      ? ACCEPTANCE_REQUESTED_ACTION.forcedAcceptanceBeforeToolCallRewrite
      : ACCEPTANCE_REQUESTED_ACTION.acceptanceToolGuardBeforeToolCall;
  }
  if (hook === HOOK_POINT.AGENT.BEFORE_LLM_CALL) {
    if (forceAcceptanceDueToOverflow) {
      return ACCEPTANCE_REQUESTED_ACTION.forcedAcceptanceBeforeLlmInject;
    }
    if (chosenAction === ACCEPTANCE_DECISION.action.phaseAcceptance) {
      return mode === HARNESS_PLANNING_GUIDANCE_MODE.SEPARATE_MODEL
        ? ACCEPTANCE_REQUESTED_ACTION.phaseAcceptanceSeparateModel
        : ACCEPTANCE_REQUESTED_ACTION.phaseAcceptanceInject;
    }
    if (chosenAction === ACCEPTANCE_DECISION.action.acceptanceSemanticValidation) {
      return ACCEPTANCE_REQUESTED_ACTION.acceptanceSemanticValidationInject;
    }
    return ACCEPTANCE_REQUESTED_ACTION.none;
  }
  if (hook === HOOK_POINT.AGENT.BEFORE_FINAL_OUTPUT) {
    return chosenReason === ACCEPTANCE_DECISION.reason.finalOutputOverflowFallback
      ? ACCEPTANCE_REQUESTED_ACTION.finalOutputOverflowGuard
      : ACCEPTANCE_REQUESTED_ACTION.finalOutputAcceptanceGuard;
  }
  if (hook === HOOK_POINT.AGENT.AFTER_LLM_CALL) {
    return ACCEPTANCE_REQUESTED_ACTION.acceptanceCaptureInject;
  }
  return ACCEPTANCE_REQUESTED_ACTION.none;
}

function applyAcceptanceToolGuardStage({ point, ctx, meta, holder, decision }) {
  let changed = false;
  let executedPrimary = false;
  let executedFollowup = false;
  if (
    point === HOOK_POINT.AGENT.BEFORE_TURN &&
    decision.chosenAction === ACCEPTANCE_DECISION.action.acceptanceToolGuard
  ) {
    if (holder?.state?.flags) {
      holder.state.flags.phaseAcceptanceTriggeredThisTurn = false;
    }
    const registryChanged = disableBlockedToolsInRegistry(ctx);
    const toolChanged = synchronizeTaskAcceptanceTool(ctx, meta);
    const stageChanged = [registryChanged, toolChanged].includes(true);
    changed = stageChanged;
    executedPrimary = stageChanged;
  }
  if (
    point === HOOK_POINT.AGENT.BEFORE_TOOL_CALLS &&
    decision.chosenAction === ACCEPTANCE_DECISION.action.forcedAcceptance
  ) {
    if (Array.isArray(ctx?.calls) && ctx.calls.length) {
      const firstCall = ctx.calls[0] || {};
      firstCall.name = TASK_ACCEPTANCE_TOOL_NAME;
      firstCall.args = { mode: ACCEPTANCE_MODE.FORCED };
      ctx.calls.length = 1;
      ctx.calls[0] = firstCall;
      changed = true;
      executedPrimary = true;
    }
    const toolChanged = synchronizeTaskAcceptanceTool(ctx, meta);
    changed = toolChanged || changed;
    executedFollowup = toolChanged === true;
  } else if (
    point === HOOK_POINT.AGENT.BEFORE_TOOL_CALLS &&
    decision.chosenAction === ACCEPTANCE_DECISION.action.acceptanceToolGuard
  ) {
    const callsChanged = disableBlockedCalls(ctx?.calls || []);
    const toolChanged = synchronizeTaskAcceptanceTool(ctx, meta);
    changed = callsChanged || toolChanged;
    executedPrimary = callsChanged === true || toolChanged === true;
  }
  return { changed, executedPrimary, executedFollowup };
}

function applyAcceptanceToolCallStage({ ctx, decision }) {
  const { chosenAction } = decision;
  const forced = chosenAction === ACCEPTANCE_DECISION.action.forcedAcceptance;
  const blocked =
    chosenAction === ACCEPTANCE_DECISION.action.acceptanceToolGuard &&
    BLOCKED_AGENT_TOOL_NAMES.has(text(ctx?.call?.name));
  const changed = forced || blocked;
  if (changed) {
    ctx.call.name = TASK_ACCEPTANCE_TOOL_NAME;
    ctx.call.args = { mode: forced ? ACCEPTANCE_MODE.FORCED : ACCEPTANCE_MODE.ACTIVE };
  }
  return { changed, executedPrimary: changed, executedFollowup: false };
}

async function applyAcceptanceBeforeLlmStage({ ctx, meta, decision }) {
  let changed = false;
  switch (decision.chosenAction) {
    case ACCEPTANCE_DECISION.action.forcedAcceptance: {
      const overflowPrompt =
        WORKFLOW_PARAMS.acceptance.guards.overflowForcedAcceptanceSystemPrompt.replaceAll(
          "{tool}",
          TASK_ACCEPTANCE_TOOL_NAME,
        );
      appendMessage(
        ctx,
        buildHarnessInjectedMessage(overflowPrompt, {
          role: "user",
          injectedMessageType: "acceptance_overflow_forced_prompt",
        }),
        { block: "incremental" },
      );
      changed = true;
      break;
    }
    case ACCEPTANCE_DECISION.action.phaseAcceptance:
      changed = shouldUseSeparateModel(meta)
        ? (await runPhaseAcceptanceBySeparateModel(ctx, meta)) === true
        : maybeInjectPhaseAcceptancePrompt(ctx, meta.harness?.runtimeParams) === true;
      break;
    case ACCEPTANCE_DECISION.action.acceptanceSemanticValidation:
      changed =
        maybeInjectAcceptanceSemanticValidationPrompt(ctx, meta.harness?.runtimeParams) === true;
      break;
  }
  return { changed, executedPrimary: changed, executedFollowup: false };
}

async function applyAcceptanceFinalOutputStage({ ctx, meta, holder, decision }) {
  if (decision.chosenAction !== ACCEPTANCE_DECISION.action.finalOutputAcceptanceGuard) {
    return { changed: false, executedPrimary: false, executedFollowup: false };
  }
  const phaseChanged = (await ensurePhaseAcceptanceBeforeFinalAcceptance(ctx, meta)) === true;
  const reportChanged =
    (await maybeRefreshAcceptanceReportBeforeFinalOutput(ctx, meta, {
      phaseAcceptanceChanged: phaseChanged,
    })) === true;
  const acceptanceChanged = (await maybeForceAcceptanceAtFinalOutput(ctx, meta)) === true;
  const artifactsChanged =
    (await maybeAttachChecklistArtifactsAtFinalOutput(ctx, meta.harness?.runtimeParams)) === true;
  const overflowPending = holder.state.flags.overflowForceAcceptancePending === true;
  if (overflowPending) holder.state.flags.overflowForceAcceptancePending = false;
  const executedPrimary = phaseChanged || reportChanged || acceptanceChanged;
  return {
    changed: executedPrimary || artifactsChanged || overflowPending,
    executedPrimary,
    executedFollowup: artifactsChanged,
  };
}

async function applyAcceptanceCaptureStage({ ctx, decision }) {
  if (decision.chosenAction !== ACCEPTANCE_DECISION.action.acceptanceCapture) {
    return { changed: false, executedPrimary: false, executedFollowup: false };
  }
  const phaseChanged = (await maybeCapturePhaseAcceptanceByInject(ctx)) === true;
  const semanticChanged = (await maybeCaptureAcceptanceSemanticValidationByInject(ctx)) === true;
  return {
    changed: phaseChanged || semanticChanged,
    executedPrimary: phaseChanged,
    executedFollowup: semanticChanged,
  };
}

function executeAcceptanceStage(stage) {
  switch (stage.point) {
    case HOOK_POINT.AGENT.BEFORE_TURN:
    case HOOK_POINT.AGENT.BEFORE_TOOL_CALLS:
      return applyAcceptanceToolGuardStage(stage);
    case HOOK_POINT.AGENT.BEFORE_TOOL_CALL:
      return applyAcceptanceToolCallStage(stage);
    case HOOK_POINT.AGENT.BEFORE_LLM_CALL:
      return applyAcceptanceBeforeLlmStage(stage);
    case HOOK_POINT.AGENT.BEFORE_FINAL_OUTPUT:
      return applyAcceptanceFinalOutputStage(stage);
    case HOOK_POINT.AGENT.AFTER_LLM_CALL:
      return applyAcceptanceCaptureStage(stage);
    default:
      return { changed: false, executedPrimary: false, executedFollowup: false };
  }
}

async function handleAcceptanceLifecycle(point = "", ctx = {}, meta = {}) {
  const invariantChanged =
    enforceWorkflowInvariants(ctx, { domain: CAPABILITY_DOMAIN.ACCEPTANCE }) === true;
  const holder = ensureHarnessBucket(ctx);
  const mode = resolvePlanningGuidanceMode(meta);
  const blockedByMainFlowFinalNoTools =
    ctx.agentContext.bindings.mainFlowControl.isFinalNoToolsTurnEngaged();
  const forceAcceptanceDueToOverflow =
    blockedByMainFlowFinalNoTools !== true &&
    LLM_SUMMARY_OVERFLOW_POLICY.FORCE_ACCEPTANCE_WHEN_STILL_OVERFLOW === true &&
    holder?.state?.flags?.overflowForceAcceptancePending === true;
  const decision = resolveAcceptanceDecision({
    point,
    holder,
    forceAcceptanceDueToOverflow,
  });
  const requestedAction = resolveAcceptanceRequestedAction({
    point,
    mode,
    chosenAction: decision.chosenAction,
    chosenReason: decision.chosenReason,
    forceAcceptanceDueToOverflow,
  });
  const lifecycle = await runWorkflowLifecycle(ctx, {
    domain: CAPABILITY_DOMAIN.ACCEPTANCE,
    point,
    mode,
    resolveDecision: () => decision,
    execute: async () => {
      const stage = await executeAcceptanceStage({ point, ctx, meta, holder, decision });
      return {
        requestedAction,
        executedPrimary: stage.executedPrimary,
        executedFollowup: stage.executedFollowup,
        changed: stage.changed || invariantChanged,
      };
    },
  });
  return lifecycle.execution.changed;
}

export function createAcceptanceHandler({ shouldProcessPrimaryToolHooks }) {
  return async ({ capability, point = "", ctx = {}, meta = {} } = {}) => {
    if (
      [
        HOOK_POINT.AGENT.BEFORE_TOOL_CALLS,
        HOOK_POINT.AGENT.BEFORE_TOOL_CALL,
        HOOK_POINT.AGENT.AFTER_TOOL_CALL,
        HOOK_POINT.AGENT.TOOL_CALL_ERROR,
      ].includes(text(point)) &&
      !shouldProcessPrimaryToolHooks(ctx)
    ) {
      return { capability, point, status: "active", changed: false };
    }
    const changed = await handleAcceptanceLifecycle(point, ctx, meta);
    return { capability, point, status: "active", changed };
  };
}

export { synchronizeTaskAcceptanceTool };
