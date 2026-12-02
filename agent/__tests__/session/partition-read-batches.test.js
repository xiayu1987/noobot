/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import {
  commitFixtureTransaction,
  createTransactionCase,
} from "../helpers/partition-journal-cases.js";
import { createAt } from "./partition-transactions.test-helpers.js";

test("failed slot batches drain before returning and do not retain partial mutation cache", async (t) => {
  const { journal, root, sessionId } = await createTransactionCase(t);
  const writer = new PartitionTransactions(journal);
  await commitFixtureTransaction(writer, createAt(journal, 1));
  await commitFixtureTransaction(writer, createAt(journal, 2));
  const cold = await PartitionJournal.open({ root, sessionId });
  t.after(() => cold.close());
  const reader = new PartitionTransactions(cold);
  const load = cold.readRecordSlots.bind(cold);
  const release = Promise.withResolvers();
  const started = Promise.withResolvers();
  const failure = new Error("slot batch failed");
  const reads = [];
  let injectFailure = true;
  let finished = false;
  t.mock.method(cold, "readRecordSlots", async (options) => {
    reads.push(options.reference.sequence);
    if (reads.length === 2) started.resolve();
    if (injectFailure && options.reference.sequence === 2) throw failure;
    const slots = await load(options);
    if (injectFailure) await release.promise;
    return slots;
  });
  const read = () =>
    cold.usingSnapshot((snapshot) =>
      reader.getLatestMany({
        snapshot,
        collection: "messages",
        keys: ["m1", "m2"],
      }),
    );
  const checking = assert.rejects(read(), (error) => {
    finished = true;
    return error === failure;
  });
  await started.promise;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(finished, false);
  release.resolve();
  await checking;
  assert.deepEqual(reads, [1, 2]);
  injectFailure = false;
  const values = await read();
  assert.equal(values.get("m1").value, 1);
  assert.equal(values.get("m2").value, 2);
  assert.deepEqual(reads, [1, 2, 1, 2], "a failed batch must not populate the mutation cache");
  await read();
  assert.deepEqual(reads, [1, 2, 1, 2], "a successful batch must retain the normal cache");
});
