/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { displayThinkingEventKey } from "@noobot/event-protocol/activity-timeline";
import { authorityOutboxPositionKey } from "@noobot/event-protocol/outbox";
import {
  advancePartitionThinkingReference,
  partitionThinkingIndexKey,
} from "@noobot/session-protocol/partition-collections";
import {
  PARTITION_LIFECYCLE_HEADER,
  requirePartitionOutboxTail,
} from "@noobot/session-protocol/partition-transaction";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { partitionAuthorityEventRecord } from "../session/partition-storage/partition-event-visibility.js";
import { createPartitionIndexMutations } from "../session/partition-storage/partition-index-mutations.js";
import {
  commitPartitionUpgradeWindow,
  rebuildPartitionUpgradeWindows,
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
    async (...[, view]) => {
      const mutations = [];
      const plan = createPartitionIndexMutations(view, mutations);
      for (const { envelope, eventId, ordinal } of events) {
        const key = partitionThinkingIndexKey(envelope.identity.turnScopeId);
        const current = await plan.get("metadata", key);
        const thinkingKey = displayThinkingEventKey(envelope);
        if (thinkingKey === null && current !== null) continue;
        plan.set(
          "metadata",
          key,
          thinkingKey === null
            ? []
            : advancePartitionThinkingReference(current === null ? [] : current, {
                key: thinkingKey,
                eventId,
                ordinal,
              }),
        );
      }
      await plan.apply();
      return { action: "commit", mutations, result: {} };
    },
    "Thinking index upgrade was not committed",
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
  await rebuildPartitionUpgradeWindows(context, {
    count: tail,
    signal,
    rebuild: rebuildWindow,
  });
}
