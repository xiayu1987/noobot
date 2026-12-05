/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { getFsAdapter, setFsAdapter } from "@noobot/storage-engine/fs-adapter";
import {
  PARTITION_COLLECTION_FRAME,
  PARTITION_JOURNAL_FRAME,
  partitionCollectionReadMinimumBytes,
  requirePartitionJournalLimits,
} from "@noobot/session-protocol/partition-journal";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { readPartitionSessionSource } from "../../src/session/partition-storage/partition-session-source.js";
import { observeStorageIo } from "../helpers/storage-io-observation.js";
import {
  commitFixtureTransaction,
  journalTestLimits,
  wrapHandle,
} from "../helpers/partition-journal-cases.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import {
  createMessageCase,
  message,
  openTestMessages,
  prepare,
  scope,
} from "./partition-session-messages.test-helpers.js";

async function seedTurns(journal, sessionId, count) {
  const repository = openTestMessages(journal, sessionId);
  const timings = [];
  for (let index = 0; index < count; index += 1) {
    const identity = { dialogProcessId: `dialog-${index}`, turnScopeId: `turn-${index}` };
    const timing = { ...identity, modelLoopRound: 1 };
    await repository.commit(
      await prepare(journal, repository, `seed-${index}`, {
        messages: [{ ...message(sessionId, `message-${index}`), ...identity }],
        timings: [timing],
      }),
    );
    timings.push(timing);
  }
  return timings;
}

test("query admission rejects one byte below the cold-slot minimum", () => {
  const limits = journalTestLimits();
  const minimum = partitionCollectionReadMinimumBytes(limits);
  assert.equal(
    requirePartitionJournalLimits({ ...limits, queryReadBytes: minimum }).queryReadBytes,
    minimum,
  );
  assert.throws(
    () => requirePartitionJournalLimits({ ...limits, queryReadBytes: minimum - 1 }),
    /Inconsistent partition journal budgets/,
  );
});

test("complete source reads timing pages and retains the pinned timing generation", async (t) => {
  const { journal, sessionId } = await createMessageCase(t);
  const expected = await seedTurns(journal, sessionId, 17);
  const repository = openTestMessages(journal, sessionId);
  await journal.usingSnapshot(async (snapshot) => {
    const calls = [];
    const source = await readPartitionSessionSource({
      journal,
      snapshot,
      scope: { sessionId, parentSessionId: "" },
      messages: {
        readMetadata: (options) => repository.readMetadata(options),
        readTurnTimingWindow: (options) => {
          assert.equal(options.snapshot, snapshot);
          calls.push(options.turnScopeIds);
          return repository.readTurnTimingWindow(options);
        },
      },
      readMessagePage: async () => ({ records: [], nextCursor: null }),
    });
    assert.deepEqual(
      calls.map((keys) => keys.length),
      [8, 8, 1],
    );
    assert.deepEqual(
      source.turnTimings,
      calls.flat().map((key) => expected.find((item) => item.turnScopeId === key)),
    );
    await repository.commit(
      await prepare(journal, repository, "update", {
        timings: [{ ...expected[0], thinkingFinishedAt: "2026-11-19T00:01:00.000Z" }],
      }),
    );
    assert.deepEqual(
      await repository.readTurnTimingWindow({ snapshot, turnScopeIds: ["turn-0"] }),
      [expected[0]],
    );
    await assert.rejects(
      repository.readTurnTimingWindow({
        snapshot,
        turnScopeIds: expected.slice(0, 9).map((item) => item.turnScopeId),
      }),
      { code: "SESSION_QUERY_BUDGET" },
    );
    await assert.rejects(
      repository.readTurnTimingWindow({ snapshot, turnScopeIds: ["turn-0", "turn-0"] }),
      TypeError,
    );
  });
});

test("cold timing windows retain file readers while preserving results", async (t) => {
  const { journal, root, sessionId } = await createMessageCase(t, { pageBytes: 32768 });
  const expected = await seedTurns(journal, sessionId, 129);
  await journal.close();
  const rows = [];
  for (const pageSize of [1, 8]) {
    const cold = await PartitionJournal.open({ root, sessionId });
    try {
      const repository = openTestMessages(cold, sessionId);
      await cold.usingSnapshot(async (snapshot) => {
        const started = performance.now();
        const pageLengths = [];
        const { result, work } = await observeStorageIo(root, async (readBytes) => {
          const timings = [];
          for (let offset = 0; offset < expected.length;) {
            const before = readBytes();
            const page = await repository.readTurnTimingWindow({
              snapshot,
              turnScopeIds: expected
                .slice(offset, offset + pageSize)
                .map((item) => item.turnScopeId),
            });
            assert.ok(page.length > 0);
            assert.ok(readBytes() - before <= snapshot.limits.queryReadBytes);
            pageLengths.push(page.length);
            offset += page.length;
            timings.push(...page);
          }
          return timings;
        });
        assert.deepEqual(result, expected);
        rows.push({
          pageSize,
          pageLengths,
          elapsedMs: performance.now() - started,
          openCalls: work.openCalls,
          readCalls: work.readCalls,
          readBytes: work.readBytes,
          readBytesByPath: Object.fromEntries(work.readBytesByPath),
          elapsedMsByCategory: Object.fromEntries(work.elapsedMsByCategory),
        });
      });
    } finally {
      await cold.close();
    }
  }
  t.diagnostic(JSON.stringify(rows));
  assert.ok(rows[1].openCalls < rows[0].openCalls, JSON.stringify(rows));
  assert.ok(rows[1].pageLengths.slice(0, -1).every((length) => length === rows[1].pageSize));
  assert.equal(rows[1].readCalls, rows[0].readCalls);
  assert.equal(rows[1].readBytes, rows[0].readBytes);
  assert.deepEqual(rows[1].readBytesByPath, rows[0].readBytesByPath);
});

async function observeReadRanges(root, operation) {
  const previous = getFsAdapter();
  const ranges = new Map();
  setFsAdapter({
    ...previous,
    async open(file, ...args) {
      const handle = await previous.open(file, ...args);
      return wrapHandle(handle, {
        async read(buffer, offset, length, position) {
          const result = await handle.read(buffer, offset, length, position);
          const key = JSON.stringify([String(file), position, result.bytesRead]);
          ranges.set(key, (ranges.get(key) ?? 0) + 1);
          return result;
        },
      });
    },
  });
  try {
    return { ...(await observeStorageIo(root, operation)), ranges };
  } finally {
    setFsAdapter(previous);
  }
}

test("timing windows account for cold reads independently of the page size", async (t) => {
  const { journal, root, sessionId } = await createMessageCase(t, { pageBytes: 8192 });
  const expected = await seedTurns(journal, sessionId, 65);
  await journal.close();
  const rows = [];
  for (const pageSize of [1, 8]) {
    const cold = await PartitionJournal.open({ root, sessionId });
    try {
      const repository = openTestMessages(cold, sessionId);
      const row = await cold.usingSnapshot(async (snapshot) => {
        let truncatedPages = 0;
        const observed = await observeReadRanges(root, async (readBytes) => {
          const timings = [];
          while (timings.length < expected.length) {
            const keys = expected
              .slice(timings.length, timings.length + pageSize)
              .map(({ turnScopeId }) => turnScopeId);
            const before = readBytes();
            const page = await repository.readTurnTimingWindow({ snapshot, turnScopeIds: keys });
            assert.ok(page.length > 0);
            assert.ok(readBytes() - before <= snapshot.limits.queryReadBytes);
            if (page.length < keys.length) truncatedPages += 1;
            timings.push(...page);
          }
          return timings;
        });
        assert.deepEqual(observed.result, expected);
        return { ...observed, truncatedPages };
      });
      rows.push(row);
    } finally {
      await cold.close();
    }
  }
  assert.equal(rows[1].truncatedPages, 0);
  assert.ok(rows[1].work.openCalls < rows[0].work.openCalls);
  const repeats = [];
  let repeatedBytes = 0;
  let repeatedCalls = 0;
  const controlSizes = new Set([
    PARTITION_JOURNAL_FRAME.offsetBytes,
    PARTITION_JOURNAL_FRAME.headerBytes + PARTITION_COLLECTION_FRAME.countBytes,
    PARTITION_JOURNAL_FRAME.trailer.length,
    PARTITION_COLLECTION_FRAME.slotBytes,
  ]);
  for (const [key, count] of rows[1].ranges) {
    const extra = count - (rows[0].ranges.get(key) ?? 0);
    if (extra <= 0) continue;
    const [file, position, bytes] = JSON.parse(key);
    assert.match(file, /(?:offsets\.idx|records\.log)$/);
    assert.ok(controlSizes.has(bytes), key);
    repeatedBytes += bytes * extra;
    repeatedCalls += extra;
    repeats.push({ file, position, bytes, extra });
  }
  assert.equal(rows[1].work.readBytes - rows[0].work.readBytes, repeatedBytes);
  assert.equal(rows[1].work.readCalls - rows[0].work.readCalls, repeatedCalls);
  assert.ok(repeatedBytes <= rows[1].truncatedPages * 8192);
  t.diagnostic(JSON.stringify({ truncatedPages: rows[1].truncatedPages, repeatedBytes, repeats }));
});

test("timing pages reject noncanonical identities and avoid reads for an empty page", async (t) => {
  const { journal, sessionId } = await createMessageCase(t);
  const repository = openTestMessages(journal, sessionId);
  await journal.usingSnapshot(async (snapshot) => {
    assert.deepEqual(await repository.readTurnTimingWindow({ snapshot, turnScopeIds: [] }), []);
    assert.equal(
      await repository.readTurnTiming({ snapshot, turnScopeId: scope.turnScopeId }),
      null,
    );
    await assert.rejects(
      repository.readTurnTimingWindow({ snapshot, turnScopeIds: [" turn-1"] }),
      TypeError,
    );
  });
});

test("complete timing source advances under the byte budget", async (t) => {
  const { journal, root, sessionId } = await createMessageCase(t, { pageBytes: 8192 });
  const expected = await seedTurns(journal, sessionId, 65);
  await journal.close();
  for (const mode of ["single", "windows", "complete"]) {
    await t.test(mode, async () => {
      const cold = await PartitionJournal.open({ root, sessionId });
      try {
        const repository = openTestMessages(cold, sessionId);
        await cold.usingSnapshot(async (snapshot) => {
          if (mode === "single") {
            assert.deepEqual(
              await repository.readTurnTiming({ snapshot, turnScopeId: expected[0].turnScopeId }),
              expected[0],
            );
            return;
          }
          if (mode === "windows") {
            const timings = [];
            while (timings.length < expected.length) {
              const keys = expected
                .slice(timings.length, timings.length + snapshot.limits.pageRecords)
                .map((timing) => timing.turnScopeId);
              const page = await repository.readTurnTimingWindow({
                snapshot,
                turnScopeIds: keys,
              });
              assert.ok(page.length > 0);
              timings.push(...page);
            }
            assert.deepEqual(timings, expected);
            return;
          }
          const source = await readPartitionSessionSource({
            journal: cold,
            snapshot,
            scope: { sessionId, parentSessionId: "" },
            messages: repository,
            readMessagePage: async () => ({ records: [], nextCursor: null }),
          });
          assert.deepEqual(
            source.turnTimings.toSorted((a, b) => a.turnScopeId.localeCompare(b.turnScopeId)),
            expected.toSorted((a, b) => a.turnScopeId.localeCompare(b.turnScopeId)),
          );
        });
      } finally {
        await cold.close();
      }
    });
  }
});

for (const { pageBytes, turns } of [
  { pageBytes: 4096, turns: 65 },
  { pageBytes: 8192, turns: 129 },
]) {
  test(`cold timing read advances with ${pageBytes} byte pages at ${turns} turns without changing storage`, async (t) => {
    const { journal, root, sessionId } = await createMessageCase(t, { pageBytes });
    await seedTurns(journal, sessionId, turns);
    await journal.close();
    const cold = await PartitionJournal.open({ root, sessionId });
    try {
      const repository = openTestMessages(cold, sessionId);
      const head = cold.head;
      await cold.usingSnapshot(async (snapshot) => {
        const { result, work } = await observeStorageIo(root, () =>
          repository.readTurnTimingWindow({ snapshot, turnScopeIds: ["turn-0"] }),
        );
        assert.equal(
          snapshot.limits.queryReadBytes,
          partitionCollectionReadMinimumBytes(snapshot.limits),
        );
        assert.deepEqual(result, [
          { dialogProcessId: "dialog-0", turnScopeId: "turn-0", modelLoopRound: 1 },
        ]);
        assert.ok(work.readBytes <= snapshot.limits.queryReadBytes);
        assert.equal(work.writeBytes, 0);
        assert.equal(work.renames, 0);
      });
      assert.equal(cold.head, head);
    } finally {
      await cold.close();
    }
  });
}

test("timing windows preserve absent slots and retained values across tombstones", async (t) => {
  const { journal, sessionId } = await createMessageCase(t);
  const expected = await seedTurns(journal, sessionId, 3);
  const repository = openTestMessages(journal, sessionId);
  const transactions = new PartitionTransactions(journal);
  await journal.usingSnapshot(async (snapshot) => {
    const owner = (
      await transactions.lookupLatestMany({
        snapshot,
        collection: "timings",
        keys: ["turn-1"],
      })
    ).get("turn-1").owner;
    await commitFixtureTransaction(transactions, {
      epoch: snapshot.epoch,
      expectedGeneration: snapshot.sequence,
      sequence: snapshot.sequence + 1,
      operationId: "retire-timing",
      input: null,
      mutations: [{ collection: "timings", key: "turn-1", owner, remove: true }],
      result: null,
    });
    const turnScopeIds = ["missing", "turn-0", "turn-1", "turn-2"];
    assert.deepEqual(await repository.readTurnTimingWindow({ snapshot, turnScopeIds }), [
      null,
      ...expected,
    ]);
    await journal.usingSnapshot(async (current) => {
      assert.deepEqual(await repository.readTurnTimingWindow({ snapshot: current, turnScopeIds }), [
        null,
        expected[0],
        null,
        expected[2],
      ]);
      const source = await readPartitionSessionSource({
        journal,
        snapshot: current,
        scope: { sessionId, parentSessionId: "" },
        messages: repository,
        readMessagePage: async () => ({ records: [], nextCursor: null }),
      });
      assert.deepEqual(source.turnTimings, [expected[0], expected[2]]);
    });
  });
});
