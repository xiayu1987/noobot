/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  ACCESSIBILITY_SCRIPT_LIMITS,
  accessibilityError,
  accessibilityMethodRequest,
  assertAccessibilityCompleted,
  consumesAccessibilitySnapshot,
  validateAccessibilityRequest,
} from "@noobot/execution-isolation-protocol/android-accessibility-script";
import { createAccessibilityHandles } from "./handles.js";
import { createAccessibilityCaptures } from "./captures.js";
import { isPlainObject } from "@noobot/shared/value";

function methodRequest(message, launchedPackage) {
  if (
    !isPlainObject(message) ||
    !Object.keys(message).every((key) => ["method", "args", "handle", "nodeId"].includes(key))
  ) {
    throw accessibilityError("UI_INVALID_PARAMETERS");
  }
  return accessibilityMethodRequest(message.method, message.args, launchedPackage);
}

export function createAccessibilityBroker({ execute, signal, assertSession, clock }) {
  const handles = createAccessibilityHandles();
  const artifacts = createAccessibilityCaptures();
  let busy = false;
  let stopped = false;
  let fatal;
  let launchedPackage;
  let captures = 0;
  const metrics = { deviceCalls: 0, completedCalls: 0, deviceDurationMs: 0 };
  const check = async () => {
    signal.throwIfAborted();
    if (fatal) throw fatal;
    if (stopped) throw accessibilityError("SCRIPT_CLOSED");
    await assertSession();
    signal.throwIfAborted();
  };
  const nativeCall = async (params, binding) => {
    const start = clock.elapsed();
    try {
      const result = await execute(params, signal, binding, clock.wait);
      assertAccessibilityCompleted(params, result);
      await check();
      return result;
    } catch (error) {
      fatal = error;
      throw error;
    } finally {
      metrics.deviceDurationMs += Math.round(clock.elapsed() - start);
    }
  };
  const convertResult = (params, result) => {
    try {
      if (consumesAccessibilitySnapshot(params, result)) handles.clear();
      if (params.operation === "launchApp") launchedPackage = result.packageName;
      if (params.operation === "screenshot") return artifacts.stage(result);
      if (params.operation === "snapshot")
        return handles.snapshot(result, params.expectedPackageName);
      return result;
    } catch (error) {
      fatal = error;
      throw error;
    }
  };
  const invoke = async (message) => {
    if (busy) throw accessibilityError("CONCURRENT_DEVICE_CALL");
    busy = true;
    try {
      await check();
      const { spec, params } = methodRequest(message, launchedPackage);
      const binding = handles.bind(message, spec, params);
      validateAccessibilityRequest(params);
      if (metrics.deviceCalls >= ACCESSIBILITY_SCRIPT_LIMITS.deviceCalls)
        throw accessibilityError("DEVICE_CALL_LIMIT");
      if (params.operation === "screenshot" && ++captures > ACCESSIBILITY_SCRIPT_LIMITS.screenshots)
        throw accessibilityError("SCREENSHOT_LIMIT");
      metrics.deviceCalls++;
      const result = await nativeCall(params, binding);
      const converted = convertResult(params, result);
      metrics.completedCalls++;
      return converted;
    } finally {
      busy = false;
    }
  };
  return {
    invoke,
    metrics,
    check,
    takeCaptures: artifacts.take,
    get busy() {
      return busy;
    },
    get failure() {
      return fatal;
    },
    close() {
      stopped = true;
      handles.clear();
    },
  };
}
