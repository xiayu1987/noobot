/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { CAPABILITY_DOMAIN, appendCapabilityLog } from "./handlers/shared/index.js";
import { readHarnessBucket } from "./handlers/shared/bucket-utils.js";
import { HOOK_POINT } from "@noobot/hook-protocol";
import { HarnessPendingTtlHookTurnsSchema } from "../core/options.js";
import { requireHarnessStateField } from "../core/bucket-contract.js";
import { DEFAULT_HARNESS_FLAGS, DEFAULT_HARNESS_PENDING } from "./handlers/shared/constants.js";
import { text, isObjectLike, isPlainObject } from "@noobot/shared/value";

const TRACKED_PENDING_KEYS = Object.freeze([
  "guidance",
  "analysis",
  "planRevision",
  "planRefinement",
  "phaseAcceptance",
  "acceptanceSemanticValidation",
]);
const TRACKED_CAPTURE_FLAG_KEYS = Object.freeze([
  "planUpdateCapturePending",
  "phaseAcceptanceCapturePending",
  "acceptanceSemanticValidationCapturePending",
]);
const HOOK_TURN_TICK_POINTS = new Set([
  HOOK_POINT.AGENT.BEFORE_LLM_CALL,
  HOOK_POINT.AGENT.AFTER_LLM_CALL,
  HOOK_POINT.AGENT.AFTER_TOOL_CALL,
  HOOK_POINT.AGENT.TOOL_CALL_ERROR,
  HOOK_POINT.AGENT.BEFORE_FINAL_OUTPUT,
]);

function ensurePendingMeta(state = {}) {
  if (
    !isPlainObject(state.pendingMeta) ||
    !isPlainObject(state.pendingMeta.pending) ||
    !isPlainObject(state.pendingMeta.flags)
  )
    throw new TypeError("invalid_harness_state:pendingMeta");
  return state.pendingMeta;
}

function resolveCurrentHookTurn(state = {}) {
  const turn = state.counters.hookTurns;
  if (!Number.isSafeInteger(turn) || turn < 0)
    throw new TypeError("invalid_harness_state:hookTurns");
  return turn;
}

export function setPendingStateWithMeta(state, key, value) {
  requireHarnessStateField("pending", key, value);
  const pendingMeta = ensurePendingMeta(state);
  const active = value !== DEFAULT_HARNESS_PENDING[key];
  const hookTurn = active ? resolveCurrentHookTurn(state) : null;
  state.pending[key] = value;
  if (active) {
    pendingMeta.pending[key] = hookTurn;
  } else {
    delete pendingMeta.pending[key];
  }
  return true;
}

export function clearPendingSummaryState(state = {}) {
  if (!isObjectLike(state)) return false;
  const hadPendingSummary = state?.pending?.summary === true;
  const hadCheckpoint = state.pending.summaryCheckpointMessageKeys !== null;
  const hadCharTrigger = state?.flags?.summaryByCharsPrompted === true;
  setPendingStateWithMeta(state, "summary", false);
  state.pending.summaryCheckpointMessageKeys = null;
  state.flags.summaryByCharsPrompted = false;
  return hadPendingSummary || hadCheckpoint || hadCharTrigger;
}

export function setCaptureFlagStateWithMeta(state, key, active) {
  requireHarnessStateField("flags", key, active);
  const pendingMeta = ensurePendingMeta(state);
  const hookTurn = active ? resolveCurrentHookTurn(state) : null;
  state.flags[key] = active;
  if (active) {
    pendingMeta.flags[key] = hookTurn;
  } else {
    delete pendingMeta.flags[key];
    if (key === "planUpdateCapturePending") {
      delete state.flags.planUpdateCaptureStage;
      delete state.flags.planUpdateCaptureTargetMainStepIndexes;
    }
    if (key === "acceptanceSemanticValidationCapturePending") {
      delete state.flags.acceptanceSemanticValidationCaptureReportIndex;
    }
  }
  return true;
}

function shouldTickHookTurn(point = "") {
  return HOOK_TURN_TICK_POINTS.has(text(point));
}

const PENDING_GROUP = {
  name: "pending",
  keys: TRACKED_PENDING_KEYS,
  defaults: DEFAULT_HARNESS_PENDING,
  write: setPendingStateWithMeta,
};
const CAPTURE_GROUP = {
  name: "flags",
  keys: TRACKED_CAPTURE_FLAG_KEYS,
  defaults: DEFAULT_HARNESS_FLAGS,
  write: setCaptureFlagStateWithMeta,
};

function collectExpired(state, { name, keys, defaults }, currentTurn, ttlTurns) {
  const expired = [];
  for (const key of keys) {
    if (state[name][key] === defaults[key]) continue;
    const since = state.pendingMeta[name][key];
    if (since === undefined) throw new TypeError(`invalid_harness_pending_time:${key}`);
    if (since === null || currentTurn - since > ttlTurns) expired.push(key);
  }
  return expired;
}

function clearExpired(state, { name, keys, defaults, write }, expired) {
  const times = state.pendingMeta[name];
  for (const key of keys) {
    if (state[name][key] === defaults[key] && Object.hasOwn(times, key)) delete times[key];
  }
  for (const key of expired) write(state, key, defaults[key]);
}

export function cleanupExpiredPendingOnHook(point, ctx, meta) {
  const ttlTurns = HarnessPendingTtlHookTurnsSchema.parse(
    meta.harness?.runtimeParams?.pendingTtlHookTurns,
  );
  const bucket = readHarnessBucket(ctx);
  if (!bucket) return false;
  const { state } = bucket;
  const currentTurn = resolveCurrentHookTurn(state) + Number(shouldTickHookTurn(point));
  if (!Number.isSafeInteger(currentTurn)) throw new TypeError("invalid_harness_state:hookTurns");
  if (ttlTurns === 0) {
    state.counters.hookTurns = currentTurn;
    return false;
  }
  const pendingMeta = ensurePendingMeta(state);
  const clearedPendingKeys = collectExpired(state, PENDING_GROUP, currentTurn, ttlTurns);
  const clearedFlagKeys = collectExpired(state, CAPTURE_GROUP, currentTurn, ttlTurns);
  state.counters.hookTurns = currentTurn;
  clearExpired(state, PENDING_GROUP, clearedPendingKeys);
  clearExpired(state, CAPTURE_GROUP, clearedFlagKeys);
  const clearedCount = clearedPendingKeys.length + clearedFlagKeys.length;
  if (!clearedCount) return false;
  const lastWarnTurn = pendingMeta.lastWarnHookTurn;
  if (
    lastWarnTurn !== null &&
    currentTurn - lastWarnTurn < meta.harness.runtimeParams.pendingWarnCooldownTurns
  )
    return true;
  const logged = appendCapabilityLog(ctx, {
    domain: CAPABILITY_DOMAIN.GUIDANCE,
    event: "pending_state_ttl_cleaned",
    detail: {
      point,
      ttlTurns,
      hookTurns: currentTurn,
      clearedCount,
      clearedPendingKeys,
      clearedFlagKeys,
    },
  });
  if (!logged) throw new Error("harness_pending_cleanup_log_failed");
  pendingMeta.lastWarnHookTurn = currentTurn;
  return true;
}
