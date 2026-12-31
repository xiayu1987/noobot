/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isBackgroundTaskTerminal, taskActions } from "@noobot/session-protocol";
import { taskQueryCommand } from "./task-presentation.js";
import { CONTEXT_INJECTED_MESSAGE_TYPE as type } from "@noobot/context-protocol/policy/injected-message";
import { tEngine } from "../i18n-adapter.js";
import { appendTurnRuntimeInjectedMessage } from "../turn/turn-context-message-appender.js";
import { readTaskSummaries, withTaskSnapshot } from "./task-repository.js";

const instructionKeys = {
  [type.BACKGROUND_TASKS_PENDING]: "agent.backgroundTasksPending",
  [type.BACKGROUND_TASKS_OVERDUE]: "agent.backgroundTasksOverdue",
  [type.BACKGROUND_TASK_COMPLETED]: "agent.backgroundTaskCompleted",
};

function control(
  runtime,
  tasks,
  { internalType, taskControlKey, userMessageUid, requireFinalReply },
) {
  const query = taskQueryCommand(runtime, "<taskId>");
  const summary = tasks.map((task) => {
    const { taskId, toolName, status, health, operation, startedAt, settledAt } = task;
    const availableActions = taskActions(task);
    return { taskId, toolName, status, health, operation, startedAt, settledAt, availableActions };
  });
  const canStop = summary.some(({ availableActions }) =>
    availableActions.some((action) => action === "stop" || action === "retry_stop"),
  );
  return {
    taskControlKey,
    ...(userMessageUid ? { taskControlUserMessageUid: userMessageUid } : {}),
    internalType,
    content: JSON.stringify({
      controlKey: taskControlKey,
      type: internalType,
      tasks: summary,
      query,
      ...(canStop ? { stop: `${query} --stop normal` } : {}),
      instruction: [
        tEngine(runtime, instructionKeys[internalType]),
        ...(requireFinalReply ? [tEngine(runtime, "agent.backgroundTaskFinalReply")] : []),
      ].join("\n"),
    }),
  };
}

function planSnapshotControls(runtime, tasks, { ending = false, userMessageUid } = {}) {
  if (!tasks.length) return [];
  const planned = [];
  function schedule(internalType, key, group) {
    const taskControlKey = `${internalType}:${key}`;
    if (runtime.currentTurnMessages.readByTaskControlKey(taskControlKey)) return;
    const requireFinalReply = ending && !userMessageUid;
    planned.push(
      control(runtime, group, { internalType, taskControlKey, userMessageUid, requireFinalReply }),
    );
  }
  if (userMessageUid) {
    schedule(type.BACKGROUND_TASKS_OVERDUE, userMessageUid, tasks);
    return planned;
  }
  const pending = [];
  for (const task of tasks) {
    if (isBackgroundTaskTerminal(task.status))
      schedule(type.BACKGROUND_TASK_COMPLETED, task.taskId, [task]);
    else if (ending) pending.push(task);
  }
  if (pending.length)
    schedule(type.BACKGROUND_TASKS_PENDING, runtime.systemRuntime.turnScopeId, pending);
  return planned;
}

export async function planTaskControls(runtime, { ending = false, userMessageUid } = {}) {
  const scope = runtime.systemRuntime;
  if (!scope?.sessionDir) return [];
  const { turnScopeId } = scope;
  if (!turnScopeId) throw new TypeError("Task control requires turn identity");
  const tasks = await readTaskSummaries(
    scope,
    userMessageUid ? { status: "overdue" } : { turnScopeId },
  );
  return planSnapshotControls(runtime, tasks, { ending, userMessageUid });
}

export async function arbitrateTaskCompletion(runtime, { allowTaskReview }) {
  const decide = (tasks) => {
    const controls = allowTaskReview ? planSnapshotControls(runtime, tasks, { ending: true }) : [];
    if (controls.length) return { controls, sealed: false };
    return { controls, sealed: runtime.sealUserInterjectionQueueIfEmpty() };
  };
  const scope = runtime.systemRuntime;
  if (!scope?.sessionDir) return decide([]);
  return withTaskSnapshot(scope, { turnScopeId: scope.turnScopeId }, decide);
}

export function appendTaskControls(runtime, planned, append = appendTurnRuntimeInjectedMessage) {
  if (!planned.length) return;
  for (const item of planned) {
    if (!runtime.currentTurnMessages.readByTaskControlKey(item.taskControlKey))
      append({ runtime, ...item });
  }
}
