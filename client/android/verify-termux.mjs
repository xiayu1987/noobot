/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { ANDROID_VERIFICATION_TIME as timing } from "@noobot/shared/time-thresholds";
import fixture from "./verification-fixture.json" with { type: "json" };
import { deviceStatus, requireProvider } from "./device-bridge.mjs";
import {
  appId,
  installedArtifact,
  reportDirectory,
  runDeviceCheck,
  saveReport,
} from "./device-tools.mjs";

const { digest, directory } = await installedArtifact();
const root = await reportDirectory("termux");
const report = { appId, sha256: digest, provider: "termux", passed: false };
try {
  requireProvider(report.provider, deviceStatus());
  const { input, content } = fixture;
  report.checks = await runDeviceCheck(
    directory,
    new URL("./check-termux.mjs", import.meta.url),
    [Buffer.from(JSON.stringify({ input, content })).toString("base64url")],
    timing.startupMs,
  );
  requireProvider(report.provider, deviceStatus());
  if (!report.checks.length || report.checks.some((check) => check.passed !== true))
    throw new Error("Termux verification failed");
  report.passed = true;
} catch (error) {
  report.error = error.message;
  process.exitCode = 1;
} finally {
  await saveReport(root, report);
}
