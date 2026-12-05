/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { deferred, fixture } from "./session-page-snapshots.test-helpers.js";

const snapshotScope = "display-snapshot";
const finalPage = async (reader) => ({ generation: reader.generation, nextCursor: null });

test("snapshot handle reuses the pinned reader after the final display page", async (t) => {
  const f = fixture(t);
  const first = await f.request(null, { snapshotScope });
  f.write();
  const last = await f.request(first.nextCursor, { snapshotScope });
  assert.equal(last.nextCursor, null);
  const resource = await f.request(null, {
    snapshotScope,
    snapshotCursor: last.snapshotCursor,
    read: finalPage,
  });
  assert.equal(resource.generation, first.generation);
  assert.deepEqual(resource.snapshotCursor, first.snapshotCursor);
  assert.equal(f.work.opens, 1);
  assert.equal(f.work.closes, 0);
  assert.deepEqual(
    await f.snapshots.releaseSnapshot({
      identity: f.identity,
      cursor: last.snapshotCursor,
    }),
    { released: true },
  );
  assert.equal(f.work.closes, 1);
  await assert.rejects(
    f.request(null, {
      snapshotScope,
      snapshotCursor: resource.snapshotCursor,
      read: finalPage,
    }),
    { code: "SESSION_PAGE_SNAPSHOT_EXPIRED" },
  );
  assert.equal(f.work.opens, 1);
});

test("snapshot handle and continuation must name the same owner and declared scope", async (t) => {
  const f = fixture(t);
  const first = await f.request(null, { snapshotScope });
  const other = await f.request(null, { snapshotScope });
  await assert.rejects(
    f.request(other.nextCursor, {
      snapshotScope,
      snapshotCursor: first.snapshotCursor,
    }),
    { code: "SESSION_PAGE_SNAPSHOT_EXPIRED" },
  );
  await assert.rejects(
    f.request(null, {
      snapshotScope: "other-scope",
      snapshotCursor: first.snapshotCursor,
    }),
    TypeError,
  );
  await assert.rejects(f.request(first.nextCursor), {
    code: "SESSION_PAGE_SNAPSHOT_EXPIRED",
  });
  await assert.rejects(
    f.request(null, {
      snapshotScope,
      snapshotCursor: first.snapshotCursor,
      identity: ["other", ...f.identity.slice(1)],
    }),
    { code: "SESSION_PAGE_SNAPSHOT_EXPIRED" },
  );
  assert.equal(f.work.opens, 2);
  assert.equal(f.work.closes, 0);
  const last = await f.request(first.nextCursor, {
    snapshotScope,
    snapshotCursor: first.snapshotCursor,
  });
  assert.equal(last.generation, first.generation);
});

test("release drains and revokes an admitted snapshot resource read", async (t) => {
  const f = fixture(t);
  const first = await f.request(null, { snapshotScope, read: finalPage });
  const started = deferred();
  const gate = deferred();
  const reading = f.request(null, {
    snapshotScope,
    snapshotCursor: first.snapshotCursor,
    read: async (reader) => {
      started.resolve();
      await gate.promise;
      return finalPage(reader);
    },
  });
  await started.promise;
  const rejected = assert.rejects(reading, { code: "SESSION_PAGE_SNAPSHOT_EXPIRED" });
  const releasing = f.snapshots.releaseSnapshot({
    identity: f.identity,
    cursor: first.snapshotCursor,
  });
  assert.equal(f.work.closes, 0);
  gate.resolve();
  await rejected;
  assert.deepEqual(await releasing, { released: true });
  assert.equal(f.work.closes, 1);
  assert.equal(f.snapshots.entries.size, 0);
});

test("expired snapshot handles reject without reopening storage", async (t) => {
  const f = fixture(t);
  const page = await f.request(null, { snapshotScope, read: finalPage });
  f.advance(1001);
  await f.snapshots.expire();
  await assert.rejects(
    f.request(null, {
      snapshotScope,
      snapshotCursor: page.snapshotCursor,
      read: finalPage,
    }),
    { code: "SESSION_PAGE_SNAPSHOT_EXPIRED" },
  );
  assert.equal(f.work.opens, 1);
  assert.equal(f.work.closes, 1);
});
