/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { EventEmitter } from "node:events";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "../../../shared/runtime-params.js";
import { getRuntimeThresholdSnapshot } from "../../../shared/runtime-threshold-state.js";

if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

export function setup(sessionDir, onCancel) {
  const scope = {
    sessionDir,
    userId: "alice",
    sessionId: "session",
    turnScopeId: "first",
    dialogProcessId: "dialog",
    toolCallId: "call",
    toolName: "execute_script",
  };
  const events = new EventEmitter();
  const outcome = Promise.withResolvers();
  const released = Promise.withResolvers();
  const execution = {
    release: released.resolve,
    start: () => ({
      completion: outcome.promise,
      cancel:
        onCancel ?? (() => outcome.resolve({ status: "cancelled", result: { reason: "stop" } })),
    }),
  };
  return {
    scope,
    events,
    execution,
    outcome,
    released: released.promise,
    foregroundMs: 5,
    overdueMs: TIME_THRESHOLDS.tools.backgroundOverdueMs,
  };
}
