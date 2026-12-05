/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createSessionDeletedError } from "@noobot/session-protocol/errors";
import { deferred, fixture } from "./session-page-snapshots.test-helpers.js";

const snapshotScope = "display-snapshot";
const finalPage = async (reader) => ({ generation: reader.generation, nextCursor: null });

function borrow(f, snapshotCursor, changes = {}, assertReadAuthority = async () => {}) {
  return f.snapshots.withReadAuthority(assertReadAuthority).borrow({
    identity: f.identity,
    snapshotScope,
    snapshotCursor,
    cursor: null,
    read: finalPage,
    ...changes,
  });
}

test("failed borrowed lookup leaves the owner's final-page snapshot readable", async (t) => {
  const f = fixture(t);
  const first = await f.request(null, { snapshotScope, read: finalPage });
  const failure = new Error("resource storage failed");
  await assert.rejects(
    borrow(f, first.snapshotCursor, {
      read: async () => {
        throw failure;
      },
    }),
    (error) => error === failure,
  );
  assert.equal(f.work.closes, 0);
  f.write();
  assert.equal((await borrow(f, first.snapshotCursor)).generation, first.generation);
  assert.equal(f.work.opens, 1);
  await f.snapshots.releaseSnapshot({ identity: f.identity, cursor: first.snapshotCursor });
  assert.equal(f.work.closes, 1);
});

test("explicit missing resources and invalid responses do not retire a borrowed snapshot", async (t) => {
  const f = fixture(t);
  const first = await f.request(null, { snapshotScope, read: finalPage });
  assert.equal(await borrow(f, first.snapshotCursor, { read: async () => null }), null);
  const failure = new TypeError("invalid resource projection");
  await assert.rejects(
    borrow(f, first.snapshotCursor, {
      validate: () => {
        throw failure;
      },
    }),
    (error) => error === failure,
  );
  assert.equal(f.work.closes, 0);
  assert.equal((await borrow(f, first.snapshotCursor)).generation, first.generation);
});

test("borrowing validates the handle, owner, scope and token without opening a reader", async (t) => {
  const f = fixture(t);
  const first = await f.request(null, { snapshotScope });
  assert.throws(() => borrow(f, null), TypeError);
  await assert.rejects(borrow(f, first.snapshotCursor, { snapshotScope: "other" }), TypeError);
  await assert.rejects(borrow(f, first.snapshotCursor, { identity: ["other-user"] }), {
    code: "SESSION_PAGE_SNAPSHOT_EXPIRED",
  });
  const other = await f.request(null, { snapshotScope });
  await assert.rejects(borrow(f, first.snapshotCursor, { cursor: other.nextCursor }), {
    code: "SESSION_PAGE_SNAPSHOT_EXPIRED",
  });
  assert.equal(f.work.opens, 2);
  assert.equal(f.work.closes, 0);
});

test("owner retirement drains borrowed reads and suppresses their late response", async (t) => {
  const f = fixture(t);
  const first = await f.request(null, { snapshotScope, read: finalPage });
  const started = deferred();
  const gate = deferred();
  const reading = borrow(f, first.snapshotCursor, {
    read: async (reader) => {
      started.resolve();
      await gate.promise;
      return finalPage(reader);
    },
  });
  await started.promise;
  const rejected = assert.rejects(reading, { code: "SESSION_PAGE_SNAPSHOT_EXPIRED" });
  const released = f.snapshots.releaseSnapshot({
    identity: f.identity,
    cursor: first.snapshotCursor,
  });
  assert.equal(f.work.closes, 0);
  gate.resolve();
  await rejected;
  assert.deepEqual(await released, { released: true });
  assert.equal(f.work.closes, 1);
});

test("a borrowed read that discovers deletion revokes the snapshot and drains in-flight reads", async (t) => {
  const f = fixture(t);
  const first = await f.request(null, { snapshotScope, read: finalPage });
  const started = deferred();
  const gate = deferred();
  const reading = borrow(f, first.snapshotCursor, {
    read: async (reader) => {
      started.resolve();
      await gate.promise;
      return finalPage(reader);
    },
  });
  const expired = { code: "SESSION_PAGE_SNAPSHOT_EXPIRED" };
  const rejected = assert.rejects(reading, expired);
  await started.promise;
  const deletion = createSessionDeletedError({ userId: f.identity[0], sessionId: f.identity[1] });
  let deleted = false;
  const retirementStarted = deferred();
  const release = f.snapshots.release.bind(f.snapshots);
  t.mock.method(f.snapshots, "release", (...args) => {
    const result = release(...args);
    retirementStarted.resolve();
    return result;
  });
  const discovered = borrow(
    f,
    first.snapshotCursor,
    {
      read: async (reader) => {
        deleted = true;
        return finalPage(reader);
      },
    },
    async () => {
      if (deleted) throw deletion;
    },
  );
  const reported = assert.rejects(discovered, (error) => error === deletion);
  try {
    await Promise.race([retirementStarted.promise, reported]);
    await assert.rejects(borrow(f, first.snapshotCursor), expired);
    assert.equal(f.work.closes, 0);
  } finally {
    gate.resolve();
    await Promise.all([reported, rejected]);
  }
  await assert.rejects(borrow(f, first.snapshotCursor), expired);
  assert.deepEqual(
    await f.snapshots.releaseSnapshot({ identity: f.identity, cursor: first.snapshotCursor }),
    { released: false },
  );
  assert.equal(f.work.opens, 1);
  assert.equal(f.work.closes, 1);
});

test("failed borrowed reads preserve expiry scheduling instead of leaking the reader", async (t) => {
  const f = fixture(t);
  const first = await f.request(null, { snapshotScope, read: finalPage });
  f.advance(900);
  await assert.rejects(
    borrow(f, first.snapshotCursor, {
      read: async () => {
        throw new Error("network failed");
      },
    }),
  );
  f.advance(1001);
  await f.snapshots.expire();
  assert.equal(f.work.closes, 0);
  f.advance(1901);
  await f.snapshots.expire();
  assert.equal(f.work.closes, 1);
  await assert.rejects(borrow(f, first.snapshotCursor), { code: "SESSION_PAGE_SNAPSHOT_EXPIRED" });
  assert.equal(f.work.opens, 1);
});
