/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  accessibilityPresentation,
  accessibilityDecision,
} from "@noobot/execution-isolation-protocol/android-accessibility-script";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  ADB_EXECUTION_TIME,
  ANDROID_ACCESSIBILITY_SCRIPT_TIME,
  TIME_THRESHOLDS,
} from "@noobot/shared/time-thresholds";
import { rm, writeFile } from "node:fs/promises";
import path from "@noobot/path-resolver";
import { isSandboxExecutionView, resolveToolExecutionPolicy } from "../../../config/index.js";
import { getRuntimeFromAgentContext } from "../../../context/agent-context-accessor.js";
import { isSuperUserAgentContext } from "../../../shared/utils/super-user.js";
import { bridgeDirectory, enqueueExecution, readBridgeStatus } from "./android-bridge.js";
export function devicePolicy(agentContext, name) {
  const runtime = getRuntimeFromAgentContext(agentContext);
  const policy = resolveToolExecutionPolicy({ toolName: name, globalConfig: runtime.globalConfig });
  return isSuperUserAgentContext(agentContext) && !isSandboxExecutionView(policy.view)
    ? policy
    : null;
}

async function sessionMatches(target, session) {
  const status = await readBridgeStatus();
  return status[`${target}Session`] === session;
}

async function waitForResult(task, session, signal, target) {
  const timing = TIME_THRESHOLDS.androidExecution;
  const until =
    task.expiresAt + (target === "adb" ? ADB_EXECUTION_TIME.commandMs : 0) + timing.bridgeMs;
  while (Date.now() < until) {
    signal?.throwIfAborted();
    const result = await task.inspect();
    if ((!result || target === "accessibility") && !(await sessionMatches(target, session)))
      return { id: task.id, state: "unknown", error: `${target}_session_changed` };
    signal?.throwIfAborted();
    if (!result) {
      await delay(timing.monitorMs, undefined, { signal });
      continue;
    }
    if (target === "accessibility" && result.error === "UI_RESULT_UNKNOWN")
      return { id: task.id, state: "unknown", error: result.error };
    const state = result.exitCode === 0 && !result.error ? "completed" : "failed";
    return { ...result, id: task.id, state };
  }
  return { id: task.id, state: "unknown", error: `${target}_result_timeout` };
}

export async function runDevice(target, params, session, signal) {
  const leaseMs =
    target === "adb"
      ? ADB_EXECUTION_TIME.reviewMs
      : ANDROID_ACCESSIBILITY_SCRIPT_TIME.executionLeaseMs;
  return dispatchDevice(target, params, { session, signal, expiresAt: Date.now() + leaseMs });
}

export async function presentAccessibilityInteraction(session, fields, expiresAt, signal) {
  const request = accessibilityPresentation(fields);
  const result = await dispatchDevice("accessibility", request, { session, signal, expiresAt });
  signal.throwIfAborted();
  return accessibilityDecision(request, result);
}

async function dispatchDevice(target, params, { session, signal, expiresAt }) {
  signal?.throwIfAborted();
  if (!session || !(await sessionMatches(target, session)))
    throw new Error(`${target}_session_changed`);
  const id = randomUUID();
  const lease = path.join(bridgeDirectory(), `${id}.pending`);
  signal?.throwIfAborted();
  await writeFile(lease, "", { flag: "wx", mode: 0o600 });
  let task;
  try {
    signal?.throwIfAborted();
    task = await enqueueExecution({ ...params, target, session, id, expiresAt });
    return await waitForResult(task, session, signal, target);
  } catch (error) {
    if (!task) throw error;
    if (signal?.aborted) return { id, state: "unknown", error: `${target}_observation_cancelled` };
    if (error instanceof SyntaxError)
      return { id, state: "unknown", error: `${target}_bridge_invalid_json` };
    if (typeof error.code === "string") return { id, state: "unknown", error: error.code };
    if (error.message.startsWith("execution_bridge_"))
      return { id, state: "unknown", error: error.message };
    throw error;
  } finally {
    try {
      await rm(lease, { force: true });
    } finally {
      await task?.cleanup();
    }
  }
}
