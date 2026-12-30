/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  installedArtifact,
  reportDirectory,
  saveReport,
  runDeviceCheck,
  polling,
} from "../../device-tools.mjs";
import {
  appId,
  shell,
  rows,
  tap,
  tapText,
  accessPage,
  grantApps,
  fixture,
  fixtureApp,
  observed,
  deviceStatus,
  delay,
} from "./ui-verification.mjs";

const directory = await reportDirectory("accessibility-script");
const apk = await installedArtifact();
const report = {
  appId,
  apk: apk.digest,
  startedAt: new Date().toISOString(),
  checks: [],
  status: "running",
};
const wait = polling(300);
let cleanupAllowed = false;
async function execute(mode) {
  let settled = false;
  let failure;
  let result;
  let revoked = false;
  const token = randomUUID().replaceAll("-", "");
  const initialSession = deviceStatus().accessibilitySession;
  const pending = runDeviceCheck(
    apk.directory,
    "client/android/tests/accessibility/check-accessibility-script.mjs",
    [mode, token],
    120000,
  ).then(
    (value) => {
      result = value;
      settled = true;
    },
    (error) => {
      failure = error;
      settled = true;
    },
  );
  while (!settled) {
    if (mode === "revoke" && !revoked) {
      const marker = `cache/accessibility-script-${token}/waiting-events`;
      const ready = shell("sh", "-c", `'if test -f ${marker}; then cat ${marker}; fi'`);
      if (ready) {
        assert.equal(ready, initialSession);
        await accessPage();
        await tapText("撤销所有授权并清空应用");
        await wait(() => deviceStatus().accessibilitySession !== initialSession);
        revoked = true;
      }
    }
    if (!revoked) {
      const button = rows().find((row) => row.text === "仅允许本次" || row.text === "Approve once");
      if (button) tap(button);
    }
    await delay(200);
  }
  await pending;
  if (failure) throw failure;
  if (mode === "revoke") assert.equal(revoked, true);
  assert.equal(
    shell("ls", "files/execution-bridge")
      .split(/\s+/u)
      .filter((name) => name.endsWith(".pending")).length,
    0,
  );
  return result;
}
try {
  await accessPage();
  const preferences = shell("cat", "shared_prefs/ui_access.xml");
  assert(
    !/<set name="persistent_apps">[\s\S]*?<string>/u.test(preferences),
    "Refusing to replace existing test-package consent",
  );
  cleanupAllowed = true;
  await grantApps([fixtureApp("a")]);
  await wait(() => deviceStatus().accessibilityReady);
  for (const mode of [
    "compute",
    "read",
    "input",
    "stale",
    "capture",
    "events",
    "cancel",
    "revoke",
  ]) {
    const start = performance.now();
    if (mode === "read") await accessPage();
    else await fixture(mode === "input" ? "input" : "simple");
    const result = await execute(mode);
    if (mode === "read") assert.equal(result.result.page.packageName, fixtureApp("a"));
    if (mode === "input") {
      assert.equal(observed().value, "上海天气");
      assert.equal(observed().clicks, 1);
    }
    report.checks.push({
      mode,
      status: "passed",
      elapsedMs: Math.round(performance.now() - start),
      result,
    });
  }
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.error = error.stack;
  report.processFailure = {
    stdout: error.stdout,
    stderr: error.stderr,
    code: error.code,
    signal: error.signal,
  };
  process.exitCode = 1;
} finally {
  try {
    if (cleanupAllowed) {
      await accessPage();
      await tapText("撤销所有授权并清空应用");
      await wait(() => !deviceStatus().accessibilityReady);
      report.cleanup =
        "all test grants revoked; temporary capture files removed by the device probe";
    }
  } catch (error) {
    report.cleanupError = error.message;
    report.status = "failed";
    process.exitCode = 1;
  }
  report.finishedAt = new Date().toISOString();
  await saveReport(directory, report);
}
