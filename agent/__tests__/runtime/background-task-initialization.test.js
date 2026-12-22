/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempDisposable, rename, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTaskChanges, TaskRepository } from "../../src/runtime/tool-tasks/task-repository.js";
import { subscribeTasks } from "../../src/runtime/tool-tasks/task-supervisor.js";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "../../../shared/runtime-params.js";
import { getRuntimeThresholdSnapshot } from "../../../shared/runtime-threshold-state.js";

if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

test("empty task queries validate status and cursor without creating storage", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "empty-tasks-"));
  const scope = { sessionDir: directory.path, userId: "alice", sessionId: "session" };
  await assert.rejects(new TaskRepository(scope).list({ status: "invalid" }), TypeError);
  await assert.rejects(readTaskChanges(scope, 1), RangeError);
  assert.deepEqual(await readTaskChanges(scope, 0), { sequence: 0, changes: [] });
  assert.deepEqual(await readdir(directory.path), []);
});

test("subscribers catch up when a populated task store appears", async () => {
  await using source = await mkdtempDisposable(join(tmpdir(), "source-tasks-"));
  await using target = await mkdtempDisposable(join(tmpdir(), "target-tasks-"));
  const scope = { sessionDir: target.path, userId: "alice", sessionId: "session" };
  const repository = new TaskRepository({ ...scope, sessionDir: source.path });
  const task = await repository.accept(
    {
      ...scope,
      turnScopeId: "turn",
      dialogProcessId: "dialog",
      toolCallId: "call",
      toolName: "execute_script",
    },
    { startedAt: 1, acceptedAt: 2, overdueAt: 3 },
  );
  const ready = Promise.withResolvers();
  const unsubscribe = subscribeTasks(scope, ready.resolve, { onError: ready.reject });
  const timer = setTimeout(() => ready.reject(new Error("Missing first task event")), 5000);
  try {
    await rename(join(source.path, "background-tasks"), join(target.path, "background-tasks"));
    assert.deepEqual(await ready.promise, task);
  } finally {
    clearTimeout(timer);
    unsubscribe();
  }
});
