/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { assertPartitionSessionScope } from "@noobot/session-protocol/partition-transaction";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { readSessionOrderRecords } from "../session/partition-storage/partition-message-reader.js";

export async function readPartitionUpgradeMessages(context, after, limit) {
  const { journal, transactions, source } = context;
  return journal.withPublicationSnapshot(async (snapshot) => ({
    snapshot,
    records: await transactions.withCollectionReader(snapshot, (read) =>
      readSessionOrderRecords({
        read,
        snapshot,
        scope: source.scope,
        count: source.count,
        page: { after },
        limit,
      }),
    ),
  }));
}

export async function commitPartitionUpgradeWindow(context, snapshot, prepare, failureMessage) {
  const { transactions, source } = context;
  const outcome = await transactions.commit(
    {
      epoch: snapshot.epoch,
      expectedGeneration: snapshot.sequence,
      operationId: randomUUID(),
      input: {},
    },
    {
      validateScope: (snapshot) =>
        assertPartitionSessionScope(snapshot, source.metadata, source.scope),
      prepare: async (...[, view]) => {
        const mutations = await prepare(view);
        return mutations.length
          ? { action: "commit", mutations, result: null }
          : { action: "abort", result: null };
      },
    },
  );
  if (outcome.status !== "committed" && outcome.status !== "aborted")
    throw partitionJournalError("SESSION_STORAGE_UPGRADE_BLOCKED", failureMessage);
}

export async function rebuildPartitionUpgradeWindows(context, { count, signal, rebuild }) {
  async function rebuildWindow(after, limit) {
    signal?.throwIfAborted();
    try {
      await rebuild(context, after, limit);
    } catch (error) {
      if (
        !["SESSION_TRANSACTION_BUDGET", "SESSION_QUERY_BUDGET"].includes(error.code) ||
        limit <= 1
      )
        throw error;
      const half = Math.floor(limit / 2);
      await rebuildWindow(after, half);
      await rebuildWindow(after + half, limit - half);
    }
  }
  const limit = context.journal.head.limits.pageRecords;
  for (let after = 0; after < count; after += limit) {
    await rebuildWindow(after, Math.min(limit, count - after));
  }
}
