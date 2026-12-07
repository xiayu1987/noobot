/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { ensureIntervalCleanupTask } from "../utils/cleanup-scheduler.js";
import { HARNESS_TERMINAL_RUN_STATUSES } from "../core/constants.js";
import {
  HARNESS_FSM_STATES,
  normalizeFsmState,
  buildFsmTransitionPlan,
  resolveRunCompletion,
} from "./transitions.js";

const fsmActivityExpiry = new Map();

function refreshActivity(runDir, now, { fsmCacheCleanupIntervalMs, fsmCacheMaxAgeMs }) {
  ensureIntervalCleanupTask(
    "harness_fsm_state_cache_cleanup",
    cleanupStaleFsmStates,
    fsmCacheCleanupIntervalMs,
  );
  fsmActivityExpiry.set(runDir, now + fsmCacheMaxAgeMs);
}

function cleanupStaleFsmStates() {
  const now = Date.now();
  for (const [runDir, expiresAt] of fsmActivityExpiry) {
    if (now >= expiresAt) fsmActivityExpiry.delete(runDir);
  }
}

export function planRunFsmTransition(point, ctx, paths, options, manifest) {
  const currentState = normalizeFsmState(manifest.fsmStatus);
  const isTerminal = HARNESS_TERMINAL_RUN_STATUSES.has(manifest.status);
  const completion = isTerminal ? undefined : resolveRunCompletion(point);
  if (!options.fsmEnabled) {
    return { state: currentState, rejected: false, resumed: false, actions: [], completion };
  }
  const now = Date.now();
  const expiresAt = fsmActivityExpiry.get(paths.runDir);
  const resumed =
    (expiresAt === undefined || now >= expiresAt) &&
    currentState !== HARNESS_FSM_STATES.IDLE &&
    !isTerminal;
  const plan = buildFsmTransitionPlan(point, ctx, currentState, resumed);
  if (isTerminal || completion) fsmActivityExpiry.delete(paths.runDir);
  else refreshActivity(paths.runDir, now, options.runtimeParams);
  return { ...plan, completion };
}
