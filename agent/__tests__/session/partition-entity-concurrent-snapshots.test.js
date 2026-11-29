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

test("in-flight entity pages remain scoped to their journal and captured snapshot", async (t) => {
  const { journal } = await createTransactionCase(t);
  await commitFixtureTransaction(new PartitionTransactions(journal), {
    epoch: journal.head.epoch,
    sequence: 1,
    expectedGeneration: 0,
    operationId: "snapshot-pages",
    input: {},
    mutations: [{ collection: "messages", key: "seed", owner: null, value: "seed" }],
    result: null,
  });
  const snapshot = journal.head;
  const position = snapshot.entityDirectory.identities.position;
  const expected = await readEntityDirectoryNode(journal, snapshot, position);
  const captures = [snapshot, structuredClone(snapshot)];
  const journals = Array.from({ length: 2 }, () => ({ root: journal.root, work: journal.work }));
  const previous = getFsAdapter();
  let reads = 0;
  setFsAdapter({
    ...previous,
    async open(file, flags, ...args) {
      const handle = await previous.open(file, flags, ...args);
      if (flags !== "r" || !String(file).endsWith(".pages")) return handle;
      return wrapHandle(handle, {
        async read(...args) {
          reads++;
          await delay(10);
          return handle.read(...args);
        },
      });
    },
  });
  try {
    const results = await Promise.all(
      journals.flatMap((journal) =>
        captures.flatMap((snapshot) =>
          Array.from({ length: 2 }, () => readEntityDirectoryNode(journal, snapshot, position)),
        ),
      ),
    );
    assert.equal(reads, 4, "independent journal/snapshot scopes must not join pending reads");
    for (const node of results) assert.deepEqual(node, expected);
    const cold = { root: journal.root, work: journal.work };
    const failure = new Error("budget exhausted");
    await assert.rejects(
      readEntityDirectoryNode(cold, snapshot, position, {
        consume() {
          throw failure;
        },
      }),
      (error) => error === failure,
    );
    assert.equal(reads, 4, "budget rejection must happen before physical I/O");
    assert.deepEqual(await readEntityDirectoryNode(cold, snapshot, position), expected);
    assert.equal(reads, 5, "rejected pending budget must not poison retries");
  } finally {
    setFsAdapter(previous);
  }
});
