/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { randomUUID } from "node:crypto";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import {
  backgroundTaskProcess,
  taskActions,
  isBackgroundTaskTerminal as terminal,
} from "@noobot/session-protocol";
import {
  processResourceMatches,
  stopIdentifiedWindowsTree,
} from "@noobot/platform-compatibility/process";
import { executionResourceMatches, terminateExecutionResource } from "./execution-resource.js";
import { notifyTaskOwner, observeTaskOwner } from "./task-notifications.js";
import { TaskRepository, readTaskOwners } from "./task-repository.js";

const stopping = new Map();
const pending = (task) => ["stopping", "reconciling"].includes(task.operation);
const keyOf = (scope, id) => JSON.stringify([scope.userId, scope.sessionId, scope.sessionDir, id]);
const policy = () => TIME_THRESHOLDS.tools;
const timeout = Symbol("deadline");

async function bounded(operation, deadline) {
  let timer;
  try {
    return await Promise.race([
      operation,
      new Promise((resolve) => {
        timer = setTimeout(resolve, Math.max(0, deadline - Date.now()), timeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function safeResource(owner) {
  const target = backgroundTaskProcess(owner?.resource);
  return target && ![process.pid, process.ppid, owner.supervisorResource?.pid].includes(target.pid);
}
async function evidence(owner, entry, deadline) {
  try {
    if (!owner?.resource) return entry ? "responsive" : "disconnected";
    if (!safeResource(owner)) return "identity";
    const verified = await bounded(executionResourceMatches(owner.resource), deadline);
    if (verified === timeout) return "unresponsive";
    if (verified) return "alive";
    return "missing";
  } catch (error) {
    process.emitWarning(error);
    return "unresponsive";
  }
}
function assessment(record, proof) {
  const running = ["alive", "responsive"].includes(proof);
  const failed = Boolean(record.stopRequestedAt);
  let health = proof === "unresponsive" ? "unresponsive" : "disconnected";
  if (running) health = Date.now() >= record.overdueAt ? "overdue" : "healthy";
  const canStop = running;
  const runningReason = failed ? "still_running" : null;
  const operation = running ? "idle" : "reconcile_failed";
  return {
    status: running ? "running" : "unknown",
    health,
    operation: failed ? "stop_failed" : operation,
    reason: running ? runningReason : proof,
    checkedAt: Date.now(),
    deadlineAt: null,
    canStop,
    canForce: proof === "alive",
  };
}

function remoteSupervisorAlive(owner) {
  const supervisor = owner?.supervisorResource;
  return Boolean(
    supervisor && supervisor.pid !== process.pid && processResourceMatches(supervisor),
  );
}

function createTaskObservation({ local, admitting, recover, removing }) {
  const observed = new Map();
  const scheduled = new Map();
  const inFlight = new Map();
  async function track(scope, operation) {
    const key = scope.sessionDir;
    const jobs = inFlight.get(key) ?? new Set();
    inFlight.set(key, jobs);
    jobs.add(operation);
    try {
      return await operation;
    } finally {
      jobs.delete(operation);
      if (!jobs.size) inFlight.delete(key);
    }
  }
  function cancelRetry(key) {
    clearTimeout(scheduled.get(key)?.timer);
    scheduled.delete(key);
  }
  async function drainObservations(scope) {
    for (const [key, watch] of observed) {
      if (watch.sessionDir === scope.sessionDir) unwatch(key);
    }
    for (const [key, retry] of scheduled) {
      if (retry.sessionDir === scope.sessionDir) cancelRetry(key);
    }
    const jobs = inFlight.get(scope.sessionDir);
    if (jobs) await Promise.all(jobs);
  }
  function forget(scope, id) {
    const key = keyOf(scope, id);
    unwatch(key);
    cancelRetry(key);
  }
  function unwatch(key) {
    const watch = observed.get(key);
    clearTimeout(watch?.timer);
    watch?.unsubscribe?.();
    observed.delete(key);
  }
  async function observe(scope, task, owner, remoteAlive) {
    const key = keyOf(scope, task.taskId);
    if (
      removing(scope) ||
      terminal(task.status) ||
      observed.has(key) ||
      local(scope, task.taskId) ||
      admitting(scope, task)
    )
      return;
    owner ??= await track(scope, new TaskRepository(scope).owner(task.taskId));
    if (!owner || removing(scope) || observed.has(key) || local(scope, task.taskId)) return;
    const watch = { sessionDir: scope.sessionDir };
    observed.set(key, watch);
    async function check() {
      if (observed.get(key) !== watch) return;
      try {
        const current = await new TaskRepository(scope).detail(task.taskId);
        if (observed.get(key) !== watch) return;
        if (terminal(current.status)) {
          forget(scope, task.taskId);
          return;
        }
        await recover(scope, current);
      } catch (error) {
        if (error instanceof RangeError || ["ENOENT", "ENOTDIR"].includes(error.code))
          return forget(scope, task.taskId);
        process.emitWarning(error);
      }
    }
    if (owner.notificationId && (remoteAlive ?? remoteSupervisorAlive(owner))) {
      watch.unsubscribe = observeTaskOwner(owner.notificationId, async () => {
        watch.unsubscribe = undefined;
        await track(scope, check());
        if (!watch.timer && observed.get(key) === watch) observed.delete(key);
      });
    }
    const now = Date.now();
    const deadlines = [task.overdueAt, task.executionDeadlineAt]
      .filter((time) => time > now)
      .sort((left, right) => left - right);
    function arm() {
      if (observed.get(key) !== watch) return;
      const next = deadlines.shift();
      if (!next) {
        watch.timer = undefined;
        if (!watch.unsubscribe) observed.delete(key);
        return;
      }
      watch.timer = setTimeout(
        async () => {
          await track(scope, check());
          arm();
        },
        Math.max(1, next - Date.now()),
      );
      watch.timer.unref();
    }
    arm();
  }
  function schedule(scope, task, delay = policy().taskRecoveryMs, options = {}) {
    const key = keyOf(scope, task.taskId);
    cancelRetry(key);
    if (
      removing(scope) ||
      terminal(task.status) ||
      (!pending(task) && task.status === "running" && !options.reviewResource) ||
      delay > policy().taskRecoveryMs * 16
    )
      return;
    const ms =
      pending(task) && !options.retryRead ? Math.max(0, task.deadlineAt - Date.now()) : delay;
    async function retry() {
      scheduled.delete(key);
      try {
        const latest = await new TaskRepository(scope).detail(task.taskId);
        if (terminal(latest.status)) forget(scope, latest.taskId);
        else await recover(scope, latest, { delay: pending(task) ? undefined : delay * 2 });
      } catch (error) {
        if (["ENOENT", "ENOTDIR"].includes(error.code) || error instanceof RangeError) return;
        process.emitWarning(error);
        if (!scheduled.has(key)) schedule(scope, task, delay * 2, { ...options, retryRead: true });
      }
    }
    const timer = setTimeout(() => track(scope, retry()), ms);
    timer.unref();
    scheduled.set(key, { timer, sessionDir: scope.sessionDir });
  }
  const queued = (scope, task) => !pending(task) && scheduled.has(keyOf(scope, task.taskId));
  return { observe, forget, schedule, queued, drainObservations };
}

export function createTaskManagement({ local, publish, waitForTask, admitting, removing }) {
  const { observe, forget, schedule, queued, drainObservations } = createTaskObservation({
    local,
    admitting,
    recover,
    removing,
  });
  async function write(scope, record, change, result) {
    const repository = new TaskRepository(scope);
    try {
      const task = await repository.transition(record, change, result);
      publish({ scope, record: task });
      return task;
    } catch (error) {
      if (error.code !== "BACKGROUND_TASK_CONFLICT") throw error;
      return repository.detail(record.taskId);
    }
  }
  async function finish(scope, task, proof, delay) {
    const repo = new TaskRepository(scope);
    for (;;) {
      const current = await repo.detail(task.taskId);
      if (
        terminal(current.status) ||
        current.operationId !== task.operationId ||
        current.operation !== task.operation
      )
        return current;
      const patch = assessment(current, proof);
      const reviewResource =
        proof === "alive" && (patch.health === "overdue" || patch.operation === "stop_failed");
      if (
        !pending(current) &&
        Object.entries(patch).every(([key, value]) => key === "checkedAt" || current[key] === value)
      ) {
        schedule(scope, current, delay, { reviewResource });
        return current;
      }
      const next = await write(scope, current, patch);
      if (
        next.operation === task.operation &&
        pending(next) &&
        next.operationId === task.operationId
      )
        continue;
      schedule(scope, next, delay, { reviewResource });
      return next;
    }
  }
  async function recover(scope, task, { delay, owner, remoteAlive } = {}) {
    if (admitting(scope, task)) return task;
    const entry = local(scope, task.taskId);
    if (pending(task) && task.deadlineAt > Date.now()) {
      if (task.operation === "stopping" && entry) void entry.onControl(task);
      schedule(scope, task);
      return task;
    }
    if (entry && task.operation === "idle" && (task.health !== "overdue" || !entry.resource))
      return task;
    owner ??= await new TaskRepository(scope).owner(task.taskId);
    if (
      !entry &&
      task.operation === "idle" &&
      task.status === "running" &&
      !owner?.resource &&
      (remoteAlive ?? remoteSupervisorAlive(owner))
    )
      return task;
    const deadline = pending(task) ? task.deadlineAt : Date.now() + policy().taskReconcileMs;
    const proof = await evidence(owner, entry, deadline);
    return finish(scope, task, proof, delay);
  }
  const { dispatch, stopTask } = createStopController({
    local,
    write,
    finish,
    recover,
    schedule,
    waitForTask,
  });
  async function reconcileTask(scope, id) {
    const repo = new TaskRepository(scope);
    const current = await repo.detail(id);
    if (terminal(current.status)) return current;
    if (pending(current)) return recover(scope, current);
    const operationId = randomUUID(),
      start = Date.now(),
      budget = policy().taskReconcileMs;
    const request = await write(scope, current, {
      operation: "reconciling",
      reason: null,
      operationId,
      deadlineAt: start + budget,
    });
    if (request.operationId !== operationId) return request;
    schedule(scope, request);
    let proof = "unresponsive";
    let cursor = request.revision;
    for (const fraction of [0, 2, 5, 10, 20, 30]) {
      const next = start + Math.round((budget * fraction) / 30);
      if (next > Date.now())
        await waitForTask(scope, id, next - Date.now(), { expectedRevision: cursor });
      const latest = await repo.detail(id);
      cursor = latest.revision;
      if (latest.operationId !== operationId || latest.operation !== "reconciling") return latest;
      proof = await evidence(await repo.owner(id), local(scope, id), request.deadlineAt);
      if (["alive", "responsive", "identity"].includes(proof) || Date.now() >= request.deadlineAt)
        break;
    }
    return finish(scope, request, proof);
  }
  async function reconcile(scope) {
    const records = [];
    for (const { task, owner } of await readTaskOwners(scope)) {
      const remoteAlive = remoteSupervisorAlive(owner);
      const current = queued(scope, task)
        ? task
        : await recover(scope, task, { owner, remoteAlive });
      records.push(current);
      await observe(scope, current, owner, remoteAlive);
    }
    return records;
  }
  return {
    stopTask,
    reconcileTask,
    reconcile,
    recover,
    dispatch,
    schedule,
    observe,
    forget,
    drainObservations,
  };
}

function isUnboundWindowsTree(resource) {
  return resource?.platform === "win32" && !resource.jobId;
}

function createStopController({ local, write, finish, recover, schedule, waitForTask }) {
  async function dispatch(entry, task) {
    if (entry.requestId === task.operationId || task.deadlineAt <= Date.now()) return;
    entry.requestId = task.operationId;
    try {
      const current = await new TaskRepository(entry.scope).detail(task.taskId);
      if (
        current.operation !== "stopping" ||
        current.operationId !== task.operationId ||
        current.deadlineAt <= Date.now()
      )
        return;
      await entry.cancel(task.force);
    } catch {
      await recoverFailedStop(entry.scope, task);
    }
  }
  async function recoverFailedStop(scope, task) {
    const owner = await new TaskRepository(scope).owner(task.taskId);
    return finish(scope, task, await evidence(owner, local(scope, task.taskId), task.deadlineAt));
  }
  async function wait(scope, task, notificationId) {
    let latest = task;
    const start = Date.now();
    const budget = task.deadlineAt - start;
    const notifications = notificationId ? [0, 0.25, 0.5] : [];
    while (
      latest.operationId === task.operationId &&
      pending(latest) &&
      Date.now() < task.deadlineAt
    ) {
      if (notifications.length && Date.now() >= start + budget * notifications[0]) {
        notifications.shift();
        notifyTaskOwner(notificationId, task.deadlineAt);
      }
      const next = start + Math.ceil(budget * (notifications[0] ?? 1));
      latest = await waitForTask(scope, task.taskId, Math.max(1, next - Date.now()), {
        expectedRevision: latest.revision,
      });
    }
    if (pending(latest) && latest.operationId === task.operationId)
      return recoverFailedStop(scope, latest);
    return latest;
  }
  async function forceRemote(scope, request, owner, repo) {
    const { resource, supervisorResource } = owner;
    const { taskId, operationId, deadlineAt } = request;
    if ((await evidence(owner, null, deadlineAt)) !== "alive")
      return recoverFailedStop(scope, request);
    const latest = await repo.detail(taskId);
    if (latest.operationId !== operationId || latest.operation !== "stopping") return latest;
    if (deadlineAt <= Date.now()) return recoverFailedStop(scope, latest);
    const action = isUnboundWindowsTree(resource)
      ? stopIdentifiedWindowsTree(resource, {
          timeoutMs: deadlineAt - Date.now(),
          supervisorPid: supervisorResource?.pid,
        })
      : terminateExecutionResource(resource);
    const confirmation = await bounded(action, deadlineAt);
    if (confirmation === timeout || !confirmation.confirmedExited) return wait(scope, request);
    const last = await repo.detail(taskId);
    if (last.operation !== "stopping" || last.operationId !== operationId) return last;
    await write(scope, last, "cancelled", { terminationEvidence: confirmation });
    return repo.detail(taskId);
  }

  async function requestRemoteStop(scope, request, owner, repo) {
    try {
      const supervisorLive =
        owner.supervisorResource && processResourceMatches(owner.supervisorResource);
      if (request.force && (!supervisorLive || isUnboundWindowsTree(owner.resource)))
        return await forceRemote(scope, request, owner, repo);
      if (supervisorLive) return wait(scope, request, owner.notificationId);
    } catch (error) {
      process.emitWarning(error);
    }
    return recoverFailedStop(scope, request);
  }

  async function stopOnce(scope, id, { force = false }) {
    const repo = new TaskRepository(scope);
    const task = await repo.detail(id);
    if (terminal(task.status)) return task;
    if (pending(task))
      return task.deadlineAt > Date.now() ? wait(scope, task) : recover(scope, task);
    const entry = local(scope, id);
    const owner = await repo.owner(id);
    const stopAction = task.stopRequestedAt ? "retry_stop" : "stop";
    if (!taskActions(task).includes(force ? "force_stop" : stopAction))
      throw new Error("Task stop unavailable");
    if (!entry && !owner?.resource && !owner?.supervisorResource)
      throw new Error("No execution owner");
    const now = Date.now(),
      operationId = randomUUID();
    const request = await write(scope, task, {
      operation: "stopping",
      operationId,
      stopRequestedAt: now,
      reason: null,
      force,
      deadlineAt: now + (force ? policy().taskForceMs : policy().taskStopMs),
    });
    if (request.operationId !== operationId) {
      if (pending(request)) return wait(scope, request);
      if (request.stopRequestedAt !== task.stopRequestedAt || terminal(request.status))
        return repo.detail(id);
      return stopOnce(scope, id, { force });
    }
    schedule(scope, request);
    if (!entry) return requestRemoteStop(scope, request, owner, repo);
    void entry.onControl(request);
    return wait(scope, request);
  }
  async function stopTask(scope, id, options = {}) {
    const key = keyOf(scope, id);
    if (stopping.has(key)) return stopping.get(key);
    const result = stopOnce(scope, id, options);
    stopping.set(key, result);
    try {
      return await result;
    } finally {
      stopping.delete(key);
    }
  }
  return { dispatch, stopTask };
}
