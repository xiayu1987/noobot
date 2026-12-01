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
import { getFsAdapter, setFsAdapter } from "../src/fs-adapter.js";
import { writeDurableFileBatch } from "../src/durable-file.js";

test("exclusive file batch syncs every body and only one directory without temporary files", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "storage-batch-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const original = getFsAdapter();
  t.after(() => setFsAdapter(original));
  const operations = [];
  setFsAdapter({
    ...original,
    async open(file, flags) {
      operations.push(["open", file, flags]);
      const handle = await original.open(file, flags);
      return {
        writeFile: (bytes) => handle.writeFile(bytes),
        async sync() {
          operations.push(["sync", file]);
          await handle.sync();
        },
        close: () => handle.close(),
      };
    },
    async syncDirectory(file) {
      operations.push(["directory", file]);
    },
  });
  const entries = ["a", "b", "c"].map((name) => ({
    file: path.join(directory, name),
    bytes: Buffer.from(name),
  }));
  await writeDurableFileBatch(directory, entries);
  assert.equal(operations.filter(([op]) => op === "open").length, 3);
  assert.equal(operations.filter(([op]) => op === "sync").length, 3);
  assert.deepEqual(
    operations.filter(([op]) => op === "directory"),
    [["directory", directory]],
  );
  assert.deepEqual((await fs.readdir(directory)).sort(), ["a", "b", "c"]);
  await assert.rejects(writeDurableFileBatch(directory, entries), { code: "EEXIST" });
  assert.equal(await fs.readFile(entries[0].file, "utf8"), "a");
});

test("invalid batch is rejected before any body is created", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "storage-batch-scope-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const bytes = Buffer.from("body");
  const first = { file: path.join(directory, "first"), bytes };
  await assert.rejects(
    writeDurableFileBatch(directory, [
      first,
      {
        file: path.join(directory, "nested", "second"),
        bytes,
      },
    ]),
    TypeError,
  );
  await assert.rejects(writeDurableFileBatch(directory, [first, first]), TypeError);
  assert.deepEqual(await fs.readdir(directory), []);
});
