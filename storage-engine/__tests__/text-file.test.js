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
import { STORAGE_TEXT_LAYOUT, STORAGE_CONSOLIDATION_SUFFIX } from "@noobot/storage-protocol";
import { createTextFileStore } from "../src/text-file.js";
import { consolidateFileParts } from "../src/file-consolidation.js";
import { getFsAdapter, setFsAdapter } from "../src/fs-adapter.js";

const store = createTextFileStore({
  pollMs: 5,
  timeoutMs: 5000,
  missingError: (cause) => cause,
  busyError: () => new Error("busy"),
  identityError: () => new Error("identity changed"),
});

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "storage-text-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const original = getFsAdapter();
  t.after(() => setFsAdapter(original));
  return { directory, file: path.join(directory, "memory.md"), original };
}

test("append writes only new bytes and does not read historical text", async (t) => {
  const { file, original } = await fixture(t);
  await store.write(file, "x".repeat(100000));
  let historicalReads = 0;
  let bodyWritten = 0;
  setFsAdapter({
    ...original,
    readFile: async (target, ...args) => {
      if (target === file) historicalReads += 1;
      return original.readFile(target, ...args);
    },
    open: async (target, ...args) => {
      const handle = await original.open(target, ...args);
      if (target !== file) return handle;
      return new Proxy(handle, {
        get(object, key) {
          if (key === "readFile" || key === "read")
            return (...values) => {
              historicalReads += 1;
              return object[key](...values);
            };
          if (key === "writeFile")
            return (bytes) => {
              bodyWritten += Buffer.byteLength(bytes);
              return object.writeFile(bytes);
            };
          const value = object[key];
          return typeof value === "function" ? value.bind(object) : value;
        },
      });
    },
  });
  await store.append(file, "追加😀");
  assert.equal(historicalReads, 0);
  assert.equal(bodyWritten, Buffer.byteLength("追加😀"));
  assert.equal(await fs.readFile(file, "utf8"), "x".repeat(100000) + "追加😀");
});

test("pending append completes a partial UTF-8 write once and refuses conflicting bytes", async (t) => {
  const { file } = await fixture(t);
  const pending = `${file}${STORAGE_TEXT_LAYOUT.appendIntentSuffix}`;
  await fs.writeFile(file, Buffer.concat([Buffer.from("old"), Buffer.from("😀").subarray(0, 2)]));
  await fs.writeFile(pending, JSON.stringify({ version: 1, offset: 3, payload: "😀end" }));
  assert.equal(await store.read(file), "old😀end");
  assert.equal(await store.read(file), "old😀end");
  await assert.rejects(fs.access(pending), { code: "ENOENT" });
  await fs.writeFile(pending, JSON.stringify({ version: 1, offset: 3, payload: "different" }));
  await assert.rejects(store.read(file), /differs/);
  assert.equal(await fs.readFile(file, "utf8"), "old😀end");
  await fs.access(pending);
});

test("atomic replacement failure preserves the authoritative text", async (t) => {
  const { file, original } = await fixture(t);
  await store.write(file, "old😀");
  setFsAdapter({
    ...original,
    rename: async () => {
      throw new Error("injected rename");
    },
  });
  await assert.rejects(store.write(file, "new"), /injected rename/);
  assert.equal(await fs.readFile(file, "utf8"), "old😀");
});

test("part consolidation rejects symbolic links, hard links and directories", async (t) => {
  const { file, directory } = await fixture(t);
  await fs.writeFile(file, "original");
  const target = path.join(directory, "target");
  const part = `${file}.part1`;
  await fs.writeFile(target, "private");
  for (const create of [
    () => fs.symlink(target, part),
    () => fs.link(target, part),
    () => fs.mkdir(part),
  ]) {
    await create();
    await assert.rejects(consolidateFileParts(file, [part]));
    assert.equal(await fs.readFile(target, "utf8"), "private");
    assert.equal(await fs.readFile(file, "utf8"), "original");
    await fs.rm(part, { recursive: true });
    await assert.rejects(fs.access(`${file}${STORAGE_CONSOLIDATION_SUFFIX}`), { code: "ENOENT" });
  }
});

test("part consolidation resumes after publication without duplicating content", async (t) => {
  const { file, original } = await fixture(t);
  const parts = [file + ".part1", file + ".part2"];
  await fs.writeFile(file, "原文");
  await fs.writeFile(parts[0], "😀");
  await fs.writeFile(parts[1], "尾部");
  setFsAdapter({
    ...original,
    unlink: async (target) => {
      if (target === parts[1]) throw new Error("injected cleanup");
      return original.unlink(target);
    },
  });
  await assert.rejects(consolidateFileParts(file, parts), /injected cleanup/);
  assert.equal(await fs.readFile(file, "utf8"), "原文😀尾部");
  setFsAdapter(original);
  await consolidateFileParts(file, [parts[1]]);
  assert.equal(await fs.readFile(file, "utf8"), "原文😀尾部");
  await assert.rejects(fs.access(`${file}${STORAGE_CONSOLIDATION_SUFFIX}`), { code: "ENOENT" });
  for (const part of parts) await assert.rejects(fs.access(part), { code: "ENOENT" });
});
