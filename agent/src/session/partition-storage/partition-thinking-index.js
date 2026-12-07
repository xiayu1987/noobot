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
import { bindStorageCountedMembership } from "@noobot/storage-engine";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { createPartitionIndexMutations } from "./partition-index-mutations.js";
import {
  thinkingDetailEventMember,
  thinkingDetailMessageMembers,
} from "@noobot/event-protocol/tool-timeline";

export function partitionThinkingMembers(get, turnScopeId, set) {
  return bindStorageCountedMembership(
    {
      get: (key) => get("metadata", key),
      set: (key, value) => set("metadata", key, value),
      corrupt: (message) => partitionJournalError("SESSION_STORAGE_CORRUPT", message),
    },
    ["thinking-details", turnScopeId],
  );
}

export function bindPartitionThinkingIndex(plan) {
  return {
    get: (key) => plan.get("metadata", key),
    set: (key, refs) => plan.set("metadata", key, refs),
    members: (turnScopeId) => partitionThinkingMembers(plan.get, turnScopeId, plan.set),
  };
}

async function initializeThinkingRoots({ view, plan, index }, collection, keys) {
  const owners = await view.getCreationOwners({ collection, keys });
  for (const key of keys) {
    if (owners.get(key) === null || (await plan.read(collection, key)) === null)
      await index.members(key).initialize();
  }
}

export async function initializeNewPartitionThinkingTurns(view, mutations) {
  const sources = new Map([
    ["turns", "turnOutbox"],
    ["turnOutbox", "turns"],
  ]);
  const created = mutations.filter(
    ({ collection, owner, remove }) => sources.has(collection) && owner === null && !remove,
  );
  if (!created.length) return;
  const plan = createPartitionIndexMutations(view, mutations);
  const index = bindPartitionThinkingIndex(plan);
  for (const [collection, entries] of Map.groupBy(created, ({ collection }) => collection)) {
    await initializeThinkingRoots(
      { view, plan, index },
      sources.get(collection),
      entries.map(({ key }) => key),
    );
  }
  await plan.apply();
}

async function updateThinkingMemberDifference(index, { turnScopeId, members, unchanged, delta }) {
  if (members.size === 0) return;
  const membership = index.members(turnScopeId);
  for (const member of members) {
    if (!unchanged?.has(member)) await membership.update(member, { delta });
  }
}

export async function indexPartitionThinkingMessages(index, transitions) {
  for (const { before, after } of transitions) {
    const previous = before === null ? new Set() : thinkingDetailMessageMembers(before.message);
    const next = after === null ? new Set() : thinkingDetailMessageMembers(after.message);
    const sameTurn = before?.message.turnScopeId === after?.message.turnScopeId;
    await updateThinkingMemberDifference(index, {
      turnScopeId: before?.message.turnScopeId,
      members: previous,
      unchanged: sameTurn ? next : null,
      delta: -1,
    });
    await updateThinkingMemberDifference(index, {
      turnScopeId: after?.message.turnScopeId,
      members: next,
      unchanged: sameTurn ? previous : null,
      delta: 1,
    });
  }
}

export async function indexPartitionThinkingEvent(
  index,
  { envelope, eventId, ordinal },
  initialize,
  removedThrough,
) {
  const visible = ordinal > removedThrough;
  const { turnScopeId } = envelope.identity;
  const member = visible ? thinkingDetailEventMember(envelope) : null;
  if (member !== null) await index.members(turnScopeId).update(member, { ordinal });
  const selectors = visible ? partitionThinkingEventSelectors(envelope) : [];
  if (!selectors.length && !initialize) return;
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
