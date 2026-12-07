/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { HOOK_POINT } from "@noobot/hook-protocol";
import { WORKFLOW_PARAMS } from "../../../core/workflow-params.js";
import { processPlanningResult } from "./result-pipeline.js";
import { buildPlanningMessagePlan } from "./prompt-builder.js";
import { compactTextPreview } from "../shared/message/utils.js";
import { renderMessagePlanForSeparateModel } from "../shared/model/message-plan.js";
import {
  CAPABILITY_DOMAIN,
  LOCALE,
  PROMPT_ENVELOPE,
  appendCapabilityLog,
  appendCapabilityModelTraceLog,
  ensureHarnessBucket,
  readAfterLlmCallText,
  relaySeparateModelOutputAsUserMessage,
  saveCapabilityOutputAsTransferArtifacts,
  invokeCapabilityModel,
  readCapabilityModelInvoker,
  resolveCapabilityModelName,
  resolveCapabilityModelMessages,
  resolvePlanningToolAllowlist,
} from "./deps.js";
import {
  buildPostPlanUserFollowupPrompt,
  getPlanningSeparateModelEmptyRelay,
} from "../shared/workflow/prompts.js";
import {
  formatOperationDirectoryForRelay,
  resolveOperationDirectoryContext,
} from "../shared/operation-directory.js";
import { applyDynamicPolicyPromptFromText } from "../shared/workflow/dynamic-policy-prompt.js";
import { text } from "@noobot/shared/value";

const PLANNING_EVENTS = WORKFLOW_PARAMS.logging.events.planning;
const PLANNING_RAW_OUTPUT_LIMIT = WORKFLOW_PARAMS.planning.capture.rawOutputLimit;

function recordPlanningRawOutput(
  ctx,
  { planningRawOutputPreviewChars },
  { source = "unknown", content = "", parsedCount = 0 } = {},
) {
  const holder = ensureHarnessBucket(ctx);
  if (!holder) return false;
  const { bucket } = holder;
  const rawText = String(content || "");
  const entry = {
    source: text(source) || "unknown",
    capturedAt: new Date().toISOString(),
    content: rawText,
    parsedCount: Number.isFinite(Number(parsedCount)) ? Number(parsedCount) : 0,
  };
  if (!Array.isArray(bucket.planningRawOutputs)) {
    bucket.planningRawOutputs = [];
  }
  bucket.planningRawOutputs.push(entry);
  if (bucket.planningRawOutputs.length > PLANNING_RAW_OUTPUT_LIMIT) {
    bucket.planningRawOutputs.splice(
      0,
      bucket.planningRawOutputs.length - PLANNING_RAW_OUTPUT_LIMIT,
    );
  }
  bucket.lastPlanningRawOutput = entry;
  appendCapabilityLog(ctx, {
    domain: CAPABILITY_DOMAIN.PLANNING,
    event: PLANNING_EVENTS.rawOutputRecorded,
    detail: {
      source: entry.source,
      chars: rawText.length,
      parsedCount: entry.parsedCount,
      preview: compactTextPreview(rawText, planningRawOutputPreviewChars),
    },
  });
  return true;
}

function buildPlanningMessagesForSeparateModel(ctx, meta, locale) {
  const agentMessages = resolveCapabilityModelMessages(meta, {
    ctx,
    purpose: "planning",
  });
  const messagePlan = buildPlanningMessagePlan(locale, ctx, meta, agentMessages);
  return renderMessagePlanForSeparateModel({
    agentMessages,
    plan: messagePlan,
  });
}

function extractPlanningResponseText(response = null) {
  return text(response?.output?.text);
}

function hasToolCallOnlyWithoutText(ctx, sourceContent) {
  return ctx.calls.length > 0 && !sourceContent;
}

function shouldBlockToolCallOnlyTurn(meta = {}) {
  const allowlist = resolvePlanningToolAllowlist(meta);
  if (!Array.isArray(allowlist) || !allowlist.length) return true;
  if (allowlist.includes("*")) return false;
  return false;
}

function logPlanningCaptureResult(
  ctx = {},
  processed = {},
  { event = PLANNING_EVENTS.checklistCaptured, defaultSource = "default" } = {},
) {
  appendCapabilityLog(ctx, {
    domain: CAPABILITY_DOMAIN.PLANNING,
    event,
    detail: {
      checklistCount: processed?.checklistCount,
      source: processed?.sourceType || defaultSource,
      emptyResponse: processed?.emptyResponse === true,
    },
  });
}

function handleAfterLlmPlanningProcessResult(ctx = {}, processed = {}, state = {}) {
  if (processed.sourceType === "model") {
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.PLANNING,
      event: PLANNING_EVENTS.checklistCaptured,
      detail: {
        checklistCount: processed.checklistCount,
        source: processed.sourceType,
      },
    });
    return true;
  }

  if (processed.retryScheduled) {
    state.flags.planningPromptInjected = false;
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.PLANNING,
      event: PLANNING_EVENTS.checklistRetryScheduled,
      detail: {
        attempts: processed.attempts,
        maxAttempts: processed.maxAttempts,
        emptyResponse: processed.emptyResponse === true,
      },
    });
    return true;
  }

  logPlanningCaptureResult(ctx, processed, {
    event: PLANNING_EVENTS.checklistCaptured,
    defaultSource: "default",
  });
  return true;
}

async function handleSeparateModelPlanningProcessResult({
  runtimeParams,
  ctx,
  bucket,
  processed,
  locale,
  responseText,
  toolNameBindings,
}) {
  const operationDirectory = resolveOperationDirectoryContext(ctx);
  applyDynamicPolicyPromptFromText(bucket, responseText, {
    source: "planning",
    stage: "planning",
  });
  const relayText = [
    responseText || getPlanningSeparateModelEmptyRelay(locale),
    formatOperationDirectoryForRelay(operationDirectory),
  ]
    .filter(Boolean)
    .join("\n\n");
  const attachments = await saveCapabilityOutputAsTransferArtifacts(ctx, {
    purpose: "planning",
    content: relayText,
    generationSource: "harness_planning",
    domain: CAPABILITY_DOMAIN.PLANNING,
  });
  if (processed.retryScheduled) {
    relaySeparateModelOutputAsUserMessage(ctx, {
      runtimeParams,
      locale,
      purpose: "planning",
      content: relayText,
      toolNameBindings,
      dedupe: true,
      attachments,
    });
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.PLANNING,
      event: PLANNING_EVENTS.checklistRetryScheduledBySeparateModel,
      detail: {
        attempts: processed.attempts,
        maxAttempts: processed.maxAttempts,
      },
    });
    return true;
  }

  relaySeparateModelOutputAsUserMessage(ctx, {
    runtimeParams,
    locale,
    purpose: "planning",
    content: relayText,
    toolNameBindings,
    dedupe: true,
    attachments,
  });
  relaySeparateModelOutputAsUserMessage(ctx, {
    runtimeParams,
    toolNameBindings: {},
    locale,
    purpose: "planning_followup",
    content: buildPostPlanUserFollowupPrompt(locale, "planning"),
    dedupe: true,
  });
  logPlanningCaptureResult(ctx, processed, {
    event: PLANNING_EVENTS.checklistCapturedBySeparateModel,
    defaultSource: "unknown",
  });
  return true;
}

export async function runPlanningBySeparateModel(ctx = {}, meta = {}) {
  const holder = ensureHarnessBucket(ctx);
  if (!holder) return false;
  const { bucket, state } = holder;
  if (state.flags.planningCaptured === true) return false;
  if (state.flags.planningSeparateModelInFlight === true) {
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.PLANNING,
      event: PLANNING_EVENTS.separateModelSkippedInflight,
    });
    return false;
  }
  if (text(bucket?.planText).length > 0) {
    state.flags.planningCaptured = true;
    return false;
  }
  const invoker = readCapabilityModelInvoker(meta);
  state.flags.planningSeparateModelInFlight = true;
  const locale = state?.locale || LOCALE.ZH_CN;
  try {
    const planningMessages = buildPlanningMessagesForSeparateModel(ctx, meta, locale);
    let response = null;
    try {
      response = await invokeCapabilityModel({
        runtimeParams: meta.harness?.runtimeParams,
        invoker,
        invokePayload: {
          purpose: "planning",
          promptVersion: PROMPT_ENVELOPE.VERSION,
          envelopeType: PROMPT_ENVELOPE.TYPE,
          domain: CAPABILITY_DOMAIN.PLANNING,
          model: resolveCapabilityModelName(meta, {
            purpose: "planning",
            domain: CAPABILITY_DOMAIN.PLANNING,
          }),
          locale,
          prompt: "",
          messages: planningMessages,
          ctx,
          toolAllowlist: resolvePlanningToolAllowlist(meta),
        },
        purpose: "planning",
        domain: CAPABILITY_DOMAIN.PLANNING,
        appendModelTrace: async (retryResponse = null) => {
          await appendCapabilityModelTraceLog(ctx, {
            domain: CAPABILITY_DOMAIN.PLANNING,
            purpose: "planning",
            response: retryResponse,
          });
        },
        ctx,
      });
    } catch (error) {
      appendCapabilityLog(ctx, {
        domain: CAPABILITY_DOMAIN.PLANNING,
        event: PLANNING_EVENTS.separateModelCallFailed,
        detail: { error: String(error?.message || error || "") },
      });
      return false;
    }
    if (response === null) return false;
    const responseText = extractPlanningResponseText(response);
    recordPlanningRawOutput(ctx, meta.harness.runtimeParams, {
      source: "separate_model",
      content: responseText,
    });
    const processed = await processPlanningResult(ctx, meta, {
      source: "separate_model",
      rawText: responseText,
      locale,
      appendCapabilityModelTraceLog,
    });
    return await handleSeparateModelPlanningProcessResult({
      runtimeParams: meta.harness.runtimeParams,
      ctx,
      bucket,
      processed,
      locale,
      responseText,
      toolNameBindings: response.toolNameBindings,
    });
  } finally {
    state.flags.planningSeparateModelInFlight = false;
  }
}

export async function maybeCapturePlanningResult(ctx = {}, meta = {}) {
  const holder = ensureHarnessBucket(ctx);
  if (!holder) return false;
  const { state } = holder;
  if (state.flags.planningCaptured === true) return false;
  if (state.flags.planningPromptInjected !== true) return false;
  const sourceContent = readAfterLlmCallText(ctx);
  if (hasToolCallOnlyWithoutText(ctx, sourceContent)) {
    if (!shouldBlockToolCallOnlyTurn(meta)) {
      appendCapabilityLog(ctx, {
        domain: CAPABILITY_DOMAIN.PLANNING,
        event: PLANNING_EVENTS.captureSkippedForToolCallTurn,
      });
      return false;
    }
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.PLANNING,
      event: PLANNING_EVENTS.captureBlockedForToolCallTurn,
    });
    const locale = state?.locale || LOCALE.ZH_CN;
    const processed = await processPlanningResult(ctx, meta, {
      source: "after_llm_call_tool_calls_blocked",
      rawText: "",
      locale,
      appendCapabilityModelTraceLog,
    });
    return handleAfterLlmPlanningProcessResult(ctx, processed, state);
  }
  recordPlanningRawOutput(ctx, meta.harness.runtimeParams, {
    source: HOOK_POINT.AGENT.AFTER_LLM_CALL,
    content: sourceContent,
  });
  const locale = state?.locale || LOCALE.ZH_CN;
  const processed = await processPlanningResult(ctx, meta, {
    source: HOOK_POINT.AGENT.AFTER_LLM_CALL,
    rawText: sourceContent,
    locale,
    appendCapabilityModelTraceLog,
  });
  return handleAfterLlmPlanningProcessResult(ctx, processed, state);
}
