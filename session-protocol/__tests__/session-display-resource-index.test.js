/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { encodeSessionDisplayOrderKey } from "../src/session-display-order-index.js";
import {
  seekSessionDisplayResource,
  updateSessionDisplayResourceIndex,
} from "../src/session-display-resource-index.js";

function fixture() {
  const records = new Map();
  let reads = 0;
  const store = {
    async get(key) {
      reads += 1;
      return records.get(key) ?? null;
    },
    set: (key, value) => records.set(key, structuredClone(value)),
    remove: (key) => records.delete(key),
  };
  return {
    store,
    records,
    reset: () => {
      reads = 0;
    },
    reads: () => reads,
  };
}
const edit = (ordinal, before = false, after = true, order = [0, ordinal, 0]) => ({
  order,
  reference: {
    sessionOrdinal: ordinal,
    messageUid: `message-${ordinal}`,
    position: encodeSessionDisplayOrderKey(order),
  },
  before,
  after,
});

test("resource seeks use published display order including after-user and lifecycle tail", async () => {
  const { store } = fixture();
  await updateSessionDisplayResourceIndex(store, "file:a", [
    edit(100, false, true, [0, 1, 1]),
    edit(2),
    edit(3, false, true, [1, 1, 0]),
  ]);
  assert.equal((await seekSessionDisplayResource(store, "file:a")).messageUid, "message-3");
  assert.equal(
    (await seekSessionDisplayResource(store, "file:a", encodeSessionDisplayOrderKey([0, 1, 1])))
      .messageUid,
    "message-100",
  );
  assert.equal(
    await seekSessionDisplayResource(store, "file:a", encodeSessionDisplayOrderKey([0, 1, 0])),
    null,
  );
  assert.equal(await seekSessionDisplayResource(store, "missing"), null);
});

test("multiple sources at one display position retain latest source and remove the empty slot", async () => {
  const { store, records } = fixture();
  const order = [0, 1, 0];
  await updateSessionDisplayResourceIndex(store, "file:a", [edit(1), edit(2, false, true, order)]);
  assert.equal((await seekSessionDisplayResource(store, "file:a")).sessionOrdinal, 2);
  await updateSessionDisplayResourceIndex(store, "file:a", [edit(2, true, false, order)]);
  assert.equal((await seekSessionDisplayResource(store, "file:a")).sessionOrdinal, 1);
  await updateSessionDisplayResourceIndex(store, "file:a", [edit(1, true, false)]);
  assert.equal(await seekSessionDisplayResource(store, "file:a"), null);
  assert.equal(records.size, 0);
});

test("seeking skips unrelated resource history instead of enumerating it", async () => {
  const f = fixture();
  await updateSessionDisplayResourceIndex(
    f.store,
    "file:a",
    Array.from({ length: 2000 }, (_, i) => edit(i + 1)),
  );
  f.reset();
  assert.equal(
    (
      await seekSessionDisplayResource(
        f.store,
        "file:a",
        encodeSessionDisplayOrderKey([0, 1025, 0]),
      )
    ).sessionOrdinal,
    1025,
  );
  assert.ok(f.reads() < 20, `seek used ${f.reads()} index reads`);
  f.reset();
  assert.equal((await seekSessionDisplayResource(f.store, "file:a")).sessionOrdinal, 2000);
  assert.ok(f.reads() < 20);
});

test("source changes do not rewrite unchanged position or resource counts", async () => {
  const { store } = fixture();
  const order = [0, 1, 0];
  await updateSessionDisplayResourceIndex(store, "file:a", [edit(1)]);
  const writes = [];
  const tracked = {
    ...store,
    set(key, value) {
      writes.push(key);
      store.set(key, value);
    },
  };
  await updateSessionDisplayResourceIndex(tracked, "file:a", [edit(2, false, true, order)]);
  assert.equal(
    writes.some((key) => key.endsWith(',"count"]')),
    false,
  );
  assert.equal(
    writes.some((key) => key.includes(',"size",')),
    true,
  );
  writes.length = 0;
  await updateSessionDisplayResourceIndex(tracked, "file:a", [
    edit(2, true, false, order),
    edit(3, false, true, order),
  ]);
  assert.equal(
    writes.some((key) => key.endsWith(',"count"]')),
    false,
  );
  assert.equal(
    writes.some((key) => key.includes(',"size",')),
    false,
  );
  assert.equal((await seekSessionDisplayResource(store, "file:a")).sessionOrdinal, 3);
});

test("invalid and repeated membership changes fail instead of repairing the index", async () => {
  const { store } = fixture();
  await updateSessionDisplayResourceIndex(store, "file:a", [edit(1)]);
  await assert.rejects(updateSessionDisplayResourceIndex(store, "file:a", [edit(1)]), {
    code: "SESSION_STORAGE_CORRUPT",
  });
  await assert.rejects(updateSessionDisplayResourceIndex(store, "file:a", [edit(2, true, false)]), {
    code: "SESSION_STORAGE_CORRUPT",
  });
});
