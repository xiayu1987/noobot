/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPartitionCollectionReadBudget,
  createPartitionCollectionSlotBudget,
} from "../src/partition-collection-query.js";

const snapshot = { limits: { pageBytes: 10, queryReadBytes: 10, pageRecords: 3 } };

test("slot result boundaries return only a complete prefix and resume at the next key", async () => {
  const sizes = [6, 5, 4, 7, 3];
  const observed = [];
  while (observed.length < sizes.length) {
    const budget = createPartitionCollectionReadBudget(snapshot);
    const consumeSlot = createPartitionCollectionSlotBudget(snapshot, budget.exceedWindow);
    const start = observed.length;
    const page = await budget.readWindow(Math.min(3, sizes.length - start), (index) => {
      budget.consume(1);
      consumeSlot(sizes[start + index]);
      return start + index;
    });
    assert.ok(page.length > 0);
    assert.ok(page.reduce((total, index) => total + sizes[index], 0) <= snapshot.limits.pageBytes);
    observed.push(...page);
  }
  assert.deepEqual(observed, [0, 1, 2, 3, 4]);
});

test("an oversized first result and invalid slot sizes reject instead of returning an empty page", async () => {
  const budget = createPartitionCollectionReadBudget(snapshot);
  const consumeSlot = createPartitionCollectionSlotBudget(snapshot, budget.exceedWindow);
  await assert.rejects(
    budget.readWindow(1, () => consumeSlot(11)),
    {
      code: "SESSION_QUERY_BUDGET",
    },
  );
  for (const size of [0, -1, NaN, 1.5]) assert.throws(() => consumeSlot(size), TypeError);
  assert.throws(() => createPartitionCollectionSlotBudget(snapshot)(11), {
    code: "SESSION_QUERY_BUDGET",
  });
});

test("a record that cannot fit the first window fails before reading its body", async () => {
  const budget = createPartitionCollectionReadBudget(snapshot);
  const io = [];
  const read = (bytes) => {
    budget.consume(bytes);
    io.push(bytes);
  };
  await assert.rejects(
    budget.readWindow(2, () => {
      read(2);
      read(9);
    }),
    { code: "SESSION_QUERY_BUDGET" },
  );
  assert.deepEqual(io, [2]);
});

test("only the read boundary ends a window; other rejections propagate", async () => {
  const budget = createPartitionCollectionReadBudget(snapshot);
  await assert.rejects(
    budget.readWindow(1, () => Promise.reject()),
    (reason) => reason === undefined,
  );
  assert.deepEqual(
    await budget.readWindow(3, (index) => {
      budget.consume(2);
      budget.consume(3);
      return index;
    }),
    [0, 1],
  );
  await assert.rejects(budget.readWindow(4, assert.fail), { code: "SESSION_QUERY_BUDGET" });
  const failure = Object.assign(new Error("Independent failure"), { code: "SESSION_QUERY_BUDGET" });
  await assert.rejects(
    budget.readWindow(2, (index) => {
      if (index === 1) throw failure;
      return index;
    }),
    (error) => error === failure,
  );
});

test("cumulative I/O is independent of page bytes and truncated windows resume without gaps", async () => {
  const view = { limits: { pageBytes: 2, queryReadBytes: 10, pageRecords: 3 } };
  const records = ["a", "b", "c", "d", "e"];
  const observed = [];
  while (observed.length < records.length) {
    let readBytes = 0;
    const budget = createPartitionCollectionReadBudget(view, (bytes) => {
      readBytes += bytes;
    });
    budget.consume(1);
    const start = observed.length;
    const page = await budget.readWindow(Math.min(3, records.length - start), (index) => {
      budget.consume(2);
      budget.consume(2);
      return records[start + index];
    });
    assert.ok(page.length > 0);
    assert.ok(readBytes <= view.limits.queryReadBytes);
    observed.push(...page);
  }
  assert.deepEqual(observed, records);
});
