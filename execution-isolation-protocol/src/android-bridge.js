/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { EXECUTION_PROVIDER } from "./protocol.js";

const androidProviders = new Set([
  EXECUTION_PROVIDER.ANDROID,
  EXECUTION_PROVIDER.UBUNTU,
  EXECUTION_PROVIDER.TERMUX,
]);

function assertBridgeClock(value) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("execution_bridge_invalid_clock");
}

function validSession(ready, session) {
  return (
    typeof ready === "boolean" &&
    typeof session === "string" &&
    (ready
      ? /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(session)
      : session === "")
  );
}

export function parseBridgeStatus(content, observedAt) {
  assertBridgeClock(observedAt);
  const status = JSON.parse(content);
  if (
    !androidProviders.has(status?.provider) ||
    !validSession(status.adbReady, status.adbSession) ||
    !validSession(status.accessibilityReady, status.accessibilitySession) ||
    typeof status.ubuntuReady !== "boolean" ||
    (status.ubuntuReady && status.provider !== EXECUTION_PROVIDER.UBUNTU) ||
    typeof status.installed !== "boolean" ||
    typeof status.authorized !== "boolean" ||
    !Number.isSafeInteger(status.updatedAt)
  )
    throw new Error("execution_bridge_invalid_status");
  if (Math.abs(observedAt - status.updatedAt) >= TIME_THRESHOLDS.androidExecution.bridgeMs)
    throw new Error("execution_bridge_stale_status");
  return status;
}

export const TERMUX_BASH = "/data/data/com.termux/files/usr/bin/bash";

export function termuxReady(status) {
  return status.provider === EXECUTION_PROVIDER.TERMUX && status.installed && status.authorized;
}

export function createTermuxRequest(executable, argumentsList, issuedAt) {
  assertBridgeClock(issuedAt);
  return {
    id: randomUUID(),
    target: EXECUTION_PROVIDER.TERMUX,
    executable,
    arguments: argumentsList,
    expiresAt: issuedAt + TIME_THRESHOLDS.androidExecution.bridgeMs,
  };
}
