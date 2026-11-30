/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { journalHeadPath } from "../../src/session/partition-storage/journal-io.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import { getFsAdapter, setFsAdapter } from "../../src/shared/storage/fs-adapter.js";
import {
  commitFixtureTransaction,
  createTransactionCase,
} from "../helpers/partition-journal-cases.js";
import { request, entityCacheTestLimits } from "./partition-transactions.test-helpers.js";

test("immutable slot retention spans collection pages while each query keeps its record budget", async (t) => {
  const { journal } = await createTransactionCase(t);
  const writer = new PartitionTransactions(journal);
  const count = journal.head.limits.pageRecords + 1;
  const value = "x".repeat(2000);
  for (let sequence = 1; sequence <= count; sequence += 1)
    await commitFixtureTransaction(
      writer,
      request(journal, sequence, [
        { collection: "messages", key: `m${sequence}`, owner: null, value },
      ]),
    );
  assert.ok(count * value.length > journal.head.limits.pageBytes);
  const readRecordSlots = journal.readRecordSlots.bind(journal);
  let slotReads = 0;
  journal.readRecordSlots = (query) => {
    slotReads += 1;
    return readRecordSlots(query);
  };
  await journal.usingSnapshot(async (snapshot) => {
    const read = (sequence) =>
      writer.getLatestMany({ snapshot, collection: "messages", keys: [`m${sequence}`] });
    for (let pass = 0; pass < 2; pass += 1)
      for (let sequence = 1; sequence <= count; sequence += 1)
        assert.equal((await read(sequence)).get(`m${sequence}`).value, value);
    assert.equal(slotReads, count);
    await assert.rejects(
      writer.getLatestMany({
        snapshot,
        collection: "messages",
        keys: Array.from({ length: count }, (_, index) => `m${index + 1}`),
      }),
      { code: "SESSION_QUERY_BUDGET" },
    );
    assert.equal(slotReads, count);
  });
});

test("immutable slot retention evicts old records at the byte budget", async (t) => {
  const cacheBytes = LENGTH_THRESHOLDS.sessionStorage.partitionEntityCacheBytes;
  const { journal } = await createTransactionCase(t, entityCacheTestLimits());
  const writer = new PartitionTransactions(journal);
  const value = "x".repeat(Math.floor(cacheBytes * 0.375));
  for (let sequence = 1; sequence <= 3; sequence += 1)
    await commitFixtureTransaction(
      writer,
      request(journal, sequence, [
        { collection: "messages", key: `m${sequence}`, owner: null, value },
      ]),
    );
  const readRecordSlots = journal.readRecordSlots.bind(journal);
  let slotReads = 0;
  journal.readRecordSlots = (query) => {
    slotReads += 1;
    return readRecordSlots(query);
  };
  await journal.usingSnapshot(async (snapshot) => {
    const read = async (sequence) => {
      const result = await writer.getLatestMany({
        snapshot,
        collection: "messages",
        keys: [`m${sequence}`],
      });
      assert.equal(result.get(`m${sequence}`).value, value);
    };
    for (const sequence of [1, 2, 3, 2, 3]) await read(sequence);
    assert.equal(slotReads, 3);
    await read(1);
    assert.equal(slotReads, 4);
  });
});

test("updated entities replace retained versions without evicting unchanged records", async (t) => {
  const { journal } = await createTransactionCase(t, { pageBytes: 4096 });
  const writer = new PartitionTransactions(journal);
  const collection = "messages";
  const value = "x".repeat(1200);
  const initial = await commitFixtureTransaction(
    writer,
    request(journal, 1, [
      { collection, key: "stable", owner: null, value },
      { collection, key: "changing", owner: null, value },
    ]),
  );
  const owner = initial.mutations[1].owner;
  const readRecordSlots = journal.readRecordSlots.bind(journal);
  let stableReads = 0;
  let changingReads = 0;
  journal.readRecordSlots = async (query) => {
    const slots = await readRecordSlots(query);
    for (const { mutation } of slots.values()) {
      if (mutation.key === "stable") stableReads += 1;
      if (mutation.key === "changing") changingReads += 1;
    }
    return slots;
  };
  const read = (key) =>
    journal.usingSnapshot(async (snapshot) => {
      const result = await writer.getLatestMany({ snapshot, collection, keys: [key] });
      return result.get(key).value;
    });
  assert.equal(await read("stable"), value);
  assert.equal(await read("changing"), value);
  for (let sequence = 2; sequence <= 5; sequence += 1) {
    const updated = `${sequence}${value}`;
    await commitFixtureTransaction(
      writer,
      request(journal, sequence, [{ collection, key: "changing", owner, value: updated }]),
    );
    assert.equal(await read("changing"), updated);
  }
  assert.equal(await read("stable"), value);
  assert.equal(stableReads, 1);
  assert.equal(changingReads, 1);
});

test("failed publication leaves retained entities unchanged and cold retry publishes the update", async (t) => {
  const { journal, root, sessionId } = await createTransactionCase(t, {}, { autoClose: false });
  const writer = new PartitionTransactions(journal);
  const collection = "messages";
  const key = "changing";
  const initial = await commitFixtureTransaction(
    writer,
    request(journal, 1, [{ collection, key, owner: null, value: "old" }]),
  );
  const update = request(journal, 2, [
    { collection, key, owner: initial.mutations[0].owner, value: "new" },
  ]);
  await journal.usingSnapshot(async (snapshot) => {
    const read = () => writer.getLatestMany({ snapshot, collection, keys: [key] });
    assert.equal((await read()).get(key).value, "old");
    const adapter = getFsAdapter();
    setFsAdapter({
      ...adapter,
      async rename(source, target) {
        if (String(target) === journalHeadPath(root))
          throw Object.assign(new Error("Injected publication failure"), { code: "EIO" });
        return adapter.rename(source, target);
      },
    });
    try {
      await assert.rejects(commitFixtureTransaction(writer, update), {
        code: "SESSION_COMMIT_UNCERTAIN",
      });
    } finally {
      setFsAdapter(adapter);
    }
    assert.equal((await read()).get(key).value, "old");
  });
  await assert.rejects(journal.close(), { code: "SESSION_COMMIT_UNCERTAIN" });
  const reopened = await PartitionJournal.open({ root, sessionId });
  t.after(() => reopened.close());
  const reader = new PartitionTransactions(reopened);
  assert.equal((await commitFixtureTransaction(reader, update)).replayed, false);
  assert.equal((await commitFixtureTransaction(reader, update)).replayed, true);
  await reopened.usingSnapshot(async (snapshot) => {
    assert.equal(
      (await reader.getLatestMany({ snapshot, collection, keys: [key] })).get(key).value,
      "new",
    );
  });
});

test("retained entity versions remain exact for concurrent old and current snapshots", async (t) => {
  const { journal } = await createTransactionCase(t);
  const writer = new PartitionTransactions(journal);
  const collection = "messages";
  const key = "changing";
  const initial = await commitFixtureTransaction(
    writer,
    request(journal, 1, [{ collection, key, owner: null, value: "old" }]),
  );
  await journal.usingSnapshot(async (oldSnapshot) => {
    await commitFixtureTransaction(
      writer,
      request(journal, 2, [{ collection, key, owner: initial.mutations[0].owner, value: "new" }]),
    );
    await journal.usingSnapshot(async (currentSnapshot) => {
      const read = async (snapshot) =>
        (await writer.getLatestMany({ snapshot, collection, keys: [key] })).get(key).value;
      for (let pass = 0; pass < 3; pass += 1) {
        assert.deepEqual(await Promise.all([read(oldSnapshot), read(currentSnapshot)]), [
          "old",
          "new",
        ]);
        assert.equal(await read(currentSnapshot), "new");
        assert.equal(await read(oldSnapshot), "old");
      }
    });
  });
});
