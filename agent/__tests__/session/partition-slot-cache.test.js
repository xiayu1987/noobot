/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import {
  commitFixtureTransaction,
  createTransactionCase,
  observeDirectoryPageReads,
} from "../helpers/partition-journal-cases.js";
import { request, entityCacheTestLimits } from "./partition-transactions.test-helpers.js";

async function readMessage(writer, journal, snapshot) {
  const read = async (head) => {
    const values = await writer.getLatestMany({
      snapshot: head,
      collection: "messages",
      keys: ["m"],
    });
    return values.get("m").value;
  };
  return snapshot ? read(snapshot) : journal.usingSnapshot(read);
}

test("published reference reuse preserves unchanged entities and retained snapshots", async (t) => {
  const { journal } = await createTransactionCase(t);
  const writer = new PartitionTransactions(journal);
  const created = await commitFixtureTransaction(
    writer,
    request(journal, 1, [{ collection: "messages", key: "m", owner: null, value: "old" }]),
  );
  await journal.usingSnapshot(async (old) => {
    assert.equal(await readMessage(writer, journal, old), "old");
    await commitFixtureTransaction(
      writer,
      request(journal, 2, [
        { collection: "messages", key: "other", owner: null, value: "unrelated" },
      ]),
    );
    const warm = await observeDirectoryPageReads(async () => {
      assert.equal(await readMessage(writer, journal), "old");
    });
    assert.equal(warm.reads.length, 0);
    await commitFixtureTransaction(
      writer,
      request(journal, 3, [
        { collection: "messages", key: "m", owner: created.mutations[0].owner, value: "new" },
      ]),
    );
    assert.equal(await readMessage(writer, journal), "new");
    assert.equal(await readMessage(writer, journal, old), "old");
    assert.equal(await readMessage(writer, journal), "new");
  });
});

test("local partition slot reuse cannot establish session-wide latest references", async (t) => {
  const { journal } = await createTransactionCase(t, { partitionRecords: 1 });
  const writer = new PartitionTransactions(journal);
  const created = await commitFixtureTransaction(
    writer,
    request(journal, 1, [{ collection: "messages", key: "m", owner: null, value: "old" }]),
  );
  assert.equal(await readMessage(writer, journal), "old");
  await commitFixtureTransaction(
    writer,
    request(journal, 2, [
      { collection: "messages", key: "m", owner: created.mutations[0].owner, value: "new" },
    ]),
  );
  await journal.usingSnapshot(async (snapshot) => {
    const local = await writer.getMany({
      snapshot,
      partition: 0,
      collection: "messages",
      keys: ["m"],
    });
    assert.equal(local.get("m").value, "old");
    assert.equal(await readMessage(writer, journal, snapshot), "new");
  });
});

for (const localCommit of [false, true]) {
  test(`external publication invalidates references before ${localCommit ? "local commit" : "read"}`, async (t) => {
    const { journal, root, sessionId } = await createTransactionCase(t);
    const writer = new PartitionTransactions(journal);
    const created = await commitFixtureTransaction(
      writer,
      request(journal, 1, [{ collection: "messages", key: "m", owner: null, value: "old" }]),
    );
    assert.equal(await readMessage(writer, journal), "old");
    const external = await PartitionJournal.open({ root, sessionId });
    t.after(() => external.close());
    await commitFixtureTransaction(
      new PartitionTransactions(external),
      request(external, 2, [
        { collection: "messages", key: "m", owner: created.mutations[0].owner, value: "external" },
      ]),
    );
    if (localCommit)
      await commitFixtureTransaction(
        writer,
        request(journal, 3, [
          { collection: "messages", key: "other", owner: null, value: "unrelated" },
        ]),
      );
    assert.equal(await readMessage(writer, journal), "external");
  });
}

test("repeated entity reads survive a scan larger than the slot cache", async (t) => {
  const { journal } = await createTransactionCase(t, entityCacheTestLimits());
  const writer = new PartitionTransactions(journal);
  const value = "x".repeat(
    Math.floor(LENGTH_THRESHOLDS.sessionStorage.partitionEntityCacheBytes / 10),
  );
  for (let sequence = 1; sequence <= 20; sequence++)
    await commitFixtureTransaction(
      writer,
      request(journal, sequence, [
        { collection: "messages", key: `m${sequence}`, owner: null, value },
      ]),
    );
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
    await read("m1");
    await read("m1");
    for (let sequence = 2; sequence <= 20; sequence++) await read(`m${sequence}`);
    assert.equal(slotReads, 20);
    await read("m1");
    assert.equal(slotReads, 20);
    await read("m2");
    assert.equal(slotReads, 21);
  });
});

for (const [behavior, limits, value, expectedReads] of [
  ["retains entities across query pages", { pageRecords: 2 }, "x", 3],
  [
    "evicts entities at the byte budget",
    entityCacheTestLimits(),
    "x".repeat(Math.floor(LENGTH_THRESHOLDS.sessionStorage.partitionEntityCacheBytes * 0.375)),
    4,
  ],
]) {
  test(`immutable slot cache ${behavior}`, async (t) => {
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
      assert.equal(slotReads, expectedReads);
      await writer.withCollectionReader(snapshot, async (read) => {
        const found = await read({ collection: "messages", keys: ["m1"], includeOwner: true });
        assert.deepEqual(found.get("m1").owner, owners.get("m1"));
        assert.equal(found.get("m1").mutation.value, value);
      });
      assert.equal(slotReads, expectedReads);
    });
  });
}
