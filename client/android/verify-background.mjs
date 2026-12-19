/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import {
  ANDROID_VERIFICATION_TIME as timing,
  TIME_THRESHOLDS,
} from "@noobot/shared/time-thresholds";
import { setTimeout as delay } from "node:timers/promises";
import { deviceSnapshot, requireProvider } from "./device-bridge.mjs";
import { checkContinuity } from "./heartbeat.mjs";
import {
  appId,
  deviceProbe,
  foreground,
  installedArtifact,
  invoke,
  open,
  polling,
  reportDirectory,
  runtimeFrozen,
  runtimeProcess,
  saveReport,
} from "./device-tools.mjs";
const [provider, scenario, duration = "5m"] = process.argv.slice(2);
const durations = new Map([
  ["5m", timing.backgroundMs],
  ["30m", timing.halfHourMs],
  ["2h", timing.twoHoursMs],
  ["8h", timing.overnightMs],
]);
const requireBattery = process.argv[5] === "--battery";
if (
  process.argv.length > (requireBattery ? 6 : 5) ||
  !durations.has(duration) ||
  !["home", "sleep"].includes(scenario)
)
  throw new Error("Expected provider and home|sleep [5m|30m|2h|8h] [--battery]");
const seconds = durations.get(duration) / 1000;
const directory = await reportDirectory("background");
const report = { provider, scenario, seconds, requireBattery, observations: [], passed: false };
const waitFor = polling(timing.pollMs);
let initialSession;
const pid = () => invoke("shell", "pidof", runtimeProcess);
function battery() {
  const dump = invoke("shell", "dumpsys", "battery");
  return Object.fromEntries(
    dump.split("\n").flatMap((line) => {
      const match =
        /^\s*(level|scale|Charge counter|status|temperature|voltage|UpdatesStopped|\w+ powered):\s*(-?\d+|true|false)\s*$/iu.exec(
          line,
        );
      return match ? [[match[1], JSON.parse(match[2].toLowerCase())]] : [];
    }),
  );
}
function discharging(sample) {
  return (
    sample.UpdatesStopped !== true &&
    sample.status === 3 &&
    sample["USB powered"] === false &&
    sample["AC powered"] === false &&
    sample["Wireless powered"] === false &&
    !Object.entries(sample).some(([name, value]) => name.endsWith(" powered") && value === true)
  );
}
function conditions() {
  return {
    model: invoke("shell", "getprop", "ro.product.model"),
    android: invoke("shell", "getprop", "ro.build.version.release"),
    lowPower: invoke("shell", "settings", "get", "global", "low_power"),
    background: invoke("shell", "cmd", "appops", "get", appId, "RUN_ANY_IN_BACKGROUND"),
    notification: invoke("shell", "cmd", "appops", "get", appId, "POST_NOTIFICATION"),
    exempt: invoke("shell", "cmd", "deviceidle", "whitelist")
      .split("\n")
      .some((row) => row.split(",")[1] === appId),
  };
}
function sample(previous) {
  report.frozen = runtimeFrozen(report.pid);
  if (report.frozen) throw new Error("Runtime frozen by system");
  const { observedAt, status } = deviceSnapshot();
  requireProvider(provider, status);
  if (status.adbSession !== initialSession) throw new Error("ADB Shell session changed");
  const observation = {
    observedAt,
    updatedAt: status.updatedAt,
    ageMs: observedAt - status.updatedAt,
    gapMs: observedAt - previous.observedAt,
    pid: pid(),
    foreground: foreground(),
    asleep: /mWakefulness=(Asleep|Dozing)/u.test(invoke("shell", "dumpsys", "power")),
  };
  report.observations.push(observation);
  if (
    requireBattery &&
    observedAt - report.batterySamples.at(-1).observedAt >= timing.batterySampleMs
  )
    report.batterySamples.push({ observedAt, battery: battery() });
  if (
    observation.pid !== report.pid ||
    !observation.foreground ||
    observation.asleep !== (scenario === "sleep")
  )
    throw new Error("Runtime or display state changed");
  checkContinuity(previous, observation, TIME_THRESHOLDS.androidExecution.bridgeMs);
  return observation;
}
async function observeTask(first) {
  let previous = first;
  do {
    await delay(timing.heartbeatMs);
    previous = sample(previous);
    if (report.taskError) throw new Error(report.taskError);
    report.elapsedMs = previous.observedAt - first.observedAt;
    if (report.elapsedMs > seconds * 1000 + timing.startupMs)
      throw new Error("Missing task result or heartbeat");
  } while (!report.result || previous.updatedAt < report.result.finishedAt);
  const { startedAt, finishedAt } = report.result;
  if (
    !Number.isSafeInteger(startedAt) ||
    !Number.isSafeInteger(finishedAt) ||
    startedAt < first.observedAt ||
    finishedAt - startedAt < seconds * 1000
  )
    throw new Error("Task duration not covered");
}
async function monitor(artifact) {
  const { observedAt, status } = deviceSnapshot();
  requireProvider(provider, status);
  initialSession = status.adbSession;
  invoke("shell", "input", "keyevent", "KEYCODE_HOME");
  if (scenario === "sleep") invoke("shell", "input", "keyevent", "KEYCODE_SLEEP");
  await delay(timing.heartbeatMs);
  const first = sample({ observedAt, updatedAt: status.updatedAt });
  const task = deviceProbe(artifact.directory, provider, seconds, status.adbReady).then(
    (result) => {
      report.result = result;
    },
    (error) => {
      report.taskError = error.message;
    },
  );
  try {
    await observeTask(first);
  } catch (error) {
    if (!report.result && !report.taskError)
      await saveReport(directory, { ...report, error: error.message, taskPending: true });
    throw error;
  } finally {
    await task;
  }
}
function preflightBattery() {
  report.preflightBattery = battery();
  if (!discharging(report.preflightBattery)) throw new Error("Battery discharge required");
  const charge = report.preflightBattery["Charge counter"];
  if (!Number.isSafeInteger(charge) || charge <= 0) throw new Error("Invalid charge counter");
}
try {
  const artifact = await installedArtifact();
  report.sha256 = artifact.digest;
  report.conditions = conditions();
  if (requireBattery) preflightBattery();
  open();
  await waitFor(() => foreground() && deviceSnapshot(), timing.startupMs);
  requireProvider(provider, deviceSnapshot().status);
  report.pid = pid();
  if (requireBattery) {
    report.initialBattery = battery();
    report.batterySamples = [
      { observedAt: deviceSnapshot().observedAt, battery: report.initialBattery },
    ];
  }
  await monitor(artifact);
  report.stabilityPassed = true;
  if (requireBattery) verifyDischarge();
  report.passed = true;
} catch (error) {
  report.error = error.message;
  process.exitCode = 1;
} finally {
  await saveReport(directory, report);
}
function verifyDischarge() {
  report.finalBattery = battery();
  report.batterySamples.push({
    observedAt: deviceSnapshot().observedAt,
    battery: report.finalBattery,
  });
  report.onBatterySamplesOnly = report.batterySamples.every(({ battery }) => discharging(battery));
  const delta = report.initialBattery["Charge counter"] - report.finalBattery["Charge counter"];
  const validCounters = report.batterySamples.every(({ battery }) => {
    const charge = battery["Charge counter"];
    return Number.isSafeInteger(charge) && charge > 0;
  });
  if (report.onBatterySamplesOnly && validCounters && delta > 0)
    report.deviceDischargeMah = delta / 1000;
  if (!report.deviceDischargeMah)
    throw new Error("Missing valid discharge samples or positive charge delta");
}
