/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { readContextMessageField } from "../message/codec.js";
import { CONTEXT_CONTROL_MESSAGE_TYPES } from "../message/injected-types.js";
import { CONTEXT_INTERNAL_MESSAGE_TYPE } from "../message/internal-types.js";
import { text } from "@noobot/shared/value";

export {
  CONTEXT_INJECTED_MESSAGE_TYPE,
  CONTEXT_CONTROL_MESSAGE_TYPES,
  CONTEXT_RUNTIME_INJECTED_MESSAGE_TYPES,
  SUMMARY_ALWAYS_RETAINED_INJECTED_MESSAGE_TYPES,
} from "../message/injected-types.js";

const contextControlTypes = new Set(CONTEXT_CONTROL_MESSAGE_TYPES);

export function resolveContextInternalMessageType(message = {}) {
  return text(readContextMessageField(message, "noobotInternalMessageType"));
}

export function isContextControlMessage(message = {}) {
  return contextControlTypes.has(resolveContextInternalMessageType(message));
}

export function orderTaskControlsAfterUserMeta(messages) {
  const metaBySource = new Map();
  for (const message of messages) {
    if (resolveContextInternalMessageType(message) === CONTEXT_INTERNAL_MESSAGE_TYPE.USER_META)
      metaBySource.set(readContextMessageField(message, "sourceMessageUid"), message);
  }
  const controls = Map.groupBy(
    messages.filter((message) =>
      metaBySource.has(readContextMessageField(message, "taskControlUserMessageUid")),
    ),
    (message) => metaBySource.get(readContextMessageField(message, "taskControlUserMessageUid")),
  );
  if (!controls.size) return messages;
  const moved = new Set([...controls.values()].flat());
  return messages.flatMap((message) =>
    moved.has(message) ? [] : [message, ...(controls.get(message) ?? [])],
  );
}
