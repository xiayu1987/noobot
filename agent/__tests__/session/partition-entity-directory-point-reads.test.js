/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import { partitionEntityKey } from "@noobot/session-protocol/partition-transaction";
import { partitionEntityUpdateSequence } from "@noobot/session-protocol/partition-entity-directory";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import { lookupPartitionCreationEntries } from "../../src/session/partition-storage/partition-entity-directory.js";
import {
  EntityDirectoryAppend,
  readEntityDirectoryNode,
} from "../../src/session/partition-storage/entity-directory-io.js";
import { getFsAdapter, setFsAdapter } from "../../src/shared/storage/fs-adapter.js";
import {
  commitFixtureTransaction,
  createTransactionCase,
  wrapHandle,
} from "../helpers/partition-journal-cases.js";

for (const fail of [false, true]) {
  test(`directory point reads bound parallelism and drain failures (failure=${fail})`, async (t) => {
    const { journal } = await createTransactionCase(t);
    await commitFixtureTransaction(new PartitionTransactions(journal), {
      epoch: journal.head.epoch,
      sequence: 1,
      expectedGeneration: 0,
      operationId: "point-reads",
      input: {},
      mutations: [{ collection: "messages", key: "seed", owner: null, value: "seed" }],
      result: null,
    });
    const seed = await readEntityDirectoryNode(
      journal,
      journal.head,
      journal.head.entityDirectory.identities.position,
    );
    const entry = seed.entries[0][1];
    const concurrency = QUANTITY_THRESHOLDS.partitionStorage.recordReadConcurrency;
    const keys = Array.from(
      { length: concurrency * 2 + 1 },
      (_, i) => `point-${String(i).padStart(3, "0")}`,
    );
    const writer = new EntityDirectoryAppend(journal, journal.head);
    const leaves = keys.map((key) => {
      const bound = partitionEntityKey("messages", key);
      const position = writer.append({ ...seed, entries: [[bound, entry]] });
      return [bound, position, partitionEntityUpdateSequence(entry)];
    });
    const root = writer.append({ ...seed, level: 1, entries: leaves });
    writer.directory.identities = { level: 1, position: root };
    const snapshot = structuredClone(journal.head);
    writer.plan(snapshot);
    await writer.persist();
    const cold = { root: journal.root, work: journal.work };
    const previous = getFsAdapter();
    let active = 0;
    let peak = 0;
    let leafReads = 0;
    const failure = new Error("point-read failure");
    const firstBatch = Promise.withResolvers();
    const offsets = new Set(leaves.map(([, position]) => position.offset));
    setFsAdapter({
      ...previous,
      async open(file, flags, ...args) {
        const handle = await previous.open(file, flags, ...args);
        if (flags !== "r" || !String(file).endsWith(".pages")) return handle;
        return wrapHandle(handle, {
          async read(buffer, offset, length, position) {
            if (!offsets.has(position)) return handle.read(buffer, offset, length, position);
            leafReads += 1;
            active += 1;
            peak = Math.max(peak, active);
            try {
              if (leafReads === concurrency) firstBatch.resolve();
              await firstBatch.promise;
              if (fail && position === leaves[0][1].offset) throw failure;
              return await handle.read(buffer, offset, length, position);
            } finally {
              active -= 1;
            }
          },
        });
      },
    });
    try {
      const result = lookupPartitionCreationEntries(cold, {
        snapshot,
        collection: "messages",
        keys,
      });
      if (fail) {
        await assert.rejects(result, (error) => error === failure);
        assert.equal(leafReads, concurrency, "failure must not schedule another batch");
      } else {
        const entries = await result;
        assert.deepEqual([...entries.keys()], keys);
        for (const value of entries.values()) assert.deepEqual(value, entry);
        assert.equal(leafReads, keys.length);
      }
      assert.equal(active, 0, "no read may escape the failed snapshot operation");
      assert.equal(peak, concurrency);
    } finally {
      setFsAdapter(previous);
    }
  });
}
