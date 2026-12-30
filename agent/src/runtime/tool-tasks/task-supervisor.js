/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createTaskActivity, trackActivity, redactText } from "./task-activity.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { watch } from "node:fs";
import { filePath as path } from "@noobot/path-resolver";
import {
  BACKGROUND_TASK_STATE as state,
  projectTaskSummary,
  isBackgroundTaskTerminal,
  requireBackgroundTaskIdentity,
  requireBackgroundTaskHistory,
  taskAtRevision,
} from "@noobot/session-protocol";
import {
  TaskRepository,
  readTaskSummaries,
  readTaskChanges,
  closeTaskAdmissions,
  withTaskRemovalBarrier,
} from "./task-repository.js";
import { createProcessTreeResource } from "@noobot/platform-compatibility/process";
import { retainTaskNotifications } from "./task-notifications.js";
import { createTaskManagement } from "./task-management.js";
import { isFunction, isObjectLike } from "@noobot/shared/value";

const admissions = new Map();
const closedOwners = new WeakSet();
const drains = new Map();
const recovery = new Map();

const active = new Map();
const listeners = new Map();
const storeWatchers = new Map();
const {
  stopTask,
  reconcileTask,
  reconcile,
  recover,
  dispatch,
  schedule,
  observe,
  forget,
  drainObservations,
} = createTaskManagement({
  removing: (scope) => Boolean(drains.get(scope.sessionDir)),
  local: (scope, id) => (hasLocalTaskOwner(scope, id) ? active.get(id) : null),
  admitting: (scope, task) => admissions.get(scope.sessionDir)?.has(admissionKey(task)),
  publish,
  waitForTask,
});
export { stopTask, reconcileTask };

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
  const activityVersions = new Map(
    snapshot?.tasks.map((task) => [task.taskId, task.activityRevision ?? 0]),
  );
  const revisions = new Map(snapshot?.tasks.map((task) => [task.taskId, task.revision]));
  let closed = false;
  const receive = (entry) => {
    if (
      !closed &&
      scope.userId === entry.scope.userId &&
      scope.sessionId === entry.scope.sessionId &&
      (taskId === undefined || entry.record.taskId === taskId) &&
      (entry.record.revision > (revisions.get(entry.record.taskId) ?? afterRevision) ||
        (snapshot &&
          entry.record.revision === revisions.get(entry.record.taskId) &&
          entry.record.activityRevision > (activityVersions.get(entry.record.taskId) ?? 0)))
    ) {
      activityVersions.set(entry.record.taskId, entry.record.activityRevision ?? 0);
      revisions.set(entry.record.taskId, entry.record.revision);
      listener(entry.record);
    }
  };
  const subscriber = {
    receive,
    includeActivity: Boolean(snapshot),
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
    ensureTaskStoreWatch(scope, snapshot);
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
      await replaySnapshotChanges(scope, snapshot, subscriber);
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

async function replaySnapshotChanges(scope, snapshot, subscriber) {
  let { sequence, activitySequence = 0 } = snapshot;
  while (true) {
    const batch = await readTaskChanges(scope, sequence, undefined, activitySequence);
    activitySequence = batch.activitySequence ?? activitySequence;
    for (const record of batch.changes) notifyTaskSubscriber(subscriber, { scope, record });
    if (batch.sequence === sequence || !listeners.get(scope.sessionDir)?.has(subscriber)) return;
    sequence = batch.sequence;
  }
}

function replayTaskHistory(scope, record, subscriber) {
  for (const change of requireBackgroundTaskHistory(record))
    notifyTaskSubscriber(subscriber, {
      scope,
      record: taskAtRevision(record, change.revision),
    });
}

function failTaskSubscriptions(scope, error) {
  for (const subscriber of Array.from(listeners.get(scope.sessionDir) ?? []))
    subscriber.fail(error);
}

function createTaskRefresh(scope, isClosed, snapshot) {
  let running = false;
  let rerun = false;
  let { sequence = 0, activitySequence = 0 } = snapshot ?? {};
  const read = async () => {
    rerun = false;
    const activities = Array.from(listeners.get(scope.sessionDir) ?? []).some(
      (subscriber) => subscriber.includeActivity,
    );
    const batch = await readTaskChanges(
      scope,
      sequence,
      undefined,
      activities ? activitySequence : undefined,
    );
    activitySequence = batch.activitySequence ?? activitySequence;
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

function ensureTaskStoreWatch(scope, snapshot) {
  const key = scope.sessionDir;
  const existing = storeWatchers.get(key);
  if (existing) return void existing.refresh();
  let closed = false;
  let taskWatcher;
  const refresh = createTaskRefresh(scope, () => closed, snapshot);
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
  if (isBackgroundTaskTerminal(entry.record.status)) forget(entry.scope, entry.record.taskId);
  else if (
    entry.record.revision === 1 &&
    !hasLocalTaskOwner(entry.scope, entry.record.taskId) &&
    Array.from(listeners.get(key) ?? []).some((subscriber) => subscriber.includeActivity)
  )
    void observe(entry.scope, entry.record).catch((error) => process.emitWarning(error));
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

async function persistTransition(repository, record, { status, result, activity }) {
  for (;;) {
    if (isBackgroundTaskTerminal(record.status)) return { record, committed: false };
    if (status.health === "overdue" && (record.health === "overdue" || record.status !== "running"))
      return { record, committed: false };
    try {
      const next = await repository.transition(record, status, result, activity);
      return { record: next, committed: true };
    } catch (error) {
      record = await readTransitionConflict(repository, record, error);
    }
  }
}

function update(entry, status, result) {
  const operation = entry.transitionTail.then(async () => {
    const transition = await persistTransition(new TaskRepository(entry.scope), entry.record, {
      status,
      result,
      activity: entry.activity.snapshot(),
    });
    entry.record = transition.record;
    if (transition.committed) publish(entry);
    else if (isBackgroundTaskTerminal(entry.record.status)) {
      forget(entry.scope, entry.record.taskId);
    }
    return entry.record;
  });
  entry.transitionTail = operation.catch(() => undefined);
  return operation;
}

async function follow(entry, completion) {
  const untrack = trackActivity(entry);
  const reportControlError = (error) => entry.events.emit("error", error);
  let unsubscribe;
  let retry;
  const acceptedRevision = entry.record.revision;
  let attempts = 0;
  let closed = false;
  function reconnect(error) {
    if (closed || drains.get(entry.scope.sessionDir)) return;
    process.emitWarning(error);
    const delay = Math.min(
      TIME_THRESHOLDS.tools.taskStopMs / 4,
      (TIME_THRESHOLDS.tools.taskStopMs / 32) * 2 ** Math.min(attempts++, 3),
    );
    retry = setTimeout(watchControl, delay);
    retry.unref();
  }
  function watchControl() {
    if (closed) return;
    try {
      unsubscribe = subscribeTasks(
        entry.scope,
        (task) => {
          if (task.operation === "stopping") void entry.onControl(task);
        },
        { taskId: entry.record.taskId, afterRevision: acceptedRevision, onError: reconnect },
      );
    } catch (error) {
      reconnect(error);
    }
  }
  const timer = setTimeout(
    async () => {
      if (entry.record.status !== state.RUNNING) return;
      try {
        const task = await update(entry, { health: "overdue" });
        if (entry.resource && task.status === state.RUNNING && task.operation === "idle") {
          await recover(entry.scope, task);
        }
      } catch (error) {
        reportControlError(error);
      }
    },
    Math.max(0, entry.record.overdueAt - Date.now()),
  );
  try {
    watchControl();
    const { status, result } = await completion;
    if (!isBackgroundTaskTerminal(status))
      throw new Error("Execution returned no terminal evidence");
    await update(entry, status, result);
    return entry.record;
  } catch (error) {
    const current = await new TaskRepository(entry.scope).detail(entry.record.taskId);
    if (!isBackgroundTaskTerminal(current.status)) {
      await update(entry, {
        status: "unknown",
        health: "disconnected",
        operation: current.stopRequestedAt ? "stop_failed" : "reconcile_failed",
        reason: "disconnected",
        canStop: false,
        canForce: false,
        deadlineAt: null,
      });
      schedule(entry.scope, entry.record);
    }
    throw error;
  } finally {
    closed = true;
    clearTimeout(retry);
    entry.notifications.release();
    untrack();
    unsubscribe?.();
    clearTimeout(timer);
    try {
      await entry.release?.();
    } finally {
      active.delete(entry.record.taskId);
      entry.releaseRuntime?.();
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
  pending.cancel = undefined;
  try {
    if (!pending.entry) await execution.release?.();
    pending.done.resolve();
  } catch (error) {
    pending.done.resolve({ error });
    throw error;
  } finally {
    const group = session.get(call);
    group.delete(pending);
    if (!group.size) session.delete(call);
    if (!session.size) admissions.delete(key);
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
  const activity = createTaskActivity();
  let cwd;
  let resource = null;
  const { completion, cancel, ready } = execution.start({
    onOutput: activity.onOutput,
    onProgress: activity.onProgress,
    onResource: (value, dir) => {
      cwd = dir;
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
  let notifications;
  try {
    notifications = await retainTaskNotifications(owner.sessionDir, () =>
      storeWatchers.get(owner.sessionDir)?.refresh(),
    );
    const repository = new TaskRepository(owner);
    record = await repository.accept(identity, {
      startedAt,
      acceptedAt,
      overdueAt: acceptedAt + overdueMs,
      resource,
      supervisorResource: createProcessTreeResource(process.pid),
      notificationId: notifications.notificationId,
      executionDeadlineAt: startedAt + TIME_THRESHOLDS.tools.managedExecutionDeadlineMs,
      activity: activity.snapshot(),
      environment: resource?.kind === "docker-exec" ? "Docker" : process.platform,
      cwd: redactText(cwd),
      title: scope.taskTitle,
      purpose: scope.taskPurpose,
    });
  } catch (error) {
    notifications?.release();
    const cleanup = await Promise.allSettled([pending.cancel(), completion]);
    throw new AggregateError(
      [error, ...cleanup.filter((item) => item.status === "rejected").map((item) => item.reason)],
      "Task handoff failed",
    );
  }
  const entry = {
    scope: owner,
    notifications,
    activity,
    resource,
    owner: pending.owner,
    record,
    events,
    release: execution.release,
    transitionTail: Promise.resolve(),
    cancel,
  };
  active.set(record.taskId, entry);
  entry.onControl = (task) =>
    dispatch(entry, task).catch((error) => entry.events.emit("error", error));
  execution.accept?.(record);
  pending.entry = entry;
  entry.releaseRuntime = pending.owner?.retainBackgroundTask?.();
  entry.join = follow(entry, completion);
  void entry.join.catch((error) => events.emit("error", error));
  publish(entry);
  return { kind: "accepted", taskId: record.taskId, acceptedAt, task: projectTaskSummary(record) };
}

async function cancelAdmission(pending) {
  if (!pending.entry) await pending.cancel?.();
  const failure = await pending.done.promise;
  if (failure) throw failure.error;
}

async function closeTask(scope, taskId, entry) {
  if (!entry || !isBackgroundTaskTerminal(entry.record.status)) {
    const task = await stopTask(scope, taskId);
    if (!isBackgroundTaskTerminal(task.status)) throw new Error("Task did not stop");
  }
  if (entry) await entry.join;
}

function* allAdmissions() {
  for (const session of admissions.values()) yield* sessionAdmissions(session);
}

async function drainTasks({ pending, matches, scope, message }) {
  const entriesToJoin = new Map();
  for (const [id, entry] of active) {
    if (matches(entry)) entriesToJoin.set(id, entry);
  }
  if (scope) await closeTaskAdmissions(scope);
  const results = await Promise.allSettled(pending.map(cancelAdmission));
  for (const { entry } of pending) {
    if (entry) entriesToJoin.set(entry.record.taskId, entry);
  }
  const ids = new Set(entriesToJoin.keys());
  if (scope) {
    for (const task of await reconcileUnownedTasks(scope)) ids.add(task.taskId);
  }
  const closing = Array.from(ids, (id) => {
    const entry = entriesToJoin.get(id);
    return closeTask(entry ? entry.scope : scope, id, entry);
  });
  results.push(...(await Promise.allSettled(closing)));
  const errors = results.filter((result) => result.status === "rejected");
  if (errors.length)
    throw new AggregateError(
      errors.map((result) => result.reason),
      message,
    );
}

export async function closeOwnedTasks(owner) {
  if (!isObjectLike(owner)) throw new TypeError("Task owner is required");
  closedOwners.add(owner);
  const matches = (entry) => entry.owner === owner;
  await drainTasks({
    pending: Array.from(allAdmissions()).filter(matches),
    matches,
    message: "Owned background tasks did not settle",
  });
}

export async function waitForTask(scope, taskId, waitMs, { signal, expectedRevision } = {}) {
  signal?.throwIfAborted();
  const repository = new TaskRepository(scope);
  const record = await repository.detail(taskId);
  signal?.throwIfAborted();
  if (
    isBackgroundTaskTerminal(record.status) ||
    !waitMs ||
    (expectedRevision !== undefined && record.revision !== expectedRevision)
  )
    return record;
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

function recoveryKey(scope) {
  return JSON.stringify([scope.userId, scope.sessionId, scope.sessionDir]);
}

export async function reconcileUnownedTasks(scope) {
  const removalError = drains.get(scope.sessionDir);
  if (removalError) throw removalError;
  const key = recoveryKey(scope);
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
  drains.set(key, null);
  try {
    const session = admissions.get(key);
    await drainTasks({
      scope,
      pending: session ? Array.from(sessionAdmissions(session)) : [],
      matches: (entry) => hasLocalTaskOwner(scope, entry.record.taskId),
      message: "Cannot confirm session tasks have stopped",
    });
    const removalError = new Error("Session unavailable for task subscriptions during removal");
    drains.set(key, removalError);
    failTaskSubscriptions(scope, removalError);
    await Promise.all([recovery.get(recoveryKey(scope)), drainObservations(scope)]);
    return await withTaskRemovalBarrier(scope, remove);
  } finally {
    drains.delete(key);
  }
}
