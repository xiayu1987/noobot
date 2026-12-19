/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { ANDROID_VERIFICATION_TIME as timing } from "@noobot/shared/time-thresholds";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

import {
  bashRequest,
  deviceStatus,
  readRecord as read,
  requireProvider,
  stage,
} from "./device-bridge.mjs";
import assert from "node:assert/strict";

import {
  appId,
  deviceTime,
  deviceProbe,
  foreground,
  installedArtifact,
  open,
  polling,
  probeRuntime,
  reportDirectory,
  runAdb as invoke,
  runtimeProcess,
  saveReport,
  terminateRuntime,
} from "./device-tools.mjs";
const directory = await reportDirectory("recovery");
const provider = process.argv[2];
const artifact = await installedArtifact();
const report = [{ sha256: artifact.digest, provider }];
const waitFor = polling(timing.pollMs);
async function waitForRuntime(boundary) {
  const status = await waitFor(() => {
    const value = deviceStatus();
    return value.updatedAt > boundary && foreground() && value;
  }, timing.startupMs);
  requireProvider(provider, status);
  await waitFor(probeRuntime, timing.startupMs);
  return invoke(["shell", "pidof", runtimeProcess]).trim();
}
async function start() {
  const boundary = deviceTime();
  open();
  return waitForRuntime(boundary);
}
function recoveryEvents(since, pid) {
  const output = invoke([
    "shell",
    "logcat",
    "-b",
    "all",
    "-d",
    "-T",
    (since / 1000).toFixed(3),
    "-s",
    "am_proc_died:I",
    "am_foreground_service_stop:I",
    "am_schedule_service_restart:I",
    "OplusAppStartupManager:D",
  ]);
  return output
    .split("\n")
    .filter(
      (line) =>
        line.includes(`,${pid},${runtimeProcess},`) ||
        line.includes(`${appId}/dev.noobot.mobile.RuntimeService,`) ||
        line.includes(`prevent restart service, pkgName = ${appId},`),
    );
}
function lowMemoryExit(pid) {
  return invoke(["shell", "dumpsys", "activity", "exit-info", appId])
    .split(/ApplicationExitInfo #\d+:/u)
    .slice(1)
    .find(
      (entry) =>
        entry.includes(` pid=${pid} `) && entry.includes(`process=${runtimeProcess} reason=3 `),
    )
    ?.match(/timestamp=([^\n]+?) pid=/u)?.[1];
}
async function verifyUnattendedRecovery(natural = false) {
  requireProvider(provider, deviceStatus());
  assert(foreground());
  await probeRuntime();
  const initial = invoke(["shell", "pidof", runtimeProcess]).trim();
  const since = deviceTime();
  const evidence = { initial, since, injection: natural ? null : "SIGKILL" };
  report.push(evidence);
  let started = Date.now();
  if (natural) {
    const prior = lowMemoryExit(initial);
    const poll = polling(timing.heartbeatMs);
    evidence.exitAt = await poll(() => {
      const exit = lowMemoryExit(initial);
      return exit !== prior && exit;
    }, timing.overnightMs);
    evidence.reason = "LOW_MEMORY";
    started = Date.now();
  } else await terminateRuntime(initial);
  try {
    evidence.events = recoveryEvents(since, initial);
  } catch (error) {
    evidence.logError = error.name;
  }
  const current = await waitForRuntime(deviceTime());
  assert.notEqual(current, initial);
  const recoveredAt = deviceStatus().updatedAt;
  await delay(timing.heartbeatMs);
  const status = deviceStatus();
  requireProvider(provider, status);
  assert(status.updatedAt > recoveredAt && foreground());
  assert.equal(invoke(["shell", "pidof", runtimeProcess]).trim(), current);
  report.push({
    name: natural
      ? "runtime recovers after a recorded low-memory exit"
      : "runtime recovers after SIGKILL without launching the activity",
    initial,
    current,
    elapsedMs: Date.now() - started,
    passed: true,
  });
}
async function restart(force = false) {
  const pid = invoke(["shell", "pidof", runtimeProcess]).trim();
  if (force) invoke(["shell", "am", "force-stop", appId]);
  else await terminateRuntime(pid);
  const current = await start();
  assert.notEqual(current, pid);
  return current;
}
async function verifyTermuxResults() {
  for (const [exitCode, expected] of [
    [0, "completed"],
    [7, "failed"],
  ]) {
    const request = bashRequest(["-c", `printf 'result\\n'; exit ${exitCode}`]);
    const { id } = request;
    stage(request);
    const terminal = await waitFor(() => {
      const state = read(id, "state")?.state;
      return ["completed", "failed"].includes(state) && state;
    });
    const result = read(id, "result");
    assert.equal(result.stdout, "result\n");
    assert.equal(result.exitCode, exitCode);
    assert.equal(terminal, expected);
    report.push({ name: "Termux callback state", id, exitCode, terminal, passed: true });
  }
}
async function verifyTermuxCallback() {
  const request = bashRequest(["-c", "printf 'once\\n'; sleep 20; printf 'finished\\n'"]);
  const { id } = request;
  stage(request);
  await waitFor(() => read(id, "state")?.detail === "termux_service_started");
  await restart();
  const recovered = await waitFor(() => {
    const value = read(id, "state");
    return value.state === "unknown" && value;
  });
  assert.equal(recovered.state, "unknown");
  assert.equal(recovered.detail, "app_process_restarted");
  report.push({
    name: "running execution becomes unknown after app process restart",
    passed: true,
    id,
  });
  const result = await waitFor(() => read(id, "result"));
  assert.equal(result.stdout, "once\nfinished\n");
  assert.equal(result.exitCode, 0);
  report.push({
    name: "original Termux execution callback survives app restart",
    passed: true,
    id,
  });
  await restart(true);
  assert.deepEqual(read(id, "result"), result);
  assert.equal(read(id, "state").state, "completed");
  report.push({ name: "completed result remains readable after second restart", passed: true, id });
  stage({ ...bashRequest(["-c", "printf REPLAYED"]), id });
  await waitFor(() => read(id, "request") === null);
  await delay(timing.heartbeatMs);
  assert.deepEqual(read(id, "result"), result);
  report.push({
    name: "duplicate execution identifier is consumed without replay",
    passed: true,
    id,
  });
  const orphan = randomUUID();
  invoke(["shell", "am", "force-stop", appId]);
  stage({ id: orphan, state: "running", updatedAt: deviceTime() }, "state");
  stage({ ...bashRequest(["-c", "printf REPLAYED"]), id: orphan });
  await start();
  await waitFor(() => read(orphan, "state").state === "unknown");
  await waitFor(() => read(orphan, "request") === null);
  assert.equal(read(orphan, "result"), null);
  report.push({
    name: "crash between state persistence and request removal does not dispatch",
    passed: true,
    id: orphan,
  });
}
function rebootSnapshot(id) {
  const boot = invoke(["shell", "cat", "/proc/sys/kernel/random/boot_id"]).trim();
  assert.match(boot, /^[a-f0-9-]{36}$/u);
  const serial = invoke(["get-serialno"]).trim();
  assert(serial && serial !== "unknown");
  const state = read(id, "state");
  assert.equal(state?.id, id);
  assert(["completed", "failed"].includes(state.state));
  const result = read(id, "result");
  assert(result);
  const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  return {
    boot,
    device: digest(serial),
    appId,
    id,
    state: state.state,
    task: digest([state, result]),
  };
}
async function verifyReboot(phase, input) {
  if (phase === "before-boot") {
    requireProvider(provider, deviceStatus());
    await probeRuntime();
    report.push(rebootSnapshot(input));
    return;
  }
  const [build, before] = JSON.parse(await readFile(input, "utf8"));
  assert.deepEqual(build, report[0]);
  const current = rebootSnapshot(before.id);
  assert.notEqual(current.boot, before.boot, "Device has not rebooted");
  assert.deepEqual(current, { ...before, boot: current.boot });
  await start();
  assert.deepEqual(rebootSnapshot(before.id), current);
  report.push({ ...current, previousBoot: before.boot, passed: true });
}
async function verifyReopen() {
  const initial = await start();
  const before = await deviceProbe(artifact.directory, provider, 0);
  const current = await restart();
  const after = await deviceProbe(artifact.directory, provider, 0);
  assert.deepEqual(after, before);
  requireProvider(provider, deviceStatus());
  report.push({
    name: "explicit reopen restores selected provider and capabilities",
    initial,
    current,
    after,
    passed: true,
  });
  if (provider === "termux") {
    await verifyTermuxResults();
    await verifyTermuxCallback();
  }
}
try {
  if (process.argv.length === 3) await verifyReopen();
  else if (process.argv.length === 4 && process.argv[3] === "unattended")
    await verifyUnattendedRecovery();
  else if (process.argv.length === 4 && process.argv[3] === "low-memory")
    await verifyUnattendedRecovery(true);
  else if (process.argv.length === 5 && ["before-boot", "after-boot"].includes(process.argv[3]))
    await verifyReboot(process.argv[3], process.argv[4]);
  else
    throw new Error(
      "Usage: verify-recovery.mjs <provider> [unattended | low-memory | before-boot <task-id> | after-boot <report>]",
    );
} catch (error) {
  report.push({ passed: false, error: error.stack });
  process.exitCode = 1;
} finally {
  await saveReport(directory, report);
}
