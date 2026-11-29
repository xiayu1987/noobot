/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  advancePartitionThinkingReferences,
  partitionThinkingEventSelectors,
  partitionThinkingIndexKey,
  requirePartitionThinkingReferences,
} from "@noobot/session-protocol/partition-collections";

export function bindPartitionThinkingIndex(plan) {
  return {
    get: (key) => plan.get("metadata", key),
    set: (key, refs) => plan.set("metadata", key, refs),
  };
}

export async function indexPartitionThinkingEvent(
  index,
  { envelope, eventId, ordinal },
  initialize,
  removedThrough,
) {
  const selectors = ordinal > removedThrough ? partitionThinkingEventSelectors(envelope) : [];
  if (!selectors.length && !initialize) return;
  const { turnScopeId } = envelope.identity;
  const key = partitionThinkingIndexKey(turnScopeId);
  const current = await index.get(key);
  const refs = initialize && current === null ? [] : requirePartitionThinkingReferences(current);
  if (selectors.length) {
    const updates = selectors.map((key) => ({ key, eventId, ordinal }));
    index.set(key, advancePartitionThinkingReferences(refs, updates));
  } else if (current === null) {
    index.set(key, refs);
  }
}
