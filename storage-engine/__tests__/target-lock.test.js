/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createTextFileStore } from "../src/text-file.js";
import { withStorageTargetLocks } from "../src/file-lock.js";

const contract = {
  pollMs: 5,
  timeoutMs: 5000,
  missingError: (cause) => cause,
  busyError: () => new Error("busy"),
  identityError: () => new Error("identity"),
};

test("text updates and general mutations share a reentrant canonical target lock", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "storage-target-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "memory.md");
  const store = createTextFileStore(contract);
  await store.write(file, "base");
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const editing = store.update(file, async (text) => {
    entered.resolve();
    await release.promise;
    return text + " memory";
  });
  await entered.promise;
  let acquired = false;
  const mutation = withStorageTargetLocks([file], contract, async () => {
    acquired = true;
    assert.equal(await fs.readFile(file, "utf8"), "base memory");
    await store.append(file, " tool");
  });
  await new Promise(setImmediate);
  assert.equal(acquired, false);
  release.resolve();
  await Promise.all([editing, mutation]);
  assert.equal(await store.read(file), "base memory tool");
});
