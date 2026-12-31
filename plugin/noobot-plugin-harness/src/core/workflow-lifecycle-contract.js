/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isCanonicalText, isPlainObject, requireBoolean } from "@noobot/shared/value";

const DECISION_TEXT_FIELDS = Object.freeze(["category", "chosenReasonLabel", "chosenStage"]);
const DECISION_LIST_FIELDS = Object.freeze([
  "candidateActions",
  "deferredActions",
  "blockedActions",
  "blockedReasons",
  "blockedReasonLabels",
]);

function requireRecord(value, name) {
  if (!isPlainObject(value)) throw new TypeError(`invalid_workflow_${name}`);
}

function requireIdentity(value, name) {
  if (!isCanonicalText(value)) throw new TypeError(`invalid_workflow_${name}`);
}

export function createWorkflowDecisionDetail(decision) {
  requireRecord(decision, "decision");
  requireIdentity(decision.chosenAction, "chosenAction");
  requireIdentity(decision.chosenReason, "chosenReason");
  const detail = {
    chosenAction: decision.chosenAction,
    chosenReason: decision.chosenReason,
  };
  for (const field of DECISION_TEXT_FIELDS) {
    const value = decision[field];
    if (value !== undefined && typeof value !== "string")
      throw new TypeError(`invalid_workflow_${field}`);
    detail[field] = value === undefined || value === "" ? undefined : value;
  }
  for (const field of DECISION_LIST_FIELDS) {
    const value = decision[field];
    if (value !== undefined && !Array.isArray(value))
      throw new TypeError(`invalid_workflow_${field}`);
    detail[field] = value === undefined ? [] : value;
  }
  const pending = decision.pending;
  if (pending !== undefined) requireRecord(pending, "pending");
  detail.pending = pending === undefined ? {} : pending;
  return detail;
}

export function requireWorkflowExecution(execution) {
  requireRecord(execution, "execution");
  requireIdentity(execution.requestedAction, "requestedAction");
  return {
    requestedAction: execution.requestedAction,
    executedPrimary: requireBoolean("workflow", "executedPrimary", execution.executedPrimary),
    executedFollowup: requireBoolean("workflow", "executedFollowup", execution.executedFollowup),
    changed: requireBoolean("workflow", "changed", execution.changed),
  };
}
