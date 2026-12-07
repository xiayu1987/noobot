/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRunPaths } from "../../src/core/context.js";
import {
  flushAllManifests,
  initializeRun,
  readJson,
  updateManifestCached,
  writeJson,
} from "../../src/store/store.js";
import { harnessRuntimeParams } from "../helpers/runtime-params-fixture.js";

test("manifest cache sweep flushes expired entries without flushing a queued renewal", async (t) => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "harness-manifest-cache-"));
  t.after(async () => {
    await flushAllManifests();
    await fs.rm(basePath, { recursive: true, force: true });
  });
  const run = createRunPaths({ dialogProcessId: "renewed", sessionId: "s1" }, { basePath });
  const stale = createRunPaths({ dialogProcessId: "expired", sessionId: "s1" }, { basePath });
  await initializeRun(run);
  await initializeRun(stale);

  const runtimeParams = {
    ...harnessRuntimeParams,
    manifestCacheMaxAgeMs: 70,
    manifestCleanupIntervalMs: 40,
    manifestDebounceMs: 60000,
  };
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  const update = (target, revision) =>
    updateManifestCached(target, runtimeParams, (current) => ({ ...current, revision }));
  await update(run, 1);
  await update(stale, 1);
  t.mock.timers.tick(40);
  await writeJson(stale, stale.contextSnapshot, {});
  assert.equal((await readJson(stale.manifest)).revision, undefined);

  const renewed = update(run, 2);
  t.mock.timers.tick(40);
  await renewed;
  await writeJson(stale, stale.contextSnapshot, {});
  await writeJson(run, run.contextSnapshot, {});
  assert.equal((await readJson(stale.manifest)).revision, 1);
  assert.equal((await readJson(run.manifest)).revision, undefined);

  t.mock.timers.tick(80);
  await writeJson(run, run.contextSnapshot, {});
  assert.equal((await readJson(run.manifest)).revision, 2);
});
