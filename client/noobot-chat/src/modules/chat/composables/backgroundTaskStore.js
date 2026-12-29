/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { SESSION_EVENT } from "@noobot/agent-transport-protocol";
import { TASK_HANDOFF } from "@noobot/session-protocol";

export function createBackgroundTaskStore(owner, sessionId, rows, onSettlement) {
  const tasks = new Map();
  const removed = new Set();
  const concurrent = new Set();
  function begin() {
    concurrent.clear();
  }
  function pruneMissingTasks(snapshot) {
    const present = new Set(snapshot.map((task) => task.taskId));
    for (const id of tasks.keys()) {
      if (present.has(id) || concurrent.has(id)) continue;
      tasks.delete(id);
      removed.add(id);
    }
  }
  function apply(type, payload) {
    let settled = false;
    function merge(task) {
      if (task.userId !== owner || task.sessionId !== sessionId || removed.has(task.taskId))
        return false;
      const previous = tasks.get(task.taskId);
      if (previous?.revision > task.revision) return false;
      if (
        previous?.revision === task.revision &&
        !((task.activityRevision ?? 0) > (previous.activityRevision ?? 0))
      )
        return false;
      if (previous?.title && !task.title) task = { ...task, title: previous.title };
      tasks.set(task.taskId, task);
      if (task.settledAt !== null) settled = true;
      return true;
    }
    if (type === SESSION_EVENT.SNAPSHOT) {
      const snapshot = payload.tasks.filter(
        (task) => task.userId === owner && task.sessionId === sessionId,
      );
      pruneMissingTasks(snapshot);
      for (const task of snapshot) {
        removed.delete(task.taskId);
        merge(task);
      }
      concurrent.clear();
    } else if (type === SESSION_EVENT.REMOVE) {
      removed.add(payload.taskId);
      if (!tasks.delete(payload.taskId)) return;
    } else if (type === SESSION_EVENT.UPSERT || type === TASK_HANDOFF) {
      if (!merge(payload)) return;
      if (type === TASK_HANDOFF) concurrent.add(payload.taskId);
    } else return;
    rows.value = [...tasks.values()].sort((a, b) => b.acceptedAt - a.acceptedAt);
    if (settled) onSettlement(sessionId);
  }
  return { begin, apply };
}
