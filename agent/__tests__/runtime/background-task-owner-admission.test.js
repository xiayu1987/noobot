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
import {
  closeOwnedTasks,
  superviseExecution,
} from "../../src/runtime/tool-tasks/task-supervisor.js";

test("concurrent owner shutdown drains foreground execution and closes admission", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "owner-admission-"));
  const completion = Promise.withResolvers();
  const owner = {};
  const calls = [];
  const options = {
    scope: {
      sessionDir: directory.path,
      userId: "alice",
      sessionId: "session",
      turnScopeId: "turn",
      dialogProcessId: "dialog",
      toolName: "execute_script",
      toolCallId: "call",
    },
    events: new EventEmitter(),
    foregroundMs: 60000,
    overdueMs: 60000,
    execution: {
      owner,
      release: () => calls.push("release"),
      start() {
        calls.push("start");
        return {
          completion: completion.promise,
          cancel() {
            calls.push("cancel");
            completion.resolve({ status: "cancelled", result: {} });
          },
        };
      },
    },
  };
  const delivery = superviseExecution(options);
  const closing = Promise.all([closeOwnedTasks(owner), closeOwnedTasks(owner)]);
  await assert.rejects(superviseExecution(options), /owner closed/);
  await closing;
  assert.deepEqual(calls, ["start", "cancel", "release"]);
  assert.equal((await delivery).kind, "completed");
});
