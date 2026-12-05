/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { open } from "node:fs/promises";
import { test } from "node:test";
import { PARTITION_COLLECTION_FRAME } from "@noobot/session-protocol/partition-journal";
import {
  journalPartitionPath,
  readJournalCollectionFrame,
  readJournalFrameSlots,
} from "../../src/session/partition-storage/journal-io.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import {
  commitFixtureTransaction,
  createTransactionCase,
} from "../helpers/partition-journal-cases.js";
import { request } from "./partition-transactions.test-helpers.js";

test("interrupted slot ranges retain bounded tables and remain readable after eviction", async (t) => {
  const { journal, root } = await createTransactionCase(t, { transactionBytes: 8192 });
  const count = 24;
  const value = "x".repeat(100);
  const mutations = Array.from({ length: count }, (_, index) => ({
    collection: "messages",
    key: `m${index}`,
    owner: null,
    value,
  }));
  const committed = await commitFixtureTransaction(
    new PartitionTransactions(journal),
    request(journal, 1, mutations),
  );
  const handle = await open(journalPartitionPath(root, committed.reference.partition), "r");
  t.after(() => handle.close());
  const range = {
    offset: 0,
    end: journal.head.tail.offset,
    limits: journal.head.limits,
    work: journal.work,
    remainingBytes: journal.head.limits.transactionBytes,
  };
  const frame = await readJournalCollectionFrame(handle, range);
  const position = { epoch: committed.reference.epoch, sequence: committed.reference.sequence };
  const failure = new Error("Stop before reading slot bodies");
  let attemptedTableBytes = 0;
  for (let first = 0; first < count; first += 1) {
    for (let length = 1; length <= count - first; length += 1) {
      let remaining = length * PARTITION_COLLECTION_FRAME.slotBytes;
      attemptedTableBytes += remaining;
      await assert.rejects(
        readJournalFrameSlots(handle, {
          range: {
            ...range,
            readBudget: {
              consume(bytes) {
                if (bytes > remaining) throw failure;
                remaining -= bytes;
              },
            },
          },
          position,
          slots: Array.from({ length }, (_, index) => first + index),
          validatedFrame: frame,
        }),
        (error) => error === failure,
      );
      assert.ok(frame.slotTables.bytes <= range.limits.transactionBytes);
    }
  }
  assert.ok(attemptedTableBytes > range.limits.transactionBytes);
  const { slotRecords } = await readJournalFrameSlots(handle, {
    range,
    position,
    slots: Array.from({ length: count }, (_, index) => index),
    validatedFrame: frame,
  });
  assert.deepEqual(
    [...slotRecords.values()].map(({ mutation }) => mutation),
    mutations,
  );
});
