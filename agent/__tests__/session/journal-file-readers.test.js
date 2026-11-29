/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { JournalFileReaders } from "../../src/session/partition-storage/journal-file-readers.js";

function trackFiles() {
  const opens = new Map();
  let active = 0;
  let peak = 0;
  return {
    opens,
    get active() {
      return active;
    },
    get peak() {
      return peak;
    },
    open(file) {
      return async () => {
        active += 1;
        peak = Math.max(peak, active);
        opens.set(file, (opens.get(file) ?? 0) + 1);
        return {
          file,
          async close() {
            active -= 1;
          },
        };
      };
    },
  };
}

test("catalog and record files share a handle-counted LRU without evicting spare capacity", async () => {
  const pool = new JournalFileReaders(8);
  const files = trackFiles();
  const paths = [
    "catalog/a",
    "catalog/b",
    "catalog/c",
    "p1/body",
    "p1/index",
    "p2/body",
    "p2/index",
    "catalog/d",
  ];
  try {
    for (let round = 0; round < 4; round += 1) {
      for (const file of paths) {
        assert.equal(await pool.read(file, files.open(file), (h) => h.file), file);
      }
    }
    assert.equal(files.opens.size, 8);
    assert.ok([...files.opens.values()].every((count) => count === 1));
    await pool.read("new", files.open("new"), (h) => h.file);
    assert.equal(files.peak, 8);
  } finally {
    await pool.close();
  }
  assert.equal(files.active, 0);
});

test("concurrent same-file reads share opening and close waits for every pending read", async () => {
  const pool = new JournalFileReaders(2);
  const files = trackFiles();
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let users = 0;
  const reads = Array.from({ length: 4 }, () =>
    pool.read("shared", files.open("shared"), async () => {
      if (++users === 4) started.resolve();
      await release.promise;
    }),
  );
  await started.promise;
  let closed = false;
  const close = pool.close().then(() => {
    closed = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, false);
  assert.equal(files.opens.get("shared"), 1);
  release.resolve();
  await Promise.all([...reads, close]);
  assert.equal(files.active, 0);
});

test("busy capacity queues distinct files and drains all queued reads before closing", async () => {
  const pool = new JournalFileReaders(2);
  const files = trackFiles();
  const release = Promise.withResolvers();
  const started = Promise.withResolvers();
  let users = 0;
  const reads = Array.from({ length: 12 }, (_, i) =>
    pool.read(String(i), files.open(String(i)), async () => {
      if (++users === 2) started.resolve();
      await release.promise;
    }),
  );
  await started.promise;
  const close = pool.close();
  release.resolve();
  await Promise.all([...reads, close]);
  assert.equal(files.opens.size, 12);
  assert.equal(files.peak, 2);
  assert.equal(files.active, 0);
});

test("open and read errors retain their identity and release capacity", async () => {
  const pool = new JournalFileReaders(1);
  const files = trackFiles();
  const failure = new Error("open failed");
  await assert.rejects(
    pool.read(
      "bad",
      async () => {
        throw failure;
      },
      () => {},
    ),
    (e) => e === failure,
  );
  const readFailure = new Error("read failed");
  await assert.rejects(
    pool.read("ok", files.open("ok"), () => {
      throw readFailure;
    }),
    (e) => e === readFailure,
  );
  await pool.close();
  assert.equal(files.active, 0);
});

test("close failures propagate after all handles have been closed", async () => {
  const pool = new JournalFileReaders(2);
  const failures = [new Error("close a"), new Error("close b")];
  let closed = 0;
  for (const [i, failure] of failures.entries()) {
    await pool.read(
      String(i),
      async () => ({
        async close() {
          closed += 1;
          throw failure;
        },
      }),
      () => {},
    );
  }
  await assert.rejects(
    pool.close(),
    (error) => error instanceof AggregateError && error.errors.every((e, i) => e === failures[i]),
  );
  assert.equal(closed, 2);
});
