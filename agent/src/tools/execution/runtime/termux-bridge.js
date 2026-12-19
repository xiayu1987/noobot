/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { randomUUID } from "node:crypto";
import { enqueueExecution, readBridgeStatus } from "./android-bridge.js";
import { setTimeout as delay } from "node:timers/promises";

export const TERMUX_BASH = "/data/data/com.termux/files/usr/bin/bash";

export function termuxReady(status) {
  return status.provider === "termux" && status.installed && status.authorized;
}

export async function bridgeStatus() {
  return termuxReady(await readBridgeStatus());
}

export function createTermuxRequest(executable, argumentsList, issuedAt) {
  if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0)
    throw new Error("execution_bridge_invalid_clock");
  return {
    id: randomUUID(),
    target: "termux",
    executable,
    arguments: argumentsList,
    expiresAt: issuedAt + TIME_THRESHOLDS.androidExecution.bridgeMs,
  };
}

export async function launchTermux(executable, argumentsList) {
  const payload = createTermuxRequest(executable, argumentsList, Date.now());
  return enqueueExecution(payload);
}

export function launchTermuxNode(source) {
  return launchTermux(TERMUX_BASH, [
    "--noprofile",
    "--norc",
    "-c",
    'exec node --input-type=module -e "$1"',
    "noobot",
    source,
  ]);
}

function capabilities(result) {
  if (result.error || result.errmsg || result.exitCode !== 0 || typeof result.stdout !== "string")
    throw new Error("execution_termux_probe_failed", { cause: result });
  return { shell: result.stdout.trim() === "ready" };
}
export async function probeTermux(status) {
  if (!termuxReady(status)) return { shell: false };
  const handle = await launchTermuxNode('if (typeof fetch === "function") console.log("ready")');
  try {
    return await pollCapabilities(handle);
  } finally {
    await handle.cleanup();
  }
}

async function pollCapabilities(handle) {
  while (Date.now() < handle.expiresAt) {
    const result = await handle.inspect();
    if (result !== null) return capabilities(result);
    await delay(TIME_THRESHOLDS.androidExecution.inspectMs);
  }
  throw new Error("execution_termux_probe_timeout");
}
