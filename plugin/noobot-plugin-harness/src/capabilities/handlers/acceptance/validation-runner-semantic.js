/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { WORKFLOW_PARAMS } from "../../../core/workflow-params.js";
import { resolveModelMessages } from "../../../core/message-store.js";
import {
  CAPABILITY_DOMAIN,
  LOCALE,
  PROMPT_ENVELOPE,
  appendCapabilityLog,
  appendCapabilityModelTraceLog,
  ensureHarnessBucket,
  invokeCapabilityModel,
  relaySeparateModelOutputAsUserMessage,
  saveCapabilityOutputAsTransferArtifacts,
  readCapabilityModelInvoker,
  resolveCapabilityModelName,
  resolveCapabilityToolAllowlist,
  shouldUseSeparateModel,
} from "./deps.js";
import { captureInjectedResult, scheduleInjectTask } from "../inject-fallback.js";
import { setCaptureFlagStateWithMeta, setPendingStateWithMeta } from "../../pending-cleanup.js";
import {
  applySemanticAcceptanceToReport,
  buildSemanticValidationPromptPayload,
} from "./report-builder.js";
import {
  buildTextAcceptanceValidationResult,
  buildFinalAcceptanceSemanticValidationMessages,
  resolveAcceptanceMainPlanContext,
  resolveAcceptanceValidationRequestPayload,
} from "./validation-runner-prompts.js";
import {
  buildAllPhaseAcceptanceReportSystemContents,
  buildAcceptanceMainPlanContextPromptText,
  buildAcceptanceValidationRequestPromptText,
  buildAcceptancePatchProtocolText,
  buildWorkflowResponsibilityConstraintUserPrompt,
  buildScenarioPolicyPromptText,
  resolveScenarioPolicyFlagsFromContext,
  getAllPhaseAcceptanceReportsMarker,
  getAcceptanceMainPlanContextMarker,
  getAcceptanceSemanticValidationMarker,
} from "../shared/workflow/prompts.js";
import { injectMessageWithPolicy } from "../shared/message/injection-utils.js";
import { text } from "@noobot/shared/value";
import { requireHarnessReportIndex } from "../../../core/bucket-contract.js";

const ACCEPTANCE_EVENTS = WORKFLOW_PARAMS.logging.events.acceptance;

function scheduleAcceptanceSemanticValidationByInject(ctx = {}, baseReport = null) {
  if (!baseReport) return false;
  return scheduleInjectTask(ctx, {
    domain: CAPABILITY_DOMAIN.ACCEPTANCE,
    scheduledEvent: ACCEPTANCE_EVENTS.semanticValidationScheduledByInject,
    setPendingData: ({ bucket, state }) => {
      const finalOutput = text(ctx?.result?.output);
      const reportIndex = requireHarnessReportIndex(
        bucket.acceptanceReports.lastIndexOf(baseReport),
      );
      setPendingStateWithMeta(state, "acceptanceSemanticValidation", {
        reportIndex,
        payload: buildSemanticValidationPromptPayload({
          bucket,
          state,
          baseReport,
          finalOutput,
        }),
      });
      return { reportIndex, hasFinalOutput: Boolean(finalOutput) };
    },
  });
}

export function maybeInjectAcceptanceSemanticValidationPrompt(ctx, runtimeParams) {
  const holder = ensureHarnessBucket(ctx);
  if (!holder) return false;
  const { bucket, state } = holder;
  const pendingData = state.pending.acceptanceSemanticValidation;
  if (!pendingData) return false;
  const messages = resolveModelMessages(ctx);
  if (!messages) return false;
  const locale = state.locale || LOCALE.ZH_CN;
  const { scenario, dynamicPolicyPrompt } = resolveScenarioPolicyFlagsFromContext(
    ctx,
    runtimeParams,
  );
  const promptPayload = pendingData.payload;
  const mainPlanContext = resolveAcceptanceMainPlanContext(promptPayload, bucket);
  const requestPayload = resolveAcceptanceValidationRequestPayload(promptPayload);
  const systemContent = buildAcceptanceMainPlanContextPromptText({
    locale,
    marker: getAcceptanceMainPlanContextMarker(locale),
    data: { mainPlanContext },
  });
  const phaseReportsContents = buildAllPhaseAcceptanceReportSystemContents({
    locale,
    marker: getAllPhaseAcceptanceReportsMarker(locale),
    data: { phaseAcceptanceReports: bucket.phaseAcceptanceReports },
  });
  const requestContent = buildAcceptanceValidationRequestPromptText({
    locale,
    marker: getAcceptanceSemanticValidationMarker(locale),
    data: { requestPayload },
    scenario,
  });
  const systemInjection = injectMessageWithPolicy(ctx, {
    role: "system",
    content: systemContent,
    injectedMessageType: "acceptance_main_plan_context",
    injectAt: "append",
    dedupe: false,
    avoidBreakToolCallContinuity: false,
  });
  if (!systemInjection.injected) return false;
  for (const content of phaseReportsContents) {
    injectMessageWithPolicy(ctx, {
      role: "system",
      content,
      injectedMessageType: "acceptance_phase_report",
      injectAt: "append",
      dedupe: false,
      avoidBreakToolCallContinuity: false,
    });
  }
  const userInjection = injectMessageWithPolicy(ctx, {
    role: "user",
    content: requestContent,
    injectedMessageType: "acceptance_semantic_validation_request",
    injectAt: "append",
    dedupe: false,
    avoidBreakToolCallContinuity: false,
  });
  if (!userInjection.injected) return false;
  injectMessageWithPolicy(ctx, {
    role: "user",
    content: buildWorkflowResponsibilityConstraintUserPrompt(locale, "final_acceptance", {
      scenario,
      dynamicPolicyPrompt,
      includeWorkflowPolicy: false,
    }),
    injectedMessageType: "acceptance_responsibility_constraint",
    injectAt: "append",
    dedupe: false,
    avoidBreakToolCallContinuity: false,
  });
  setPendingStateWithMeta(state, "acceptanceSemanticValidation", null);
  setCaptureFlagStateWithMeta(state, "acceptanceSemanticValidationCapturePending", true);
  state.flags.acceptanceSemanticValidationCaptureReportIndex = requireHarnessReportIndex(
    pendingData.reportIndex,
  );
  appendCapabilityLog(ctx, {
    domain: CAPABILITY_DOMAIN.ACCEPTANCE,
    event: ACCEPTANCE_EVENTS.semanticValidationPromptInjected,
  });
  return true;
}

export function maybeCaptureAcceptanceSemanticValidationByInject(ctx = {}) {
  return captureInjectedResult(ctx, {
    domain: CAPABILITY_DOMAIN.ACCEPTANCE,
    completedEvent: ACCEPTANCE_EVENTS.semanticValidationCompletedInject,
    failedEvent: ACCEPTANCE_EVENTS.semanticValidationCaptureFailedInject,
    isCapturePending: ({ state }) =>
      state.flags.acceptanceSemanticValidationCapturePending === true,
    consumeCaptureMeta: ({ state }) => {
      const reportIndex = requireHarnessReportIndex(
        state.flags.acceptanceSemanticValidationCaptureReportIndex,
      );
      setCaptureFlagStateWithMeta(state, "acceptanceSemanticValidationCapturePending", false);
      return { reportIndex };
    },
    applyCaptureResult: ({ bucket, responseText, captureMeta }) => {
      const { reportIndex } = captureMeta;
      const targetReport = bucket.acceptanceReports[reportIndex];
      if (!targetReport) {
        return { applied: false, detail: { reportIndex, reason: "missing_target_report" } };
      }
      const parsed = buildTextAcceptanceValidationResult(responseText);
      if (!parsed) {
        return { applied: false, detail: { reportIndex, reason: "empty_validation_output" } };
      }
      targetReport.semanticValidation = parsed;
      applySemanticAcceptanceToReport(targetReport);
      bucket.lastAcceptanceReport = targetReport;
      return {
        applied: true,
        detail: {
          reportIndex,
          status: parsed.status,
          consistent: parsed.consistent,
        },
      };
    },
  });
}

export async function runAcceptanceBySeparateModel(ctx = {}, meta = {}, baseReport = null) {
  const holder = ensureHarnessBucket(ctx);
  if (!holder || !baseReport) return false;
  const { bucket, state } = holder;
  const acceptanceOptions =
    meta?.harness?.acceptance && typeof meta.harness.acceptance === "object"
      ? meta.harness.acceptance
      : {};
  const semanticValidationEnabled =
    acceptanceOptions.semanticValidation === undefined
      ? WORKFLOW_PARAMS.acceptance.semanticValidation.enabled === true
      : acceptanceOptions.semanticValidation === true;
  if (!semanticValidationEnabled) return false;
  if (!shouldUseSeparateModel(meta)) {
    return scheduleAcceptanceSemanticValidationByInject(ctx, baseReport);
  }
  const invoker = readCapabilityModelInvoker(meta);
  const locale = state.locale || LOCALE.ZH_CN;
  const scenarioPolicy = resolveScenarioPolicyFlagsFromContext(ctx, meta.harness?.runtimeParams);
  const finalOutput = text(ctx?.result?.output);
  const promptPayload = buildSemanticValidationPromptPayload({
    bucket,
    state,
    baseReport,
    finalOutput,
  });
  const mainPlanContext = resolveAcceptanceMainPlanContext(promptPayload, bucket);
  const requestPayload = resolveAcceptanceValidationRequestPayload(promptPayload);
  const prompt = buildAcceptanceValidationRequestPromptText({
    locale,
    marker: getAcceptanceSemanticValidationMarker(locale),
    data: {
      requestPayload,
    },
    scenario: scenarioPolicy.scenario,
    dynamicPolicyPrompt: scenarioPolicy.dynamicPolicyPrompt,
    includeWorkflowPolicy: false,
    includeProtocol: false,
  });
  const mainPlanContextPrompt = buildAcceptanceMainPlanContextPromptText({
    locale,
    marker: getAcceptanceMainPlanContextMarker(locale),
    data: { mainPlanContext },
  });
  const phaseReportsPrompts = buildAllPhaseAcceptanceReportSystemContents({
    locale,
    marker: getAllPhaseAcceptanceReportsMarker(locale),
    data: { phaseAcceptanceReports: bucket.phaseAcceptanceReports },
  });
  const semanticValidationMessages = buildFinalAcceptanceSemanticValidationMessages({
    locale,
    planContextContent: mainPlanContextPrompt,
    phaseReportsContents: phaseReportsPrompts,
    requestContent: prompt,
    protocolContent: buildAcceptancePatchProtocolText({ locale, mode: "final" }),
    workflowPolicyPrompt: buildScenarioPolicyPromptText(locale, scenarioPolicy),
    scenario: scenarioPolicy.scenario,
    dynamicPolicyPrompt: scenarioPolicy.dynamicPolicyPrompt,
  });
  let response = null;
  try {
    response = await invokeCapabilityModel({
      runtimeParams: meta.harness?.runtimeParams,
      invoker,
      invokePayload: {
        purpose: "acceptance_semantic_validation",
        promptVersion: PROMPT_ENVELOPE.VERSION,
        envelopeType: PROMPT_ENVELOPE.TYPE,
        domain: CAPABILITY_DOMAIN.ACCEPTANCE,
        model: resolveCapabilityModelName(meta, {
          purpose: "acceptance_semantic_validation",
          domain: CAPABILITY_DOMAIN.ACCEPTANCE,
        }),
        locale,
        prompt: "",
        messages: semanticValidationMessages,
        ctx,
        baseReport,
        toolAllowlist: resolveCapabilityToolAllowlist(meta, "acceptance_semantic_validation"),
      },
      purpose: "acceptance_semantic_validation",
      domain: CAPABILITY_DOMAIN.ACCEPTANCE,
      appendModelTrace: async (retryResponse = null) => {
        await appendCapabilityModelTraceLog(ctx, {
          domain: CAPABILITY_DOMAIN.ACCEPTANCE,
          purpose: "acceptance_semantic_validation",
          response: retryResponse,
        });
      },
      ctx,
    });
  } catch (error) {
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.ACCEPTANCE,
      event: ACCEPTANCE_EVENTS.semanticValidationFailed,
      detail: { error: String(error?.message || error || "") },
    });
    return false;
  }
  if (response === null) return false;
  const responseText = text(response.output.text);
  const attachments = await saveCapabilityOutputAsTransferArtifacts(ctx, {
    purpose: "acceptance_semantic_validation",
    content: responseText,
    generationSource: "harness_acceptance_semantic_validation",
    domain: CAPABILITY_DOMAIN.ACCEPTANCE,
  });
  relaySeparateModelOutputAsUserMessage(ctx, {
    runtimeParams: meta.harness?.runtimeParams,
    locale,
    purpose: "acceptance_semantic_validation",
    content: responseText,
    toolNameBindings: response.toolNameBindings,
    dedupe: true,
    attachments,
  });
  const parsed = buildTextAcceptanceValidationResult(responseText);
  if (!parsed) {
    appendCapabilityLog(ctx, {
      domain: CAPABILITY_DOMAIN.ACCEPTANCE,
      event: ACCEPTANCE_EVENTS.semanticValidationEmptyOutput,
    });
    return false;
  }
  baseReport.semanticValidation = parsed;
  applySemanticAcceptanceToReport(baseReport);
  bucket.lastAcceptanceReport = baseReport;
  appendCapabilityLog(ctx, {
    domain: CAPABILITY_DOMAIN.ACCEPTANCE,
    event: ACCEPTANCE_EVENTS.semanticValidationCompleted,
    detail: {
      status: baseReport.semanticValidation?.status,
      consistent: baseReport.semanticValidation?.consistent,
    },
  });
  return true;
}
