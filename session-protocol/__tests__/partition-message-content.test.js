/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PARTITION_CONTENT_CHUNK_BYTES,
  encodePartitionContentRange,
  planPartitionContentRanges,
  requirePartitionContentRange,
} from "../src/partition-message-content.js";

const units = [
  "a",
  '"',
  "\\",
  "\b",
  "\t",
  "\n",
  "\f",
  "\r",
  "\0",
  "\x1f",
  "é",
  "中",
  "🚀",
  "\ud800",
  "\udfff",
];

for (const unit of units) {
  test(`content blocks bound canonical JSON bytes for ${JSON.stringify(unit)}`, () => {
    const content = unit.repeat(PARTITION_CONTENT_CHUNK_BYTES + 1);
    const start = 7;
    const { ranges, contentBytes } = planPartitionContentRanges(content, start);
    assert.ok(ranges.length > 1);
    assert.equal(ranges.map(([, block]) => block).join(""), content);
    const bytes = [];
    let offset = start;
    for (const value of ranges) {
      const range = requirePartitionContentRange(value, { contentBytes });
      assert.equal(range.byteOffset, offset);
      assert.ok(range.byteLength > 0 && range.byteLength <= PARTITION_CONTENT_CHUNK_BYTES);
      offset += range.byteLength;
      const encoded = encodePartitionContentRange(range);
      assert.equal(range.byteLength, encoded.byteLength);
      bytes.push(encoded);
    }
    assert.equal(offset + 1, contentBytes);
    assert.deepEqual(Buffer.concat(bytes), Buffer.from(JSON.stringify(content).slice(1, -1)));
  });
}

test("content block boundaries retain surrogate pairs and explicit empty blocks", () => {
  assert.deepEqual(planPartitionContentRanges("", 1), { ranges: [[1, ""]], contentBytes: 2 });
  const prefix = "x".repeat(PARTITION_CONTENT_CHUNK_BYTES - 1);
  assert.deepEqual(planPartitionContentRanges(`${prefix}🚀`, 1).ranges, [
    [1, prefix],
    [1 + prefix.length, "🚀"],
  ]);
  const fullChunk = "x".repeat(PARTITION_CONTENT_CHUNK_BYTES);
  assert.deepEqual(planPartitionContentRanges(fullChunk, 1).ranges, [[1, fullChunk]]);
  assert.throws(() => planPartitionContentRanges(null, 1), { code: "SESSION_STORAGE_CORRUPT" });
  assert.throws(
    () =>
      requirePartitionContentRange([1, "x".repeat(PARTITION_CONTENT_CHUNK_BYTES + 1)], {
        contentBytes: Number.MAX_SAFE_INTEGER,
      }),
    { code: "SESSION_STORAGE_CORRUPT" },
  );
});
