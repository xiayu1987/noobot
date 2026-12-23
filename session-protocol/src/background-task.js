/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isObjectLike } from "@noobot/shared/value";

export const TASK_HANDOFF = "background_task.accepted";

export function projectTaskSummary(task) {
  const { taskId, startedAt, acceptedAt, overdueAt, revision, status, settledAt } = task;
  return {
    ...requireBackgroundTaskIdentity(task),
    taskId,
    startedAt,
    acceptedAt,
    overdueAt,
    revision,
    status,
    settledAt,
  };
}

export const BACKGROUND_TASK_STATE = Object.freeze({
  RUNNING: "running",
  OVERDUE: "overdue",
  STOPPING: "stopping",
  RECONCILING: "reconciling",
  SUCCEEDED: "succeeded",
  FAILED: "failed",
  CANCELLED: "cancelled",
  TIMED_OUT: "timed_out",
});

const state = BACKGROUND_TASK_STATE;
const terminal = new Set([state.SUCCEEDED, state.FAILED, state.CANCELLED, state.TIMED_OUT]);
const allowed = new Map([
  [state.RUNNING, [state.OVERDUE, state.STOPPING, state.RECONCILING, ...terminal]],
  [state.OVERDUE, [state.STOPPING, state.RECONCILING, ...terminal]],
  [state.STOPPING, [state.RECONCILING, ...terminal]],
  [state.RECONCILING, [...terminal]],
]);

export function isBackgroundTaskTerminal(status) {
  if (terminal.has(status)) return true;
  if (!allowed.has(status)) throw new TypeError(`Unknown background task state: ${status}`);
  return false;
}

export function assertBackgroundTaskTransition(from, to) {
  if (!allowed.get(from)?.includes(to)) {
    throw new Error(`Invalid background task transition: ${from} -> ${to}`);
  }
}

export function requireBackgroundTaskHistory(task) {
  const changes = task.changes;
  if (!Array.isArray(changes) || !changes.length || changes.length !== task.revision) {
    throw new TypeError("Background task requires a complete revision history");
  }
  let prior;
  for (const change of changes) {
    if (
      change.revision !== (prior ? prior.revision + 1 : 1) ||
      !Number.isSafeInteger(change.occurredAt) ||
      change.occurredAt < 0
    ) {
      throw new TypeError("Invalid background task revision history");
    }
    if (prior) assertBackgroundTaskTransition(prior.status, change.status);
    else if (change.status !== state.RUNNING || change.occurredAt !== task.acceptedAt)
      throw new TypeError("Invalid background task acceptance history");
    prior = change;
  }
  if (
    prior.status !== task.status ||
    task.settledAt !== (isBackgroundTaskTerminal(prior.status) ? prior.occurredAt : null)
  ) {
    throw new TypeError("Background task snapshot disagrees with its history");
  }
  return changes;
}

export function requireBackgroundTaskIdentity(source) {
  const fields = [
    "userId",
    "sessionId",
    "turnScopeId",
    "dialogProcessId",
    "toolCallId",
    "toolName",
  ];
  return Object.fromEntries(
    fields.map((field) => {
      const value = source[field];
      if (typeof value !== "string" || !value || value.trim() !== value) {
        throw new TypeError(`Background task requires ${field}`);
      }
      return [field, value];
    }),
  );
}

export function requireBackgroundTaskResource(resource) {
  if (resource === undefined || resource === null) return null;
  if (resource.kind === "docker-exec") {
    for (const field of ["executable", "containerName", "executionToken"]) {
      if (typeof resource[field] !== "string" || !resource[field].trim())
        throw new TypeError(`Background Docker execution requires ${field}`);
    }
    if (resource.process?.kind !== "process-tree")
      throw new TypeError("Background Docker execution requires its client process identity");
    return Object.freeze({
      kind: "docker-exec",
      executable: resource.executable,
      containerName: resource.containerName,
      executionToken: resource.executionToken,
      process: requireBackgroundTaskResource(resource.process),
    });
  }
  if (
    !isObjectLike(resource) ||
    resource.kind !== "process-tree" ||
    !Number.isSafeInteger(resource.pid) ||
    resource.pid <= 0 ||
    typeof resource.platform !== "string"
  ) {
    throw new TypeError("Background task resource must be a process-tree identity");
  }
  if (
    typeof resource.startToken !== "string" ||
    !resource.startToken ||
    resource.startToken.startsWith("pid:")
  ) {
    throw new TypeError("Background task process-tree startToken must be a non-empty string");
  }
  return Object.freeze({
    kind: "process-tree",
    pid: resource.pid,
    platform: resource.platform,
    startToken: resource.startToken,
  });
}
