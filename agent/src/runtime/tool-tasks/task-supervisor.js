/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { watch } from "node:fs";
import { filePath as path } from "@noobot/path-resolver";
import {
  BACKGROUND_TASK_STATE as state,
  isBackgroundTaskTerminal,
  requireBackgroundTaskIdentity,
  requireBackgroundTaskHistory,
} from "@noobot/session-protocol";
import {
  TaskRepository,
  readTaskOwners,
  readTaskSummaries,
  readTaskChanges,
  closeTaskAdmissions,
  withTaskRemovalBarrier,
} from "./task-repository.js";
import {
  createProcessTreeResource,
  processResourceMatches,
} from "@noobot/platform-compatibility/process";
import { executionResourceMatches, terminateExecutionResource } from "./execution-resource.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { isFunction, isObjectLike } from "@noobot/shared/value";

const admissions = new Map();
const closedOwners = new WeakSet();
const drains = new Map();
const recovery = new Map();

const active = new Map();
const listeners = new Map();
const storeWatchers = new Map();
const stopping = new Map();

function hasLocalTaskOwner(scope, taskId) {
  const entry = active.get(taskId);
  return Boolean(
    entry &&
    entry.scope.userId === scope.userId &&
    entry.scope.sessionId === scope.sessionId &&
    entry.scope.sessionDir === scope.sessionDir,
  );
}

export function subscribeTasks(
  scope,
  listener,
  { taskId, afterRevision = 0, snapshot, onError } = {},
) {
  if (!isFunction(onError)) throw new TypeError("Task subscription requires onError");
  if (
    taskId !== undefined &&
    (!taskId || !Number.isSafeInteger(afterRevision) || afterRevision < 0)
  )
    throw new TypeError("Task subscription requires a valid revision cursor");
  const key = scope.sessionDir;
  const removalError = drains.get(key);
  if (removalError) throw removalError;
  if (!listeners.has(key)) listeners.set(key, new Set());
  const group = listeners.get(key);
  const revisions = new Map(snapshot?.tasks.map((task) => [task.taskId, task.revision]));
  let closed = false;
  const receive = (entry) => {
    if (
      !closed &&
      scope.userId === entry.scope.userId &&
      scope.sessionId === entry.scope.sessionId &&
      (taskId === undefined || entry.record.taskId === taskId) &&
      entry.record.revision > (revisions.get(entry.record.taskId) ?? afterRevision)
    ) {
      revisions.set(entry.record.taskId, entry.record.revision);
      listener(entry.record);
    }
  };
  const subscriber = {
    receive,
    fail: (error) => {
      if (closed) return;
      unsubscribe();
      onError(error);
    },
  };
  const unsubscribe = () => {
    closed = true;
    if (group.delete(subscriber) && !group.size) {
      listeners.delete(key);
      storeWatchers.get(key)?.close();
      storeWatchers.delete(key);
    }
  };
  group.add(subscriber);
  try {
    const alreadyWatching = storeWatchers.has(key);
    ensureTaskStoreWatch(scope, snapshot?.sequence ?? 0);
    if (alreadyWatching) void replayTaskSubscription(scope, taskId, subscriber, snapshot);
  } catch (error) {
    unsubscribe();
    throw error;
  }
  return unsubscribe;
}

async function replayTaskSubscription(scope, taskId, subscriber, snapshot) {
  try {
    if (snapshot) {
      await replaySnapshotChanges(scope, snapshot.sequence, subscriber);
      return;
    }
    const records = taskId
      ? [await new TaskRepository(scope).detail(taskId)]
      : await readTaskSummaries(scope);
    for (const record of records) replayTaskHistory(scope, record, subscriber);
  } catch (error) {
    subscriber.fail(error);
  }
}

async function replaySnapshotChanges(scope, initialSequence, subscriber) {
  let sequence = initialSequence;
  while (true) {
    const batch = await readTaskChanges(scope, sequence);
    for (const record of batch.changes) notifyTaskSubscriber(subscriber, { scope, record });
    if (batch.sequence === sequence || !listeners.get(scope.sessionDir)?.has(subscriber)) return;
    sequence = batch.sequence;
  }
}

function replayTaskHistory(scope, record, subscriber) {
  for (const change of requireBackgroundTaskHistory(record))
    notifyTaskSubscriber(subscriber, {
      scope,
      record: {
        ...record,
        status: change.status,
        revision: change.revision,
        settledAt: isBackgroundTaskTerminal(change.status) ? change.occurredAt : null,
        changes: record.changes.slice(0, change.revision),
      },
    });
}

function failTaskSubscriptions(scope, error) {
  for (const subscriber of Array.from(listeners.get(scope.sessionDir) ?? []))
    subscriber.fail(error);
}

function createTaskRefresh(scope, isClosed, initialSequence) {
  let running = false;
  let rerun = false;
  let sequence = initialSequence;
  const read = async () => {
    rerun = false;
    const batch = await readTaskChanges(scope, sequence);
    if (!isClosed()) {
      batch.changes.forEach((record) => publish({ scope, record }));
      rerun ||= batch.sequence > sequence;
      sequence = batch.sequence;
    }
  };
  const refresh = async () => {
    if (running) {
      rerun = true;
      return;
    }
    running = true;
    try {
      do {
        await read();
      } while (rerun && !isClosed());
    } catch (error) {
      if (!isClosed()) failTaskSubscriptions(scope, error);
    } finally {
      running = false;
    }
  };
  return refresh;
}

function ensureTaskStoreWatch(scope, initialSequence) {
  const key = scope.sessionDir;
  const existing = storeWatchers.get(key);
  if (existing) return void existing.refresh();
  let closed = false;
  let taskWatcher;
  const refresh = createTaskRefresh(scope, () => closed, initialSequence);
  const attachStore = () => {
    if (taskWatcher || closed) return;
    taskWatcher = watch(
      path.join(scope.sessionDir, "background-tasks"),
      {
        persistent: false,
      },
      refresh,
    );
    taskWatcher.on("error", (error) => {
      taskWatcher?.close();
      taskWatcher = undefined;
      if (!closed) failTaskSubscriptions(scope, error);
    });
    void refresh();
  };
  const sessionWatcher = watch(scope.sessionDir, { persistent: false }, () => {
    try {
      attachStore();
    } catch (error) {
      if (error?.code !== "ENOENT" && !closed) failTaskSubscriptions(scope, error);
    }
  });
  sessionWatcher.on("error", (error) => {
    sessionWatcher.close();
    if (!closed) failTaskSubscriptions(scope, error);
  });
  storeWatchers.set(key, {
    refresh,
    close() {
      closed = true;
      sessionWatcher.close();
      taskWatcher?.close();
    },
  });
  try {
    attachStore();
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

function notifyTaskSubscriber(subscriber, entry) {
  try {
    subscriber.receive(entry);
  } catch (error) {
    subscriber.fail(error);
  }
}

function publish(entry) {
  const key = entry.scope.sessionDir;
  entry.events?.emit("change", entry.record);
  if (!listeners.has(key)) return;
  for (const subscriber of Array.from(listeners.get(key) ?? []))
    notifyTaskSubscriber(subscriber, entry);
}

async function readTransitionConflict(repository, record, error) {
  if (error.code !== "BACKGROUND_TASK_CONFLICT") throw error;
  const latest = await repository.detail(record.taskId);
  if (latest.revision <= record.revision) throw error;
  return latest;
}

async function persistTransition(repository, record, status, result) {
  for (;;) {
    if (isBackgroundTaskTerminal(record.status) || record.status === status) return record;
    if (status === state.OVERDUE && record.status !== state.RUNNING) return record;
    if (status === state.STOPPING && record.status === state.RECONCILING) return record;
    try {
      return await repository.transition(record, status, result);
    } catch (error) {
      record = await readTransitionConflict(repository, record, error);
    }
  }
}

function update(entry, status, result) {
  const operation = entry.transitionTail.then(async () => {
    const prior = entry.record;
    entry.record = await persistTransition(new TaskRepository(entry.scope), prior, status, result);
    if (entry.record.revision === prior.revision + 1 && entry.record.status === status)
      publish(entry);
    return entry.record;
  });
  entry.transitionTail = operation.catch(() => undefined);
  return operation;
}

async function follow(entry, completion) {
  const controlFailure = Promise.withResolvers();
  let unsubscribe;
  const timer = setTimeout(
    async () => {
      if (entry.record.status !== state.RUNNING) return;
      try {
        await update(entry, state.OVERDUE);
      } catch (error) {
        controlFailure.reject(error);
      }
    },
    Math.max(0, entry.record.overdueAt - Date.now()),
  );
  try {
    unsubscribe = subscribeTasks(
      entry.scope,
      (task) => {
        if (task.status === state.STOPPING) void entry.cancel().catch(controlFailure.reject);
      },
      {
        taskId: entry.record.taskId,
        afterRevision: entry.record.revision,
        onError: controlFailure.reject,
      },
    );
    const { status, result } = await Promise.race([completion, controlFailure.promise]);
    if (!isBackgroundTaskTerminal(status))
      throw new Error("Execution returned no terminal evidence");
    await update(entry, status, result);
    return entry.record;
  } catch (error) {
    const cleanup = await Promise.allSettled([Promise.resolve().then(entry.cancel), completion]);
    const latest = await new TaskRepository(entry.scope).detail(entry.record.taskId);
    entry.record = latest;
    if (!isBackgroundTaskTerminal(latest.status) && latest.status !== state.RECONCILING)
      await update(entry, state.RECONCILING);
    throw new AggregateError(
      [error, ...cleanup.filter((item) => item.status === "rejected").map((item) => item.reason)],
      "Background task supervision failed",
    );
  } finally {
    unsubscribe?.();
    clearTimeout(timer);
    try {
      await entry.release?.();
    } finally {
      active.delete(entry.record.taskId);
    }
  }
}

function admissionKey({ turnScopeId, toolCallId }) {
  return JSON.stringify([turnScopeId, toolCallId]);
}

function* sessionAdmissions(session) {
  for (const group of session.values()) yield* group;
}

async function releaseAdmission({ execution, pending, session, key, call }) {
  try {
    if (!pending.backgrounded) await execution.release?.();
  } finally {
    const group = session.get(call);
    group.delete(pending);
    if (!group.size) session.delete(call);
    if (!session.size) admissions.delete(key);
    pending.done.resolve();
  }
}

export async function superviseExecution({ scope, execution, events, foregroundMs, overdueMs }) {
  const identity = requireBackgroundTaskIdentity(scope);
  const key = scope.sessionDir;
  if (!key || drains.has(key)) throw new Error("Session unavailable for managed execution");
  if (closedOwners.has(execution.owner)) throw new Error("Execution owner closed");
  const session = admissions.get(key) ?? new Map();
  admissions.set(key, session);
  const call = admissionKey(identity);
  const group = session.get(call) ?? new Set();
  session.set(call, group);
  const pending = { owner: execution.owner, done: Promise.withResolvers() };
  group.add(pending);
  try {
    return await deliver({ scope, execution, events, foregroundMs, overdueMs, identity, pending });
  } finally {
    await releaseAdmission({ execution, pending, session, key, call });
  }
}

async function deliver({ scope, execution, events, foregroundMs, overdueMs, identity, pending }) {
  for (const delay of [foregroundMs, overdueMs]) {
    if (!Number.isSafeInteger(delay) || delay <= 0 || delay > 2147483647)
      throw new RangeError("Invalid task budget");
  }
  let resource = null;
  const { completion, cancel, ready } = execution.start({
    onResource: (value) => {
      resource = value;
    },
  });
  let cancellation;
  pending.cancel = () => (cancellation ??= Promise.resolve().then(cancel));
  if (ready) {
    const started = await Promise.race([
      ready.then((value) => ({ started: true, resource: value })),
      completion.then(() => ({ started: false })),
    ]);
    if (!started.started) return { kind: "completed", outcome: await completion };
    resource ??= started.resource;
  }
  const startedAt = Date.now();
  const expired = Symbol("foreground deadline");
  let timer;
  let first;
  try {
    first = await Promise.race([
      completion,
      new Promise((resolve) => {
        timer = setTimeout(resolve, foregroundMs, expired);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  if (first !== expired) return { kind: "completed", outcome: first };
  const acceptedAt = Date.now();
  const owner = { ...identity, sessionDir: scope.sessionDir };
  let record;
  try {
    const repository = new TaskRepository(owner);
    record = await repository.accept(identity, {
      startedAt,
      acceptedAt,
      overdueAt: acceptedAt + overdueMs,
      resource,
      supervisorResource: createProcessTreeResource(process.pid),
    });
  } catch (error) {
    const cleanup = await Promise.allSettled([pending.cancel(), completion]);
    throw new AggregateError(
      [error, ...cleanup.filter((item) => item.status === "rejected").map((item) => item.reason)],
      "Task handoff failed",
    );
  }
  const entry = {
    scope: owner,
    owner: pending.owner,
    record,
    events,
    release: execution.release,
    transitionTail: Promise.resolve(),
    cancel: pending.cancel,
  };
  active.set(record.taskId, entry);
  execution.accept?.(record);
  pending.backgrounded = true;
  entry.join = follow(entry, completion);
  void entry.join.catch((error) => events.emit("error", error));
  publish(entry);
  return { kind: "accepted", taskId: record.taskId, acceptedAt };
}

function ownedExecution(scope, taskId) {
  const entry = active.get(taskId);
  if (
    !entry ||
    ["userId", "sessionId", "sessionDir"].some((key) => entry.scope[key] !== scope[key])
  ) {
    throw new Error("No local execution owner for this session task");
  }
  return entry;
}

async function cancelAdmission(entry) {
  await entry.cancel();
  await entry.done.promise;
}

async function closeActiveTask(entry) {
  await stopTask(entry.scope, entry.record.taskId);
  await entry.join;
}

function* allAdmissions() {
  for (const session of admissions.values()) yield* sessionAdmissions(session);
}

export async function closeOwnedTasks(owner) {
  if (!isObjectLike(owner)) throw new TypeError("Task owner is required");
  closedOwners.add(owner);
  const pending = [];
  for (const entry of allAdmissions()) {
    if (entry.owner === owner && !entry.backgrounded) pending.push(cancelAdmission(entry));
  }
  const results = await Promise.allSettled(pending);
  const tasks = Array.from(active.values()).filter((entry) => entry.owner === owner);
  results.push(...(await Promise.allSettled(tasks.map(closeActiveTask))));
  const errors = results.filter((result) => result.status === "rejected");
  if (errors.length)
    throw new AggregateError(
      errors.map((result) => result.reason),
      "Owned background tasks did not settle",
    );
}

export async function stopTask(scope, taskId) {
  const key = JSON.stringify([scope.userId, scope.sessionId, scope.sessionDir, taskId]);
  const existing = stopping.get(key);
  if (existing) return existing;
  const request = stopTaskOnce(scope, taskId);
  stopping.set(key, request);
  try {
    return await request;
  } finally {
    stopping.delete(key);
  }
}

async function stopTaskOnce(scope, taskId) {
  const repository = new TaskRepository(scope);
  const record = await repository.detail(taskId);
  if (isBackgroundTaskTerminal(record.status)) return record;
  if (!hasLocalTaskOwner(scope, taskId)) return stopRemoteTask(scope, record, repository);
  const entry = ownedExecution(scope, taskId);
  const updated = await update(entry, state.STOPPING);
  if (isBackgroundTaskTerminal(updated.status)) return repository.detail(taskId);
  try {
    await entry.cancel();
  } catch (error) {
    if (entry.record.status === state.STOPPING) await update(entry, state.RECONCILING);
    throw error;
  }
  await entry.join;
  return repository.detail(taskId);
}

async function awaitTaskSettlement(scope, taskId) {
  const deadline = Date.now() + TIME_THRESHOLDS.tools.processControlTimeoutMs;
  let record = await new TaskRepository(scope).detail(taskId);
  while (!isBackgroundTaskTerminal(record.status) && Date.now() < deadline)
    record = await waitForTask(scope, taskId, Math.max(1, deadline - Date.now()));
  if (isBackgroundTaskTerminal(record.status)) return record;
  throw new Error("Execution owner has not confirmed cancellation and result settlement");
}

async function stopRemoteTask(scope, record, repository) {
  const taskId = record.taskId;
  const owner = await repository.owner(taskId);
  const latest = await repository.detail(taskId);
  if (isBackgroundTaskTerminal(latest.status)) return latest;
  const live = owner?.supervisorResource && processResourceMatches(owner.supervisorResource);
  if (!live && !owner?.resource)
    throw new Error("No execution resource is available for this session task");
  const stoppingRecord = await persistTransition(repository, latest, state.STOPPING);
  if (isBackgroundTaskTerminal(stoppingRecord.status)) return repository.detail(taskId);
  try {
    if (live) return await awaitTaskSettlement(scope, taskId);
    const evidence = await terminateExecutionResource(owner.resource);
    const cancelled = await persistTransition(repository, stoppingRecord, state.CANCELLED, {
      terminationEvidence: evidence,
    });
    publish({ scope, record: cancelled });
    return repository.detail(taskId);
  } catch (error) {
    const current = await repository.detail(taskId);
    if (current.status === state.STOPPING)
      await persistTransition(repository, current, state.RECONCILING);
    throw error;
  }
}

export async function waitForTask(scope, taskId, waitMs, signal) {
  signal?.throwIfAborted();
  const repository = new TaskRepository(scope);
  const record = await repository.detail(taskId);
  signal?.throwIfAborted();
  if (isBackgroundTaskTerminal(record.status) || !waitMs) return record;
  const { promise, resolve, reject } = Promise.withResolvers();
  const unsubscribe = subscribeTasks(
    scope,
    (task) => {
      if (task.taskId === taskId && task.revision > record.revision) resolve();
    },
    { taskId, afterRevision: record.revision, onError: reject },
  );
  const abort = () => reject(signal.reason);
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(resolve, waitMs);
  try {
    await Promise.race([
      promise,
      repository
        .detail(taskId)
        .then((latest) => (latest.revision === record.revision ? promise : undefined)),
    ]);
    return repository.detail(taskId);
  } finally {
    clearTimeout(timer);
    unsubscribe();
    signal?.removeEventListener("abort", abort);
  }
}

async function reconcile(scope) {
  const repository = new TaskRepository(scope);
  const records = [];
  for (const { task, owner } of await readTaskOwners(scope)) {
    const admitting = admissions.get(scope.sessionDir)?.has(admissionKey(task));
    if (
      admitting ||
      hasLocalTaskOwner(scope, task.taskId) ||
      (owner?.supervisorResource && processResourceMatches(owner.supervisorResource))
    ) {
      records.push(task);
    } else if (owner?.resource && (await executionResourceMatches(owner.resource))) {
      const evidence = await terminateExecutionResource(owner.resource);
      records.push(
        await repository.transition(task, state.FAILED, {
          error: "execution owner recovered and was terminated",
          terminationEvidence: evidence,
        }),
      );
    } else {
      records.push(
        task.status === state.RECONCILING
          ? task
          : await repository.transition(task, state.RECONCILING),
      );
    }
  }
  return records;
}

export async function reconcileUnownedTasks(scope) {
  const key = JSON.stringify([scope.userId, scope.sessionId, scope.sessionDir]);
  if (recovery.has(key)) return recovery.get(key);
  const operation = reconcile(scope);
  recovery.set(key, operation);
  try {
    return await operation;
  } finally {
    recovery.delete(key);
  }
}

export async function drainSessionTasks(scope, remove) {
  const key = scope.sessionDir;
  if (drains.has(key)) throw new Error("Session already draining");
  // Stopping live tasks still needs revision subscriptions until settlement.
  drains.set(key, null);
  try {
    await closeTaskAdmissions(scope);
    const session = admissions.get(key);
    if (session) await Promise.all(Array.from(sessionAdmissions(session), cancelAdmission));
    const tasks = await reconcileUnownedTasks(scope);
    const stopped = await Promise.allSettled(tasks.map((task) => stopTask(scope, task.taskId)));
    const failures = stopped.filter((item) => item.status === "rejected");
    if (failures.length)
      throw new AggregateError(
        failures.map((item) => item.reason),
        "Cannot confirm session tasks have stopped",
      );
    const removalError = new Error("Session unavailable for task subscriptions during removal");
    drains.set(key, removalError);
    failTaskSubscriptions(scope, removalError);
    return await withTaskRemovalBarrier(scope, remove);
  } finally {
    drains.delete(key);
  }
}
