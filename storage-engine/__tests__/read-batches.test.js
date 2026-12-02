/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readStorageBatches } from "@noobot/storage-engine/read-batches";

test("reads stay bounded and batches preserve input order and acceptance barriers", async () => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const accepting = Promise.withResolvers();
  const started = [];
  const accepted = [];
  const reading = readStorageBatches({
    entries: [first, second, { promise: 3 }],
    concurrency: 2,
    read(entry) {
      started.push(entry);
      return entry.promise;
    },
    async accept(values) {
      accepted.push(values);
      if (accepted.length === 1) await accepting.promise;
    },
  });
  assert.equal(started.length, 2);
  second.resolve(2);
  await Promise.resolve();
  assert.deepEqual(accepted, []);
  first.resolve(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started.length, 2);
  assert.deepEqual(accepted, [[1, 2]]);
  accepting.resolve();
  await reading;
  assert.deepEqual(accepted, [[1, 2], [3]]);
  assert.equal(started.length, 3);
});

for (const synchronous of [true, false]) {
  test(`drains started reads on ${synchronous ? "synchronous" : "asynchronous"} failure`, async () => {
    const failure = new Error("read failed");
    const laterFailure = new Error("later read failed");
    const pending = Promise.withResolvers();
    const started = [];
    let settled = false;
    let accepted = false;
    const reading = readStorageBatches({
      entries: [0, 1, 2],
      concurrency: 2,
      read(entry) {
        started.push(entry);
        if (entry === 0) {
          if (synchronous) throw failure;
          return Promise.reject(failure);
        }
        return pending.promise;
      },
      accept() {
        accepted = true;
      },
    });
    const checking = assert.rejects(reading, (error) => {
      settled = true;
      return error === failure;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false);
    assert.deepEqual(started, [0, 1]);
    pending.reject(laterFailure);
    await checking;
    assert.equal(accepted, false);
    assert.deepEqual(started, [0, 1]);
  });
}

test("acceptance failure stops subsequent reads", async () => {
  const failure = new Error("selection failed");
  const started = [];
  await assert.rejects(
    readStorageBatches({
      entries: [1, 2],
      concurrency: 1,
      read: (entry) => started.push(entry),
      accept: async () => {
        throw failure;
      },
    }),
    (error) => error === failure,
  );
  assert.deepEqual(started, [1]);
});

test("invalid contracts fail before reads, including empty input", async () => {
  let reads = 0;
  const contract = {
    entries: [],
    concurrency: 1,
    read() {
      reads += 1;
    },
    accept() {
      assert.fail("Empty input must not publish a batch");
    },
  };
  for (const concurrency of [0, -1, 1.5, NaN, Infinity, "2"])
    await assert.rejects(readStorageBatches({ ...contract, concurrency }), TypeError);
  for (const invalid of [{ entries: null }, { read: null }, { accept: null }])
    await assert.rejects(readStorageBatches({ ...contract, ...invalid }), TypeError);
  await readStorageBatches(contract);
  assert.equal(reads, 0);
});
