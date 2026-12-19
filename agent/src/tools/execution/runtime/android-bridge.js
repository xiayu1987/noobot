/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { readFile, writeFile, rename, rm, mkdir } from "node:fs/promises";
import { filePath as path } from "@noobot/path-resolver";

export function bridgeDirectory() {
  const directory = process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE;
  if (!directory) throw new Error("execution_bridge_unavailable");
  return directory;
}

export async function readBridgeStatus() {
  const file = path.join(bridgeDirectory(), "status.json");
  return parseBridgeStatus(await readFile(file, "utf8"), Date.now());
}

export function parseBridgeStatus(content, observedAt) {
  if (!Number.isSafeInteger(observedAt) || observedAt <= 0)
    throw new Error("execution_bridge_invalid_clock");
  const status = JSON.parse(content);
  if (
    !["termux", "ubuntu", "android"].includes(status?.provider) ||
    typeof status.adbReady !== "boolean" ||
    typeof status.adbSession !== "string" ||
    (status.adbReady
      ? !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
          status.adbSession,
        )
      : status.adbSession !== "") ||
    typeof status.ubuntuReady !== "boolean" ||
    (status.ubuntuReady && status.provider !== "ubuntu") ||
    typeof status.installed !== "boolean" ||
    typeof status.authorized !== "boolean" ||
    !Number.isSafeInteger(status.updatedAt)
  )
    throw new Error("execution_bridge_invalid_status");
  if (Math.abs(observedAt - status.updatedAt) >= TIME_THRESHOLDS.androidExecution.bridgeMs)
    throw new Error("execution_bridge_stale_status");
  return status;
}

export async function enqueueExecution(payload) {
  const { id } = payload;
  const directory = bridgeDirectory();
  await mkdir(directory, { recursive: true });
  const request = path.join(directory, `${id}.request.json`);
  const temporary = `${request}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(payload), { mode: 0o600 });
    await rename(temporary, request);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  const resultFile = path.join(directory, `${id}.result.json`);
  return {
    id,
    expiresAt: payload.expiresAt,
    async inspect() {
      try {
        return JSON.parse(await readFile(resultFile, "utf8"));
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },
    async cleanup() {
      await Promise.all([rm(request, { force: true }), rm(resultFile, { force: true })]);
    },
  };
}
