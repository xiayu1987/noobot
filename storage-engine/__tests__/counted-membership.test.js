/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { bindStorageCountedMembership } from "../src/counted-membership.js";

test("query reads only the root; overlapping sources, updates and retirement preserve cardinality", async () => {
  const rows = new Map();
  const reads = [];
  const writes = [];
  const bind = (rows) =>
    bindStorageCountedMembership(
      {
        get: (key) => {
          reads.push(key);
          return rows.get(key) ?? null;
        },
        corrupt: (message) => new Error(message),
        set: (key, value) => {
          writes.push(key);
          rows.set(key, value);
        },
      },
      ["index", "turn"],
    );
  const members = bind(rows);
  await assert.rejects(members.count(), /Missing counted membership root/);
  await members.initialize();
  assert.equal(await members.count(), 0);
  writes.length = 0;
  await members.update("shared", { delta: 1 });
  assert.equal(writes.length, 1);
  await members.update("shared", { ordinal: 1 });
  await members.update("event-only", { ordinal: 2 });
  await members.update("message-only", { delta: 1 });
  await members.update("event-only", { ordinal: 3 });
  const writesBeforeReplay = writes.length;
  await members.update("event-only", { ordinal: 3 });
  assert.equal(writes.length, writesBeforeReplay);
  reads.length = 0;
  assert.equal(await members.count(), 3);
  assert.deepEqual(reads, [writes[0]]);
  const retained = bind(new Map(rows));
  await members.retireThrough(3);
  assert.equal(await members.count(), 2);
  await members.update("shared", { delta: -1 });
  await members.update("message-only", { delta: -1 });
  assert.equal(await members.count(), 0);
  assert.equal(await retained.count(), 3);
  await assert.rejects(members.update("message-only", { delta: -1 }), TypeError);
  rows.delete(writes[0]);
  await assert.rejects(members.count(), /Missing counted membership root/);
  await assert.rejects(
    members.update("event-only", { ordinal: 4 }),
    /Missing counted membership root/,
  );
  await assert.rejects(members.retireThrough(4), /Missing counted membership root/);
});
