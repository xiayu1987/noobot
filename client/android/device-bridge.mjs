/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  createTermuxRequest,
  TERMUX_BASH,
  termuxReady,
} from "../../agent/src/tools/execution/runtime/termux-bridge.js";
import { parseBridgeStatus } from "../../agent/src/tools/execution/runtime/android-bridge.js";
import "@noobot/shared/testing/runtime-params";
import { appId, deviceTime, runAdb, shell } from "./device-tools.mjs";

const bridge = "files/execution-bridge";
export function deviceSnapshot() {
  const snapshot = shell("sh", "-c", `'cat ${bridge}/status.json && echo && date +%s%3N'`);
  const separator = snapshot.lastIndexOf("\n");
  if (separator < 0) throw new Error("Incomplete device snapshot");
  const observedAt = Number(snapshot.slice(separator + 1));
  return { observedAt, status: parseBridgeStatus(snapshot.slice(0, separator), observedAt) };
}
export const deviceStatus = () => deviceSnapshot().status;
export function requireProvider(expected, status) {
  if (expected !== status.provider) throw new Error(`Expected ${expected}, got ${status.provider}`);
  if (expected === "termux" && !termuxReady(status)) throw new Error("Termux unavailable");
  if (expected === "ubuntu" && !status.ubuntuReady) throw new Error("Ubuntu unavailable");
}
export const checkAvailable = () => termuxReady(deviceStatus());
export const bashRequest = (args) => createTermuxRequest(TERMUX_BASH, args, deviceTime());

export function recordPath(id, suffix) {
  if (!/^[a-f0-9-]{36}$/u.test(id) || !["request", "state", "result"].includes(suffix))
    throw new Error("Invalid device bridge record");
  return `${bridge}/${id}.${suffix}.json`;
}

export function stage(payload, suffix = "request") {
  const file = recordPath(payload.id, suffix);
  try {
    runAdb(["shell", "-T", "run-as", appId, "tee", `${file}.tmp`], JSON.stringify(payload));
    shell("mv", `${file}.tmp`, file);
  } catch (error) {
    shell("rm", "-f", `${file}.tmp`);
    throw error;
  }
}

export function readRecord(id, suffix) {
  const file = recordPath(id, suffix);
  try {
    return JSON.parse(shell("cat", file));
  } catch (error) {
    if (error.status === 1 && error.stderr.includes("No such file or directory")) return null;
    throw error;
  }
}
