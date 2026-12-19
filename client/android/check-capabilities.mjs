/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { ANDROID_VERIFICATION_TIME as timing } from "@noobot/shared/time-thresholds";
import {
  EXECUTION_PROVIDER,
  resolveToolExecutionPolicy,
} from "@noobot/execution-isolation-protocol";
import { bindScriptPlan } from "./agent/src/tools/execution/runtime/script-plan.js";
import path from "@noobot/path-resolver";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "@noobot/shared/runtime-params";
import { getExecutionCapabilities } from "./agent/src/tools/execution/runtime/execution-runtime.js";
import { nativeFeatures } from "./agent/src/tools/execution/runtime/native-features.js";

activateRuntimeParams(createDefaultRuntimeParamsDocument());
process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = await realpath("../execution-bridge");
const capabilities = await getExecutionCapabilities();
assert.equal(capabilities.provider, process.argv[2]);
assert.equal(capabilities.shell, capabilities.provider !== EXECUTION_PROVIDER.ANDROID);
if (process.argv[4]) assert.equal(capabilities.adbShell, process.argv[4] === "online");
assert.equal(Boolean(capabilities.adbSession), capabilities.adbShell);
delete capabilities.adbSession;
assert.equal(capabilities.search, true);
assert.equal(capabilities.nativeScript, true);
capabilities.nativeExtensions = await nativeFeatures();
assert.deepEqual(capabilities.nativeExtensions, {
  browser: false,
  document: false,
  media: false,
});
const root = await mkdtemp(path.join(await realpath("../../cache"), "capability-"));
const seconds = Number(process.argv[3]);
assert(Number.isSafeInteger(seconds) && seconds >= 0);
async function backgroundTask() {
  const startedAt = Date.now();
  if (!capabilities.shell) {
    await delay(seconds * 1000);
    assert.equal(await readFile(path.join(root, "probe.txt"), "utf8"), "hello android");
    return { startedAt, finishedAt: Date.now(), operation: "node-file-read" };
  }
  const cwd = path.join(root, "work");
  await mkdir(cwd);
  const authorize = async (file) => assert(file.startsWith(cwd + "/"));
  const policy = resolveToolExecutionPolicy({
    toolName: "execute_script",
    globalConfig: { security: { executionIsolation: { mode: "host" } } },
  });
  const { run } = bindScriptPlan(policy, capabilities);
  const result = await run({
    command: `echo started; sleep ${seconds} && echo finished`,
    cwd,
    timeoutMs: seconds * 1000 + timing.readyMs,
    mutationRoot: path.join(root, "mutations"),
    outputDirectory: path.join(root, "output"),
    authorize,
    authorizeInput: authorize,
  });
  const { exitCode, stdout } = result;
  assert.equal(exitCode, 0, result.stderr);
  assert.equal(stdout, "started\nfinished\n");
  return { startedAt, finishedAt: Date.now(), operation: "shell", exitCode, stdout };
}
try {
  const file = path.join(root, "probe.txt");
  const text = "hello android";
  await writeFile(file, text);
  assert.equal(await readFile(file, "utf8"), text);
  const matches = execFileSync(process.env.NOOBOT_ANDROID_RIPGREP_PATH, ["-n", "hello", file], {
    encoding: "utf8",
  });
  assert.equal(matches.trim(), `1:${text}`);
  console.log(JSON.stringify(seconds ? await backgroundTask() : capabilities));
} finally {
  await rm(root, { recursive: true });
}
