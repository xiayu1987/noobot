/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  PARTITION_ENTITY_DIRECTORY,
  partitionEntityEncodedPageMaximumBytes,
  partitionEntityPageCapacity,
} from "./partition-entity-page-budget.js";
import { partitionJournalHasCapacity } from "./partition-journal-capacity.js";
import { exactObject, positive } from "./partition-journal-fields.js";
import { PARTITION_JOURNAL_FRAME } from "./partition-journal-frame-layout.js";

export const PARTITION_JOURNAL_LIMIT_FIELDS = Object.freeze([
  "partitionBytes",
  "partitionRecords",
  "transactionBytes",
  "queueBytes",
  "batchBytes",
  "batchRecords",
  "batchWaitMs",
  "receiptBytes",
  "receiptRecords",
  "entityProjectionBytes",
  "entityProjectionRecords",
  "retentionRecords",
  "pageBytes",
  "queryReadBytes",
  "pageRecords",
  "quotaBytes",
  "quotaPartitions",
  "quotaInodes",
  "reserveBytes",
  "reserveInodes",
]);

export function requirePartitionJournalLimits(limits) {
  exactObject(limits, PARTITION_JOURNAL_LIMIT_FIELDS, "partition journal limits");
  for (const [key, value] of Object.entries(limits))
    if (key !== "batchWaitMs") positive(value, key);

  if (!Number.isSafeInteger(limits.batchWaitMs) || limits.batchWaitMs < 0)
    throw new TypeError("Invalid batchWaitMs");
  if (
    limits.transactionBytes <=
      PARTITION_JOURNAL_FRAME.headerBytes + PARTITION_JOURNAL_FRAME.trailer.length ||
    limits.transactionBytes > PARTITION_JOURNAL_FRAME.maxPayloadBytes ||
    limits.batchWaitMs > PARTITION_JOURNAL_FRAME.maxTimerMs ||
    limits.transactionBytes > limits.partitionBytes ||
    limits.transactionBytes > limits.batchBytes ||
    limits.batchBytes > limits.queueBytes ||
    limits.transactionBytes > limits.receiptBytes ||
    limits.transactionBytes > limits.pageBytes ||
    !Number.isSafeInteger(partitionCollectionReadMinimumBytes(limits)) ||
    limits.queryReadBytes < partitionCollectionReadMinimumBytes(limits) ||
    limits.transactionBytes > limits.entityProjectionBytes ||
    !partitionJournalHasCapacity(emptyJournalState(limits))
  )
    throw new TypeError("Inconsistent partition journal budgets");
  return Object.freeze({ ...limits });
}

export function partitionCollectionReadMinimumBytes(limits) {
  const directoryPaths = 3;
  const pagesPerNode = 2;
  const slotReads = 9;
  const directoryBytes =
    directoryPaths *
    Math.min(
      (PARTITION_ENTITY_DIRECTORY.maxLevel + 1) *
        pagesPerNode *
        partitionEntityEncodedPageMaximumBytes(limits),
      limits.quotaBytes,
    );
  const recordBytes =
    2 * PARTITION_JOURNAL_FRAME.directoryBytes +
    PARTITION_JOURNAL_FRAME.offsetBytes +
    limits.transactionBytes;
  return Math.max(limits.pageBytes, slotReads * (directoryBytes + recordBytes));
}

export function requireCollectionPageCapacity(limits) {
  if (partitionEntityPageCapacity(limits) < 4)
    throw new TypeError("Entity directory page budget requires fanout of at least four");
}

export function requirePartitionSessionStorageBudget(budget) {
  exactObject(budget, ["journalLimits", "maxJournals"], "partition session storage budget");
  positive(budget.maxJournals, "maxJournals");
  const journalLimits = requirePartitionJournalLimits(budget.journalLimits);
  requireCollectionPageCapacity(journalLimits);
  return Object.freeze({ journalLimits, maxJournals: budget.maxJournals });
}

export function emptyJournalState(limits) {
  const cursor = { partition: 0, offset: 0, sequence: 0 };
  return {
    sequence: 0,
    tail: { ...cursor },
    partitionRecords: 0,
    dataBytes: 0,
    receiptStart: { ...cursor },
    limits,
    entityDirectory: {
      identities: null,
      historicalOperations: null,
      latestUpdates: null,
      activeCollection: null,
      segment: 0,
      offset: 0,
      bytes: 0,
    },
    deferredEntityUpdates: null,
  };
}
