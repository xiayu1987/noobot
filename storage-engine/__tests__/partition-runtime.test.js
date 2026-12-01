/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPartitionRuntime } from "../src/partition-runtime.js";
import { writeStorageVector } from "../src/page-runtime.js";

function runtime(readBytes) {
  const unused = () => assert.fail("Unexpected storage operation");
  return createPartitionRuntime({
    readBytes,
    openCommittedFile: unused,
    clampTail: unused,
    writeBytes: unused,
    observeAppend: unused,
    corruptionError: (message) => new Error(message),
  });
}

test("invalid offset ranges are rejected before opening or consuming a read budget", async () => {
  let opens = 0;
  const reader = runtime(() => assert.fail("Invalid range reached storage"));
  const range = {
    ordinal: 0,
    count: 1,
    records: 2,
    committedBytes: 100,
    offsetBytes: 8,
    withFile() {
      opens += 1;
      assert.fail("Invalid range opened a file");
    },
  };
  for (const invalid of [
    { ordinal: -1 },
    { ordinal: 2 },
    { count: 0 },
    { count: 3 },
    { records: NaN },
    { committedBytes: 0 },
    { offsetBytes: 4 },
    { withFile: undefined },
  ]) {
    await assert.rejects(reader.readOffsets({ ...range, ...invalid }));
  }
  assert.equal(opens, 0);
});

test("offset reads use one file scope and reject corrupt committed offsets", async () => {
  const bytes = Buffer.alloc(16);
  bytes.writeBigUInt64BE(20n, 8);
  let reads = 0;
  let opens = 0;
  let closes = 0;
  const reader = runtime(async (handle, range) => {
    assert.equal(handle, bytes);
    assert.equal(range.length, 16);
    reads += 1;
    return bytes;
  });
  const range = {
    ordinal: 0,
    count: 2,
    records: 2,
    committedBytes: 30,
    offsetBytes: 8,
    async withFile(operation) {
      opens += 1;
      try {
        return await operation(bytes);
      } finally {
        closes += 1;
      }
    },
  };
  assert.deepEqual(await reader.readOffsets(range), [0, 20]);
  bytes.writeBigUInt64BE(30n, 8);
  await assert.rejects(reader.readOffsets(range), /Invalid committed partition index offset/);
  assert.equal(reads, 2);
  assert.equal(opens, 2);
  assert.equal(closes, 2);
});

test("vector writes preserve every byte across partial buffer boundaries", async () => {
  const output = Buffer.alloc(11);
  const work = { writeBytes: 0 };
  const partialWrites = [1, 4, 2, 2];
  await writeStorageVector(
    {
      async writev(buffers, position) {
        const bytes = Buffer.concat(buffers);
        const bytesWritten = Math.min(partialWrites.shift(), bytes.length);
        bytes.copy(output, position, 0, bytesWritten);
        return { bytesWritten };
      },
    },
    [Buffer.from("abc"), Buffer.from("defg"), Buffer.from("hi")],
    2,
    work,
  );
  assert.equal(output.subarray(2).toString(), "abcdefghi");
  assert.equal(work.writeBytes, 9);
});

test("vector write failure reports completed bytes and rejects zero progress", async () => {
  const failure = new Error("partial write failed");
  const work = { writeBytes: 0 };
  let calls = 0;
  await assert.rejects(
    writeStorageVector(
      {
        async writev() {
          if (++calls === 2) throw failure;
          return { bytesWritten: 2 };
        },
      },
      [Buffer.from("abcdef")],
      0,
      work,
    ),
    (error) => error === failure,
  );
  assert.equal(work.writeBytes, 2);
  await assert.rejects(
    writeStorageVector({ writev: async () => ({ bytesWritten: 0 }) }, [Buffer.from("x")], 0, work),
    /no progress/,
  );
});
