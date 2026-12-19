/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { ANDROID_VERIFICATION_TIME as timing } from "@noobot/shared/time-thresholds";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import path from "@noobot/path-resolver";
import { randomUUID } from "node:crypto";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "@noobot/shared/runtime-params";
import { runUbuntuCommand } from "./agent/src/tools/execution/runtime/ubuntu-provider.js";
import { getExecutionCapabilities } from "./agent/src/tools/execution/runtime/execution-runtime.js";

activateRuntimeParams(createDefaultRuntimeParamsDocument());
const mode = process.argv[2] || "basic";
const bridge = process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE;
const base = await mkdtemp(path.join(process.env.TMPDIR, "verify-ubuntu-"));
const cwd = path.join(base, "work");
await mkdir(cwd);
const authorize = async (file) => assert.ok(file.startsWith(cwd + "/"));
const run = (command, timeoutMs = timing.transportMs, abortSignal) =>
  runUbuntuCommand({
    command,
    cwd,
    timeoutMs,
    abortSignal,
    mutationRoot: path.join(base, "mutations"),
    authorize,
    authorizeInput: authorize,
    outputDirectory: path.join(base, randomUUID()),
  });
try {
  if (mode === "busy") {
    await assert.rejects(run("exit 0"), /execution_ubuntu_busy/);
    console.log("maintenance exclusion passed");
  } else {
    await verifyMode();
  }
} catch (error) {
  console.log(error.stack);
  process.exitCode = 1;
} finally {
  await rm(base, { recursive: true, force: true });
}

async function verifyMode() {
  const capabilities = await getExecutionCapabilities();
  console.log(capabilities);
  assert.equal(capabilities.provider, "ubuntu");
  assert.equal(capabilities.shell, true);
  if (mode === "basic") {
    await verifyBasic();
  } else if (mode === "network") {
    await verifyNetwork();
  } else throw Error("invalid verification mode");
}
async function verifyBasic() {
  await writeFile(path.join(cwd, "input"), "41");
  const success = await run(
    `node -e 'console.log(Number(require("fs").readFileSync("input")) + 1)' > output; cat output`,
  );
  assert.equal(success.exitCode, 0, success.stderr);
  assert.equal(await readFile(path.join(cwd, "output"), "utf8"), "42\n");
  console.log("workspace passed");
  const before = new Set(await readdir(bridge));
  assert.equal((await run("echo bad > output; exit 9")).exitCode, 9);
  const state = (await readdir(bridge)).find((f) => f.endsWith(".state.json") && !before.has(f));
  assert.equal(JSON.parse(await readFile(path.join(bridge, state))).state, "failed");
  assert.equal(await readFile(path.join(cwd, "output"), "utf8"), "42\n");
  for (const reason of ["timeout", "aborted"]) {
    const controller = new AbortController();
    const timer =
      reason === "aborted" ? setTimeout(() => controller.abort(), timing.probeMs) : undefined;
    const result = await run(
      "echo bad > output; sleep 90 & echo $!; wait",
      reason === "timeout" ? timing.reapMs : timing.commandMs,
      controller.signal,
    );
    clearTimeout(timer);
    assert.equal(result.termination, reason);
    const pid = Number(result.stdout.trim());
    assert.ok(pid > 1);
    await delay(timing.retryMs);
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    assert.equal(await readFile(path.join(cwd, "output"), "utf8"), "42\n");
    console.log(reason, "reaped", pid, "and preserved workspace");
  }
}
async function verifyNetwork() {
  for (const [name, command] of Object.entries({
    media: `ffmpeg -v error -f lavfi -i sine=duration=1 sound.flac; ffmpeg -v error -i sound.flac sound.wav; test "$(ffprobe -v error -show_entries stream=codec_name -of csv=p=0 sound.wav)" = pcm_s16le`,
    pip: `python3 -m pip install --disable-pip-version-check --no-cache-dir --target .modules --only-binary=:all: idna==3.10; PYTHONPATH=.modules python3 -c 'import idna; assert idna.__version__ == "3.10"'`,
    npm: `npm install --prefix . --ignore-scripts --no-audit --no-fund is-number@7.0.0; node -e 'if (!require("is-number")(42)) process.exit(1)'`,
    git: "git ls-remote --exit-code https://github.com/octocat/Hello-World.git HEAD",
  })) {
    const result = await run(`set -e; ${command}`, timing.networkMs);
    console.log(
      name,
      result.termination,
      result.exitCode,
      result.stdout.slice(-200),
      result.stderr.slice(-400),
    );
    if (result.exitCode !== 0) process.exitCode = 1;
  }
}
