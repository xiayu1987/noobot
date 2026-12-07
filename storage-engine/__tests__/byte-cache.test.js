/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ByteCache } from "../src/byte-cache.js";

test("scan admission retains hot entries and demotes the least recent protected entry", () => {
  const cache = new ByteCache(4);
  for (const key of ["first", "second", "third", "fourth"]) cache.set(key, key, 1);
  for (const key of ["first", "second", "third"]) assert.equal(cache.get(key), key);
  cache.set("fifth", "fifth", 1);
  assert.equal(cache.has("fourth"), false);
  cache.set("sixth", "sixth", 1);
  assert.equal(cache.has("first"), false);
  assert.equal(cache.has("second"), true);
  assert.equal(cache.has("third"), true);
  assert.equal(cache.bytes, 4);
});

test("replacement transfers protected admission and removes both previous identities", () => {
  const cache = new ByteCache(6);
  cache.set("old", "old", 2);
  cache.get("old");
  cache.set("target", "target", 2);
  cache.replace("old", "target", "new", 2);
  assert.equal(cache.has("old"), false);
  assert.equal(cache.bytes, 2);
  cache.set("scan", "scan", 4);
  cache.set("next", "next", 2);
  assert.equal(cache.has("scan"), false);
  assert.equal(cache.get("target"), "new");
  cache.replace("target", "oversize", null, 7);
  assert.equal(cache.has("target"), false);
  assert.equal(cache.has("oversize"), false);
  assert.equal(cache.delete("missing"), false);
});

test("replacing a Map-equivalent key removes its byte charge only once", () => {
  const cache = new ByteCache(6);
  cache.set(NaN, "old", 2);
  assert.equal(cache.get(NaN), "old");
  cache.replace(NaN, NaN, "new", 3);
  assert.equal(cache.bytes, 3);
  cache.set("scan", "scan", 3);
  cache.set("next", "next", 3);
  assert.equal(cache.has("scan"), false);
  assert.equal(cache.get(NaN), "new");
  assert.equal(cache.bytes, 6);
});

test("zero-byte entries, undefined keys and zero budgets retain valid accounting", () => {
  const cache = new ByteCache(0);
  cache.set(undefined, undefined, 0);
  assert.equal(cache.has(undefined), true);
  assert.equal(cache.get(undefined), undefined);
  assert.equal(cache.delete(undefined), true);
  cache.set("large", null, 1);
  assert.equal(cache.has("large"), false);
  assert.equal(cache.bytes, 0);
  for (const invalid of [-1, NaN, Infinity, 0.5]) {
    assert.throws(() => new ByteCache(invalid), TypeError);
    assert.throws(() => cache.set("invalid", null, invalid), TypeError);
  }
});

test("mixed operations match an independent array recency model", () => {
  for (const limit of [0, 1, 7, 32]) {
    const cache = new ByteCache(limit);
    const probation = [];
    const protectedEntries = [];
    const all = () => [...probation, ...protectedEntries];
    const total = (entries) => entries.reduce((sum, entry) => sum + entry.bytes, 0);
    const remove = (key) => {
      for (const entries of [probation, protectedEntries]) {
        const index = entries.findIndex((entry) => entry.key === key);
        if (index !== -1) return entries.splice(index, 1)[0];
      }
    };
    const balance = () => {
      while (total(protectedEntries) > Math.floor(limit / 2))
        probation.push(protectedEntries.shift());
      while (total(all()) > limit) probation.shift();
    };
    let seed = 17;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed >>> 8;
    };
    for (let iteration = 0; iteration < 20000; iteration += 1) {
      const key = random() % 23;
      const operation = random() % 4;
      if (operation === 0) {
        const entry = remove(key);
        if (entry) protectedEntries.push(entry);
        balance();
        assert.equal(cache.get(key), entry?.value);
      } else if (operation === 1) {
        assert.equal(cache.delete(key), remove(key) !== undefined);
      } else {
        const previous = operation === 2 ? key : random() % 23;
        const bytes = random() % 10;
        const retained = protectedEntries.some(
          (entry) => entry.key === previous || entry.key === key,
        );
        remove(previous);
        remove(key);
        if (bytes <= limit)
          (retained ? protectedEntries : probation).push({ key, value: iteration, bytes });
        balance();
        cache.replace(previous, key, iteration, bytes);
      }
      assert.equal(cache.bytes, total(all()));
      for (let candidate = 0; candidate < 23; candidate += 1)
        assert.equal(
          cache.has(candidate),
          all().some((entry) => entry.key === candidate),
        );
    }
  }
});
