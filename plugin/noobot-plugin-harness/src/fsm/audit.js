/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { nowIso } from "../data/record-builders.js";
import { appendJsonlBuffered } from "../store/store.js";
import { HARNESS_FLUSH_REASONS } from "../core/constants.js";
import { HARNESS_FSM_EFFECTS } from "./transitions.js";

async function appendFsmAudit(paths, payload = {}, options = {}) {
  if (!paths?.events || !payload?.type) return;
  const flushReason =
    payload.accepted === false || String(payload.type).includes("rejected")
      ? HARNESS_FLUSH_REASONS.ERROR
      : HARNESS_FLUSH_REASONS.NONE;
  await appendJsonlBuffered(
    paths,
    paths.events,
    {
      kind: "fsm",
      timestamp: nowIso(),
      runId: paths.runId,
      point: payload.point,
      type: payload.type,
      accepted: payload.accepted === true,
      from: payload.from,
      to: payload.to,
      reason: payload.reason,
    },
    options.jsonlFlushStrategy,
    { reason: flushReason },
  );
}

const AUDIT_RECORD_TYPE = Object.freeze({
  [HARNESS_FSM_EFFECTS.AUDIT_RESUME]: "fsm_resume",
  [HARNESS_FSM_EFFECTS.AUDIT_REJECTED]: "fsm_transition_rejected",
  [HARNESS_FSM_EFFECTS.AUDIT_TRANSITION]: "fsm_transition",
});

export async function appendFsmTransitionAudit(paths, options, actions) {
  for (const { type, payload } of actions) {
    await appendFsmAudit(paths, { ...payload, type: AUDIT_RECORD_TYPE[type] }, options);
  }
}
