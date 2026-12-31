/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProcessTreeResource } from "@noobot/platform-compatibility/process";
import {
  drainSessionTasks,
  reconcileUnownedTasks,
  stopTask,
  subscribeTasks,
  waitForTask,
} from "../../src/runtime/tool-tasks/task-supervisor.js";
import { TaskRepository } from "../../src/runtime/tool-tasks/task-repository.js";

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

function startOwner(scope, loseEvents) {
  const runtime = new URL("../../../shared/testing/runtime-params.js", import.meta.url).href;
  const supervisor = new URL("../../src/runtime/tool-tasks/task-supervisor.js", import.meta.url)
    .href;
  const source = `
    import fs from "node:fs";
    import net from "node:net";
    import { syncBuiltinESMExports } from "node:module";
    import { EventEmitter } from "node:events";
    import "${runtime}";
    let notices = 0;
    if (${loseEvents}) {
      const { watch } = fs;
      fs.watch = (path, options) => watch(path, options, () => {});
      const { createServer } = net;
      net.createServer = (listen) => createServer((socket) => {
        if (++notices > 1) return listen(socket);
        socket.destroy();
      });
      syncBuiltinESMExports();
    }
    const { superviseExecution } = await import("${supervisor}");
    const done = Promise.withResolvers();
    let cancellations = 0;
    const receipt = await superviseExecution({
      scope: ${JSON.stringify(scope)},
      events: new EventEmitter(),
      foregroundMs: 5,
      overdueMs: 60000,
      execution: {
        start: () => ({
          completion: done.promise,
          cancel() {
            cancellations++;
            done.resolve({ status: "cancelled", result: { cancellations, notices } });
          },
        }),
      },
    });
    // Let the initial replay finish before suppressing every subsequent change.
    setTimeout(() => process.send(receipt.taskId), 100);
  `;
  return spawn(process.execPath, ["--input-type=module", "-e", source], {
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
}

async function cleanup(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill("SIGKILL");
  await exited;
}

test(
  "a silent owner receives a stop despite dropped filesystem events and first pipe notice",
  { timeout: 10000 },
  async () => {
    await using directory = await mkdtempDisposable(join(tmpdir(), "stop-notify-"));
    const scope = scopeFor(directory.path);
    const child = startOwner(scope, true);
    try {
      const [id] = await once(child, "message");
      const task = await stopTask(scope, id);
      assert.equal(task.status, "cancelled");
      assert.equal(task.result.cancellations, 1);
      assert.ok(task.result.notices >= 2);
      assert.equal(task.changes.filter((change) => change.operation === "stopping").length, 1);
    } finally {
      await cleanup(child);
    }
  },
);

test(
  "a remote owner exit triggers recovery before overdue without inventing a result",
  { timeout: 10000 },
  async () => {
    await using directory = await mkdtempDisposable(join(tmpdir(), "owner-exit-"));
    const scope = scopeFor(directory.path);
    const child = startOwner(scope, false);
    try {
      const [id] = await once(child, "message");
      const [running] = await reconcileUnownedTasks(scope);
      assert.equal(running.status, "running");
      const changed = waitForTask(scope, id, 4000, { expectedRevision: running.revision });
      await cleanup(child);
      const task = await changed;
      assert.equal(task.status, "unknown");
      assert.equal(task.health, "disconnected");
      assert.equal(task.result, null);
    } finally {
      await cleanup(child);
    }
  },
);

test("removal joins an in-flight owner disconnect read", { timeout: 10000 }, async (t) => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "owner-drain-"));
  const scope = scopeFor(directory.path);
  const child = startOwner(scope, false);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const order = [];
  try {
    const [id] = await once(child, "message");
    const [running] = await reconcileUnownedTasks(scope);
    const detail = TaskRepository.prototype.detail;
    t.mock.method(TaskRepository.prototype, "detail", async function (taskId) {
      if (taskId !== id) return detail.call(this, taskId);
      entered.resolve();
      await release.promise;
      const result = await detail.call(this, taskId);
      order.push("read");
      return result;
    });
    await cleanup(child);
    await entered.promise;
    await new TaskRepository(scope).transition(running, "succeeded", { ok: true });
    const unsubscribe = subscribeTasks(scope, () => {}, { onError: release.resolve });
    try {
      await drainSessionTasks(scope, async () => {
        order.push("remove");
        await assert.rejects(reconcileUnownedTasks(scope), /unavailable/);
      });
      assert.deepEqual(order, ["read", "remove"]);
    } finally {
      unsubscribe();
    }
  } finally {
    release.resolve();
    await cleanup(child);
  }
});

test(
  "recovered resources get one overdue check and one execution deadline check",
  { timeout: 10000 },
  async (t) => {
    await using directory = await mkdtempDisposable(join(tmpdir(), "owner-deadlines-"));
    const scope = scopeFor(directory.path);
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 15000)"]);
    try {
      const repo = new TaskRepository(scope);
      const now = Date.now();
      t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
      const task = await repo.accept(scope, {
        resource: createProcessTreeResource(child.pid),
        startedAt: now,
        acceptedAt: now,
        overdueAt: now + 500,
        executionDeadlineAt: now + 1800,
      });
      const [running] = await reconcileUnownedTasks(scope);
      assert.equal(running.health, "healthy");
      t.mock.timers.tick(task.overdueAt - Date.now());
      const overdue = await waitForTask(scope, task.taskId, 3000, {
        expectedRevision: running.revision,
      });
      assert.equal(overdue.health, "overdue");
      await cleanup(child);
      t.mock.timers.tick(task.executionDeadlineAt - Date.now());
      const lost = await waitForTask(scope, task.taskId, 3000, {
        expectedRevision: overdue.revision,
      });
      assert.equal(lost.status, "unknown");
      assert.equal(lost.reason, "missing");
    } finally {
      await cleanup(child);
    }
  },
);
