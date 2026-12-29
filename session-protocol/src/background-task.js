/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isObjectLike } from "@noobot/shared/value";

export const TASK_HANDOFF = "background_task.accepted";

export const BACKGROUND_TASK_VERSION = 2;
export const BACKGROUND_TASK_STATE = Object.freeze({
  QUEUED: "queued",
  RUNNING: "running",
  UNKNOWN: "unknown",
  SUCCEEDED: "succeeded",
  FAILED: "failed",
  CANCELLED: "cancelled",
});
const terminal = new Set(["succeeded", "failed", "cancelled"]);
const health = new Set(["healthy", "overdue", "unresponsive", "disconnected", "unknown"]);
const operations = new Set(["idle", "stopping", "reconciling", "stop_failed", "reconcile_failed"]);

export function isBackgroundTaskTerminal(status) {
  if (!Object.values(BACKGROUND_TASK_STATE).includes(status))
    throw new TypeError("Unknown background task state: " + status);
  return terminal.has(status);
}
export function assertBackgroundTaskTransition(from, to) {
  if (isBackgroundTaskTerminal(from) || to === "queued")
    throw new Error("Invalid background task transition: " + from + " -> " + to);
  isBackgroundTaskTerminal(to);
}

export function taskActions(task) {
  const actions = ["view_output"];
  if (isBackgroundTaskTerminal(task.status))
    return [...actions, task.hidden ? "restore" : "archive"];
  if (["stopping", "reconciling"].includes(task.operation)) return actions;
  actions.push("reconcile");
  if (task.canStop) {
    actions.push(task.stopRequestedAt ? "retry_stop" : "stop");
    if (task.canForce && (task.stopRequestedAt || task.health === "overdue"))
      actions.push("force_stop");
  }
  if (task.hidden) actions.push("restore");
  else if (task.status === "unknown") actions.push("hide");
  return actions;
}
export function projectTaskSummary(task) {
  const {
    taskId,
    startedAt,
    acceptedAt,
    overdueAt,
    revision,
    status,
    settledAt,
    health,
    operation,
    operationId,
    deadlineAt,
    reason,
    checkedAt,
    hidden,
    activityRevision,
    lastOutputAt,
    latestOutput,
    progress,
    progressAt,
    title,
    purpose,
  } = task;
  return {
    ...requireBackgroundTaskIdentity(task),
    version: BACKGROUND_TASK_VERSION,
    taskId,
    startedAt,
    acceptedAt,
    overdueAt,
    revision,
    status,
    settledAt,
    health,
    operation,
    operationId,
    deadlineAt,
    reason,
    checkedAt,
    hidden,
    activityRevision,
    lastOutputAt,
    latestOutput,
    progress,
    progressAt,
    title,
    purpose,
    availableActions: taskActions(task),
  };
}

export function migrateBackgroundTask(task) {
  if (task.version === BACKGROUND_TASK_VERSION) return task;
  if (task.version !== undefined && task.version !== 1)
    throw new Error("Unsupported background task version");
  let stopRequestedAt = null;
  let currentHealth = "healthy";
  const changes = task.changes.map(({ revision, status, occurredAt }) => {
    const legacyStatus = status;
    let operation = "idle";
    if (status === "overdue") {
      currentHealth = "overdue";
      status = "running";
    }
    if (status === "stopping") {
      operation = status;
      stopRequestedAt = occurredAt;
      status = "running";
    }
    if (status === "reconciling") {
      operation = status;
      status = "unknown";
      currentHealth = "unknown";
    }
    if (status === "timed_out") {
      status = "failed";
      currentHealth = "overdue";
    }
    if (isBackgroundTaskTerminal(status))
      currentHealth = legacyStatus === "timed_out" ? "overdue" : "healthy";
    return {
      revision,
      occurredAt,
      status,
      operation,
      health: currentHealth,
      stopRequestedAt,
      legacyStatus,
    };
  });
  const { occurredAt, legacyStatus, ...last } = changes.at(-1);
  return { ...task, ...last, changes, version: BACKGROUND_TASK_VERSION };
}
export function taskAtRevision(task, revision) {
  const changes = task.changes.slice(0, revision);
  const change = changes.at(-1);
  if (change?.revision !== revision) throw new Error("Missing task event revision");
  const { occurredAt, legacyStatus, ...snapshot } = change;
  const base = {
    ...requireBackgroundTaskIdentity(task),
    taskId: task.taskId,
    version: task.version,
    startedAt: task.startedAt,
    acceptedAt: task.acceptedAt,
    overdueAt: task.overdueAt,
    execution: task.execution,
    title: task.title,
    purpose: task.purpose,
  };
  return {
    ...base,
    ...snapshot,
    changes,
    settledAt: isBackgroundTaskTerminal(change.status) ? task.settledAt : null,
  };
}
function validateRevisionTransition(prior, change, acceptedAt) {
  if (change.operation !== "idle" && isBackgroundTaskTerminal(change.status))
    throw new TypeError("Terminal task has a pending operation");
  if (!prior) {
    if (change.status !== "running" || change.occurredAt !== acceptedAt)
      throw new TypeError("Invalid background task acceptance history");
    return;
  }
  if (!change.displayOnly) return assertBackgroundTaskTransition(prior.status, change.status);
  if (
    prior.status !== change.status ||
    prior.operation !== change.operation ||
    prior.health !== change.health
  )
    throw new Error("Invalid display transition");
}

export function requireBackgroundTaskHistory(task) {
  const changes = task.changes;
  if (!Array.isArray(changes) || !changes.length || changes.length !== task.revision)
    throw new TypeError("Background task requires a complete revision history");
  let prior,
    settledAt = null;
  for (const change of changes) {
    if (
      change.revision !== (prior?.revision ?? 0) + 1 ||
      !Number.isSafeInteger(change.occurredAt) ||
      change.occurredAt < 0 ||
      !health.has(change.health) ||
      !operations.has(change.operation)
    )
      throw new TypeError("Invalid background task revision history");
    validateRevisionTransition(prior, change, task.acceptedAt);
    if (isBackgroundTaskTerminal(change.status)) settledAt ??= change.occurredAt;
    prior = change;
  }
  if (
    prior.status !== task.status ||
    prior.health !== task.health ||
    prior.operation !== task.operation ||
    task.settledAt !== settledAt
  )
    throw new TypeError("Background task snapshot disagrees with its history");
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

export function backgroundTaskProcess(resource) {
  return resource?.kind === "docker-exec" ? resource.process : resource;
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
    ...(resource.jobId ? { jobId: resource.jobId } : {}),
  });
}
