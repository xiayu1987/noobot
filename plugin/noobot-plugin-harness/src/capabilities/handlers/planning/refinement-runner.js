/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { WORKFLOW_PARAMS } from "../../../core/workflow-params.js";
import {
  CAPABILITY_DOMAIN,
  LOCALE,
  PROMPT_ENVELOPE,
  appendCapabilityLog,
  appendCapabilityModelTraceLog,
  buildCapabilityProtocolModelMessages,
  ensureHarnessBucket,
  normalizeTransferPayload,
  relaySeparateModelOutputAsUserMessage,
  saveCapabilityOutputAsTransferArtifacts,
  invokeCapabilityModel,
  readCapabilityModelInvoker,
  resolveCapabilityModelName,
  resolveCapabilityModelMessages,
  resolveCapabilityToolAllowlist,
} from "./deps.js";
import { createPlanRevisionHelpers } from "../shared/plan/revision-helpers.js";
import { buildPlanChecklistContextMessages } from "../shared/plan/checklist-context.js";
import {
  buildPostPlanUserFollowupPrompt,
  buildWorkflowResponsibilityConstraintUserPrompt,
  buildScenarioPolicyPromptText,
  resolveScenarioPolicyFlagsFromContext,
} from "../shared/workflow/prompts.js";
import {
  formatOperationDirectoryForRelay,
  resolveOperationDirectoryContext,
} from "../shared/operation-directory.js";
import { text } from "@noobot/shared/value";

const PLANNING_EVENTS = WORKFLOW_PARAMS.logging.events.planning;

const planRevisionHelpers = createPlanRevisionHelpers({
  CAPABILITY_DOMAIN,
  LOCALE,
  appendCapabilityLog,
  ensureHarnessBucket,
});

const resolveRefinementTargetMainSteps = planRevisionHelpers.resolveRefinementTargetMainSteps;
const applyRevisedPlanFromText = planRevisionHelpers.applyRevisedPlanFromText;
const buildPlanningRefinementPrompt = planRevisionHelpers.buildPlanningRefinementPrompt;
const buildNextPhaseRelayContent = planRevisionHelpers.buildNextPhaseRelayContent;

function relayRefinementNextPhase(ctx, bucket, locale, toolNameBindings, runtimeParams) {
  relaySeparateModelOutputAsUserMessage(ctx, {
    runtimeParams,
    toolNameBindings,
    locale,
    purpose: "next_phase_plan_refinement",
    content: buildNextPhaseRelayContent(bucket, locale, "refinement"),
    dedupe: true,
  });
  relaySeparateModelOutputAsUserMessage(ctx, {
    runtimeParams,
    toolNameBindings,
    locale,
    purpose: "next_phase_plan_refinement_followup",
    content: [
      buildPostPlanUserFollowupPrompt(locale, "refinement"),
      formatOperationDirectoryForRelay(resolveOperationDirectoryContext(ctx)),
    ]
      .filter(Boolean)
      .join("\n\n"),
    dedupe: true,
  });
}

function buildRefinementMessages(ctx, meta, { bucket, state, targetSteps, baseMessages, locale }) {
  const { scenario, dynamicPolicyPrompt } = resolveScenarioPolicyFlagsFromContext(
    ctx,
    meta.harness?.runtimeParams,
  );
  const protocolPrompt = buildPlanningRefinementPrompt(locale, bucket, state, "", {
    targetMainStepIndexes: targetSteps.map((item) => item.index),
  });
  const agentMessages = Array.isArray(baseMessages)
    ? baseMessages
    : resolveCapabilityModelMessages(meta, { ctx, purpose: "planning_refinement" });
  const contextMessages = buildPlanChecklistContextMessages({
    locale,
    planText: bucket?.planText,
    bucket,
  })
    .map((item = {}) => text(item?.content))
    .filter(Boolean);
  return buildCapabilityProtocolModelMessages({
    agentMessages,
    contextMessages,
    protocolPrompt,
    workflowPolicyPrompt: buildScenarioPolicyPromptText(locale, { scenario, dynamicPolicyPrompt }),
    responsibilityPrompt: buildWorkflowResponsibilityConstraintUserPrompt(locale, "refinement", {
      scenario,
      dynamicPolicyPrompt,
      includeWorkflowPolicy: false,
    }),
  });
}

export async function runPlanningRefinementBySeparateModel(
  ctx = {},
  meta = {},
  { source = "planning_refinement", baseMessages = null, targetMainStepIndexes = [] } = {},
) {
  const holder = ensureHarnessBucket(ctx);
  if (!holder) return { applied: false, status: "missing_harness_bucket" };
  const { bucket, state } = holder;
  const explicitTargetIndexes = targetMainStepIndexes
    .map((item) => Number(item))
    .filter((item) => Number.isFinite(item) && item > 0);
  const refinementTargetMainSteps = resolveRefinementTargetMainSteps(bucket, state, {
    preferredTargetMainStepIndexes: explicitTargetIndexes,
  });
  if (!refinementTargetMainSteps.length) {
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.PLANNING,
      event: PLANNING_EVENTS.refinementConvergedNoTargetMainStep,
      detail: {
        requestedTargetMainStepIndexes: explicitTargetIndexes,
      },
    });
    return { applied: false, status: "converged" };
  }

  const invoker = readCapabilityModelInvoker(meta);
  const locale = state?.locale || LOCALE.ZH_CN;
  const refinementMessages = buildRefinementMessages(ctx, meta, {
    bucket,
    state,
    targetSteps: refinementTargetMainSteps,
    baseMessages,
    locale,
  });

  let refinementResponse = null;
  try {
    refinementResponse = await invokeCapabilityModel({
      runtimeParams: meta.harness?.runtimeParams,
      invoker,
      invokePayload: {
        purpose: "planning_refinement",
        promptVersion: PROMPT_ENVELOPE.VERSION,
        envelopeType: PROMPT_ENVELOPE.TYPE,
        domain: CAPABILITY_DOMAIN.PLANNING,
        model: resolveCapabilityModelName(meta, {
          purpose: "planning_refinement",
          domain: CAPABILITY_DOMAIN.PLANNING,
        }),
        locale,
        prompt: "",
        messages: refinementMessages,
        ctx,
        toolAllowlist: resolveCapabilityToolAllowlist(meta, "planning_refinement"),
      },
      purpose: "planning_refinement",
      domain: CAPABILITY_DOMAIN.PLANNING,
      appendModelTrace: async (retryResponse = null) => {
        await appendCapabilityModelTraceLog(ctx, {
          domain: CAPABILITY_DOMAIN.PLANNING,
          purpose: "planning_refinement",
          response: retryResponse,
        });
      },
      ctx,
    });
  } catch (error) {
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.PLANNING,
      event: PLANNING_EVENTS.refinementModelFailed,
      detail: { error: String(error?.message || error || "") },
    });
    return {
      applied: false,
      status: "model_failed",
      error: String(error?.message || error || ""),
    };
  }
  if (refinementResponse === null) return { applied: false, status: "not_invoked" };
  const refinementText = text(refinementResponse.output.text);
  const refinementAttachments = await saveCapabilityOutputAsTransferArtifacts(ctx, {
    purpose: "planning_refinement",
    content: refinementText,
    generationSource: "harness_planning_refinement",
    domain: CAPABILITY_DOMAIN.PLANNING,
  });
  relaySeparateModelOutputAsUserMessage(ctx, {
    runtimeParams: meta.harness?.runtimeParams,
    locale,
    purpose: "planning_refinement",
    content: refinementText,
    toolNameBindings: refinementResponse.toolNameBindings,
    dedupe: true,
    transferPayload: normalizeTransferPayload(refinementAttachments),
  });
  const appliedTargetMainStepIndexes = refinementTargetMainSteps.map((item) => item.index);
  const refinementApplied = applyRevisedPlanFromText(ctx, refinementText, {
    source,
    stage: "refinement",
    targetMainStepIndexes: appliedTargetMainStepIndexes,
  });
  if (refinementApplied) {
    relayRefinementNextPhase(
      ctx,
      bucket,
      locale,
      refinementResponse.toolNameBindings,
      meta.harness?.runtimeParams,
    );
    return {
      applied: true,
      status: "completed",
      targetMainStepIndexes: appliedTargetMainStepIndexes,
    };
  }
  return {
    applied: false,
    status: "invalid_refinement_payload",
    targetMainStepIndexes: appliedTargetMainStepIndexes,
  };
}
