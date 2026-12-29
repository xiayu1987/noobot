/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { filePath as path } from "@noobot/path-resolver";
import { fsStat } from "@noobot/storage-engine/fs-adapter";
import { withRecordStore } from "@noobot/storage-engine/record-store";
import { withStorageTargetLocks } from "@noobot/storage-engine/file-lock";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import { STORAGE_RECORD_STORE } from "@noobot/storage-protocol";
import {
  BACKGROUND_TASK_STATE as state,
  BACKGROUND_TASK_VERSION,
  backgroundTaskProcess,
  migrateBackgroundTask,
  taskAtRevision,
  taskActions,
  assertBackgroundTaskTransition,
  isBackgroundTaskTerminal,
  requireBackgroundTaskIdentity,
  requireBackgroundTaskHistory,
  requireBackgroundTaskResource,
} from "@noobot/session-protocol";
import {
  encryptPayloadBySessionId,
  decryptPayloadBySessionId,
} from "../../shared/utils/session-crypto.js";

function describeExecution(resource, environment, cwd) {
  const target = backgroundTaskProcess(resource);
  return {
    environment: environment ?? null,
    cwd: cwd ?? null,
    kind: resource?.kind ?? null,
    pid: target?.pid ?? null,
    instanceId: target?.jobId ?? randomUUID(),
    startToken: target?.startToken ?? null,
  };
}

function hasTaskArtifacts(result) {
  return [result.resourceRefs, result.mutationRefs, result.transferEnvelopes].some(
    (refs) => refs?.length,
  );
}

const collections = [
  "tasks",
  "results",
  "calls",
  "turns",
  "overdue",
  "artifacts",
  "owners",
  "lifecycle",
  "events",
];
function recordStoreLock() {
  return {
    pollMs: TIME_THRESHOLDS.fileMutation.lockPollIntervalMs,
    timeoutMs: TIME_THRESHOLDS.fileMutation.lockTimeoutMs,
    missingError: (cause) => new Error("Background task record-store lock is missing", { cause }),
    busyError: () => new Error("Background task record-store is busy"),
    identityError: () => new Error("Background task record-store lock identity changed"),
  };
}
const storeRoot = (sessionDir) => path.join(sessionDir, "background-tasks");
const headPath = (root) => path.join(root, STORAGE_RECORD_STORE.head);
function requireScope(scope) {
  if (
    ![scope?.sessionDir, scope?.userId, scope?.sessionId].every(
      (value) => typeof value === "string" && value.trim(),
    )
  )
    throw new TypeError("Task repository requires an authorized session scope");
  return scope;
}
function isOwned(task, scope) {
  if (!task) return false;
  Object.assign(task, migrateBackgroundTask(task));
  requireBackgroundTaskHistory(task);
  return task.userId === scope.userId && task.sessionId === scope.sessionId;
}

function withActivity(task) {
  const { activityPayload, ...base } = task;
  if (!activityPayload) return base;
  const activity = decryptPayloadBySessionId(activityPayload, task.sessionId);
  const { output, latestOutput, channel, lastOutputAt, progress, progressAt } = activity;
  return {
    ...base,
    activityRevision: base.activityRevision ?? 0,
    output,
    latestOutput,
    channel,
    lastOutputAt,
    progress,
    progressAt,
  };
}
export async function saveActivities(scope, updates) {
  return withTaskCollection(scope, async (store) => {
    const writes = [];
    for (const { id, activity } of updates) {
      const task = await store.get("tasks", id);
      if (!task || !isOwned(task, scope) || isBackgroundTaskTerminal(task.status)) continue;
      task.activityRevision = (task.activityRevision ?? 0) + 1;
      task.activityPayload = encryptPayloadBySessionId(activity, scope.sessionId);
      writes.push({ collection: "tasks", key: id, type: "replace", value: task });
    }
    if (!writes.length) return;
    const previous = await store.get("lifecycle", "activity");
    const ids = writes.map(({ key }) => key);
    const sequence = (previous?.sequence ?? 0) + ids.length;
    const recent = [...(previous?.recent ?? []), ...ids].slice(
      -QUANTITY_THRESHOLDS.backgroundTasks.eventBatchSize,
    );
    writes.push({
      collection: "lifecycle",
      key: "activity",
      type: previous ? "replace" : "insert",
      value: { sequence, recent },
    });
    await store.commit(writes);
  });
}
async function detail(store, scope, taskId) {
  const task = await store.get("tasks", taskId);
  if (!task || !isOwned(task, scope)) throw new RangeError("Unknown background task");
  if (!isBackgroundTaskTerminal(task.status)) return { ...withActivity(task), result: null };
  const encrypted = await store.get("results", taskId);
  if (!encrypted) throw new Error("Missing settled task result");
  return { ...withActivity(task), result: decryptPayloadBySessionId(encrypted, scope.sessionId) };
}
async function exists(file) {
  try {
    await fsStat(file);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}
async function withTaskCollection(scope, operation) {
  requireScope(scope);
  const root = storeRoot(scope.sessionDir);
  return withStorageTargetLocks([root], recordStoreLock(), async () => {
    if (!(await exists(scope.sessionDir)))
      throw new Error("Session unavailable for background task storage");
    const initialize = (await exists(headPath(root))) ? undefined : collections;
    return withRecordStore(
      root,
      { lock: recordStoreLock(), initialize, writable: true },
      operation,
    );
  });
}

export async function closeTaskAdmissions(scope) {
  return withTaskRemovalBarrier(scope, async () => {
    if (!(await exists(scope.sessionDir))) return;
    return withTaskCollection(scope, async (store) => {
      if (await store.get("lifecycle", "closing")) return;
      await store.commit([
        { collection: "lifecycle", key: "closing", type: "insert", value: true },
      ]);
    });
  });
}

export async function withTaskRemovalBarrier(scope, remove) {
  requireScope(scope);
  return withStorageTargetLocks([storeRoot(scope.sessionDir)], recordStoreLock(), remove);
}

export async function withTaskSnapshot(scope, filters, operation) {
  requireScope(scope);
  const { turnScopeId, status } = filters ?? {};
  if (status !== undefined && status !== "overdue") isBackgroundTaskTerminal(status);
  if (!(await exists(headPath(storeRoot(scope.sessionDir))))) return operation([], 0, 0);
  return withTaskCollection(scope, async (store) => {
    let ids;
    if (turnScopeId !== undefined) ids = (await store.get("turns", turnScopeId)) ?? [];
    const tasks = ids
      ? await Promise.all(ids.map((id) => store.get("tasks", id)))
      : (await store.entries("tasks")).map(([, task]) => task);
    return operation(
      tasks
        .filter(
          (task) =>
            isOwned(task, scope) &&
            (status === undefined ||
              (status === "overdue"
                ? task.health === "overdue" && !isBackgroundTaskTerminal(task.status)
                : task.status === status)),
        )
        .map(withActivity),
      (await store.get("lifecycle", "sequence")) ?? 0,
      (await store.get("lifecycle", "activity"))?.sequence ?? 0,
    );
  });
}

export async function readTaskSummaries(scope, filters) {
  return withTaskSnapshot(scope, filters, (tasks) => tasks);
}

async function commitTaskChange(store, task, mutations) {
  const prior = await store.get("lifecycle", "sequence");
  const sequence = (prior ?? 0) + 1;
  await store.commit([
    ...mutations,
    {
      collection: "lifecycle",
      key: "sequence",
      type: prior === null ? "insert" : "replace",
      value: sequence,
    },
    {
      collection: "events",
      key: String(sequence),
      type: "insert",
      value: { taskId: task.taskId, revision: task.revision },
    },
  ]);
}

function requireEventSequence(afterSequence, sequence) {
  if (afterSequence > sequence) throw new RangeError("Task event cursor exceeds stored sequence");
  return sequence;
}

async function readEventTask(store, scope, taskId) {
  const task = await store.get("tasks", taskId);
  if (!task || task.taskId !== taskId || !isOwned(task, scope))
    throw new Error("Task event ownership mismatch");
  return task;
}

async function appendActivityChanges(store, scope, { records, changes, cursor }) {
  const index = await store.get("lifecycle", "activity");
  const sequence = requireEventSequence(cursor, index?.sequence ?? 0);
  if (sequence === cursor) return sequence;
  const count = sequence - cursor;
  const requiresOwnerResync = count > index.recent.length;
  const ids = requiresOwnerResync
    ? (await store.entries("owners")).map(([id]) => id)
    : new Set(index.recent.slice(-count));
  for (const id of ids) {
    if (records.has(id)) continue;
    const task = await readEventTask(store, scope, id);
    if (task.activityPayload && !isBackgroundTaskTerminal(task.status))
      changes.push(withActivity(task));
  }
  return sequence;
}

export async function readTaskChanges(
  scope,
  afterSequence,
  limit = QUANTITY_THRESHOLDS.backgroundTasks.eventBatchSize,
  activitySequence,
) {
  requireScope(scope);
  if (
    activitySequence !== undefined &&
    (!Number.isSafeInteger(activitySequence) || activitySequence < 0)
  )
    throw new RangeError("Invalid task activity cursor");
  const batchLimit = QUANTITY_THRESHOLDS.backgroundTasks.eventBatchSize;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > batchLimit)
    throw new RangeError("Invalid task event batch size");
  if (!Number.isSafeInteger(afterSequence) || afterSequence < 0)
    throw new RangeError("Invalid task event cursor");
  if (!(await exists(headPath(storeRoot(scope.sessionDir)))))
    return {
      sequence: requireEventSequence(afterSequence, 0),
      changes: [],
      ...(activitySequence === undefined
        ? {}
        : { activitySequence: requireEventSequence(activitySequence, 0) }),
    };
  return withTaskCollection(scope, async (store) => {
    const sequence = requireEventSequence(
      afterSequence,
      (await store.get("lifecycle", "sequence")) ?? 0,
    );
    const throughSequence = Math.min(sequence, afterSequence + limit);
    const changes = [];
    const records = new Map();
    for (let position = afterSequence + 1; position <= throughSequence; position++) {
      const event = await store.get("events", String(position));
      if (!event) throw new Error("Missing committed task event");
      let task = records.get(event.taskId);
      if (!task) {
        task = await readEventTask(store, scope, event.taskId);
        records.set(event.taskId, task);
      }
      changes.push(
        event.revision === task.revision
          ? withActivity(task)
          : taskAtRevision(task, event.revision),
      );
    }
    if (activitySequence !== undefined) {
      if (throughSequence === sequence)
        activitySequence = await appendActivityChanges(store, scope, {
          records,
          changes,
          cursor: activitySequence,
        });
      return { sequence: throughSequence, changes, activitySequence };
    }
    return { sequence: throughSequence, changes };
  });
}

export async function readTaskOwners(scope) {
  requireScope(scope);
  if (!(await exists(headPath(storeRoot(scope.sessionDir))))) return [];
  return withTaskCollection(scope, async (store) => {
    const owners = [];
    for (const [id, owner] of await store.entries("owners")) {
      const task = await store.get("tasks", id);
      if (isOwned(task, scope)) owners.push({ task: withActivity(task), owner });
    }
    return owners;
  });
}

export async function readTaskArtifacts(scope) {
  requireScope(scope);
  if (!(await exists(headPath(storeRoot(scope.sessionDir))))) return [];
  return withTaskCollection(scope, async (store) =>
    Promise.all((await store.entries("artifacts")).map(([id]) => detail(store, scope, id))),
  );
}

export class TaskRepository {
  #scope;

  constructor(scope) {
    this.#scope = requireScope(scope);
  }

  async accept(
    source,
    {
      startedAt,
      acceptedAt,
      overdueAt,
      resource = null,
      supervisorResource,
      notificationId,
      executionDeadlineAt,
      environment,
      cwd,
      activity,
      title,
      purpose,
    },
  ) {
    const identity = requireBackgroundTaskIdentity(source);
    if (identity.userId !== this.#scope.userId || identity.sessionId !== this.#scope.sessionId)
      throw new Error("Task scope mismatch");
    if (
      ![startedAt, acceptedAt, overdueAt].every(Number.isSafeInteger) ||
      startedAt < 0 ||
      startedAt > acceptedAt ||
      acceptedAt >= overdueAt ||
      (executionDeadlineAt !== undefined &&
        (!Number.isSafeInteger(executionDeadlineAt) ||
          executionDeadlineAt < startedAt ||
          executionDeadlineAt - startedAt > 2147483647))
    )
      throw new RangeError("Invalid task deadlines");
    const executionResource = requireBackgroundTaskResource(resource);
    const ownerResource = requireBackgroundTaskResource(supervisorResource);
    const initial = {
      status: state.RUNNING,
      health: "healthy",
      operation: "idle",
      canStop: Boolean(ownerResource || executionResource),
      canForce: Boolean(executionResource),
      hidden: false,
    };
    const task = {
      version: BACKGROUND_TASK_VERSION,
      title: title ?? "",
      purpose: purpose ?? "",
      ...(activity
        ? { activityPayload: encryptPayloadBySessionId(activity, this.#scope.sessionId) }
        : {}),
      execution: describeExecution(executionResource, environment, cwd),
      taskId: randomUUID(),
      ...identity,
      startedAt,
      acceptedAt,
      overdueAt,
      ...(executionDeadlineAt === undefined ? {} : { executionDeadlineAt }),
      ...initial,
      settledAt: null,
      revision: 1,
      changes: [{ revision: 1, ...initial, occurredAt: acceptedAt }],
    };
    return withTaskCollection(this.#scope, async (store) => {
      if (await store.get("lifecycle", "closing"))
        throw new Error("Session unavailable for background task admission");
      const key = identity.turnScopeId;
      const ids = await store.get("turns", key);
      await commitTaskChange(store, task, [
        {
          collection: "calls",
          key: JSON.stringify([key, identity.toolCallId]),
          type: "insert",
          value: task.taskId,
        },
        { collection: "tasks", key: task.taskId, type: "insert", value: task },
        {
          collection: "owners",
          key: task.taskId,
          type: "insert",
          value: { resource: executionResource, supervisorResource: ownerResource, notificationId },
        },
        {
          collection: "turns",
          key,
          type: ids === null ? "insert" : "replace",
          value: [...(ids ?? []), task.taskId],
        },
      ]);
      return withActivity(task);
    });
  }

  async transition(task, change, result, activity) {
    const patch = typeof change === "string" ? { status: change } : change;
    const { status = task.status } = patch;
    const displayOnly = typeof patch.hidden === "boolean";
    if (!displayOnly) assertBackgroundTaskTransition(task.status, status);
    const terminal = !displayOnly && isBackgroundTaskTerminal(status);
    if (terminal !== (result !== undefined))
      throw new TypeError("Only settled tasks require a result");
    return withTaskCollection(this.#scope, async (store) => {
      const key = task.taskId;
      const prior = await store.get("tasks", key);
      if (
        !prior ||
        !isOwned(prior, this.#scope) ||
        prior.status !== task.status ||
        prior.revision !== task.revision
      )
        throw Object.assign(new Error("Task transition conflict"), {
          code: "BACKGROUND_TASK_CONFLICT",
        });
      const occurredAt = Date.now();
      const previous = prior.changes.at(-1);
      const { occurredAt: ignored, displayOnly: wasDisplay, legacyStatus, ...base } = previous;
      const revision = prior.revision + 1;
      const fields = displayOnly ? { ...base, hidden: patch.hidden } : { ...base, ...patch };
      if (terminal)
        Object.assign(fields, {
          operation: "idle",
          deadlineAt: null,
          canStop: false,
          canForce: false,
          health: patch.health ?? "healthy",
          reason: patch.reason ?? null,
          hidden: false,
        });
      const next = {
        ...prior,
        ...fields,
        revision,
        settledAt: terminal ? occurredAt : prior.settledAt,
        changes: [
          ...prior.changes,
          { ...fields, revision, occurredAt, ...(displayOnly ? { displayOnly: true } : {}) },
        ],
      };
      if (activity) {
        next.activityRevision = (prior.activityRevision ?? 0) + 1;
        next.activityPayload = encryptPayloadBySessionId(activity, this.#scope.sessionId);
      }
      requireBackgroundTaskHistory(next);
      const mutations = [{ collection: "tasks", key, type: "replace", value: next }];
      const indexed = await store.get("overdue", key);
      const overdue = next.health === "overdue" && !isBackgroundTaskTerminal(status);
      if (overdue && !indexed)
        mutations.push({ collection: "overdue", key, type: "insert", value: true });
      if (!overdue && indexed) mutations.push({ collection: "overdue", key, type: "delete" });
      if (terminal) {
        mutations.push({ collection: "owners", key, type: "delete" });
        mutations.push({
          collection: "results",
          key,
          type: "insert",
          value: encryptPayloadBySessionId(result, this.#scope.sessionId),
        });
        if (hasTaskArtifacts(result))
          mutations.push({ collection: "artifacts", key, type: "insert", value: true });
      }
      await commitTaskChange(store, next, mutations);
      return withActivity(next);
    });
  }

  async display(taskId, action) {
    const task = await this.detail(taskId);
    if (!taskActions(task).includes(action) || !["archive", "hide", "restore"].includes(action))
      throw new Error("Task display action unavailable");
    return this.transition(task, { hidden: action !== "restore" });
  }
  async detail(taskId) {
    if (!(await exists(headPath(storeRoot(this.#scope.sessionDir)))))
      throw new RangeError("Unknown background task");
    return withTaskCollection(this.#scope, (store) => detail(store, this.#scope, taskId));
  }

  async owner(taskId) {
    if (!(await exists(headPath(storeRoot(this.#scope.sessionDir)))))
      throw new RangeError("Unknown background task");
    return withTaskCollection(this.#scope, async (store) => {
      const task = await store.get("tasks", taskId);
      if (!task || !isOwned(task, this.#scope)) throw new RangeError("Unknown background task");
      return store.get("owners", taskId);
    });
  }

  async list(filters = {}) {
    return readTaskSummaries(this.#scope, filters);
  }
}
