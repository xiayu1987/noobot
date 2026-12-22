/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TaskRepository } from "../../src/runtime/tool-tasks/task-repository.js";
import {
  closeOwnedTasks,
  superviseExecution,
} from "../../src/runtime/tool-tasks/task-supervisor.js";

test("closing an execution owner settles its tasks without stopping other instances", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-owner-close-"));
  const scope = {
    sessionDir: directory.path,
    userId: "alice",
    sessionId: "session",
    turnScopeId: "turn",
    dialogProcessId: "dialog",
    toolName: "execute_script",
  };
  const owners = [{}, {}];
  const released = [0, 0];
  const receipts = [];
  for (const [index, owner] of owners.entries()) {
    const completion = Promise.withResolvers();
    const events = new EventEmitter();
    events.on("error", (error) => assert.fail(error));
    receipts.push(
      await superviseExecution({
        scope: { ...scope, toolCallId: String(index) },
        events,
        foregroundMs: 5,
        overdueMs: 60000,
        execution: {
          owner,
          release: () => released[index]++,
          start: () => ({
            completion: completion.promise,
            cancel: () => completion.resolve({ status: "cancelled", result: {} }),
          }),
        },
      }),
    );
  }
  try {
    await closeOwnedTasks(owners[0]);
    await closeOwnedTasks(owners[0]);
    const repository = new TaskRepository(scope);
    assert.equal((await repository.detail(receipts[0].taskId)).status, "cancelled");
    assert.equal((await repository.detail(receipts[1].taskId)).status, "running");
    assert.deepEqual(released, [1, 0]);
  } finally {
    await Promise.all(owners.map(closeOwnedTasks));
  }
  assert.deepEqual(released, [1, 1]);
});
