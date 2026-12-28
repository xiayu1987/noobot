/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TaskRepository } from "./task-repository.js";
import { waitForTask } from "./task-supervisor.js";

const MAX_WAIT_MS = 30000;

export async function queryTasks(scope, options, signal) {
  const { id, status, scope: selection, "wait-ms": wait } = options;
  if (id !== undefined) {
    if (!id || selection !== undefined || status !== undefined)
      throw new TypeError("Use --id without list filters");
    if (wait !== undefined && (!/^[1-9]\d*$/.test(wait) || Number(wait) > MAX_WAIT_MS)) {
      throw new RangeError(`--wait-ms must be an integer between 1 and ${MAX_WAIT_MS}`);
    }
    return {
      task: await waitForTask(scope, id, wait === undefined ? 0 : Number(wait), { signal }),
    };
  }
  if (wait !== undefined) throw new TypeError("--wait-ms requires --id");
  if (selection !== undefined && (selection !== "turn" || !scope.turnScopeId))
    throw new TypeError("Expected --scope turn with active turn");
  const repository = new TaskRepository(scope);
  return {
    tasks: await repository.list({
      status,
      turnScopeId: selection ? scope.turnScopeId : undefined,
    }),
  };
}
