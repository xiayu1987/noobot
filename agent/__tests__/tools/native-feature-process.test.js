/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "../../../shared/runtime-params.js";
import { getRuntimeThresholdSnapshot } from "../../../shared/runtime-threshold-state.js";
import { isProcessAlive } from "@noobot/platform-compatibility/process";
import { runNativeFeatureProcess } from "../../src/tools/execution/runtime/native-feature-process.js";

if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

test("native feature process returns output and reports launch and exit failures", async () => {
  assert.equal(
    await runNativeFeatureProcess(process.execPath, ["-e", "process.stdout.write('ready')"], 5000),
    "ready",
  );
  await assert.rejects(runNativeFeatureProcess(process.execPath, ["-e", "process.exit(7)"], 5000), {
    code: 7,
  });
  await assert.rejects(runNativeFeatureProcess("noobot-missing-feature-executable", [], 5000), {
    code: "ENOENT",
  });
});

test("native feature timeout settles only after its descendant has exited", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "native-probe-tree-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pidFile = path.join(root, "child.pid");
  const source = `
    const { spawn } = require('node:child_process');
    const { writeFileSync } = require('node:fs');
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
    writeFileSync(process.argv[1], String(child.pid));
    setInterval(() => {}, 1000);
  `;
  await assert.rejects(
    runNativeFeatureProcess(process.execPath, ["-e", source, pidFile], 1500),
    /native_feature_probe_timeout/,
  );
  assert.equal(isProcessAlive(Number(await readFile(pidFile, "utf8"))), false);
});
