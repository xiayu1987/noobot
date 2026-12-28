#!/usr/bin/env node
/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { pluginTestWorkers } from "./lib/plugin-test-workers.mjs";
import { DEFAULT_TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { acquireIsolatedTmpDir, buildIsolatedTmpEnv } from "./lib/isolated-tmp.mjs";
import {
  terminateProcessTree,
  usesDetachedProcessGroup,
} from "@noobot/platform-compatibility/process";

const KEEP_TMP_DIRS = 3;
const TMP_PREFIX = "noobot-test-tmp-";

const args = process.argv.slice(2);
const pluginRuntime = args[0] === "--plugin-runtime";
if (pluginRuntime) args.shift();
const [command, ...commandArgs] = args;
if (!command || (pluginRuntime && command !== "node")) {
  process.stderr.write("usage: run-with-isolated-tmp.mjs [--plugin-runtime] <command> [...args]\n");
  process.exit(2);
}

if (pluginRuntime && commandArgs[0] === "--test") {
  const workers = pluginTestWorkers(availableParallelism(), process.availableMemory());
  commandArgs.splice(1, 0, `--test-concurrency=${workers}`);
}

const { dir: runTmpDir, created } = await acquireIsolatedTmpDir({
  prefix: TMP_PREFIX,
  keep: KEEP_TMP_DIRS,
});

const runtimeArgs =
  command === "node"
    ? ["--import", new URL("./lib/isolated-node-runtime.mjs", import.meta.url).href, ...commandArgs]
    : commandArgs;
const child = spawn(command, runtimeArgs, {
  stdio: "inherit",
  env: {
    ...buildIsolatedTmpEnv(runTmpDir),
    NOOBOT_TEST_PLUGIN_RUNTIME: pluginRuntime ? "1" : "",
  },
  detached: usesDetachedProcessGroup(),
});
let cancellation;
let terminationFailure;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    cancellation ??= terminateProcessTree(child.pid, {
      graceMs: 0,
      settleMs: 5000,
      controlTimeoutMs: DEFAULT_TIME_THRESHOLDS.tools.processControlTimeoutMs,
    }).catch((error) => {
      terminationFailure = error;
      process.stderr.write(`${error.stack || error.message}\n`);
    });
  });
}

function finish(exitCode) {
  if (created && exitCode !== 0) {
    process.stderr.write(`[isolated-tmp] FAILED exit=${exitCode} tmp=${runTmpDir}\n`);
  }
  process.exit(exitCode);
}

child.on("error", (error) => {
  process.stderr.write(`${error.stack || error.message}\n`);
  finish(1);
});
child.on("close", async (code, signal) => {
  await cancellation;
  finish(cancellation || terminationFailure ? 1 : (code ?? (signal ? 1 : 0)));
});
