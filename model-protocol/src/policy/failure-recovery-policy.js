/* Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { MODEL_ERROR_KIND as K } from "../protocol/constants.js";
import { MODEL_OPERATION_KIND } from "../protocol/operation.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";

export const MODEL_RECOVERY_ACTION = Object.freeze({
  STOP: "stop",
  RETRY_SAME: "retry_same",
  REVISE_REQUEST: "revise_request",
});

export const MODEL_REQUEST_REVISION = Object.freeze({
  SET_STREAMING_MODE: "set_streaming_mode",
});

const REVISIONS = new Map([[K.RESPONSE_MODE_MISMATCH, MODEL_REQUEST_REVISION.SET_STREAMING_MODE]]);

const RETRY_SAME_KINDS = new Set([
  K.RATE_LIMIT,
  K.TIMEOUT,
  K.TEMPORARY_UNAVAILABLE,
  K.UNKNOWN,
  K.PROTOCOL,
]);

export function resolveModelFailureRecovery({ kind, providerEvidence }, { operationKind } = {}) {
  const modeRecovery =
    [MODEL_OPERATION_KIND.MULTIMODAL_PARSE, MODEL_OPERATION_KIND.WEB_SEARCH].includes(
      operationKind,
    ) &&
    (providerEvidence?.modeRelated === true || providerEvidence?.recognized === false);
  const revision = modeRecovery
    ? MODEL_REQUEST_REVISION.SET_STREAMING_MODE
    : (REVISIONS.get(kind) ?? null);
  let action = MODEL_RECOVERY_ACTION.STOP;
  if (revision) action = MODEL_RECOVERY_ACTION.REVISE_REQUEST;
  else if (RETRY_SAME_KINDS.has(kind)) action = MODEL_RECOVERY_ACTION.RETRY_SAME;
  return Object.freeze({ action, revision });
}

export function resolveUntriedStreamingMode({ modes, triedModes }) {
  return modes.find((mode) => !triedModes.has(mode)) ?? null;
}

export function mayReplayModelRequest({
  outputObserved,
  outputResettable = false,
  attempts,
  maxAttempts,
  signal,
}) {
  return !signal?.aborted && (!outputObserved || outputResettable) && attempts < maxAttempts;
}

export function resolveModelRetryDelay({ attempt, baseDelayMs, retryAfterMs = 0 }) {
  const maxDelayMs = TIME_THRESHOLDS.model.maxRetryDelayMs;
  if (!Number.isFinite(retryAfterMs) || retryAfterMs > maxDelayMs) return null;
  return Math.max(retryAfterMs, Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1)));
}
