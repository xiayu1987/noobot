/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  normalizeSecurityRiskLevel,
  validateSecurityAssessment,
} from "@noobot/security-assessment-protocol";
import { isMutationRef } from "@noobot/file-mutation-protocol";
import {
  TASK_CHECK_TOOL_NAME,
  parseSuccessfulTaskCheckResult,
} from "@noobot/context-protocol/task/check-receipt";
import { validateUserInterjectionFact } from "./thinking-detail-content-fact.js";
import { decodeToolResultText, isToolResultError } from "./tool-result.js";
import { MESSAGE_REMOVED_FIELD_NAME } from "@noobot/session-protocol/message-identity-schema";
import { isCanonicalMessageTimestamp } from "@noobot/session-protocol/message-entity-contract";
import { isCanonicalText, isPlainObject } from "@noobot/shared/value";

export const MESSAGE_EVENT_WIRE_EVENT = "message_event";
export const MESSAGE_EVENT_SEQUENCE_DOMAIN = "message-event";
export const MESSAGE_RUNTIME_PRODUCER = Object.freeze({ type: "agent", id: "message-runtime" });

export const MESSAGE_EVENT_TYPE = Object.freeze({
  TURN_PRESENTATION_COMMITTED: "turn_presentation_committed",
  LLM_DELTA: "llm_delta",
  ACTIVITY_DELTA: "activity_delta",

  MODEL_ANALYSIS: "model_analysis_delta",
  AUTHORITATIVE_FINAL_CONTENT: "authoritative_final_content",
  THINKING: "thinking",
  TOOL_CALL_START: "tool_call_start",
  TOOL_CALL_END: "tool_call_end",
  USER_INTERJECTION: "user_interjection",
});

const MESSAGE_EVENT_TYPES = Object.freeze(new Set(Object.values(MESSAGE_EVENT_TYPE)));

export const ACTIVITY_EVENT_TYPES = Object.freeze(
  new Set([MESSAGE_EVENT_TYPE.THINKING, MESSAGE_EVENT_TYPE.MODEL_ANALYSIS]),
);

export const ACTIVITY_KIND = Object.freeze({
  MODEL_RETRY: "model_retry",
  MODEL_ANALYSIS: "model_analysis",
  MAIN_MODEL_ANALYSIS: "main_model_analysis",
  MCP_MODEL_ANALYSIS: "mcp_model_analysis",
});

const HOST_ACTIVITY_KINDS = Object.freeze(new Set(Object.values(ACTIVITY_KIND)));

export function isHostActivity(activity) {
  if (!isCanonicalText(activity.activityKind)) {
    throw new TypeError("activity requires a canonical activityKind");
  }
  return HOST_ACTIVITY_KINDS.has(activity.activityKind);
}

const TRANSIENT_MESSAGE_EVENT_TYPES = Object.freeze(
  new Set([MESSAGE_EVENT_TYPE.LLM_DELTA, MESSAGE_EVENT_TYPE.ACTIVITY_DELTA]),
);

export const TRANSIENT_MESSAGE_EVENT_SEQUENCE = 0;

export function isTransientMessageEventType(eventType) {
  return TRANSIENT_MESSAGE_EVENT_TYPES.has(eventType);
}

export function isTransientMessageEvent(envelope) {
  return (
    envelope?.identity?.eventType === MESSAGE_EVENT_WIRE_EVENT &&
    isTransientMessageEventType(envelope?.payload?.eventType)
  );
}

export const MODEL_MESSAGE_SCOPED_EVENT_TYPES = Object.freeze(
  new Set([
    MESSAGE_EVENT_TYPE.ACTIVITY_DELTA,
    ...ACTIVITY_EVENT_TYPES,
    MESSAGE_EVENT_TYPE.TOOL_CALL_START,
    MESSAGE_EVENT_TYPE.TOOL_CALL_END,
  ]),
);

export function resolveMessageEventModelMessageId(value) {
  return value.modelMessageId ?? "";
}

const AUTHORITATIVE_FINAL_CONTENT_EVENT_TYPES = Object.freeze(
  new Set([MESSAGE_EVENT_TYPE.AUTHORITATIVE_FINAL_CONTENT]),
);

const REPLACE_MESSAGE_CONTENT_EVENT_TYPES = Object.freeze(
  new Set([MESSAGE_EVENT_TYPE.AUTHORITATIVE_FINAL_CONTENT]),
);

export const MESSAGE_CONTENT_EFFECT = Object.freeze({
  NONE: "none",
  APPEND: "append",
  REPLACE: "replace",
});

const PRESENTATION_IDENTITY_ALIASES = Object.freeze({
  id: "id",
  [MESSAGE_REMOVED_FIELD_NAME.MESSAGE_ID]: "message_id",
});

function validatePresentationMessage(message, expectedRole, value) {
  const errors = [];
  if (!isPlainObject(message)) {
    return [`invalid_${expectedRole}_presentation`];
  }
  if (message.role !== expectedRole) errors.push(`invalid_${expectedRole}_role`);
  if (!isCanonicalText(message.sessionId)) errors.push(`missing_${expectedRole}_session_id`);
  if (!isCanonicalText(message.turnScopeId)) errors.push(`missing_${expectedRole}_turn_scope_id`);
  if (typeof message.content !== "string") errors.push(`invalid_${expectedRole}_content`);
  if (!Array.isArray(message.attachments)) errors.push(`invalid_${expectedRole}_attachments`);
  if (expectedRole === "assistant") {
    if (message.presentationMessageId !== value.presentationMessageId) {
      errors.push("assistant_presentation_id_mismatch");
    }
    if (Object.hasOwn(message, "ts")) errors.push("noncanonical_assistant_ts");
  } else {
    if (!isCanonicalText(message.messageUid)) errors.push("missing_user_message_uid");
    if (!isCanonicalText(message.userMessageId)) errors.push("missing_user_message_id");
    if (!isCanonicalMessageTimestamp(message.ts)) errors.push("invalid_user_ts");
  }
  for (const [alias, code] of Object.entries(PRESENTATION_IDENTITY_ALIASES)) {
    if (Object.hasOwn(message, alias)) errors.push(`noncanonical_${expectedRole}_${code}`);
  }
  return errors;
}

function validateTurnPresentation(value) {
  const presentation = value.presentation;
  if (!isPlainObject(presentation)) {
    return ["missing_turn_presentation"];
  }
  return [
    ...validatePresentationMessage(presentation.userMessage, "user", value),
    ...validatePresentationMessage(presentation.assistantMessage, "assistant", value),
  ];
}

function validateToolSecurityAssessment(value) {
  const errors = [];
  const hasRiskLevel = value.riskLevel !== undefined;
  const hasAssessment = value.securityAssessment !== undefined;
  if (hasRiskLevel !== hasAssessment) {
    errors.push(hasRiskLevel ? "missing_security_assessment" : "missing_tool_risk_level");
  }
  if (!hasRiskLevel) return errors;
  if (!normalizeSecurityRiskLevel(value.riskLevel)) errors.push("invalid_tool_risk_level");
  if (!hasAssessment) return errors;
  const assessmentValidation = validateSecurityAssessment(value.securityAssessment);
  if (!assessmentValidation.valid) errors.push("invalid_security_assessment");
  if (value.securityAssessment?.effectiveRiskLevel !== value.riskLevel) {
    errors.push("security_assessment_risk_mismatch");
  }
  return errors;
}

export function resolveMessageEventPresentationId(payload) {
  return payload.presentationMessageId;
}

function readMessageViewKey(message) {
  return message.role === "assistant" ? message.presentationMessageId : message.messageUid;
}

export function hasCanonicalMessageViewKey(message) {
  return isCanonicalText(readMessageViewKey(message));
}

export function resolveMessageViewKey(message) {
  const key = readMessageViewKey(message);
  if (key === undefined || key === "") return "";
  if (!isCanonicalText(key)) throw new TypeError("message view key must be canonical text");
  return key;
}

const NONCANONICAL_PAYLOAD_FIELDS = Object.freeze([
  "event",
  "type",
  "rawEvent",
  "tool_call_id",
  "tool_call",
  "tool_result",
  "toolCall",
  "toolResult",
  "model",
  "output",
]);

function validatePayloadEnvelope(value) {
  const errors = NONCANONICAL_PAYLOAD_FIELDS.filter((field) => Object.hasOwn(value, field)).map(
    (field) => `noncanonical_${field}`,
  );
  if (!isCanonicalText(value.presentationMessageId)) errors.push("missing_presentation_message_id");
  if (!isCanonicalText(value.dialogProcessId)) errors.push("missing_dialog_process_id");
  for (const field of ["modelAlias", "modelName"]) {
    if (value[field] !== undefined && typeof value[field] !== "string") {
      errors.push(`invalid_${field}`);
    }
  }
  for (const field of ["modelMessageId", "workflowRunId", "nodeExecutionId"]) {
    if (value[field] !== undefined && !isCanonicalText(value[field])) {
      errors.push(`invalid_${field}`);
    }
  }
  const workflowOwned = isCanonicalText(value.workflowRunId);
  if (workflowOwned !== isCanonicalText(value.nodeExecutionId)) {
    errors.push("incomplete_workflow_identity");
  }
  if (workflowOwned && !isCanonicalText(value.parentSessionId)) {
    errors.push("missing_workflow_parent_session");
  }
  return errors;
}

export function isWorkflowNodeMessageEvent(envelope) {
  return isCanonicalText(envelope.payload.workflowRunId);
}

function requireEventText(value) {
  return typeof value.text === "string" ? [] : ["missing_text"];
}

function validateActivityIdentity(value) {
  const errors = requireEventText(value);
  if (!isCanonicalText(value.activityId)) errors.push("missing_activity_id");
  if (!isCanonicalText(value.activityKind)) errors.push("missing_activity_kind");
  return errors;
}

function validateActivityDelta(value) {
  const errors = validateActivityIdentity(value);
  if (!ACTIVITY_EVENT_TYPES.has(value.activityEventType)) {
    errors.push("invalid_activity_event_type");
  }
  return errors;
}

function validateFinalContentCollections(value) {
  const errors = [];
  if (value.attachments !== undefined && !Array.isArray(value.attachments)) {
    errors.push("invalid_attachments");
  }
  if (value.transferEnvelopes !== undefined && !Array.isArray(value.transferEnvelopes)) {
    errors.push("invalid_transfer_envelopes");
  }
  return errors;
}

function validateToolCallStart(value) {
  const errors = [];
  if (!isCanonicalText(value.tool)) errors.push("missing_tool");
  if (!isCanonicalText(value.toolCallId)) errors.push("missing_tool_call_id");
  if (!isPlainObject(value.args)) errors.push("invalid_tool_args");
  return [...errors, ...validateToolSecurityAssessment(value)];
}

const TOOL_CALL_END_OPTIONAL_LISTS = Object.freeze([
  { field: "resourceRefs", code: "invalid_resource_refs", isItem: () => true },
  { field: "transferEnvelopes", code: "invalid_transfer_envelopes", isItem: () => true },
  { field: "mutationRefs", code: "invalid_mutation_refs", isItem: isMutationRef },
]);

function validateToolCallEndLists(value) {
  return TOOL_CALL_END_OPTIONAL_LISTS.filter(({ field, isItem }) => {
    const list = value[field];
    return list !== undefined && !(Array.isArray(list) && list.every(isItem));
  }).map(({ code }) => code);
}

function validateToolCallResult({ tool, success, result }) {
  try {
    const decoded = decodeToolResultText(result);
    if (tool === TASK_CHECK_TOOL_NAME && success === true) parseSuccessfulTaskCheckResult(decoded);
    return [];
  } catch (error) {
    if (isToolResultError(error)) return ["invalid_tool_result"];
    if (error?.code === "INVALID_TASK_CHECK_PROTOCOL") return ["invalid_task_check_receipt"];
    throw error;
  }
}

function validateToolCallEnd(value) {
  const errors = [];
  if (!isCanonicalText(value.tool)) errors.push("missing_tool");
  if (!isCanonicalText(value.toolCallId)) errors.push("missing_tool_call_id");
  errors.push(...validateToolCallResult(value));
  if (typeof value.success !== "boolean") errors.push("missing_tool_success");
  if (!Number.isFinite(value.durationMs) || value.durationMs < 0) {
    errors.push("invalid_tool_duration");
  }
  return [...errors, ...validateToolCallEndLists(value), ...validateToolSecurityAssessment(value)];
}

function validateEventTypeFields(value, eventType) {
  const errors = [];
  if (eventType === MESSAGE_EVENT_TYPE.TURN_PRESENTATION_COMMITTED) {
    errors.push(...validateTurnPresentation(value));
  }
  if (eventType === MESSAGE_EVENT_TYPE.LLM_DELTA) errors.push(...requireEventText(value));
  if (eventType === MESSAGE_EVENT_TYPE.ACTIVITY_DELTA) errors.push(...validateActivityDelta(value));
  if (
    value.reset !== undefined &&
    (!isTransientMessageEventType(eventType) || value.reset !== true || value.text !== "")
  ) {
    errors.push("invalid_delta_reset");
  }
  if (REPLACE_MESSAGE_CONTENT_EVENT_TYPES.has(eventType) && typeof value.text !== "string") {
    errors.push("missing_content");
  }
  if (eventType === MESSAGE_EVENT_TYPE.AUTHORITATIVE_FINAL_CONTENT) {
    errors.push(...validateFinalContentCollections(value));
  }
  if (ACTIVITY_EVENT_TYPES.has(eventType)) errors.push(...validateActivityIdentity(value));
  if (eventType === MESSAGE_EVENT_TYPE.USER_INTERJECTION) {
    errors.push(...validateUserInterjectionFact(value.contentFact));
  }
  if (eventType === MESSAGE_EVENT_TYPE.TOOL_CALL_START)
    errors.push(...validateToolCallStart(value));
  if (eventType === MESSAGE_EVENT_TYPE.TOOL_CALL_END) errors.push(...validateToolCallEnd(value));
  return errors;
}

export function validateMessageEventPayload(value) {
  if (!isPlainObject(value)) {
    return Object.freeze({
      valid: false,
      errors: Object.freeze(["payload_not_object"]),
    });
  }
  const errors = validatePayloadEnvelope(value);
  const eventType = value.eventType;
  if (!MESSAGE_EVENT_TYPES.has(eventType)) errors.push("unsupported_event_type");
  errors.push(...validateEventTypeFields(value, eventType));
  return Object.freeze({ valid: errors.length === 0, errors: Object.freeze(errors) });
}

export function projectTurnPresentation(envelope) {
  const { payload, occurredAt } = envelope;
  if (payload.eventType !== MESSAGE_EVENT_TYPE.TURN_PRESENTATION_COMMITTED) {
    throw new TypeError("projectTurnPresentation requires turn_presentation_committed");
  }
  const { userMessage, assistantMessage } = payload.presentation;
  return Object.freeze({
    userMessage: Object.freeze({ ...userMessage }),
    assistantMessage: Object.freeze({ ...assistantMessage, ts: occurredAt }),
  });
}

export function assertMessageEventPayload(value) {
  const validation = validateMessageEventPayload(value);
  if (!validation.valid) {
    throw new TypeError(`invalid message event payload: ${validation.errors.join(",")}`);
  }
  return value;
}

export function projectMessageEventContent(event) {
  const { eventType } = event;
  if (eventType === MESSAGE_EVENT_TYPE.LLM_DELTA) {
    const effect =
      event.reset === true ? MESSAGE_CONTENT_EFFECT.REPLACE : MESSAGE_CONTENT_EFFECT.APPEND;
    return Object.freeze({ effect, content: event.text });
  }
  if (REPLACE_MESSAGE_CONTENT_EVENT_TYPES.has(eventType)) {
    return Object.freeze({ effect: MESSAGE_CONTENT_EFFECT.REPLACE, content: event.text });
  }
  return Object.freeze({ effect: MESSAGE_CONTENT_EFFECT.NONE, content: "" });
}

export function projectMessageEventMetadata(event) {
  const metadata = {};
  const { modelAlias, modelName } = event;
  if (modelAlias) metadata.modelAlias = modelAlias;
  if (modelName) metadata.modelName = modelName;
  return Object.freeze(metadata);
}

export function projectAuthoritativeFinalMessage(event) {
  if (!isAuthoritativeFinalContentEvent(event)) return Object.freeze({});
  const projection = { content: event.text };
  if (event.attachments?.length > 0) {
    projection.attachments = Object.freeze([...event.attachments]);
  }
  if (event.transferEnvelopes?.length > 0) {
    projection.transferEnvelopes = Object.freeze([...event.transferEnvelopes]);
  }
  return Object.freeze(projection);
}

export function isAuthoritativeFinalContentEvent(event) {
  return AUTHORITATIVE_FINAL_CONTENT_EVENT_TYPES.has(event.eventType);
}
