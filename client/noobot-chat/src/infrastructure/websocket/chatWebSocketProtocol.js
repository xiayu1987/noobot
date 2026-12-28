/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  AGENT_COMMAND_RECEIPT_OUTCOME,
  AGENT_TRANSPORT_EVENT,
} from "@noobot/agent-transport-protocol";
import { isCanonicalText, text } from "@noobot/shared/value";

export function normalizeTrimmedString(value = "") {
  return text(value);
}

export function isEventForStreamScope(eventIdentity, scope, channelSessionId) {
  if (channelSessionId !== undefined && channelSessionId !== scope.sessionId) return false;
  if (isCanonicalText(eventIdentity.sessionId) && eventIdentity.sessionId !== scope.sessionId) {
    return isCanonicalText(channelSessionId);
  }
  return ["turnScopeId", "dialogProcessId"].every(
    (key) => !scope[key] || !eventIdentity[key] || eventIdentity[key] === scope[key],
  );
}

export const COMMAND_RESULT_EVENTS = new Set([
  AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT,
  AGENT_TRANSPORT_EVENT.COMMAND_REJECTED,
]);

export function isCommandFailureResult(event, data) {
  if (event === AGENT_TRANSPORT_EVENT.COMMAND_REJECTED) return true;
  return data.outcome === AGENT_COMMAND_RECEIPT_OUTCOME.FAILED;
}

export function createCommandResultError(event, data) {
  const error = new Error(data.error.message);
  error.event = event;
  error.data = data;
  return error;
}

export function isCommandResultError(error) {
  return error instanceof Error && COMMAND_RESULT_EVENTS.has(error.event);
}
