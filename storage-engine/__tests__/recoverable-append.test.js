/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRecoverableAppendStore } from "../src/recoverable-append.js";
import { getFsAdapter, setFsAdapter, resetFsAdapter } from "../src/fs-adapter.js";

async function fixture(t, { separateIntent = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "generic-append-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  t.after(resetFsAdapter);
  const file = path.join(root, "body");
  const receipt = path.join(root, "receipt");
  const intentDirectory = separateIntent ? path.join(root, "intents") : root;
  if (separateIntent) await fs.mkdir(intentDirectory);
  const pendingFile = (target) => path.join(intentDirectory, `${path.basename(target)}.intent`);
  const encode = (value) => new TextEncoder().encode(JSON.stringify(value));
  const store = createRecoverableAppendStore({
    pendingFile,
    encode,
    decode: (bytes) => JSON.parse(bytes.toString()),
    maxRecordBytes: () => 4096,
    describeIntent: (value) => ({
      offset: value.offset,
      payload: value.payload,
      publications: [{ file: receipt, bytes: encode({ revision: value.revision }) }],
    }),
    async unconfirmedPublications(value, readRecord) {
      const current = await readRecord(receipt);
      return current?.revision >= value.revision ? [] : [0];
    },
  });
  return { file, receipt, pending: pendingFile(file), store, encode };
}

for (const stage of ["publish", "recover"]) {
  test(`separate intent directory barrier failure blocks ${stage} until retry`, async (t) => {
    const f = await fixture(t, { separateIntent: true });
    const value = { offset: 0, payload: "body\n", revision: 1 };
    const adapter = getFsAdapter();
    const failure = new Error("intent directory sync failed");
    const synced = [];
    setFsAdapter({
      ...adapter,
      async syncDirectory(directory) {
        synced.push(directory);
        if (directory === path.dirname(f.pending)) throw failure;
        return adapter.syncDirectory(directory);
      },
    });
    if (stage === "recover") await fs.writeFile(f.pending, f.encode(value));
    await assert.rejects(
      stage === "publish" ? f.store.publish(f.file, value) : f.store.recover(f.file),
      (error) => error === failure,
    );
    assert.equal(await fs.readFile(f.file, "utf8"), "");
    assert.equal(await f.store.readRecord(f.receipt), null);
    assert.ok(synced.includes(path.dirname(f.file)));
    assert.ok(synced.includes(path.dirname(f.pending)));
    resetFsAdapter();
    assert.equal(await f.store.recover(f.file), true);
    assert.equal(await fs.readFile(f.file, "utf8"), value.payload);
    assert.deepEqual(await f.store.readRecord(f.receipt), { revision: 1 });
  });
}

test("domain independent append recovers partial UTF-8 bytes and confirms exactly once", async (t) => {
  const f = await fixture(t);
  const value = { offset: 3, payload: "中文🙂\n", revision: 1 };
  const bytes = Buffer.from(value.payload);
  await fs.writeFile(f.file, Buffer.concat([Buffer.from("old"), bytes.subarray(0, 5)]));
  await fs.writeFile(f.pending, f.encode(value));
  assert.equal(await f.store.recover(f.file), true);
  assert.equal(await fs.readFile(f.file, "utf8"), `old${value.payload}`);
  assert.deepEqual(await f.store.readRecord(f.receipt), { revision: 1 });
  assert.equal(await f.store.recover(f.file), false);
});

test("recovery rejects conflicting bytes and preserves durable evidence", async (t) => {
  const f = await fixture(t);
  const value = { offset: 0, payload: "good\n", revision: 1 };
  await fs.writeFile(f.file, "evil\n");
  await fs.writeFile(f.pending, f.encode(value));
  await assert.rejects(f.store.recover(f.file), /differs from its durable intent/);
  assert.equal(await fs.readFile(f.file, "utf8"), "evil\n");
  assert.deepEqual(await f.store.readRecord(f.pending), value);
  assert.equal(await f.store.readRecord(f.receipt), null);
});

test("a lost receipt is recovered without another append after rename failure", async (t) => {
  const f = await fixture(t);
  const adapter = getFsAdapter();
  const failure = new Error("receipt rename failed");
  setFsAdapter({
    ...adapter,
    rename(source, target) {
      if (target === f.receipt) throw failure;
      return adapter.rename(source, target);
    },
  });
  await assert.rejects(
    f.store.publish(f.file, { offset: 0, payload: "body\n", revision: 1 }),
    (error) => error === failure,
  );
  resetFsAdapter();
  await f.store.recover(f.file);
  assert.equal(await fs.readFile(f.file, "utf8"), "body\n");
  assert.deepEqual(await f.store.readRecord(f.receipt), { revision: 1 });
});

test("a retired intent cannot rewrite output after its receipt has advanced", async (t) => {
  const f = await fixture(t);
  await f.store.publish(f.file, { offset: 0, payload: "first\n", revision: 1 });
  await f.store.publish(f.file, { offset: 6, payload: "second\n", revision: 2 });
  await fs.writeFile(f.pending, f.encode({ offset: 0, payload: "first\n", revision: 1 }));
  await f.store.recover(f.file);
  assert.equal(await fs.readFile(f.file, "utf8"), "first\nsecond\n");
  assert.deepEqual(await f.store.readRecord(f.receipt), { revision: 2 });
});
