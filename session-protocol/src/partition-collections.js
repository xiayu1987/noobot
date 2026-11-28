/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { partitionJournalError } from "./partition-journal.js";
import { PARTITION_COLLECTION_NAMES } from "./partition-collection-names.js";
export {
  PARTITION_MESSAGE_CONTENT,
  PARTITION_TOOL_PAIR_RESULTS,
  PARTITION_SESSION_ARTIFACT_EVENTS,
  PARTITION_OUTBOX_DELIVERY_COMPACTIONS,
} from "./partition-collection-names.js";

const collections = new Set(PARTITION_COLLECTION_NAMES);

export function partitionThinkingIndexKey(turnScopeId) {
  return `thinking-event-references:${turnScopeId}`;
}

export function requirePartitionThinkingReferences(value) {
  if (
    !Array.isArray(value) ||
    value.some(
      (ref) =>
        !ref ||
        typeof ref.key !== "string" ||
        !ref.key ||
        typeof ref.eventId !== "string" ||
        !ref.eventId ||
        !Number.isSafeInteger(ref.ordinal) ||
        ref.ordinal < 1 ||
        Object.keys(ref).length !== 3,
    ) ||
    new Set(value.map((ref) => ref.key)).size !== value.length
  )
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Invalid thinking event references");
  return value;
}

export function advancePartitionThinkingReference(current, reference) {
  const refs = requirePartitionThinkingReferences(current);
  const previous = refs.find((ref) => ref.key === reference.key);
  if (previous && previous.ordinal >= reference.ordinal) return refs;
  return [...refs.filter((ref) => ref.key !== reference.key), reference];
}

export function requirePartitionCollection(collection) {
  if (!collections.has(collection))
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Unknown partition collection");
  return collection;
}
