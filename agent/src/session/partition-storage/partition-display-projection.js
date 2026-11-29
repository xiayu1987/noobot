/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { buildSessionDisplayProjectionFromEntries } from "../session-summary-builders/session-display-summary.js";
import { buildSessionDisplayEntries } from "../session-summary-builders/display-message-list.js";
import { readPartitionSessionSource } from "./partition-session-source.js";
import { readPartitionDisplaySources } from "./partition-display-sources.js";
import { bindDisplayThinking, projectDisplayThinkingFacets } from "./partition-display-thinking.js";

export async function readPartitionDisplayProjection(options) {
  return options.journal.withRecordReader(options.snapshot, () => readDisplayProjection(options));
}

async function readDisplayProjection(options) {
  const ordinals = new Map();
  const thinkingTurns = new Set();
  const source = await readPartitionSessionSource({
    ...options,
    readMessagePage: async () => {
      const records = await readPartitionDisplaySources({ ...options, thinkingTurns });
      for (const { message, ordinal } of records) ordinals.set(message.messageUid, ordinal);
      return { records, nextCursor: null };
    },
  });
  const counts = await options.messages.readDisplaySourceCounts({ snapshot: options.snapshot });
  const entries = buildSessionDisplayEntries({
    messages: source.messages,
    lifecycle: source.turnLifecycle,
    thinkingTurns,
    includeThinkingTimeline: options.includeThinkingTimeline,
    selectSourceOrdinal: (message) => ordinals.get(message.messageUid),
  });
  const { journal, scope, snapshot } = options;
  const readThinking = bindDisplayThinking(journal, scope, snapshot);
  for (const { row: message } of entries) {
    if (message.role !== "assistant") continue;
    const thinking = await readThinking(message.turnScopeId);
    const facets = projectDisplayThinkingFacets(message.hasThinkingDetails, thinking);
    if (message.activityTimeline !== undefined) delete facets.activityTimeline;
    Object.assign(message, facets);
  }
  return buildSessionDisplayProjectionFromEntries(source, counts, entries);
}
