/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { jsonlStrategy } from "../helpers/runtime-params-fixture.js";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getFsAdapter, setFsAdapter } from "@noobot/storage-engine/fs-adapter";

import { createRunPaths } from "../../src/core/context.js";
import {
  appendJsonlBuffered,
  discardRunBuffers,
  flushAllJsonlBuffers,
  flushRunArtifacts,
  initializeRun,
  readJson,
  writeJson,
} from "../../src/store/store.js";

async function storeRun(basePath, dialogProcessId = "store-run") {
  const run = createRunPaths({ sessionId: "store-session", dialogProcessId }, { basePath });
  await initializeRun(run);
  return run;
}

test("run directory keys preserve canonical dialog identity and reject aliases", () => {
  const options = { basePath: os.tmpdir() };
  const pathsFor = (dialogProcessId) =>
    createRunPaths({ sessionId: "store-session", dialogProcessId }, options);
  const canonical = `_${"a".repeat(125)}-9`;
  assert.equal(path.basename(pathsFor(canonical).runDir), canonical);
  assert.equal(path.basename(pathsFor("store_run").runDir), "store_run");
  for (const value of ["store/run", "store.run", " store_run ", canonical + "x", ""]) {
    assert.throws(() => pathsFor(value), TypeError);
  }
});

test("JSONL failures retain ordered records, reject capacity overflow and recover without duplication", async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-jsonl-recovery-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const run = await storeRun(base);
  const target = run.events;
  const strategy = jsonlStrategy({
    maxSize: 1,
    maxTime: 0,
    maxRetry: 0,
    maxBufferEntries: 2,
    maxBufferBytes: 100,
  });
  const original = getFsAdapter();
  t.after(() => setFsAdapter(original));
  const failure = new Error("injected append failure");
  setFsAdapter({
    ...original,
    open: async (file, flags, ...args) => {
      if (file === target && flags === "a+") throw failure;
      return original.open(file, flags, ...args);
    },
  });
  const results = await Promise.allSettled(
    [1, 2, 3].map((id) => appendJsonlBuffered(run, target, { id }, strategy)),
  );
  for (const result of results) {
    assert.equal(result.status, "rejected");
    assert.equal(result.reason, failure);
  }
  await assert.rejects(
    appendJsonlBuffered(run, target, { payload: "x".repeat(101) }, strategy),
    RangeError,
  );
  setFsAdapter(original);
  await flushAllJsonlBuffers();
  assert.deepEqual((await fs.readFile(target, "utf8")).trim().split("\n").map(JSON.parse), [
    { id: 1 },
  ]);
  await appendJsonlBuffered(run, target, { id: 2 }, strategy);
  await appendJsonlBuffered(run, target, { id: 3 }, strategy);
  assert.deepEqual((await fs.readFile(target, "utf8")).trim().split("\n").map(JSON.parse), [
    { id: 1 },
    { id: 2 },
    { id: 3 },
  ]);
});

test("partial UTF-8 JSONL append recovers before accepting the next record", async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "harness-partial-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const run = await storeRun(base);
  const original = getFsAdapter();
  t.after(() => setFsAdapter(original));
  let injected = false;
  setFsAdapter({
    ...original,
    open: async (file, ...args) => {
      const handle = await original.open(file, ...args);
      if (file !== run.events) return handle;
      return new Proxy(handle, {
        get(object, key) {
          if (key === "writeFile")
            return async (bytes) => {
              if (!injected) {
                injected = true;
                const end = bytes.indexOf(Buffer.from("😀")) + 2;
                await object.writeFile(bytes.subarray(0, end));
                throw new Error("partial append");
              }
              return object.writeFile(bytes);
            };
          const value = object[key];
          return typeof value === "function" ? value.bind(object) : value;
        },
      });
    },
  });
  const strategy = jsonlStrategy({ maxSize: 1, maxTime: 0, maxRetry: 0 });
  await assert.rejects(
    appendJsonlBuffered(run, run.events, { id: 1, text: "😀" }, strategy),
    /partial append/,
  );
  await appendJsonlBuffered(run, run.events, { id: 2 }, strategy);
  await flushAllJsonlBuffers();
  assert.deepEqual((await fs.readFile(run.events, "utf8")).trim().split("\n").map(JSON.parse), [
    { id: 1, text: "😀" },
    { id: 2 },
  ]);
});

test("archive cleanup retries after rotation without duplicating buffered records", async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "harness-prune-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const run = await storeRun(base);
  const strategy = jsonlStrategy({
    maxSize: 1,
    maxTime: 0,
    maxRetry: 0,
    maxFileBytes: 1,
    maxFiles: 1,
  });
  for (const id of [1, 2]) await appendJsonlBuffered(run, run.events, { id }, strategy);
  const original = getFsAdapter();
  t.after(() => setFsAdapter(original));
  setFsAdapter({
    ...original,
    unlink: async () => {
      throw new Error("archive cleanup");
    },
  });
  await assert.rejects(
    appendJsonlBuffered(run, run.events, { id: 3 }, strategy),
    /archive cleanup/,
  );
  setFsAdapter(original);
  await flushAllJsonlBuffers();
  assert.deepEqual((await fs.readFile(run.events, "utf8")).trim().split("\n").map(JSON.parse), [
    { id: 3 },
  ]);
  const archives = (await fs.readdir(run.runDir)).filter((name) =>
    /^events\..*\.jsonl$/.test(name),
  );
  assert.equal(archives.length, 1);
});

test("run writes serialize across files and preserve rejection while releasing the lock", async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-run-write-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const run = await storeRun(base);
  const original = getFsAdapter();
  t.after(() => setFsAdapter(original));
  let active = 0;
  let maxActive = 0;
  const failure = new Error("injected write failure");
  setFsAdapter({
    ...original,
    open: async (file, ...args) => {
      const handle = await original.open(file, ...args);
      return new Proxy(handle, {
        get(object, key) {
          if (key === "writeFile")
            return async (...values) => {
              active += 1;
              maxActive = Math.max(maxActive, active);
              try {
                if (String(file).includes("failed.json.publication-")) throw failure;
                return await object.writeFile(...values);
              } finally {
                active -= 1;
              }
            };
          const value = object[key];
          return typeof value === "function" ? value.bind(object) : value;
        },
      });
    },
  });
  const results = await Promise.allSettled(
    ["a.json", "failed.json", "b.json"].map((name) =>
      writeJson(run, path.join(run.runDir, name), { name }),
    ),
  );
  assert.equal(maxActive, 1);
  assert.deepEqual(
    results.map(({ status }) => status),
    ["fulfilled", "rejected", "fulfilled"],
  );
  assert.equal(results[1].reason, failure);
  assert.deepEqual((await fs.readdir(run.runDir)).sort(), ["a.json", "b.json", "harness-run.json"]);
});

test("JSON file synchronization failure preserves the original and removes temporary files", async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-json-verify-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const run = await storeRun(base);
  const target = path.join(run.runDir, "artifact.json");
  await writeJson(run, target, { original: true });
  const original = getFsAdapter();
  t.after(() => setFsAdapter(original));
  setFsAdapter({
    ...original,
    open: async (file, ...args) => {
      const handle = await original.open(file, ...args);
      if (!String(file).startsWith(`${target}.publication-`)) return handle;
      return new Proxy(handle, {
        get(object, key) {
          if (key === "sync")
            return async () => {
              throw new Error("injected sync failure");
            };
          const value = object[key];
          return typeof value === "function" ? value.bind(object) : value;
        },
      });
    },
  });
  await assert.rejects(writeJson(run, target, { replacement: true }), /injected sync failure/);
  setFsAdapter(original);
  assert.deepEqual(await readJson(target), { original: true });
  assert.deepEqual((await fs.readdir(run.runDir)).sort(), ["artifact.json", "harness-run.json"]);
});

test("readJson returns fallback only for a missing persistence path", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-json-read-"));
  const missingPath = path.join(base, "missing.json");
  assert.deepEqual(await readJson(missingPath, { missing: true }), { missing: true });

  const corruptedPath = path.join(base, "corrupted.json");
  await fs.writeFile(corruptedPath, "{not-json", "utf8");
  await assert.rejects(readJson(corruptedPath, {}), SyntaxError);
});

test("appendJsonlBuffered supports adaptive flush by reason", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-jsonl-"));
  const run = await storeRun(base);
  const filePath = run.events;
  const strategy = jsonlStrategy({ maxSize: 100, maxTime: 60000, onTerminal: true, onError: true });

  await appendJsonlBuffered(run, filePath, { id: 1 }, strategy, { reason: "terminal" });
  const first = await fs.readFile(filePath, "utf8");
  assert.match(first, /"id":1/);

  await appendJsonlBuffered(run, filePath, { id: 2 }, strategy, { reason: "error" });
  const second = await fs.readFile(filePath, "utf8");
  assert.match(second, /"id":2/);

  await flushAllJsonlBuffers();
});

test("terminal flush includes queued appends and leaves other runs to their own timers", async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-jsonl-isolation-"));
  const run = await storeRun(base, "run-terminal");
  const other = await storeRun(base, "run-timed");
  t.after(async () => {
    discardRunBuffers(run.runDir);
    discardRunBuffers(other.runDir);
    await fs.rm(base, { recursive: true, force: true });
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const maxTime = 2000;
  const immediate = jsonlStrategy({ maxTime, onTerminal: true });
  const deferred = jsonlStrategy({ maxTime, onTerminal: false, onError: false });
  await Promise.all([
    appendJsonlBuffered(other, other.events, { id: 1 }, deferred, { reason: "terminal" }),
    appendJsonlBuffered(run, run.events, { id: 2 }, immediate),
    flushRunArtifacts(run, "terminal"),
  ]);
  assert.match(await fs.readFile(run.events, "utf8"), /"id":2/);
  await flushRunArtifacts(other, "terminal");
  await assert.rejects(fs.readFile(other.events, "utf8"), { code: "ENOENT" });
  t.mock.timers.tick(maxTime);
  await flushRunArtifacts(other, "terminal");
  assert.match(await fs.readFile(other.events, "utf8"), /"id":1/);
});

test("a queued expired timer cannot flush a replacement JSONL buffer", async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-jsonl-timer-"));
  const run = await storeRun(base);
  t.after(async () => {
    discardRunBuffers(run.runDir);
    await fs.rm(base, { recursive: true, force: true });
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const maxTime = 2000;
  const strategy = jsonlStrategy({ maxTime, onTerminal: true, onError: false });
  await appendJsonlBuffered(run, run.events, { id: 1 }, strategy);
  const firstFlush = flushRunArtifacts(run, "terminal");
  const replacement = appendJsonlBuffered(run, run.events, { id: 2 }, strategy);
  t.mock.timers.tick(maxTime);
  await Promise.all([firstFlush, replacement]);
  await flushRunArtifacts(run, "error");
  assert.equal(await fs.readFile(run.events, "utf8"), '{"id":1}\n');

  t.mock.timers.tick(maxTime);
  await flushRunArtifacts(run, "error");
  assert.equal(await fs.readFile(run.events, "utf8"), '{"id":1}\n{"id":2}\n');
});

test("appendJsonlBuffered rotates active JSONL and prunes old archives", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-jsonl-rotate-"));
  const run = await storeRun(base);
  const filePath = run.events;
  const strategy = jsonlStrategy({
    maxSize: 1,
    maxTime: 60000,
    onTerminal: true,
    onError: true,
    maxFileBytes: 80,
    maxFiles: 2,
  });

  await appendJsonlBuffered(run, filePath, { id: 1, payload: "x".repeat(120) }, strategy, {
    reason: "terminal",
  });
  await appendJsonlBuffered(run, filePath, { id: 2, payload: "y".repeat(120) }, strategy, {
    reason: "terminal",
  });

  const afterSecond = await fs.readdir(run.runDir);
  const rotatedAfterSecond = afterSecond.filter(
    (name) => name !== "events.jsonl" && name.startsWith("events.") && name.endsWith(".jsonl"),
  );
  assert.equal(rotatedAfterSecond.length, 1);

  const activeAfterSecond = await fs.readFile(filePath, "utf8");
  assert.match(activeAfterSecond, /"id":2/);
  assert.doesNotMatch(activeAfterSecond, /"id":1/);

  await appendJsonlBuffered(run, filePath, { id: 3, payload: "z".repeat(120) }, strategy, {
    reason: "terminal",
  });
  await appendJsonlBuffered(run, filePath, { id: 4, payload: "w".repeat(120) }, strategy, {
    reason: "terminal",
  });

  const entries = await fs.readdir(run.runDir);
  const rotated = entries.filter(
    (name) => name !== "events.jsonl" && name.startsWith("events.") && name.endsWith(".jsonl"),
  );
  assert.equal(rotated.length, 2);
  const active = await fs.readFile(filePath, "utf8");
  assert.match(active, /"id":4/);
});
