/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { partitionJournalError } from "./partition-journal.js";
import { PARTITION_COLLECTION_NAMES } from "./partition-collection-names.js";
import { displayThinkingEventKey } from "@noobot/event-protocol/activity-timeline";
import {
  isCanonicalToolMessageEvent,
  isSuccessfulTaskCheckEvent,
  selectThinkingToolEventWindow,
  THINKING_TOOL_EVENT_LIMIT,
} from "@noobot/event-protocol/tool-timeline";
export {
  PARTITION_MESSAGE_CONTENT,
  PARTITION_TOOL_PAIR_RESULTS,
  PARTITION_SESSION_ARTIFACT_EVENTS,
  PARTITION_OUTBOX_DELIVERY_COMPACTIONS,
} from "./partition-collection-names.js";

const collections = new Set(PARTITION_COLLECTION_NAMES);
export const PARTITION_THINKING_TASK_CHECK_KEY = "task-check";
export const PARTITION_THINKING_TOOL_EVENT_KEY = "tool-event";

export function partitionThinkingIndexKey(turnScopeId) {
  return `thinking-preview-references:${turnScopeId}`;
}

export function partitionThinkingEventSelectors(envelope) {
  if (envelope.protocol.family !== "message.timeline") return [];
  if (!isCanonicalToolMessageEvent(envelope)) {
    const key = displayThinkingEventKey(envelope);
    return key === null ? [] : [key];
  }
  return isSuccessfulTaskCheckEvent(envelope)
    ? [PARTITION_THINKING_TOOL_EVENT_KEY, PARTITION_THINKING_TASK_CHECK_KEY]
    : [PARTITION_THINKING_TOOL_EVENT_KEY];
}

function isEventReference(ref) {
  return (
    ref &&
    typeof ref.eventId === "string" &&
    ref.eventId &&
    Number.isSafeInteger(ref.ordinal) &&
    ref.ordinal >= 1
  );
}

function isThinkingReference(ref) {
  return (
    isEventReference(ref) && typeof ref.key === "string" && ref.key && Object.keys(ref).length === 3
  );
}

function isToolReference({ key }) {
  return key === PARTITION_THINKING_TOOL_EVENT_KEY;
}

export function requirePartitionThinkingReferences(refs) {
  if (!Array.isArray(refs) || refs.some((ref) => !isThinkingReference(ref)))
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Invalid thinking event references");
  const tools = refs.filter(isToolReference);
  if (tools.length > THINKING_TOOL_EVENT_LIMIT)
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Invalid thinking tool window");
  const singletonKeys = refs.filter((ref) => !isToolReference(ref)).map(({ key }) => key);
  if (
    new Set(singletonKeys).size !== singletonKeys.length ||
    new Set(tools.map(({ eventId }) => eventId)).size !== tools.length
  )
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Duplicate thinking event reference");
  return refs;
}

export function advancePartitionThinkingReferences(refs, updates) {
  const replaces = (ref) =>
    updates.some(
      (update) =>
        ref.key === update.key && (!isToolReference(ref) || ref.eventId === update.eventId),
    );
  const next = [...refs.filter((ref) => !replaces(ref)), ...updates];
  if (!updates.some(isToolReference)) return next;
  const tools = selectThinkingToolEventWindow(
    next.filter(isToolReference),
    (left, right) => left.ordinal - right.ordinal,
  );
  return [...next.filter((ref) => !isToolReference(ref)), ...tools];
}

export function requirePartitionCollection(collection) {
  if (!collections.has(collection))
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Unknown partition collection");
  return collection;
}
