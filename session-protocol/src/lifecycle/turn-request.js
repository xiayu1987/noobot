/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isCanonicalText, isPlainObject, stableValue } from "@noobot/shared/value";
import { EXECUTION_KIND, projectWorkflowNodeOwnership } from "../execution-lifecycle.js";
import { TURN_EVENT } from "./turn-event.js";
import { isTurnEventPhase } from "./turn-transition-policy.js";
import { TURN_ACTION } from "./turn-action.js";
import { isTurnContinuationSource } from "./turn-continuation.js";
import { collectTurnFailureErrors } from "./turn-record.js";
import { MESSAGE_REMOVED_FIELD_NAME } from "../identity/message-identity-schema.js";

export const TURN_REQUEST_EXECUTION_FIELDS = Object.freeze([
  "executionId",
  "executionKind",
  "parentExecutionId",
  "rootExecutionId",
  "stage",
]);
const executionKinds = new Set(Object.values(EXECUTION_KIND));
const actions = new Set(Object.values(TURN_ACTION));
const REQUEST_FIELDS = new Set([
  "eventType",
  "eventId",
  "userId",
  "sessionId",
  "turnScopeId",
  "commandId",
  "causationId",
  "phase",
  "action",
  "presentationMessageId",
  "dialogProcessId",
  ...TURN_REQUEST_EXECUTION_FIELDS,
  "origin",
  "continuationSource",
  "completionCommitId",
  "summaryVersion",
  "terminalStatus",
  "failure",
  "expectedRevision",
  "userMessage",
  "payload",
]);

export function selectTurnRequestExecutionIdentity(source) {
  return {
    executionId: source.executionId,
    executionKind: source.executionKind,
    rootExecutionId: source.rootExecutionId,
    parentExecutionId: source.parentExecutionId === undefined ? "" : source.parentExecutionId,
    stage: source.stage === undefined ? "" : source.stage,
    origin: source.origin === undefined ? {} : source.origin,
  };
}

function validateRequestIdentity(input) {
  if (!isPlainObject(input)) return "invalid_lifecycle_identity";
  if (Object.hasOwn(input, MESSAGE_REMOVED_FIELD_NAME.MESSAGE_ID))
    return "turn_message_id_noncanonical";
  if (Object.keys(input).some((field) => !REQUEST_FIELDS.has(field)))
    return "unknown_lifecycle_request_field";
  for (const field of ["turnScopeId", "commandId", "causationId"]) {
    if (!isCanonicalText(input[field])) return "invalid_lifecycle_identity";
  }
  if (Object.hasOwn(input, "eventId") && !isCanonicalText(input.eventId)) return "invalid_event_id";
  return "";
}

function validateRequestFields(input) {
  if (
    Object.hasOwn(input, "summaryVersion") &&
    (!Number.isSafeInteger(input.summaryVersion) || input.summaryVersion < 0)
  )
    return "invalid_summary_version";
  for (const field of [
    "presentationMessageId",
    "dialogProcessId",
    "executionId",
    "rootExecutionId",
    "completionCommitId",
  ]) {
    if (Object.hasOwn(input, field) && input[field] !== "" && !isCanonicalText(input[field]))
      return "invalid_lifecycle_request_field";
  }
  for (const field of ["parentExecutionId", "stage"]) {
    if (Object.hasOwn(input, field) && input[field] !== "" && !isCanonicalText(input[field]))
      return "execution_identity_invalid";
  }
  if (Object.hasOwn(input, "executionKind") && !executionKinds.has(input.executionKind))
    return "execution_identity_invalid";
  if (Object.hasOwn(input, "action") && !actions.has(input.action)) return "invalid_turn_action";
  if (Object.hasOwn(input, "origin")) {
    try {
      projectWorkflowNodeOwnership(input.origin);
    } catch {
      return "execution_identity_invalid";
    }
  }
  return "";
}

export function validateTurnLifecycleRequest(input) {
  const identityError = validateRequestIdentity(input);
  if (identityError) return identityError;
  if (!isTurnEventPhase(input.eventType, input.phase)) return "invalid_lifecycle_event_phase";
  const fieldError = validateRequestFields(input);
  if (fieldError) return fieldError;
  if (Object.hasOwn(input, "terminalStatus") && !isPlainObject(input.terminalStatus))
    return "invalid_turn_terminal_status";
  if (input.eventType === TURN_EVENT.FAILED) {
    if (collectTurnFailureErrors(input.failure).length || input.failure === null)
      return "turn_failure_incomplete";
  } else if (Object.hasOwn(input, "failure") && input.failure !== null) {
    return "unexpected_turn_failure";
  }
  if (
    Object.hasOwn(input, "continuationSource") &&
    input.continuationSource !== null &&
    !isTurnContinuationSource(input.continuationSource, input.turnScopeId)
  )
    return "continue_source_identity_incomplete";
  return "";
}

export function findTurnExecutionIdentityConflict(input, stored) {
  if (
    TURN_REQUEST_EXECUTION_FIELDS.some(
      (field) => Object.hasOwn(input, field) && input[field] !== stored[field],
    )
  )
    return true;
  return (
    Object.hasOwn(input, "origin") &&
    JSON.stringify(stableValue(input.origin)) !== JSON.stringify(stableValue(stored.origin))
  );
}
