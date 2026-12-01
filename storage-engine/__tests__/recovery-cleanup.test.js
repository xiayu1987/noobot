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
import { getFsAdapter, setFsAdapter, resetFsAdapter } from "../src/fs-adapter.js";
import { discardStorageStage, discardStorageDirectoryRange } from "../src/recovery-cleanup.js";

test("stage retirement retries its directory barrier even after the file is absent", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "stage-retirement-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  t.after(resetFsAdapter);
  const stage = path.join(root, "pending.tmp");
  await fs.writeFile(stage, "unpublished");
  const failure = new Error("directory barrier failed");
  let barriers = 0;
  setFsAdapter({
    ...getFsAdapter(),
    async syncDirectory(directory) {
      assert.equal(directory, root);
      if (++barriers === 1) throw failure;
    },
  });
  await assert.rejects(discardStorageStage(stage), (error) => error === failure);
  await assert.rejects(fs.stat(stage), { code: "ENOENT" });
  await discardStorageStage(stage);
  assert.equal(barriers, 2);
});

test("bounded cleanup preserves neighbours and retries a failed shared parent barrier", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bounded-cleanup-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  t.after(resetFsAdapter);
  const directoryPath = (index) => path.join(root, String(index));
  for (let index = 0; index < 4; index += 1) await fs.mkdir(directoryPath(index));
  const failure = new Error("parent barrier failed");
  let barriers = 0;
  setFsAdapter({
    ...getFsAdapter(),
    async syncDirectory(directory) {
      assert.equal(directory, root);
      if (++barriers === 1) throw failure;
    },
  });
  const range = { first: 1, end: 3, directoryPath };
  await assert.rejects(discardStorageDirectoryRange(range), (error) => error === failure);
  assert.deepEqual((await fs.readdir(root)).sort(), ["0", "3"]);
  await discardStorageDirectoryRange(range);
  assert.equal(barriers, 2);
  await assert.rejects(discardStorageDirectoryRange({ ...range, first: -1 }));
  assert.equal(barriers, 2);
});
