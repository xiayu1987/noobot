/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { emitEvent } from "../events/index.js";
import { text } from "@noobot/shared/value";
import {
  inspectContextMessageIdentity,
  readContextMessageField,
  resolveContextMessageRole,
  resolveContextToolCalls,
  resolveContextToolResultCallId,
} from "@noobot/context-protocol/message/codec";

export function canonicalMessageIdentityDebugData(message = {}, meta = {}) {
  const identity = inspectContextMessageIdentity(message);
  return {
    messageKey: identity.key,
    identityShape: identity.shape,
    identityFields: identity.fields,
    role: resolveContextMessageRole(message),
    operation: text(meta?.operation),
    block: text(meta?.block),
    messageDialogProcessId: readContextMessageField(message, "dialogProcessId"),
    messageTurnScopeId: readContextMessageField(message, "turnScopeId"),
    toolCallId: resolveContextToolResultCallId(message),
    toolCallCount: resolveContextToolCalls(message).length,
    internalType: readContextMessageField(message, "noobotInternalMessageType"),
    injectedMessageType: readContextMessageField(message, "injectedMessageType"),
  };
}

export function emitContextIdentityDebug(eventListener, event, data = {}) {
  emitEvent(eventListener, `agent.contextIdentity.${text(event) || "observed"}`, data);
}
