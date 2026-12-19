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
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { DOMParser } from "@xmldom/xmldom";
import { randomUUID } from "node:crypto";
import { deviceSnapshot, deviceStatus, readRecord, recordPath, stage } from "./device-bridge.mjs";
import { checkContinuity } from "./heartbeat.mjs";

import {
  appId,
  deviceTime,
  runtimeFrozen,
  foreground,
  invoke,
  open,
  polling,
  reportDirectory,
  runtimeProcess,
  saveReport,
  shell,
  terminateRuntime,
  verifyInstalledArtifact,
} from "./device-tools.mjs";
const directory = await reportDirectory("runtime");
const report = [];
const waitFor = polling(timing.retryMs);
function pid(name = runtimeProcess) {
  try {
    const result = invoke("shell", "pidof", name);
    assert.match(result, /^[1-9]\d*$/u);
    return result;
  } catch (error) {
    if (error.status === 1 && error.stdout === "" && error.stderr === "") return null;
    throw error;
  }
}
const ready = () => shell("head", "-n", "1", "files/ready");
async function page(origin) {
  const port = invoke("forward", "tcp:0", `localabstract:webview_devtools_remote_${pid(appId)}`);
  try {
    const tabs = await (
      await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(timing.probeMs),
      })
    ).json();
    const expected = new URL(origin).origin;
    const tab = tabs.find(
      (entry) => entry.type === "page" && new URL(entry.url).origin === expected,
    );
    if (!tab) return false;
    return await new Promise((resolve, reject) => {
      const ws = new WebSocket(tab.webSocketDebuggerUrl);
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error("WebView inspection timed out"));
      }, timing.probeMs);
      const finish = (error, value) => {
        clearTimeout(timer);
        ws.close();
        error ? reject(error) : resolve(value);
      };
      ws.on("error", (error) => finish(error));
      ws.on("open", () =>
        ws.send(
          JSON.stringify({
            id: 1,
            method: "Runtime.evaluate",
            params: {
              expression:
                "({href:location.href,ready:document.readyState,rendered:!!document.querySelector('#app')&&document.body.innerText.trim().length>20})",
              returnByValue: true,
            },
          }),
        ),
      );
      ws.on("message", (raw) => {
        const response = JSON.parse(raw.toString());
        if (response.id !== 1) return;
        const value = response.result?.result?.value;
        finish(null, value?.rendered && value.ready === "complete" ? value : false);
      });
    });
  } finally {
    invoke("forward", "--remove", `tcp:${port}`);
  }
}
async function verifyQueueRecovery() {
  const completed = randomUUID();
  const failed = randomUUID();
  const unknown = randomUUID();
  const invalid = [
    { id: randomUUID(), field: "target" },
    { id: randomUUID(), target: "termux", field: "executable" },
  ];
  const interrupted = [completed, failed, unknown];
  try {
    const updatedAt = deviceTime();
    for (const id of interrupted) stage({ id, state: "running", updatedAt }, "state");
    stage({ id: completed, exitCode: 0 }, "result");
    stage({ id: failed, exitCode: 1 }, "result");
    for (const { field, ...request } of invalid) stage(request);
    open();
    await waitFor(() => foreground() && pid());
    await waitFor(() => page(ready()));
    report.push({ name: "explicit app reopen starts stopped runtime", passed: true });
    for (const { id, field } of invalid) {
      await waitFor(() => readRecord(id, "state")?.state === "failed");
      assert(readRecord(id, "result").error.includes(field));
      assert.equal(readRecord(id, "request"), null);
    }
    assert.deepEqual(
      interrupted.map((id) => readRecord(id, "state").state),
      ["completed", "failed", "unknown"],
    );
    report.push({ name: "queue rejects malformed requests and recovers results", passed: true });
  } finally {
    const files = [...interrupted, ...invalid.map(({ id }) => id)].flatMap((id) =>
      ["request", "state", "result"].map((type) => recordPath(id, type)),
    );
    shell("rm", "-f", ...files);
  }
}

function backgroundEvidence(runtimePid) {
  try {
    return { frozen: runtimeFrozen(runtimePid), foreground: foreground() };
  } catch (error) {
    return { diagnosticError: error.message };
  }
}

function heartbeatAfter(updatedAt) {
  return waitFor(() => {
    const snapshot = deviceStatus();
    return snapshot.updatedAt > updatedAt && snapshot;
  });
}

async function observeReopen(updatedAt) {
  try {
    open();
    const first = await heartbeatAfter(updatedAt);
    const runtimePid = pid();
    assert(runtimePid);
    const next = await heartbeatAfter(first.updatedAt);
    assert.equal(pid(), runtimePid);
    return { runtimePid, updatedAt: next.updatedAt, ...backgroundEvidence(runtimePid) };
  } catch (error) {
    return { error: error.stack, cause: error.cause?.message };
  }
}

async function verifyBackground() {
  const runtimePid = pid();
  assert(runtimePid && foreground());
  const initial = deviceSnapshot();
  invoke("shell", "input", "keyevent", "KEYCODE_HOME");
  const deadline = performance.now() + timing.backgroundMs;
  let previous = { observedAt: initial.observedAt, updatedAt: initial.status.updatedAt };
  const name = "background bridge remains responsive";
  try {
    do {
      await delay(timing.heartbeatMs);
      assert.equal(pid(), runtimePid);
      assert(!runtimeFrozen(runtimePid), "Runtime frozen by system");
      const { observedAt, status } = deviceSnapshot();
      const current = { observedAt, updatedAt: status.updatedAt };
      checkContinuity(previous, current, TIME_THRESHOLDS.androidExecution.bridgeMs);
      assert.equal(status.provider, initial.status.provider);
      previous = current;
    } while (
      performance.now() < deadline ||
      previous.updatedAt < initial.observedAt + timing.backgroundMs
    );
    assert(foreground());
    report.push({ name, passed: true, runtimePid });
  } catch (error) {
    process.exitCode = 1;
    const evidence = backgroundEvidence(runtimePid);
    const { updatedAt } = previous;
    const reopened = await observeReopen(updatedAt);
    report.push({
      name,
      passed: false,
      runtimePid,
      updatedAt,
      evidence,
      reopened,
      error: error.stack,
    });
  }
}
try {
  const sha256 = await verifyInstalledArtifact();
  report.push({ name: "installed debug APK matches build", appId, sha256, passed: true });
  open();
  await waitFor(() => foreground() && pid());
  await waitFor(() => page(ready()));
  const runtimePid = pid();
  invoke("shell", "input", "keyevent", "KEYCODE_HOME");
  shell("kill", "-9", pid(appId));
  await delay(timing.probeMs);
  assert.equal(pid(), runtimePid);
  assert(foreground());
  deviceStatus();
  report.push({ name: "runtime survives UI process termination", passed: true, runtimePid });
  open();
  await waitFor(() => page(ready()));
  assert.equal(pid(), runtimePid);
  report.push({ name: "recreated UI reconnects to existing runtime", passed: true });
  const oldOrigin = ready();
  await terminateRuntime(runtimePid);
  open();
  await waitFor(() => {
    const current = pid();
    return current && current !== runtimePid && foreground() && ready() !== oldOrigin;
  });
  const reconnected = await waitFor(() => page(ready()));
  report.push({
    name: "reopening UI restarts runtime and renders its new origin",
    passed: true,
    page: reconnected,
  });
  const stoppedPid = pid();
  assert(hasWakeLock(stoppedPid));
  await clickNotificationStop();
  await waitFor(() => !pid());
  await delay(timing.probeMs);
  assert(!pid());
  assert(!foreground());
  assert(!hasWakeLock(stoppedPid));
  report.push({
    name: "notification button stops runtime and releases its wake lock without immediate restart",
    stoppedPid,
    passed: true,
  });
  await verifyQueueRecovery();
  await verifyBackground();
} catch (error) {
  report.push({ passed: false, error: error.stack });
  process.exitCode = 1;
} finally {
  await saveReport(directory, report);
}

function hasWakeLock(processId) {
  assert.match(processId, /^[1-9]\d*$/u);
  return invoke("shell", "dumpsys", "power")
    .split("\n")
    .some((line) => line.includes("Noobot:RuntimeService") && line.includes(`pid=${processId})`));
}
function notificationNodes() {
  const xml = invoke("exec-out", "uiautomator", "dump", "/dev/tty");
  const end = "</hierarchy>";
  const index = xml.indexOf(end);
  assert(index >= 0, "Incomplete notification hierarchy");
  const document = new DOMParser().parseFromString(
    xml.slice(0, index + end.length),
    "application/xml",
  );
  const nodes = Array.from(document.getElementsByTagName("node"));
  const titles = nodes.filter(
    (node) =>
      node.getAttribute("resource-id") === "android:id/title" &&
      node.getAttribute("text").startsWith(`${appId} · `),
  );
  assert.equal(titles.length, 1, "Expected one visible debug notification for this APK");
  let row = titles[0];
  while (
    row &&
    row.getAttribute?.("resource-id") !== "com.android.systemui:id/expandableNotificationRow"
  )
    row = row.parentNode;
  assert(row, "Missing notification row");
  return Array.from(row.getElementsByTagName("node")).filter(
    (node) => node.getAttribute("clickable") === "true" && node.getAttribute("enabled") === "true",
  );
}
function tap(nodes, id) {
  const targets = nodes.filter((node) => node.getAttribute("resource-id") === `android:id/${id}`);
  assert.equal(targets.length, 1, `Expected one ${id} in target notification`);
  const bounds = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/u.exec(targets[0].getAttribute("bounds"));
  assert(bounds);
  const [left, top, right, bottom] = bounds.slice(1).map(Number);
  assert(right > left && bottom > top);
  invoke(
    "shell",
    "input",
    "tap",
    String(Math.floor((left + right) / 2)),
    String(Math.floor((top + bottom) / 2)),
  );
}
async function clickNotificationStop() {
  invoke("shell", "cmd", "statusbar", "expand-notifications");
  try {
    await delay(timing.retryMs);
    let nodes = notificationNodes();
    if (!nodes.some((node) => node.getAttribute("resource-id") === "android:id/action0")) {
      tap(nodes, "expand_button");
      await delay(timing.retryMs);
      nodes = notificationNodes();
    }
    tap(nodes, "action0");
  } finally {
    invoke("shell", "cmd", "statusbar", "collapse");
  }
}
