/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  TaskRepository,
  readTaskChanges,
  withTaskSnapshot,
} from "../../src/runtime/tool-tasks/task-repository.js";
import { subscribeTasks } from "../../src/runtime/tool-tasks/task-supervisor.js";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "../../../shared/runtime-params.js";

import { getRuntimeThresholdSnapshot } from "../../../shared/runtime-threshold-state.js";

if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

test("snapshot subscriptions skip history and include changes committed before attachment", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-snapshot-"));
  const scope = {
    sessionDir: directory.path,
    userId: "alice",
    sessionId: "session",
    turnScopeId: "turn",
    dialogProcessId: "dialog",
    toolCallId: "call",
    toolName: "execute_script",
  };
  const repository = new TaskRepository(scope);
  const accepted = await repository.accept(scope, { startedAt: 1, acceptedAt: 2, overdueAt: 3 });
  const snapshot = await withTaskSnapshot(scope, {}, (tasks, sequence) => ({ tasks, sequence }));
  const overdue = await repository.transition(accepted, { health: "overdue" });
  const updates = [];
  const ready = Promise.withResolvers();
  const unsubscribe = subscribeTasks(
    scope,
    (record) => {
      updates.push(record.revision);
      ready.resolve();
    },
    { snapshot, onError: ready.reject },
  );
  try {
    await ready.promise;
    await delay(20);
    assert.deepEqual(updates, [overdue.revision]);
  } finally {
    unsubscribe();
  }
});

test("durable session event cursors return only committed changes across tasks", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-event-cursor-"));
  const scope = {
    sessionDir: directory.path,
    userId: "alice",
    sessionId: "session",
    turnScopeId: "turn",
    dialogProcessId: "dialog",
    toolCallId: "first",
    toolName: "execute_script",
  };
  const repository = new TaskRepository(scope);
  assert.deepEqual(await readTaskChanges(scope, 0), { sequence: 0, changes: [] });
  const first = await repository.accept(scope, { startedAt: 1, acceptedAt: 2, overdueAt: 3 });
  const second = await repository.accept(
    { ...scope, toolCallId: "second" },
    { startedAt: 1, acceptedAt: 2, overdueAt: 3 },
  );
  const snapshot = await readTaskChanges(scope, 0);
  assert.equal(snapshot.sequence, 2);
  const page = await readTaskChanges(scope, 0, 1);
  assert.equal(page.sequence, 1);
  assert.deepEqual(
    page.changes.map(({ taskId }) => taskId),
    [first.taskId],
  );
  const next = await readTaskChanges(scope, page.sequence, 1);
  assert.equal(next.sequence, 2);
  assert.deepEqual(
    next.changes.map(({ taskId }) => taskId),
    [second.taskId],
  );
  await assert.rejects(readTaskChanges(scope, 0, 0), /Invalid task event batch size/);
  await assert.rejects(readTaskChanges(scope, 0, 129), /Invalid task event batch size/);
  assert.deepEqual(
    snapshot.changes.map(({ taskId }) => taskId),
    [first.taskId, second.taskId],
  );
  const overdue = await repository.transition(first, { health: "overdue" });
  await repository.transition(second, "succeeded", { output: { ok: true } });
  const delta = await readTaskChanges(scope, snapshot.sequence);
  assert.equal(delta.sequence, 4);
  assert.deepEqual(
    delta.changes.map(({ taskId, status, revision }) => ({ taskId, status, revision })),
    [
      { taskId: first.taskId, status: "running", revision: 2 },
      { taskId: second.taskId, status: "succeeded", revision: 2 },
    ],
  );
  assert.deepEqual(await readTaskChanges(scope, delta.sequence), { sequence: 4, changes: [] });
  await assert.rejects(repository.transition(first, "failed", {}), /conflict/);
  assert.deepEqual(await readTaskChanges(scope, delta.sequence), { sequence: 4, changes: [] });
  await repository.transition(overdue, "failed", { error: "test failure" });
  const resumed = await readTaskChanges({ ...scope }, delta.sequence);
  assert.equal(resumed.sequence, 5);
  assert.equal(resumed.changes.length, 1);
  assert.equal(resumed.changes[0].status, "failed");
  await assert.rejects(readTaskChanges(scope, 6), /exceeds stored sequence/);
  await assert.rejects(readTaskChanges(scope, -1), /Invalid task event cursor/);
});

test(
  "a later subscriber replays its own cursor while an earlier subscriber remains attached",
  { timeout: 5000 },
  async () => {
    await using directory = await mkdtempDisposable(join(tmpdir(), "task-subscriptions-"));
    const scope = {
      sessionDir: directory.path,
      userId: "alice",
      sessionId: "session",
      turnScopeId: "turn",
      dialogProcessId: "dialog",
      toolCallId: "call",
      toolName: "execute_script",
    };
    const repository = new TaskRepository(scope);
    const accepted = await repository.accept(scope, { startedAt: 1, acceptedAt: 2, overdueAt: 3 });
    const overdue = await repository.transition(accepted, { health: "overdue" });
    const first = [];
    const second = [];
    const firstReady = Promise.withResolvers();
    const secondReady = Promise.withResolvers();
    const stopFirst = subscribeTasks(
      scope,
      (record) => {
        first.push(record.revision);
        if (record.revision === overdue.revision) firstReady.resolve();
      },
      { onError: firstReady.reject },
    );
    let stopSecond;
    try {
      await firstReady.promise;
      stopSecond = subscribeTasks(
        scope,
        (record) => {
          second.push(record.revision);
          secondReady.resolve();
        },
        { taskId: accepted.taskId, afterRevision: accepted.revision, onError: secondReady.reject },
      );
      await secondReady.promise;
      await delay(20);
      assert.deepEqual(first, [1, 2]);
      assert.deepEqual(second, [2]);
    } finally {
      stopSecond?.();
      stopFirst();
    }
  },
);
