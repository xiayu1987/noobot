/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readPartitionLatestThinking } from "./partition-outbox.js";
import { PartitionTransactions } from "./partition-transactions.js";

export function bindDisplayThinking(journal, scope, snapshot) {
  const turns = new Map();
  const transactions = new PartitionTransactions(journal);
  const readPage = (operation) => transactions.withCollectionReader(snapshot, operation);
  return (turnScopeId) => {
    if (!turns.has(turnScopeId)) {
      turns.set(
        turnScopeId,
        readPartitionLatestThinking(readPage, scope, snapshot, { turnScopeId }),
      );
    }
    return turns.get(turnScopeId);
  };
}

export function projectDisplayThinkingFacets(
  hasTimeline,
  {
    activityTimeline,
    interjection,
    toolEvents,
    latestTaskCheck,
    thinkingDetailCount,
    thinkingDetailGeneration,
  },
) {
  return {
    thinkingDetailCount,
    thinkingDetailGeneration,
    ...(hasTimeline ||
    thinkingDetailCount > 0 ||
    activityTimeline.length > 0 ||
    interjection !== null ||
    toolEvents.length > 0 ||
    latestTaskCheck !== undefined
      ? { hasThinkingDetails: true }
      : {}),
    ...(activityTimeline.length > 0 ? { activityTimeline } : {}),
    ...(toolEvents.length > 0 ? { toolEvents } : {}),
    ...(latestTaskCheck === undefined ? {} : { latestTaskCheck }),
    ...(interjection === null ? {} : { thinkingContentTimeline: [interjection] }),
  };
}
