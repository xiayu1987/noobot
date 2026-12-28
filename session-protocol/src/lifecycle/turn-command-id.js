/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isCanonicalText, text } from "@noobot/shared/value";

const INTERACTION_COMMAND_PREFIX = "interaction:";

function requireSource(value, code) {
  const source = text(value);
  if (!source) throw new TypeError(code);
  return source;
}

export function deriveTurnCommandId(turnScopeId) {
  return requireSource(turnScopeId, "turn_command_id_requires_turn_scope_id");
}

export function deriveStopCommandId(turnScopeId) {
  return `stop:${requireSource(turnScopeId, "stop_command_id_requires_turn_scope_id")}`;
}

export function deriveInteractionCommandId(requestId) {
  return `${INTERACTION_COMMAND_PREFIX}${requireSource(requestId, "interaction_command_id_requires_request_id")}`;
}

export function requireInteractionRequestId(commandId) {
  if (!isCanonicalText(commandId) || !commandId.startsWith(INTERACTION_COMMAND_PREFIX)) {
    throw new TypeError("invalid_interaction_command_id");
  }
  const requestId = commandId.slice(INTERACTION_COMMAND_PREFIX.length);
  if (!isCanonicalText(requestId)) throw new TypeError("invalid_interaction_command_id");
  return requestId;
}

export function deriveAttachmentBindCommandId(turnScopeId) {
  return `${requireSource(turnScopeId, "attachment_bind_command_id_requires_turn_scope_id")}:attachments.bind`;
}
