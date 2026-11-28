/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import {
  commitFixtureTransaction,
  createTransactionCase,
} from "../helpers/partition-journal-cases.js";
import { request } from "./partition-transactions.test-helpers.js";

for (const [boundary, limits, value] of [
  ["slots", { pageRecords: 2 }, "x"],
  ["bytes", { pageBytes: 4096 }, "x".repeat(2400)],
]) {
  test(`immutable slot cache evicts versions at the ${boundary} limit`, async (t) => {
    const { journal } = await createTransactionCase(t, limits);
    const writer = new PartitionTransactions(journal);
    const owners = new Map();
    for (let sequence = 1; sequence <= 3; sequence += 1) {
      const [created] = (
        await commitFixtureTransaction(
          writer,
          request(journal, sequence, [
            { collection: "messages", key: `m${sequence}`, owner: null, value },
          ]),
        )
      ).mutations;
      owners.set(`m${sequence}`, created.owner);
    }
    let slotReads = 0;
    const readRecordSlots = journal.readRecordSlots.bind(journal);
    journal.readRecordSlots = (query) => {
      slotReads += 1;
      return readRecordSlots(query);
    };
    await journal.usingSnapshot(async (snapshot) => {
      const read = async (key) => {
        const found = await writer.getLatestMany({ snapshot, collection: "messages", keys: [key] });
        assert.equal(found.get(key).value, value);
      };
      for (const key of ["m1", "m2", "m3"]) await read(key);
      assert.equal(slotReads, 3);
      await read("m3");
      assert.equal(slotReads, 3);
      await read("m1");
      assert.equal(slotReads, 4);
      await writer.withCollectionReader(snapshot, async (read) => {
        const found = await read({ collection: "messages", keys: ["m1"], includeOwner: true });
        assert.deepEqual(found.get("m1").owner, owners.get("m1"));
        assert.equal(found.get("m1").mutation.value, value);
      });
      assert.equal(slotReads, 4);
    });
  });
}
