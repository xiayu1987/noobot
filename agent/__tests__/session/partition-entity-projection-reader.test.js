/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PARTITION_ENTITY_DIRECTORY } from "@noobot/session-protocol/partition-entity-directory";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import { getFsAdapter, setFsAdapter } from "../../src/shared/storage/fs-adapter.js";
import {
  commitFixtureTransaction,
  createTransactionCase,
  wrapHandle,
} from "../helpers/partition-journal-cases.js";

for (const fail of [false, true]) {
  test(`deferred projection shares and closes its catalog readers (failure=${fail})`, async (t) => {
    const { journal, root, sessionId } = await createTransactionCase(t);
    const transactions = new PartitionTransactions(journal);
    const owners = [];
    let sequence = 0;
    const batches = Math.ceil(PARTITION_ENTITY_DIRECTORY.maxEntries / 4) + 2;
    for (let batch = 0; batch < batches; batch += 1) {
      const keys = Array.from({ length: 4 }, (_, i) => `message-${batch}-${i}`);
      const created = await commitFixtureTransaction(transactions, {
        epoch: journal.head.epoch,
        sequence: ++sequence,
        expectedGeneration: sequence - 1,
        operationId: `create-${batch}`,
        input: {},
        mutations: keys.map((key) => ({ collection: "messages", key, owner: null, value: key })),
        result: null,
      });
      owners.push(...created.mutations.map(({ key, owner }) => ({ key, owner })));
    }
    for (let batch = 0; batch < owners.length; batch += 4) {
      await commitFixtureTransaction(transactions, {
        epoch: journal.head.epoch,
        sequence: ++sequence,
        expectedGeneration: sequence - 1,
        operationId: `update-${batch}`,
        input: {},
        mutations: owners.slice(batch, batch + 4).map(({ key, owner }) => ({
          collection: "messages",
          key,
          owner,
          value: `updated-${key}`,
        })),
        result: null,
      });
    }
    await journal.close();
    const cold = await PartitionJournal.open({ root, sessionId });
    t.after(() => cold.close());
    assert.notEqual(cold.head.deferredEntityUpdates, null);
    assert.ok(cold.head.entityDirectory.activeCollection.level > 0, "exercise a multi-page tree");
    const previous = getFsAdapter();
    const opened = new Map();
    const closed = new Set();
    let reads = 0;
    let handles = 0;
    const failure = new Error("projection read failed");
    setFsAdapter({
      ...previous,
      async open(file, flags, ...args) {
        const handle = await previous.open(file, flags, ...args);
        if (flags !== "r" || !String(file).endsWith(".pages")) return handle;
        const id = handles++;
        opened.set(file, (opened.get(file) ?? 0) + 1);
        return wrapHandle(handle, {
          async read(...readArgs) {
            reads += 1;
            if (fail && reads === 2) throw failure;
            return handle.read(...readArgs);
          },
          async close() {
            closed.add(id);
            return handle.close();
          },
        });
      },
    });
    try {
      const projection = new PartitionTransactions(cold).projectLatestUpdates();
      if (fail) await assert.rejects(projection, (error) => error === failure);
      else {
        assert.deepEqual(await projection, { sequence, projected: true });
        assert.ok(reads > 1, "exercise multiple catalog page reads");
        assert.ok(handles < reads, "projection must reuse handles across page reads");
        assert.ok(
          [...opened.values()].every((count) => count === 1),
          JSON.stringify([...opened]),
        );
      }
      assert.equal(closed.size, handles, "all projection handles must close before returning");
    } finally {
      setFsAdapter(previous);
    }
  });
}
