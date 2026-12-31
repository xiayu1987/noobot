/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { projectTaskSummary, taskActions } from "@noobot/session-protocol";
import { TaskRepository } from "./task-repository.js";
import { stopTask, waitForTask } from "./task-supervisor.js";

const MAX_WAIT_MS = 30000;

function detail(task) {
  return { task: { ...task, availableActions: taskActions(task) } };
}

async function queryTask(scope, { id, stop, "wait-ms": wait }, signal) {
  if (stop !== undefined) {
    if (wait !== undefined) throw new TypeError("Use --stop without --wait-ms");
    if (stop !== "normal" && stop !== "force")
      throw new TypeError("Expected --stop normal or force");
    signal?.throwIfAborted();
    return detail(await stopTask(scope, id, { force: stop === "force" }));
  }
  if (wait !== undefined && (!/^[1-9]\d*$/.test(wait) || Number(wait) > MAX_WAIT_MS)) {
    throw new RangeError(`--wait-ms must be an integer between 1 and ${MAX_WAIT_MS}`);
  }
  return detail(await waitForTask(scope, id, wait === undefined ? 0 : Number(wait), { signal }));
}

export async function queryTasks(scope, options, signal) {
  const { id, status, scope: selection, "wait-ms": wait, stop } = options;
  if (stop !== undefined && !id) throw new TypeError("--stop requires --id");
  if (id !== undefined) {
    if (!id || selection !== undefined || status !== undefined)
      throw new TypeError("Use --id without list filters");
    return queryTask(scope, options, signal);
  }
  if (wait !== undefined) throw new TypeError("--wait-ms requires --id");
  if (selection !== undefined && (selection !== "turn" || !scope.turnScopeId))
    throw new TypeError("Expected --scope turn with active turn");
  const repository = new TaskRepository(scope);
  const tasks = await repository.list({
    status,
    turnScopeId: selection ? scope.turnScopeId : undefined,
  });
  return { tasks: tasks.map(projectTaskSummary) };
}
