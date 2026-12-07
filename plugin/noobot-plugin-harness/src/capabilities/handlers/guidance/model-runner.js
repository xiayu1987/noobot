/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { defineCapabilityActivity } from "@noobot/plugin-protocol";
import {
  capturePhaseSummarySnapshot,
  assertPhaseSummaryTargetsUnchanged,
} from "@noobot/context-protocol/policy/summary";
import { resolveModelMessageBlocks } from "../../../core/message-store.js";
import { isExecutionAbortError } from "@noobot/session-protocol/execution-abort";
import { WORKFLOW_PARAMS } from "../../../core/workflow-params.js";
import { randomUUID } from "node:crypto";
import {
  CAPABILITY_DOMAIN,
  LOCALE,
  PROMPT_ENVELOPE,
  appendCapabilityLog,
  appendCapabilityModelTraceLog,
  buildCapabilityModelMessages,
  buildCapabilityProtocolModelMessages,
  ensureHarnessBucket,
  normalizeTransferPayload,
  relaySeparateModelOutputAsUserMessage,
  saveCapabilityOutputAsTransferArtifacts,
  invokeCapabilityModel,
  readCapabilityModelInvoker,
  shouldUseSeparateModel,
  resolveCapabilityModelMessages,
  resolveCapabilityModelName,
  resolveCapabilityToolAllowlist,
  shouldSkipAnalysisForTrailingToolCallContent,
} from "./deps.js";
import { runPlanningRefinementBySeparateModel } from "../planning/refinement-runner.js";
import {
  applyRevisedPlanFromText,
  buildNextPhaseRelayContent,
  buildPlanningRevisionPrompt,
  resolveRefinementTargetMainStepIndexesAfterRevision,
} from "../planning/revision-engine.js";
import { canAttemptPlanUpdate, setPendingPlanUpdate } from "../planning/plan-update-engine.js";
import { schedulePlanUpdateByInject } from "./revision-injector.js";
import { buildGuidancePromptContent } from "./prompt-injector.js";
import { resolvePendingPlanUpdate } from "../planning/plan-update-scheduler.js";
import {
  captureGuidanceSummaryCheckpoint,
  markGuidanceSummarizedMessages,
  reconcilePendingSummary,
} from "./signal-tracker.js";
import {
  recordSummaryTransferEnvelopes,
  resolvePreviousSummaryContextText,
  shouldSaveSummaryToAttachment,
} from "./summary-manager.js";
import { setPendingStateWithMeta } from "../../pending-cleanup.js";
import { deferCapabilityLogs } from "../shared/attachment-log-utils.js";
import {
  buildGuidanceSummaryPromptText,
  buildGuidanceAnalysisPromptText,
  getGuidanceAnalysisMarker,
  buildPreviousSummaryContextMessages,
  resolveScenarioPolicyFlagsFromContext,
  buildPostPlanUserFollowupPrompt,
  buildWorkflowResponsibilityConstraintUserPrompt,
  buildScenarioPolicyPromptText,
} from "../shared/workflow/prompts.js";
import { buildPlanChecklistContextMessages } from "../shared/plan/checklist-context.js";
import {
  formatOperationDirectoryForRelay,
  resolveOperationDirectoryContext,
} from "../shared/operation-directory.js";
import { applyDynamicPolicyPromptFromText } from "../shared/workflow/dynamic-policy-prompt.js";
import { text } from "@noobot/shared/value";
import { isHarnessAgentTurnEnded } from "../shared/runtime/lifecycle-utils.js";

const GUIDANCE_EVENTS = WORKFLOW_PARAMS.logging.events.guidance;
const GUIDANCE_DECISION = WORKFLOW_PARAMS.guidance.decisions;

export async function runPendingPlanUpdateBySeparateModel(ctx = {}, meta = {}) {
  const holder = ensureHarnessBucket(ctx);
  if (!holder) return false;
  const { state } = holder;
  const pendingData = resolvePendingPlanUpdate(state);
  if (!pendingData.active) return false;

  if (pendingData.stage === GUIDANCE_DECISION.stage.revision) {
    setPendingStateWithMeta(state, "planRevision", false);
  } else {
    setPendingStateWithMeta(state, "planRefinement", false);
  }
  setPendingPlanUpdate(state, { active: false, stage: pendingData.stage });

  if (pendingData.stage === GUIDANCE_DECISION.stage.refinement) {
    if (
      !canAttemptPlanUpdate(ctx, state, {
        increment: true,
        stage: "refinement",
        runtimeParams: meta.harness.runtimeParams,
      })
    ) {
      return false;
    }
    const refinementResult = await runPlanningRefinementBySeparateModel(ctx, meta, {
      source: "planning_refinement",
      targetMainStepIndexes: pendingData.targetMainStepIndexes,
    });
    return refinementResult.applied === true;
  }
  return runPlanUpdateAfterSummary(ctx, meta);
}

function buildPlanRevisionModelMessages({ ctx, locale, bucket, modelMessages, runtimeParams }) {
  const { scenario, dynamicPolicyPrompt } = resolveScenarioPolicyFlagsFromContext(
    ctx,
    runtimeParams,
  );
  const revisionContextMessages = buildPlanChecklistContextMessages({
    locale,
    planText: bucket?.planText,
    bucket,
  })
    .map((item = {}) => text(item?.content))
    .filter(Boolean);
  return buildCapabilityProtocolModelMessages({
    agentMessages: modelMessages,
    contextMessages: revisionContextMessages,
    protocolPrompt: buildPlanningRevisionPrompt(locale, bucket),
    workflowPolicyPrompt: buildScenarioPolicyPromptText(locale, {
      scenario,
      dynamicPolicyPrompt,
    }),
    responsibilityPrompt: buildWorkflowResponsibilityConstraintUserPrompt(locale, "revision", {
      scenario,
      dynamicPolicyPrompt,
      includeWorkflowPolicy: false,
    }),
  });
}

export async function runPlanUpdateAfterSummary(ctx = {}, meta = {}, { baseMessages = null } = {}) {
  const holder = ensureHarnessBucket(ctx);
  if (!holder) return false;
  const { bucket, state } = holder;
  if (!shouldUseSeparateModel(meta)) {
    return schedulePlanUpdateByInject(ctx, meta.harness.runtimeParams, "revision");
  }
  const invoker = readCapabilityModelInvoker(meta);
  const pendingPlanUpdate = resolvePendingPlanUpdate(state);
  if (pendingPlanUpdate?.active) {
    return false;
  }
  const locale = state?.locale || LOCALE.ZH_CN;
  const fallbackMessages = resolveCapabilityModelMessages(meta, {
    ctx,
    purpose: "summary",
  });
  const modelMessages = [...(Array.isArray(baseMessages) ? baseMessages : fallbackMessages)];
  let changed = false;

  if (
    !canAttemptPlanUpdate(ctx, state, {
      increment: true,
      stage: "revision",
      runtimeParams: meta.harness.runtimeParams,
    })
  ) {
    return changed;
  }
  const revisionMessagesFinal = buildPlanRevisionModelMessages({
    ctx,
    locale,
    bucket,
    modelMessages,
    runtimeParams: meta.harness.runtimeParams,
  });
  let revisionResponse = null;
  try {
    revisionResponse = await invokeCapabilityModel({
      runtimeParams: meta.harness?.runtimeParams,
      invoker,
      invokePayload: {
        purpose: "planning_revision",
        promptVersion: PROMPT_ENVELOPE.VERSION,
        envelopeType: PROMPT_ENVELOPE.TYPE,
        domain: CAPABILITY_DOMAIN.PLANNING,
        model: resolveCapabilityModelName(meta, {
          purpose: "planning_revision",
          domain: CAPABILITY_DOMAIN.PLANNING,
        }),
        locale,
        prompt: "",
        messages: revisionMessagesFinal,
        ctx,
        toolAllowlist: resolveCapabilityToolAllowlist(meta, "planning_revision"),
      },
      purpose: "planning_revision",
      domain: CAPABILITY_DOMAIN.PLANNING,
      appendModelTrace: async (retryResponse = null) => {
        await appendCapabilityModelTraceLog(ctx, {
          domain: CAPABILITY_DOMAIN.PLANNING,
          purpose: "planning_revision",
          response: retryResponse,
        });
      },
      ctx,
    });
  } catch (error) {
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.PLANNING,
      event: GUIDANCE_EVENTS.revisionModelFailed,
      detail: { error: String(error?.message || error || "") },
    });
    return changed;
  }
  if (revisionResponse === null) return changed;
  const revisionText = text(revisionResponse.output.text);
  applyDynamicPolicyPromptFromText(bucket, revisionText, {
    source: "planning_revision",
    stage: "revision",
  });
  const revisionAttachments = await saveCapabilityOutputAsTransferArtifacts(ctx, {
    purpose: "planning_revision",
    content: revisionText,
    generationSource: "harness_planning_revision",
    domain: CAPABILITY_DOMAIN.PLANNING,
  });
  relaySeparateModelOutputAsUserMessage(ctx, {
    runtimeParams: meta.harness.runtimeParams,
    locale,
    purpose: "planning_revision",
    content: revisionText,
    toolNameBindings: revisionResponse.toolNameBindings,
    dedupe: true,
    transferPayload: normalizeTransferPayload(revisionAttachments),
  });
  const revisionApplied = applyRevisedPlanFromText(ctx, revisionText, {
    source: "planning_revision",
    stage: "revision",
  });
  if (!revisionApplied) {
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.PLANNING,
      event: GUIDANCE_EVENTS.revisionNotApplied,
      detail: { hasResponseText: Boolean(revisionText) },
    });
    return changed;
  }
  relaySeparateModelOutputAsUserMessage(ctx, {
    runtimeParams: meta.harness.runtimeParams,
    toolNameBindings: revisionResponse.toolNameBindings,
    locale,
    purpose: "next_phase_plan",
    content: buildNextPhaseRelayContent(bucket, locale, "revision"),
    dedupe: true,
  });
  relaySeparateModelOutputAsUserMessage(ctx, {
    runtimeParams: meta.harness.runtimeParams,
    toolNameBindings: revisionResponse.toolNameBindings,
    locale,
    purpose: "next_phase_plan_followup",
    content: buildPostPlanUserFollowupPrompt(locale, "revision"),
    dedupe: true,
  });
  changed = true;
  const refinementTargetMainStepIndexes =
    resolveRefinementTargetMainStepIndexesAfterRevision(bucket);
  if (!refinementTargetMainStepIndexes.length) {
    return changed;
  }
  if (
    !canAttemptPlanUpdate(ctx, state, {
      increment: false,
      stage: "refinement",
      runtimeParams: meta.harness.runtimeParams,
    })
  ) {
    return changed;
  }
  setPendingPlanUpdate(state, {
    active: true,
    stage: "refinement",
    targetMainStepIndexes: refinementTargetMainStepIndexes,
  });
  return true;
}

function resolveAnalysisFlowTags(workflowPurpose) {
  const isAnalysis = workflowPurpose === "analysis";
  return {
    pluginFlow: isAnalysis ? "analysis" : undefined,
    chain: isAnalysis ? "auxiliary" : undefined,
  };
}

function summaryCheckpointMessageCount(state) {
  const messageKeys = state.pending.summaryCheckpointMessageKeys;
  return messageKeys === null ? 0 : messageKeys.length;
}

function isActionAllowed(requestedAction, decisionAction) {
  return requestedAction === "auto" || requestedAction === decisionAction;
}

function selectSummaryRequest(ctx, state, policy) {
  if (!captureGuidanceSummaryCheckpoint(ctx, state).length) return null;
  return {
    purpose: "summary",
    workflowPurpose: "summary",
    reason: "",
    prompt: buildGuidanceSummaryPromptText({ ...policy, includeWorkflowPolicy: false }),
  };
}

function selectGuidanceAdviceRequest(state, policy) {
  const reason = state.pending.guidance;
  const { locale, ...flags } = policy;
  const prompt = buildGuidancePromptContent(locale, reason, {
    includeMarker: true,
    ...flags,
    includeWorkflowPolicy: false,
  });
  setPendingStateWithMeta(state, "guidance", null);
  state.counters.consecutiveToolFailures = 0;
  state.counters.totalToolFailures = 0;
  return { purpose: "guidance", workflowPurpose: "guidance", reason, prompt };
}

function selectAnalysisRequest(ctx, state, locale) {
  if (shouldSkipAnalysisForTrailingToolCallContent(ctx?.modelContext?.messages)) return null;
  const prompt = buildGuidanceAnalysisPromptText({
    locale,
    marker: getGuidanceAnalysisMarker(locale),
  });
  setPendingStateWithMeta(state, "analysis", false);
  return { purpose: "guidance", workflowPurpose: "analysis", reason: "", prompt };
}

function selectGuidanceRequest({ ctx, state, action, policy }) {
  const requestedAction = (text(action) || "auto").toLowerCase();
  if (
    isActionAllowed(requestedAction, GUIDANCE_DECISION.action.summary) &&
    state.pending.summary === true
  )
    return selectSummaryRequest(ctx, state, policy);
  if (isActionAllowed(requestedAction, GUIDANCE_DECISION.action.guidance) && state.pending.guidance)
    return selectGuidanceAdviceRequest(state, policy);
  if (
    isActionAllowed(requestedAction, GUIDANCE_DECISION.action.analysis) &&
    state.pending.analysis === true
  )
    return selectAnalysisRequest(ctx, state, policy.locale);
  return null;
}

function buildGuidanceWorkflowContextContents({ ctx, bucket, locale, purpose }) {
  const planChecklistContextMessages = buildPlanChecklistContextMessages({
    locale,
    planText: bucket?.planText,
    bucket,
  });
  const workflowContextMessages =
    purpose === "summary"
      ? [
          ...planChecklistContextMessages,
          ...buildPreviousSummaryContextMessages({
            locale,
            previousSummaryContent: resolvePreviousSummaryContextText(ctx),
          }),
        ]
      : planChecklistContextMessages;
  return workflowContextMessages.map((item = {}) => text(item?.content)).filter(Boolean);
}

function buildGuidanceInvokerMessages({ ctx, meta, bucket, policy, request }) {
  const { locale, ...flags } = policy;
  const { purpose, workflowPurpose, prompt } = request;
  const modelMessages = resolveCapabilityModelMessages(meta, { ctx, purpose });
  const workflowContextContents = buildGuidanceWorkflowContextContents({
    ctx,
    bucket,
    locale,
    purpose,
  });
  const workflowPolicyPrompt = buildScenarioPolicyPromptText(locale, flags);
  const responsibilityPrompt =
    workflowPurpose === "summary" || workflowPurpose === "analysis"
      ? buildWorkflowResponsibilityConstraintUserPrompt(locale, workflowPurpose, {
          ...flags,
          includeWorkflowPolicy: false,
        })
      : "";
  if (workflowPurpose === "guidance" || workflowPurpose === "analysis") {
    return {
      messages: buildCapabilityModelMessages({
        agentMessages: modelMessages,
        task: prompt,
        taskRole: "user",
        postTaskSystemMessages: [workflowPolicyPrompt],
        postTaskMessages: [...workflowContextContents, responsibilityPrompt],
        postTaskRole: "user",
      }),
    };
  }
  return {
    messages: buildCapabilityProtocolModelMessages({
      agentMessages: modelMessages,
      contextMessages: workflowContextContents,
      protocolPrompt: prompt,
      workflowPolicyPrompt,
      responsibilityPrompt,
    }),
    phaseSummaryPrompt: [
      prompt,
      workflowPolicyPrompt,
      ...workflowContextContents,
      responsibilityPrompt,
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}

function logGuidanceModelFailure(ctx, { purpose, summaryStartedAt, error }) {
  if (purpose === "summary") {
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.GUIDANCE,
      event: "summary_model_failed",
      detail: {
        durationMs: Date.now() - summaryStartedAt,
        error: String(error?.message || error || ""),
      },
    });
  }
  appendCapabilityLog(ctx, {
    domain: CAPABILITY_DOMAIN.GUIDANCE,
    event: GUIDANCE_EVENTS.separateModelCallFailed,
    detail: { purpose, error: String(error?.message || error || "") },
  });
}

async function invokeGuidanceModel({
  ctx,
  meta,
  state,
  invoker,
  locale,
  request,
  messages,
  phaseSummaryPrompt,
  relayCorrelationId,
}) {
  const { purpose, workflowPurpose } = request;
  const flowTags = resolveAnalysisFlowTags(workflowPurpose);
  const summaryStartedAt = purpose === "summary" ? Date.now() : 0;
  if (purpose === "summary") {
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.GUIDANCE,
      event: "summary_model_started",
      detail: { requestedMessageCount: summaryCheckpointMessageCount(state) },
    });
  }
  try {
    const response = await invokeCapabilityModel({
      runtimeParams: meta.harness?.runtimeParams,
      invoker,
      invokePayload: {
        purpose,
        ...(purpose === "summary"
          ? { streaming: true, streamingRequired: true, bindTools: false }
          : {}),
        activity:
          workflowPurpose === "analysis" ? defineCapabilityActivity("guidance_analysis") : null,
        ...flowTags,
        relayCorrelationId,
        promptVersion: PROMPT_ENVELOPE.VERSION,
        envelopeType: PROMPT_ENVELOPE.TYPE,
        domain: CAPABILITY_DOMAIN.GUIDANCE,
        model: resolveCapabilityModelName(meta, { purpose, domain: CAPABILITY_DOMAIN.GUIDANCE }),
        locale,
        prompt: "",
        messages,
        ctx,
        toolAllowlist: resolveCapabilityToolAllowlist(meta, purpose),
      },
      purpose,
      sequenceKey: `${purpose}:${workflowPurpose || purpose}`,
      ...flowTags,
      domain: CAPABILITY_DOMAIN.GUIDANCE,
      appendModelTrace: async (retryResponse = null) => {
        await appendCapabilityModelTraceLog(ctx, {
          domain: CAPABILITY_DOMAIN.GUIDANCE,
          purpose,
          ...flowTags,
          response: retryResponse,
        });
      },
      ctx,
      meta,
    });
    if (response === null && purpose === "summary" && !isHarnessAgentTurnEnded(ctx)) {
      throw new Error("summary model invocation is unavailable");
    }
    if (response === null || isHarnessAgentTurnEnded(ctx)) return { ok: false, summaryStartedAt };
    return { ok: true, response, summaryStartedAt };
  } catch (error) {
    logGuidanceModelFailure(ctx, { purpose, summaryStartedAt, error });
    if (purpose !== "summary") return { ok: false, summaryStartedAt };
    if (isHarnessAgentTurnEnded(ctx) || isExecutionAbortError({ error })) throw error;
    ctx.agentContext.bindings.mainFlowControl.requestPhaseSummary({
      source: "plugin.summary",
      prompt: phaseSummaryPrompt,
      onCommitted: () => commitGuidanceSummary(ctx, state),
    });
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.GUIDANCE,
      event: "summary_transferred_to_main_flow",
      detail: { error: String(error.message) },
    });
    return { ok: false, transferred: true, summaryStartedAt };
  }
}

async function prepareSummaryRelay(ctx, meta, responseText) {
  const summaryTransferPayload =
    shouldSaveSummaryToAttachment(meta) && responseText
      ? await saveCapabilityOutputAsTransferArtifacts(ctx, {
          purpose: "summary",
          content: responseText,
          generationSource: "harness_summary",
          domain: CAPABILITY_DOMAIN.GUIDANCE,
        })
      : { transferEnvelopes: [] };
  recordSummaryTransferEnvelopes(ctx, summaryTransferPayload);
  const relayText = [
    responseText,
    formatOperationDirectoryForRelay(resolveOperationDirectoryContext(ctx)),
  ]
    .filter(Boolean)
    .join("\n\n");
  return { relayText, relayAttachments: summaryTransferPayload };
}

async function prepareGuidanceRelay(ctx, meta, request, responseText) {
  const { purpose, workflowPurpose } = request;
  if (purpose === "summary") return prepareSummaryRelay(ctx, meta, responseText);
  const relayAttachments =
    workflowPurpose !== "analysis"
      ? await saveCapabilityOutputAsTransferArtifacts(ctx, {
          purpose,
          content: responseText,
          generationSource: `harness_${text(purpose) || "guidance"}`,
          domain: CAPABILITY_DOMAIN.GUIDANCE,
        })
      : [];
  return { relayText: responseText, relayAttachments };
}

function commitGuidanceSummary(ctx, state) {
  setPendingStateWithMeta(state, "summary", false);
  state.pending.summaryCheckpointMessageKeys = null;
  state.counters.summaryTurns = 0;
  state.flags.summaryByCharsPrompted = false;
  const committedContext = { ...ctx, harnessCapabilityLogs: [] };
  appendCapabilityLog(committedContext, {
    domain: CAPABILITY_DOMAIN.GUIDANCE,
    event: GUIDANCE_EVENTS.summaryMessagesMarked,
  });
  deferCapabilityLogs(committedContext, committedContext.harnessCapabilityLogs);
}

async function finalizeSummaryGuidance({ ctx, meta, state, summaryStartedAt }) {
  const checkpointRequestedMessageCount = summaryCheckpointMessageCount(state);
  const checkpointStartedAt = Date.now();
  const markedCount = await markGuidanceSummarizedMessages(ctx, meta, {
    onCommitted: () => commitGuidanceSummary(ctx, state),
  });
  appendCapabilityLog(ctx, {
    domain: CAPABILITY_DOMAIN.GUIDANCE,
    event: "summary_checkpoint_ready",
    detail: {
      modelDurationMs: Date.now() - summaryStartedAt,
      checkpointPreparationMs: Date.now() - checkpointStartedAt,
      requestedMessageCount: checkpointRequestedMessageCount,
      markedCount,
    },
  });
}

function guidanceGeneratedEvent(workflowPurpose) {
  if (workflowPurpose === "summary") return GUIDANCE_EVENTS.summaryGeneratedBySeparateModel;
  if (workflowPurpose === "analysis") return GUIDANCE_EVENTS.analysisGeneratedBySeparateModel;
  return GUIDANCE_EVENTS.guidanceGeneratedBySeparateModel;
}

export async function runGuidanceBySeparateModel(ctx = {}, meta = {}, { action = "auto" } = {}) {
  const holder = ensureHarnessBucket(ctx);
  if (!holder) return false;
  const { bucket, state } = holder;
  reconcilePendingSummary(ctx, state);
  if (state.pending.summary && ctx.agentContext.bindings.mainFlowControl.hasPendingSummary()) {
    return false;
  }
  const invoker = readCapabilityModelInvoker(meta);
  const locale = state?.locale || LOCALE.ZH_CN;
  const { scenario, dynamicPolicyPrompt } = resolveScenarioPolicyFlagsFromContext(
    ctx,
    meta.harness?.runtimeParams,
  );
  const policy = { locale, scenario, dynamicPolicyPrompt };
  const request = selectGuidanceRequest({ ctx, state, action, policy });
  if (!request) return false;
  const { purpose, workflowPurpose, reason } = request;
  const { messages, phaseSummaryPrompt } = buildGuidanceInvokerMessages({
    ctx,
    meta,
    bucket,
    policy,
    request,
  });
  const relayCorrelationId = `rc_${randomUUID()}`;
  const summarySnapshot =
    purpose === "summary" ? capturePhaseSummarySnapshot(resolveModelMessageBlocks(ctx)) : null;
  const invocation = await invokeGuidanceModel({
    ctx,
    meta,
    state,
    invoker,
    locale,
    request,
    messages,
    phaseSummaryPrompt,
    relayCorrelationId,
  });
  if (!invocation.ok) return invocation.transferred === true;
  const responseText = text(invocation.response?.output?.text);
  const { relayText, relayAttachments } = await prepareGuidanceRelay(
    ctx,
    meta,
    request,
    responseText,
  );
  if (summarySnapshot) {
    assertPhaseSummaryTargetsUnchanged(summarySnapshot, resolveModelMessageBlocks(ctx));
  }
  const relayInjected = relaySeparateModelOutputAsUserMessage(ctx, {
    runtimeParams: meta.harness?.runtimeParams,
    locale,
    purpose,
    relayCorrelationId,
    content: relayText,
    toolNameBindings: invocation.response.toolNameBindings,
    transferPayload: normalizeTransferPayload(relayAttachments),
  });
  if (!relayInjected) {
    if (purpose === "summary") throw new Error("summary relay injection failed");
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.GUIDANCE,
      event: GUIDANCE_EVENTS.separateModelRelayFailed,
      detail: { purpose, workflowPurpose, hasResponseText: Boolean(responseText) },
    });
    return false;
  }
  if (purpose === "summary") {
    await finalizeSummaryGuidance({
      ctx,
      meta,
      state,
      summaryStartedAt: invocation.summaryStartedAt,
    });
  }
  appendCapabilityLog(ctx, {
    domain: CAPABILITY_DOMAIN.GUIDANCE,
    event: guidanceGeneratedEvent(workflowPurpose),
    detail: { reason: reason || undefined },
  });
  return true;
}
