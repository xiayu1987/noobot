/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { deviceStatus, requireProvider } from "./device-bridge.mjs";
import {
  appId,
  deviceProbe,
  installedArtifact,
  reportDirectory,
  saveReport,
} from "./device-tools.mjs";

const provider = process.argv[2];
const mode = process.argv[3];
if (process.argv.length !== 4 || !["online", "offline"].includes(mode))
  throw new Error("Expected provider <online|offline>");
const adbReady = mode === "online";
function checkSelection() {
  const status = deviceStatus();
  requireProvider(provider, status);
  if (status.adbReady !== adbReady) throw new Error(`Expected ADB Shell ${mode}`);
  return status.adbSession;
}
const { digest, directory } = await installedArtifact();
const root = await reportDirectory("capabilities");
const report = { appId, sha256: digest, provider, adbReady, passed: false };
try {
  const session = checkSelection();
  report.capabilities = await deviceProbe(directory, provider, 0, adbReady);
  if (checkSelection() !== session) throw new Error("ADB session changed");
  report.passed = true;
} catch (error) {
  report.error = error.message;
  process.exitCode = 1;
} finally {
  await saveReport(root, report);
}
