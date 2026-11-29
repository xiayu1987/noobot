/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import { readEntityDirectoryNode } from "../../src/session/partition-storage/entity-directory-io.js";
import { getFsAdapter, setFsAdapter } from "../../src/shared/storage/fs-adapter.js";
import {
  commitFixtureTransaction,
  createTransactionCase,
  wrapHandle,
} from "../helpers/partition-journal-cases.js";

for (const fail of [false, true]) {
  test(`concurrent entity page reads share physical I/O and release failures (failure=${fail})`, async (t) => {
    const { journal } = await createTransactionCase(t);
    await commitFixtureTransaction(new PartitionTransactions(journal), {
      epoch: journal.head.epoch,
      sequence: 1,
      expectedGeneration: 0,
      operationId: "concurrent-pages",
      input: {},
      mutations: [{ collection: "messages", key: "seed", owner: null, value: "seed" }],
      result: null,
    });
    const snapshot = journal.head;
    const position = snapshot.entityDirectory.identities.position;
    const expected = await readEntityDirectoryNode(journal, snapshot, position);
    const cold = { root: journal.root, work: journal.work };
    const previous = getFsAdapter();
    const failure = new Error("shared page read failed");
    let reads = 0;
    let opened = 0;
    let closed = 0;
    const consumed = Array(6).fill(0);
    let injectFailure = fail;
    setFsAdapter({
      ...previous,
      async open(file, flags, ...args) {
        const handle = await previous.open(file, flags, ...args);
        if (flags !== "r" || !String(file).endsWith(".pages")) return handle;
        opened += 1;
        return wrapHandle(handle, {
          async read(...args) {
            reads += 1;
            await delay(10);
            if (injectFailure) throw failure;
            return handle.read(...args);
          },
          async close() {
            closed += 1;
            return handle.close();
          },
        });
      },
    });
    try {
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, (_, index) =>
          readEntityDirectoryNode(cold, snapshot, position, {
            consume(bytes) {
              consumed[index] += bytes;
            },
          }),
        ),
      );
      assert.equal(reads, 1, "same snapshot page must be read only once while in flight");
      assert.deepEqual(
        consumed,
        [position.bytes, 0, 0, 0, 0, 0],
        "physical I/O belongs to its initiating query budget, as with a cached page",
      );
      assert.equal(closed, opened, "all handles must close before the shared operation returns");
      for (const result of results) {
        if (fail) {
          assert.equal(result.status, "rejected");
          assert.equal(result.reason, failure);
        } else {
          assert.equal(result.status, "fulfilled");
          assert.deepEqual(result.value, expected);
        }
      }
      injectFailure = false;
      assert.deepEqual(await readEntityDirectoryNode(cold, snapshot, position), expected);
      assert.equal(
        reads,
        fail ? 2 : 1,
        "failure must be removed, successful data uses the existing cache",
      );
      assert.equal(closed, opened, "retry handles must also close");
    } finally {
      setFsAdapter(previous);
    }
  });
}
