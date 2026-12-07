/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  authorityOutboxPositionKey,
  requireAuthorityOutboxTurnRange,
} from "@noobot/event-protocol/outbox";
import {
  bindPartitionThinkingIndex,
  indexPartitionThinkingEvent,
  indexPartitionThinkingMessages,
} from "../session/partition-storage/partition-thinking-index.js";
import {
  PARTITION_LIFECYCLE_HEADER,
  requirePartitionOutboxTail,
} from "@noobot/session-protocol/partition-transaction";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { thinkingDetailMessageMembers } from "@noobot/event-protocol/tool-timeline";
import { partitionAuthorityEventRecord } from "../session/partition-storage/partition-event-visibility.js";
import { createPartitionIndexMutations } from "../session/partition-storage/partition-index-mutations.js";
import {
  commitPartitionUpgradeWindow,
  rebuildPartitionUpgradeWindows,
  readPartitionUpgradeMessages,
} from "./partition-upgrade-windows.js";

async function rebuildWindow(context, after, length) {
  const { journal, transactions, source } = context;
  const { snapshot, events } = await journal.withPublicationSnapshot(async (snapshot) => ({
    snapshot,
    events: await transactions.withCollectionReader(snapshot, async (read) => {
      const keys = Array.from(Array(length).keys(), (index) =>
        authorityOutboxPositionKey(after + index + 1),
      );
      const order = await read({ collection: "eventOrder", keys });
      const ids = keys.map((key) => order.get(key)?.value);
      if (ids.some((id) => typeof id !== "string" || !id))
        throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Missing upgrade event position");
      const records = await read({ collection: "events", keys: ids });
      return ids.map((id, index) => {
        const event = partitionAuthorityEventRecord(records.get(id)?.value, id, source.scope);
        if (event.ordinal !== after + index + 1)
          throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Upgrade event position mismatch");
        return event;
      });
    }),
  }));
  await commitPartitionUpgradeWindow(
    context,
    snapshot,
    async (view) => {
      const mutations = [];
      const plan = createPartitionIndexMutations(view, mutations);
      const index = bindPartitionThinkingIndex(plan);
      const turnIds = [...new Set(events.map(({ envelope }) => envelope.identity.turnScopeId))];
      const ranges = await plan.getMany("turnOutbox", turnIds);
      for (const turnScopeId of turnIds) {
        requireAuthorityOutboxTurnRange(ranges.get(turnScopeId), turnScopeId, context.tail);
        await index.members(turnScopeId).initialize();
      }
      for (const event of events) {
        const { removedThrough } = ranges.get(event.envelope.identity.turnScopeId);
        await indexPartitionThinkingEvent(index, event, true, removedThrough);
      }
      await plan.apply();
      return mutations;
    },
    "Thinking index upgrade was not committed",
  );
}

async function rebuildMessageWindow(context, after, length) {
  const { snapshot, records } = await readPartitionUpgradeMessages(context, after, length);
  const sources = records.filter(
    ({ turnOrdinal, message }) =>
      turnOrdinal === 1 || thinkingDetailMessageMembers(message).size > 0,
  );
  if (!sources.length) return;
  await commitPartitionUpgradeWindow(
    context,
    snapshot,
    async (view) => {
      const mutations = [];
      const plan = createPartitionIndexMutations(view, mutations);
      const index = bindPartitionThinkingIndex(plan);
      for (const {
        message: { turnScopeId },
      } of sources)
        await index.members(turnScopeId).initialize();
      await indexPartitionThinkingMessages(
        index,
        sources.map((after) => ({ before: null, after })),
      );
      await plan.apply();
      return mutations;
    },
    "Thinking message index upgrade was not committed",
  );
}

export async function rebuildPartitionThinkingReferences(context, signal) {
  const { journal, transactions } = context;
  const tail = await journal.withPublicationSnapshot((snapshot) =>
    transactions.withCollectionReader(snapshot, async (read) => {
      const { collection, key } = PARTITION_LIFECYCLE_HEADER;
      return requirePartitionOutboxTail((await read({ collection, keys: [key] })).get(key)?.value);
    }),
  );
  await rebuildPartitionUpgradeWindows(
    { ...context, tail },
    {
      count: tail,
      signal,
      rebuild: rebuildWindow,
    },
  );
  await rebuildPartitionUpgradeWindows(context, {
    count: context.source.count,
    signal,
    rebuild: rebuildMessageWindow,
  });
}
