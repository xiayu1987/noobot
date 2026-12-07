/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  MODEL_ATTEMPT_KIND,
  MODEL_CONTEXT_SEQUENCE_POLICY,
  validateModelResponse,
  requireResponseToolNameBindings,
} from "@noobot/model-protocol";
import {
  AUXILIARY_SEQUENCE_MESSAGE_KIND,
  declareAuxiliarySequenceIdentity,
} from "@noobot/context-protocol/assembly/auxiliary-sequence";
import { ensureHarnessBucket } from "../bucket-utils.js";
import { HARNESS_I18N_KEYSET, resolveLocale, translateI18nText } from "../i18n.js";
import { isHarnessAgentTurnEnded } from "../runtime/lifecycle-utils.js";
import { resolveAuxiliarySnapshotMessages } from "./auxiliary-snapshot-store.js";
import { text, isFunction, isObjectLike } from "@noobot/shared/value";
import { requirePhaseSummaryText } from "@noobot/context-protocol/policy/summary";

const RESERVED_TOOL_PROTOCOL_PATTERN = /<\s*\/?\s*(?:tool_call|arg_value)\b/i;

function assertAuxiliaryOutputProtocol(response = {}, purpose = "") {
  const normalizedText = text(response?.output?.text);
  if (!RESERVED_TOOL_PROTOCOL_PATTERN.test(normalizedText)) return;
  throw new TypeError(
    `harness capability model emitted reserved tool protocol text: ${purpose || "unknown"}`,
  );
}

function buildAuxiliaryModelNoScriptMessage(ctx = {}) {
  return declareAuxiliarySequenceIdentity(
    {
      role: "system",
      content: translateI18nText(
        resolveLocale(ctx),
        HARNESS_I18N_KEYSET.WORKFLOW_PROMPTS.AUXILIARY_MODEL_NO_SCRIPT_CONSTRAINT,
      ),
    },
    {
      kind: AUXILIARY_SEQUENCE_MESSAGE_KIND.STABLE_PROTOCOL,
      key: "harness:auxiliary-model-no-script-constraint",
    },
  );
}

function appendReasoningAttemptsToBucket(ctx = {}, { purpose = "", response = null } = {}) {
  const attempts = Array.isArray(response?.execution?.attempts) ? response.execution.attempts : [];
  const reasoningAttempts = attempts.filter(
    (attempt = {}) =>
      attempt.kind === MODEL_ATTEMPT_KIND.REASONING_ONLY && text(attempt?.output?.reasoning),
  );
  if (!reasoningAttempts.length) return false;
  const holder = ensureHarnessBucket(ctx);
  if (!holder) return false;
  if (!Array.isArray(holder.bucket.modelReasoningTraces)) {
    holder.bucket.modelReasoningTraces = [];
  }
  for (const attempt of reasoningAttempts) {
    holder.bucket.modelReasoningTraces.push({
      capturedAt: new Date().toISOString(),
      purpose: text(purpose) || "unknown",
      attempt: Number(attempt.attempt) || 1,
      content: String(attempt.output.reasoning),
    });
  }
  if (holder.bucket.modelReasoningTraces.length > 40) {
    holder.bucket.modelReasoningTraces.splice(0, holder.bucket.modelReasoningTraces.length - 40);
  }
  return true;
}

function assertCapabilityOutput(response, purpose) {
  requireResponseToolNameBindings(response);
  if (purpose === "summary") {
    requirePhaseSummaryText(response.output);
  } else if (!text(response.output.text)) {
    throw new TypeError(`harness capability model returned empty output: ${purpose}`);
  }
  assertAuxiliaryOutputProtocol(response, purpose);
}

export async function invokeCapabilityModel({
  runtimeParams,
  invoker = null,
  invokePayload = {},
  purpose = "",
  sequenceKey = "",
  appendModelTrace = null,
  ctx = {},
} = {}) {
  if (!isFunction(invoker)) return null;
  if (isHarnessAgentTurnEnded(ctx)) return null;
  const payload = isObjectLike(invokePayload) ? { ...invokePayload } : {};
  const runtimeMessages = resolveAuxiliarySnapshotMessages({
    ctx,
    maxEntries: runtimeParams?.auxiliarySnapshotMaxEntries,
    purpose: sequenceKey || purpose || payload.purpose,
    messages: [
      buildAuxiliaryModelNoScriptMessage(ctx),
      ...(Array.isArray(payload.messages) ? payload.messages : []),
    ],
  });
  const response = validateModelResponse(
    await invoker({
      ...payload,
      messages: runtimeMessages,
      contextSequencePolicy: MODEL_CONTEXT_SEQUENCE_POLICY.CHECKPOINT_APPEND_ONLY,
    }),
  );
  assertCapabilityOutput(response, purpose || payload.purpose);
  appendReasoningAttemptsToBucket(ctx, { purpose, response });
  if (isFunction(appendModelTrace)) {
    await appendModelTrace(response);
  }
  return response;
}
