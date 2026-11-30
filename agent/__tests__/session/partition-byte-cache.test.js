/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PartitionByteCache } from "../../src/session/partition-storage/partition-byte-cache.js";

test("repeated reads survive scans without increasing the byte budget", () => {
  const cache = new PartitionByteCache(100);
  cache.set("hot", "retained", 40);
  assert.equal(cache.get("hot"), "retained");
  for (let index = 0; index < 100; index++) {
    cache.set(index, index, 30);
    assert.ok(cache.bytes <= 100);
  }
  assert.equal(cache.get("hot"), "retained");
  assert.equal(cache.has(0), false);
  assert.equal(cache.get(99), 99);
});

test("physical replacement preserves reuse while scans remain on probation", () => {
  const cache = new PartitionByteCache(100);
  cache.set("page-v1", "old", 40);
  cache.get("page-v1");
  cache.replace("page-v1", "page-v2", "new", 45);
  assert.equal(cache.has("page-v1"), false);
  assert.equal(cache.bytes, 45);
  for (let index = 0; index < 10; index++) cache.set(index, index, 30);
  assert.equal(cache.get("page-v2"), "new");
  assert.ok(cache.bytes <= 100);
  cache.replace("page-v2", "page-v3", "oversized", 101);
  assert.equal(cache.has("page-v2"), false);
  assert.equal(cache.has("page-v3"), false);
});

test("a changing working set displaces protected entries", () => {
  const cache = new PartitionByteCache(100);
  cache.set("old", "old", 40);
  cache.get("old");
  cache.set("new", "new", 40);
  cache.get("new");
  cache.set("scan", "scan", 40);
  assert.equal(cache.has("old"), false);
  assert.equal(cache.get("new"), "new");
  assert.equal(cache.bytes, 80);
});

test("replacement and invalidation account for one version of each entry", () => {
  const cache = new PartitionByteCache(100);
  cache.set("entity", "v1", 30);
  cache.get("entity");
  cache.set("entity", "v2", 45);
  assert.equal(cache.bytes, 45);
  assert.equal(cache.get("entity"), "v2");
  assert.equal(cache.delete("entity"), true);
  assert.equal(cache.delete("entity"), false);
  assert.equal(cache.bytes, 0);
  cache.set("entity", "oversized", 101);
  assert.equal(cache.has("entity"), false);
  cache.set("entity", "large", 90);
  assert.equal(cache.get("entity"), "large");
  assert.equal(cache.bytes, 90);
});
