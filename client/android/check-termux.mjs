/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { ANDROID_VERIFICATION_TIME as timing } from "@noobot/shared/time-thresholds";
import { mkdir, writeFile, readFile, realpath, mkdtemp, rm } from "node:fs/promises";
import path from "@noobot/path-resolver";
import assert from "node:assert/strict";
import { termuxAdapter } from "./agent/src/tools/execution/runtime/termux-provider.js";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "@noobot/shared/runtime-params";
activateRuntimeParams(createDefaultRuntimeParamsDocument());
process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = await realpath("../execution-bridge");
const fixture = JSON.parse(Buffer.from(process.argv[2], "base64url").toString());
const root = await mkdtemp(path.join(await realpath("../../cache"), "termux-test-"));
const workspace = path.join(root, "workspace");
const report = [];
let count = 0;
async function execute(command, options = {}) {
  return termuxAdapter.run({
    command,
    cwd: workspace,
    timeoutMs: timing.commandMs,
    outputDirectory: path.join(root, `output-${++count}`),
    mutationRoot: path.join(root, "mutations"),
    authorize,
    authorizeInput: authorize,
    ...options,
  });
}
function authorize(file) {
  assert.ok(path.resolve(file).startsWith(workspace + path.sep));
}
async function check(name, operation) {
  const started = Date.now();
  try {
    await operation();
    report.push({ name, passed: true, durationMs: Date.now() - started });
  } catch (error) {
    report.push({ name, passed: false, error: error.stack });
  }
}
try {
  await mkdir(workspace);
  await writeFile(path.join(workspace, fixture.input), fixture.content + " input\n");
  await check("python reads staged input and returns workspace changes", async () => {
    const result = await execute(
      `python -c \"from pathlib import Path; print(Path('${fixture.input}').read_text()); Path('result.txt').write_text('hello ${fixture.content}')\"`,
    );
    assert.equal(result.exitCode, 0, result.stderr);
    assert.match(result.stdout, new RegExp(fixture.content + " input"));
    assert.equal(
      await readFile(path.join(workspace, "result.txt"), "utf8"),
      `hello ${fixture.content}`,
    );
  });
  await check("stdout stderr and nonzero exit", async () => {
    await writeFile(path.join(workspace, "original.txt"), "unchanged");
    const result = await execute(
      "printf changed > original.txt; printf unexpected > failed.txt; printf stdout; printf stderr >&2; exit 7",
    );
    assert.equal(result.exitCode, 7);
    assert.equal(result.stdout, "stdout");
    assert.equal(result.stderr, "stderr");
    assert.deepEqual(result.workspaceChanges, []);
    assert.equal(await readFile(path.join(workspace, "original.txt"), "utf8"), "unchanged");
    await assert.rejects(readFile(path.join(workspace, "failed.txt")), { code: "ENOENT" });
  });
  await check("10 MiB output transferred outside Intent", async () => {
    const result = await execute("printf '%10485760s' A");
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.stdoutBytes, 10485760);
    assert.equal((await readFile(result.stdoutPath)).length, 10485760);
  });
  await check("timeout kills process group", async () => {
    const result = await execute("printf unexpected > timeout.txt; sleep 60", {
      timeoutMs: timing.cancelMs,
    });
    assert.equal(result.termination, "timeout");
    assert.deepEqual(result.workspaceChanges, []);
    await assert.rejects(readFile(path.join(workspace, "timeout.txt")), { code: "ENOENT" });
  });
  await check("cancellation reaches worker", async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timing.heartbeatMs);
    try {
      const result = await execute("printf unexpected > cancelled.txt; sleep 60", {
        abortSignal: controller.signal,
      });
      assert.equal(result.termination, "aborted");
      assert.deepEqual(result.workspaceChanges, []);
      await assert.rejects(readFile(path.join(workspace, "cancelled.txt")), { code: "ENOENT" });
    } finally {
      clearTimeout(timer);
    }
  });
} finally {
  await rm(root, { recursive: true });
}
console.log(JSON.stringify(report));
