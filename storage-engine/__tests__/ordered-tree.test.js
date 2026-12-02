/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createOrderedTreeReader } from "../src/ordered-tree.js";

function fixture() {
  const nodes = new Map([
    [
      "root",
      {
        level: 1,
        entries: [
          ["b", "left"],
          ["d", "middle"],
          ["f", "right"],
        ],
      },
    ],
    [
      "left",
      {
        level: 0,
        entries: [
          ["a", 1],
          ["b", 2],
        ],
      },
    ],
    [
      "middle",
      {
        level: 0,
        entries: [
          ["c", 3],
          ["d", 4],
        ],
      },
    ],
    [
      "right",
      {
        level: 0,
        entries: [
          ["e", 5],
          ["f", 6],
        ],
      },
    ],
  ]);
  const reads = [];
  const contract = {
    readConcurrency: () => 2,
    async readNode(context, position) {
      reads.push(position);
      return nodes.get(position);
    },
    validateNode(node, { level, bound }) {
      assert.equal(node.level, level);
      if (bound !== null) assert.equal(node.entries.at(-1)[0], bound);
    },
    describeChild: (node, [bound, position]) => ({ level: node.level - 1, bound, position }),
    shouldDescend: () => true,
    error: (message) => new Error(message),
  };
  return { contract, reads, nodes, root: { level: 1, position: "root", bound: null } };
}

test("point queries share child reads, preserve misses and prune before I/O", async () => {
  const { contract, reads, root } = fixture();
  contract.shouldDescend = (context, node, slot) => node.entries[slot][1] !== "middle";
  const queries = ["a", "b", "c", "f", "z"].map((key) => [key, key]);
  const results = new Map(queries.map(([, key]) => [key, null]));
  assert.equal(await createOrderedTreeReader(contract).lookup({}, root, queries, results), results);
  assert.deepEqual(
    [...results],
    [
      ["a", 1],
      ["b", 2],
      ["c", null],
      ["f", 6],
      ["z", null],
    ],
  );
  assert.deepEqual(reads, ["root", "left", "right"]);
});

for (const fail of [false, true]) {
  test(`point reads obey current concurrency and drain a failed batch (failure=${fail})`, async () => {
    const { contract, root } = fixture();
    const load = contract.readNode;
    let active = 0;
    let peak = 0;
    let completed = 0;
    let limit = 1;
    const failure = new Error("read failed");
    const reads = [];
    contract.readConcurrency = () => limit;
    contract.readNode = async (context, position) => {
      if (position === "root") return load(context, position);
      reads.push(position);
      active += 1;
      peak = Math.max(peak, active);
      try {
        await setImmediate();
        if (fail && position === "left") throw failure;
        return await load(context, position);
      } finally {
        active -= 1;
        completed += 1;
      }
    };
    const reader = createOrderedTreeReader(contract);
    const queries = ["a", "c", "e"].map((key) => [key, key]);
    limit = 2;
    const reading = reader.lookup({}, root, queries, new Map());
    if (fail) {
      await assert.rejects(reading, (error) => error === failure);
      assert.deepEqual(reads, ["left", "middle"]);
      assert.equal(completed, 2);
    } else {
      assert.equal((await reading).size, 3);
      assert.equal(completed, 3);
      limit = 1;
      peak = 0;
      await reader.lookup({}, root, queries, new Map());
      assert.equal(peak, 1);
    }
    assert.equal(active, 0);
    assert.ok(peak <= 2);
  });
}

test("range traversal prunes disjoint branches and visits each selected leaf once", async () => {
  const { contract, reads, root } = fixture();
  const visited = [];
  await createOrderedTreeReader(contract).visitRanges(
    {},
    root,
    [
      { start: "c", end: "e" },
      { start: "d", end: "e" },
    ],
    async (node) => {
      await setImmediate();
      visited.push(node.entries);
    },
  );
  assert.deepEqual(reads, ["root", "middle", "right"]);
  assert.deepEqual(visited, [
    [
      ["c", 3],
      ["d", 4],
    ],
    [
      ["e", 5],
      ["f", 6],
    ],
  ]);
});

test("range traversal rejects overlapping pages and propagates visitor errors", async () => {
  const { contract, nodes, root } = fixture();
  nodes.get("middle").entries[0][0] = "b";
  const reader = createOrderedTreeReader(contract);
  const ranges = [{ start: "a", end: "z" }];
  await assert.rejects(
    reader.visitRanges({}, root, ranges, () => {}),
    /Overlapping/,
  );
  const failure = new Error("consumer failed");
  await assert.rejects(
    reader.visitRanges({}, root, ranges, () => {
      throw failure;
    }),
    (error) => error === failure,
  );
});

test("invalid concurrency and ranges fail before reads; empty selections perform no reads", async () => {
  const { contract, reads, root } = fixture();
  let concurrency = 0;
  contract.readConcurrency = () => concurrency;
  const reader = createOrderedTreeReader(contract);
  for (concurrency of [0, -1, 1.5, NaN, Infinity, undefined])
    await assert.rejects(reader.lookup({}, root, [["a", "a"]], new Map()), TypeError);
  for (const ranges of [null, [{}], [{ start: "b", end: "a" }], [{ start: "a", end: "a" }]])
    await assert.rejects(
      reader.visitRanges({}, root, ranges, () => {}),
      TypeError,
    );
  concurrency = 1;
  await reader.lookup({}, root, [], new Map());
  await reader.lookup({}, null, [["a", "a"]], new Map());
  await reader.visitRanges({}, root, [], () => {});
  await reader.visitRanges({}, null, [{ start: "a", end: "z" }], () => {});
  assert.deepEqual(reads, []);
});
