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
  requireBackgroundTaskHistory(task);
  return task.userId === scope.userId && task.sessionId === scope.sessionId;
}
async function detail(store, scope, taskId) {
  const task = await store.get("tasks", taskId);
  if (!task || !isOwned(task, scope)) throw new RangeError("Unknown background task");
  if (!isBackgroundTaskTerminal(task.status)) return { ...task, result: null };
  const encrypted = await store.get("results", taskId);
  if (!encrypted) throw new Error("Missing settled task result");
  return { ...task, result: decryptPayloadBySessionId(encrypted, scope.sessionId) };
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
  if (status !== undefined) isBackgroundTaskTerminal(status);
  if (!(await exists(headPath(storeRoot(scope.sessionDir))))) return operation([], 0);
  return withTaskCollection(scope, async (store) => {
    let ids;
    if (turnScopeId !== undefined) ids = (await store.get("turns", turnScopeId)) ?? [];
    else if (status === state.OVERDUE) ids = (await store.entries("overdue")).map(([id]) => id);
    const tasks = ids
      ? await Promise.all(ids.map((id) => store.get("tasks", id)))
      : (await store.entries("tasks")).map(([, task]) => task);
    return operation(
      tasks.filter(
        (task) => isOwned(task, scope) && (status === undefined || task.status === status),
      ),
      (await store.get("lifecycle", "sequence")) ?? 0,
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

export async function readTaskChanges(
  scope,
  afterSequence,
  limit = QUANTITY_THRESHOLDS.backgroundTasks.eventBatchSize,
) {
  requireScope(scope);
  const batchLimit = QUANTITY_THRESHOLDS.backgroundTasks.eventBatchSize;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > batchLimit)
    throw new RangeError("Invalid task event batch size");
  if (!Number.isSafeInteger(afterSequence) || afterSequence < 0)
    throw new RangeError("Invalid task event cursor");
  if (!(await exists(headPath(storeRoot(scope.sessionDir)))))
    return { sequence: requireEventSequence(afterSequence, 0), changes: [] };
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
      const history = task.changes.slice(0, event.revision);
      const change = history.at(-1);
      if (change?.revision !== event.revision) throw new Error("Missing task event revision");
      changes.push({
        ...task,
        revision: change.revision,
        status: change.status,
        settledAt: isBackgroundTaskTerminal(change.status) ? change.occurredAt : null,
        changes: history,
      });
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
      if (isOwned(task, scope)) owners.push({ task, owner });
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

  async accept(source, { startedAt, acceptedAt, overdueAt, resource = null, supervisorResource }) {
    const identity = requireBackgroundTaskIdentity(source);
    if (identity.userId !== this.#scope.userId || identity.sessionId !== this.#scope.sessionId)
      throw new Error("Task scope mismatch");
    if (
      ![startedAt, acceptedAt, overdueAt].every(Number.isSafeInteger) ||
      startedAt < 0 ||
      startedAt > acceptedAt ||
      acceptedAt >= overdueAt
    )
      throw new RangeError("Invalid task deadlines");
    const executionResource = requireBackgroundTaskResource(resource);
    const ownerResource = requireBackgroundTaskResource(supervisorResource);
    const task = {
      taskId: randomUUID(),
      ...identity,
      startedAt,
      acceptedAt,
      overdueAt,
      status: state.RUNNING,
      settledAt: null,
      revision: 1,
      changes: [{ revision: 1, status: state.RUNNING, occurredAt: acceptedAt }],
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
          value: { resource: executionResource, supervisorResource: ownerResource },
        },
        {
          collection: "turns",
          key,
          type: ids === null ? "insert" : "replace",
          value: [...(ids ?? []), task.taskId],
        },
      ]);
      return task;
    });
  }

  async transition(task, status, result) {
    assertBackgroundTaskTransition(task.status, status);
    const terminal = isBackgroundTaskTerminal(status);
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
      const next = {
        ...prior,
        status,
        settledAt: terminal ? occurredAt : null,
        revision: prior.revision + 1,
        changes: [
          ...requireBackgroundTaskHistory(prior),
          { revision: prior.revision + 1, status, occurredAt },
        ],
      };
      const mutations = [{ collection: "tasks", key, type: "replace", value: next }];
      if (status === state.OVERDUE)
        mutations.push({ collection: "overdue", key, type: "insert", value: true });
      if (prior.status === state.OVERDUE)
        mutations.push({ collection: "overdue", key, type: "delete" });
      if (terminal) {
        mutations.push({ collection: "owners", key, type: "delete" });
        mutations.push({
          collection: "results",
          key,
          type: "insert",
          value: encryptPayloadBySessionId(result, this.#scope.sessionId),
        });
        if (
          result.resourceRefs?.length ||
          result.mutationRefs?.length ||
          result.transferEnvelopes?.length
        )
          mutations.push({ collection: "artifacts", key, type: "insert", value: true });
      }
      await commitTaskChange(store, next, mutations);
      return next;
    });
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
