/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { createPartitionCollectionReadBudget } from "@noobot/session-protocol/partition-collection-query";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import {
  EntityDirectoryAppend,
  entityDirectoryPageDependencies,
  readEntityDirectoryNode,
} from "../../src/session/partition-storage/entity-directory-io.js";
import {
  commitFixtureTransaction,
  createTransactionCase,
  observeDirectoryPageReads,
} from "../helpers/partition-journal-cases.js";
import { createAt } from "./partition-transactions.test-helpers.js";

async function collectPages(journal, snapshot, position, pages) {
  const key = JSON.stringify(position);
  if (pages.has(key)) return;
  const page = await readEntityDirectoryNode(
    journal,
    snapshot,
    position,
    createPartitionCollectionReadBudget(snapshot),
  );
  pages.set(key, { position, page });
  for (const dependency of entityDirectoryPageDependencies(page))
    await collectPages(journal, snapshot, dependency, pages);
}

test("independent query budgets share bounded directory pages only within their journal snapshot", async (t) => {
  const { journal, root, sessionId } = await createTransactionCase(t, {
    pageRecords: 1,
    pageBytes: 4096,
  });
  const writer = new PartitionTransactions(journal);
  for (let sequence = 1; sequence <= 256; sequence++)
    await commitFixtureTransaction(writer, createAt(journal, sequence));
  await journal.close();
  const cold = await PartitionJournal.open({ root, sessionId });
  t.after(() => cold.close());
  await cold.usingSnapshot(async (snapshot) => {
    const pages = new Map();
    await collectPages(cold, snapshot, snapshot.entityDirectory.identities.position, pages);
    assert.ok(pages.size > snapshot.limits.pageRecords);
    const bytes = [...pages.values()].reduce((sum, { position }) => sum + position.bytes, 0);
    assert.ok(bytes > snapshot.limits.pageBytes);
    assert.ok(bytes <= LENGTH_THRESHOLDS.sessionStorage.partitionDirectoryCacheBytes);
    const { reads } = await observeDirectoryPageReads(async () => {
      for (const { position, page } of pages.values())
        assert.deepEqual(
          await readEntityDirectoryNode(
            cold,
            snapshot,
            position,
            createPartitionCollectionReadBudget(snapshot),
          ),
          page,
        );
    });
    assert.deepEqual(reads, []);
    const independent = await PartitionJournal.open({ root, sessionId });
    t.after(() => independent.close());
    const observed = await observeDirectoryPageReads(() =>
      independent.usingSnapshot(async (other) => {
        const root = await readEntityDirectoryNode(
          independent,
          other,
          other.entityDirectory.identities.position,
          createPartitionCollectionReadBudget(other),
        );
        assert.deepEqual(
          root,
          pages.get(JSON.stringify(snapshot.entityDirectory.identities.position)).page,
        );
      }),
    );
    assert.ok(observed.reads.length > 0);
  });
});

test("directory replacements retain stable pages and preserve evicted snapshot pages", async (t) => {
  const { journal } = await createTransactionCase(t, { pageBytes: 4096 });
  await commitFixtureTransaction(new PartitionTransactions(journal), createAt(journal, 1));
  let original = structuredClone(journal.head);
  let snapshot = original;
  const stable = snapshot.entityDirectory.identities.position;
  const stableNode = await readEntityDirectoryNode(journal, snapshot, stable);
  let oldPosition = snapshot.entityDirectory.activeCollection.position;
  let oldNode = await readEntityDirectoryNode(journal, snapshot, oldPosition);
  let previous = oldPosition;
  let prior = oldNode;
  for (let index = 0; index < 100; index += 1) {
    const writer = new EntityDirectoryAppend(journal, snapshot);
    const next = {
      ...prior,
      entries: prior.entries.map(([key, entry]) => [key, { ...entry }]),
    };
    const position = writer.appendReplacementIfFits(next, previous, prior);
    assert.ok(position);
    writer.directory.activeCollection = { level: next.level, position };
    const head = structuredClone(snapshot);
    writer.plan(head);
    await writer.persist();
    writer.cachePublishedPages(head);
    snapshot = head;
    previous = position;
    prior = next;
    if (index === 0) {
      original = structuredClone(snapshot);
      oldPosition = position;
      oldNode = next;
      assert.notDeepEqual(oldPosition, stable);
      await readEntityDirectoryNode(journal, snapshot, stable);
    }
  }
  const stableRead = await observeDirectoryPageReads(() =>
    readEntityDirectoryNode(journal, snapshot, stable),
  );
  assert.deepEqual(stableRead.result, stableNode);
  assert.deepEqual(stableRead.reads, []);
  const oldRead = await observeDirectoryPageReads(() =>
    readEntityDirectoryNode(journal, original, oldPosition),
  );
  assert.deepEqual(oldRead.result, oldNode);
  assert.ok(oldRead.reads.length > 0);
  assert.deepEqual(await readEntityDirectoryNode(journal, snapshot, previous), prior);
});

test("forked and compacted replacements preserve page heat across historical scans", async (t) => {
  const { journal } = await createTransactionCase(t, { pageBytes: 4096 });
  await commitFixtureTransaction(new PartitionTransactions(journal), createAt(journal, 1));
  let snapshot = structuredClone(journal.head);
  let position = snapshot.entityDirectory.activeCollection.position;
  const node = await readEntityDirectoryNode(journal, snapshot, position);
  const history = [];
  for (let index = 0; index < 100; index += 1) {
    history.push({ snapshot, position });
    let writer = new EntityDirectoryAppend(journal, snapshot);
    writer.append({ ...node });
    position = writer.appendReplacementIfFits({ ...node }, position, node);
    writer.directory.activeCollection = { level: node.level, position };
    writer = writer.fork();
    position = writer.appendReplacementIfFits({ ...node }, position, node);
    writer.directory.activeCollection = { level: node.level, position };
    const next = structuredClone(snapshot);
    writer.plan(next);
    assert.equal(writer.pages.size, 1);
    assert.notDeepEqual(next.entityDirectory.activeCollection.position, position);
    await writer.persist();
    writer.cachePublishedPages(next);
    snapshot = next;
    position = next.entityDirectory.activeCollection.position;
  }
  for (const retained of history)
    assert.deepEqual(
      await readEntityDirectoryNode(journal, retained.snapshot, retained.position),
      node,
    );
  const observed = await observeDirectoryPageReads(() =>
    readEntityDirectoryNode(journal, snapshot, position),
  );
  assert.deepEqual(observed.result, node);
  assert.deepEqual(observed.reads, []);
});

test("directory splits retire replaced parent pages without changing retained snapshots", async (t) => {
  const { journal } = await createTransactionCase(t, {
    pageBytes: 64 * 1024,
    partitionBytes: 4 * 1024 * 1024,
    partitionRecords: 4096,
  });
  const writer = new PartitionTransactions(journal);
  for (let sequence = 1; sequence <= 128; sequence += 1)
    await commitFixtureTransaction(writer, createAt(journal, sequence));
  await journal.usingSnapshot(async (original) => {
    const position = original.entityDirectory.identities.position;
    const prior = await readEntityDirectoryNode(journal, original, position);
    for (let sequence = 129; sequence <= 1024; sequence += 1)
      await commitFixtureTransaction(writer, createAt(journal, sequence));
    await journal.usingSnapshot(async (current) => {
      const pages = new Map();
      await collectPages(journal, current, current.entityDirectory.identities.position, pages);
      assert.ok(
        current.entityDirectory.identities.level > original.entityDirectory.identities.level,
      );
      assert.equal(pages.has(JSON.stringify(position)), false);
      const observed = await observeDirectoryPageReads(() =>
        readEntityDirectoryNode(journal, original, position),
      );
      assert.deepEqual(observed.result, prior);
      assert.ok(observed.reads.length > 0);
    });
  });
});
