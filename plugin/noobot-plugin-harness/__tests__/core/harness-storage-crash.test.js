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
import { spawnSync } from "node:child_process";
import { createRunPaths } from "../../src/core/context.js";
import { initializeRun, appendJsonlBuffered, writeJson } from "../../src/store/store.js";
import { STORAGE_TEXT_LAYOUT } from "@noobot/storage-protocol";

const runtime = new URL("../../../../scripts/lib/isolated-node-runtime.mjs", import.meta.url).href;
const store = new URL("../../src/store/store.js", import.meta.url).href;
const context = new URL("../../src/core/context.js", import.meta.url).href;
const adapter = new URL("../../../../storage-engine/src/fs-adapter.js", import.meta.url).href;
const strategy = jsonlStrategy({
  maxSize: 1,
  maxTime: 0,
  maxRetry: 0,
  maxFileBytes: 1,
  maxFiles: 2,
});

async function fixture(t) {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "harness-crash-"));
  t.after(() => fs.rm(basePath, { recursive: true, force: true }));
  const run = createRunPaths({ sessionId: "session", dialogProcessId: "run" }, { basePath });
  await initializeRun(run);
  return { basePath, run };
}

function interrupt(basePath, phase) {
  const child = spawnSync(
    process.execPath,
    [
      "--import",
      runtime,
      "--input-type=module",
      "-e",
      `
    import { createRunPaths } from ${JSON.stringify(context)};
    import { appendJsonlBuffered, writeJson } from ${JSON.stringify(store)};
    import { getFsAdapter, setFsAdapter } from ${JSON.stringify(adapter)};
    const run = createRunPaths({ sessionId: "session", dialogProcessId: "run" }, { basePath: process.argv[1] });
    const phase = process.argv[2];
    const original = getFsAdapter();
    setFsAdapter({ ...original,
      async rename(source, target) {
        await original.rename(source, target);
        if (phase === "rotation" && source === run.events) process.exit(77);
        if (phase === "json" && target.endsWith("artifact.json")) process.exit(77);
      },
      async open(file, ...args) {
        const handle = await original.open(file, ...args);
        if (phase !== "partial" || file !== run.events) return handle;
        return new Proxy(handle, { get(object, key) {
          if (key === "writeFile") return async (bytes) => {
            const end = bytes.indexOf(Buffer.from("😀")) + 2;
            await object.writeFile(bytes.subarray(0, end));
            process.exit(77);
          };
          const value = object[key];
          return typeof value === "function" ? value.bind(object) : value;
        }});
      }
    });
    if (phase === "json") await writeJson(run, run.runDir + "/artifact.json", { id: 2 });
    else await appendJsonlBuffered(run, run.events, { id: 2, text: "😀" }, ${JSON.stringify(strategy)});
  `,
      basePath,
      phase,
    ],
    { encoding: "utf8", timeout: 15000 },
  );
  assert.equal(child.status, 77, child.stderr);
}

async function records(file) {
  return (await fs.readFile(file, "utf8")).trim().split("\n").map(JSON.parse);
}

for (const phase of ["partial", "rotation"]) {
  test(`fresh process resumes JSONL after ${phase} interruption`, async (t) => {
    const { basePath, run } = await fixture(t);
    await appendJsonlBuffered(run, run.events, { id: 1 }, strategy);
    interrupt(basePath, phase);
    if (phase === "partial") await fs.access(run.events + STORAGE_TEXT_LAYOUT.appendIntentSuffix);
    await appendJsonlBuffered(run, run.events, { id: 3 }, strategy);
    assert.deepEqual(await records(run.events), [{ id: 3 }]);
    const archives = (await fs.readdir(run.runDir)).filter((name) =>
      /^events\..*\.jsonl$/.test(name),
    );
    const archived = (
      await Promise.all(archives.map((name) => records(path.join(run.runDir, name))))
    ).flat();
    assert.deepEqual(
      archived.sort((a, b) => a.id - b.id),
      phase === "partial" ? [{ id: 1 }, { id: 2, text: "😀" }] : [{ id: 1 }],
    );
    await assert.rejects(fs.access(run.events + STORAGE_TEXT_LAYOUT.appendIntentSuffix), {
      code: "ENOENT",
    });
  });
}

test("JSON published before process exit remains authoritative on restart", async (t) => {
  const { basePath, run } = await fixture(t);
  const file = path.join(run.runDir, "artifact.json");
  await writeJson(run, file, { id: 1 });
  interrupt(basePath, "json");
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), { id: 2 });
  await writeJson(run, file, { id: 3 });
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), { id: 3 });
  assert.equal(
    (await fs.readdir(run.runDir)).some((name) => name.includes(".publication-")),
    false,
  );
});
