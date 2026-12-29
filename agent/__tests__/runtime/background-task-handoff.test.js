/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { Server } from "node:net";
import { mkdtempDisposable, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { superviseExecution } from "../../src/runtime/tool-tasks/task-supervisor.js";
import { retainTaskNotifications } from "../../src/runtime/tool-tasks/task-notifications.js";
import { createTaskActivity, trackActivity } from "../../src/runtime/tool-tasks/task-activity.js";
import { TaskRepository, saveActivities } from "../../src/runtime/tool-tasks/task-repository.js";

function scopeFor(sessionDir) {
  return {
    sessionDir,
    userId: "alice",
    sessionId: "session",
    turnScopeId: "turn",
    dialogProcessId: "dialog",
    toolName: "execute_script",
    toolCallId: "call",
  };
}

test("failed pipe setup cancels before release and permits a fresh session channel", async (t) => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "handoff-"));
  const calls = [];
  const done = Promise.withResolvers();
  const failure = new Error("listen failed");
  const listen = t.mock.method(Server.prototype, "listen", function () {
    queueMicrotask(() => this.emit("error", failure));
    return this;
  });
  await assert.rejects(
    superviseExecution({
      scope: scopeFor(dir.path),
      foregroundMs: 1,
      overdueMs: 1000,
      execution: {
        start: () => ({
          completion: done.promise,
          cancel() {
            calls.push("cancel");
            done.resolve({ status: "cancelled" });
          },
        }),
        release: () => calls.push("release"),
      },
    }),
    (error) => error instanceof AggregateError && error.errors[0] === failure,
  );
  listen.mock.restore();
  assert.deepEqual(calls, ["cancel", "release"]);
  assert.deepEqual(await readdir(dir.path), []);
  const channel = await retainTaskNotifications(dir.path, () => {});
  channel.release();
  assert.ok(channel.notificationId);
});

test("activity survives four failed batches and late writes cannot replace final output", async (t) => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "activity-retry-"));
  const scope = scopeFor(dir.path);
  const repo = new TaskRepository(scope);
  const now = Date.now();
  const record = await repo.accept(scope, {
    startedAt: now,
    acceptedAt: now,
    overdueAt: now + 60000,
  });
  const activity = createTaskActivity();
  const snapshot = activity.snapshot;
  let attempts = 0;
  activity.snapshot = () => {
    if (++attempts <= 4) throw new Error("snapshot unavailable");
    return snapshot();
  };
  const warnings = t.mock.method(process, "emitWarning", () => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const release = trackActivity({ scope, record, activity });
  try {
    activity.onOutput("stdout", "first\n");
    for (let i = 0; i < 4; i++) {
      t.mock.timers.tick(TIME_THRESHOLDS.tools.taskActivityFlushMs * 2 ** i);
      assert.equal(attempts, i + 1);
    }
    assert.equal(warnings.mock.callCount(), 4);
    activity.onOutput("stdout", "latest\n");
    t.mock.timers.tick(TIME_THRESHOLDS.tools.taskActivityFlushMs * 16);
    assert.equal(attempts, 5);
    t.mock.timers.reset();
    warnings.mock.restore();
    for (let i = 0; i < 50; i++) {
      if ((await repo.detail(record.taskId)).latestOutput === "latest") break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal((await repo.detail(record.taskId)).latestOutput, "latest");
    activity.onOutput("stdout", "final\n");
    await repo.transition(record, "succeeded", { ok: true }, snapshot());
    await saveActivities(scope, [{ id: record.taskId, activity: { latestOutput: "stale" } }]);
    assert.equal((await repo.detail(record.taskId)).latestOutput, "final");
  } finally {
    release();
  }
});
