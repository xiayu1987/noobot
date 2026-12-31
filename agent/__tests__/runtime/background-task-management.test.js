/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempDisposable, writeFile, readFile, access } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { run } from "../../src/tools/execution/script-tool/process-exec.js";
import {
  superviseExecution,
  stopTask,
  reconcileTask,
  reconcileUnownedTasks,
} from "../../src/runtime/tool-tasks/task-supervisor.js";
import { TaskRepository } from "../../src/runtime/tool-tasks/task-repository.js";
import { queryTasks } from "../../src/runtime/tool-tasks/task-query.js";
import {
  createTaskActivity,
  redactData,
  trackActivity,
} from "../../src/runtime/tool-tasks/task-activity.js";
import {
  migrateBackgroundTask,
  taskActions,
  requireBackgroundTaskHistory,
} from "@noobot/session-protocol";
import { SCRIPT_TERMINATION } from "@noobot/execution-isolation-protocol";
import {
  createProcessTreeResource,
  processResourceMatches,
} from "@noobot/platform-compatibility/process";

function scopeFor(sessionDir) {
  return {
    sessionDir,
    userId: "test",
    sessionId: "task-session",
    dialogProcessId: "dialog",
    turnScopeId: "turn",
    toolCallId: "call",
    toolName: "execute_script",
  };
}
test("100 silent activities schedule no snapshots over a simulated hour", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let snapshots = 0;
  const release = Array.from({ length: 100 }, (_, i) => {
    const activity = createTaskActivity();
    const snapshot = activity.snapshot;
    activity.snapshot = () => {
      snapshots++;
      return snapshot();
    };
    return trackActivity({ activity, record: { taskId: String(i) }, scope: scopeFor(tmpdir()) });
  });
  try {
    t.mock.timers.tick(3600000);
    assert.equal(snapshots, 0);
  } finally {
    for (const stop of release) stop();
  }
});
test("v1 history migrates without turning a stop request into an exit", () => {
  const task = migrateBackgroundTask({
    acceptedAt: 1,
    settledAt: null,
    status: "reconciling",
    revision: 4,
    changes: ["running", "overdue", "stopping", "reconciling"].map((status, i) => ({
      status,
      revision: i + 1,
      occurredAt: i + 1,
    })),
  });
  assert.equal(task.status, "unknown");
  assert.equal(task.operation, "reconciling");
  assert.equal(task.stopRequestedAt, 3);
  assert.equal(requireBackgroundTaskHistory(task)[1].health, "overdue");
});
test("a rejected stop can be retried and a simultaneous real completion wins", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "task-race-"));
  const scope = scopeFor(dir.path),
    done = Promise.withResolvers();
  let attempts = 0;
  const { taskId } = await superviseExecution({
    scope,
    events: new EventEmitter(),
    foregroundMs: 1,
    overdueMs: 50,
    execution: {
      start: () => ({
        completion: done.promise,
        cancel: () => {
          if (++attempts === 1) throw Error("refused");
          done.resolve({ status: "succeeded", result: { ok: true } });
        },
      }),
    },
  });
  const [a, b] = await Promise.all([stopTask(scope, taskId), stopTask(scope, taskId)]);
  assert.equal(a.operation, "stop_failed");
  assert.equal(a.operationId, b.operationId);
  assert.equal(attempts, 1);
  assert.ok(taskActions(a).includes("retry_stop"));
  const latest = await stopTask(scope, taskId);
  assert.equal(latest.status, "succeeded");
  assert.notEqual(latest.operationId, a.operationId);
  assert.equal(attempts, 2);
  const repo = new TaskRepository(scope);
  await repo.display(taskId, "archive");
  assert.equal((await repo.detail(taskId)).result.ok, true);
  await repo.display(taskId, "restore");
});
test("no output is not progress and split secrets stay redacted", () => {
  const activity = createTaskActivity();
  assert.equal(activity.snapshot().lastOutputAt, undefined);
  activity.onOutput("stdout", "--password se");
  activity.onOutput("stdout", "cret123\nAPI_KEY=short");
  activity.onOutput(
    "stdout",
    '\nNOOBOT_PROGRESS {"completed":30,"total":50,"passed":28,"failed":2}\n',
  );
  activity.onProgress({ completed: 60, total: 50 });
  const snapshot = activity.snapshot();
  assert.equal(snapshot.progress.completed, 30);
  assert.doesNotMatch(snapshot.output.stdout, /secret123|short/);
  assert.doesNotMatch(
    JSON.stringify(redactData({ password: "short", stdout: "Bearer secret123" })),
    /short|secret123/,
  );
});
test("a stale identity cannot target the supervisor, even across recovery", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "task-stale-"));
  const scope = scopeFor(dir.path),
    repo = new TaskRepository(scope);
  const resource = createProcessTreeResource(process.pid);
  const accepted = await repo.accept(scope, {
    startedAt: 1,
    acceptedAt: 2,
    overdueAt: 3,
    resource,
    supervisorResource: resource,
  });
  await repo.transition(accepted, {
    operation: "stopping",
    operationId: "lost",
    stopRequestedAt: 4,
    deadlineAt: 5,
  });
  const [current] = await reconcileUnownedTasks(scope);
  assert.equal(current.operation, "stop_failed");
  assert.equal(current.status, "unknown");
  assert.deepEqual(taskActions(current), ["view_output", "reconcile", "hide"]);
  await assert.rejects(stopTask(scope, current.taskId, { force: true }), /unavailable/);
  assert.equal((await reconcileTask(scope, current.taskId)).reason, "identity");
  assert.ok(processResourceMatches(resource));
});
test(
  "Windows monitor starts one test, ignores normal stop, then the entire job exits",
  { skip: process.platform !== "win32", timeout: 30000 },
  async () => {
    await using dir = await mkdtempDisposable(join(tmpdir(), "job-lifecycle-"));
    const scope = scopeFor(dir.path);
    const root = dir.path;
    const worker = `process.on("SIGINT",()=>{});require("node:fs").writeFileSync("worker",String(process.pid));setInterval(()=>{if(require("node:fs").existsSync("again"))require("node:fs").writeFileSync("late","ran")},40)`;
    const monitor = `process.on("SIGINT",()=>{});const fs=require("node:fs");let timer=setInterval(()=>{if(!fs.existsSync("ready"))return;clearInterval(timer);fs.writeFileSync("monitor",String(process.pid));require("node:child_process").spawn(process.execPath,["-e",${JSON.stringify(worker)}],{stdio:"inherit"})},30)`;
    let signal;
    const ready = Promise.withResolvers();
    const events = new EventEmitter();
    const { taskId } = await superviseExecution({
      scope,
      events,
      foregroundMs: 30,
      overdueMs: 80,
      execution: {
        start: ({ onResource, onOutput }) => ({
          ready: ready.promise,
          completion: run({ command: process.execPath, args: ["-e", monitor] }, root, 22000, null, {
            generatedDataRoot: root,
            onResource(resource, cwd) {
              onResource(resource, cwd);
              ready.resolve(resource);
            },
            onOutput,
            onControl: (handler) => {
              signal = handler;
            },
          }).then((result) => ({
            status: result.termination === SCRIPT_TERMINATION.ABORTED ? "cancelled" : "failed",
            result,
          })),
          cancel: (force) => signal(force),
        }),
      },
    });
    const repo = new TaskRepository(scope);
    try {
      await writeFile(join(root, "ready"), "go");
      for (let i = 0; i < 100; i++) {
        if (
          await access(join(root, "worker")).then(
            () => true,
            () => false,
          )
        )
          break;
        await delay(50);
      }
      const pids = await Promise.all(
        ["monitor", "worker"].map(async (file) => Number(await readFile(join(root, file), "utf8"))),
      );
      for (const pid of pids) assert.ok(Number.isSafeInteger(pid) && pid > 0);
      const { task } = await queryTasks(scope, { id: taskId, stop: "normal" });
      assert.equal(task.operation, "stop_failed", JSON.stringify(task));
      assert.equal(task.health, "overdue");
      assert.equal(task.status, "running");
      assert.ok(taskActions(task).includes("force_stop"));
      for (const pid of pids) process.kill(pid, 0);
      const forced = await queryTasks(scope, { id: taskId, stop: "force" });
      assert.equal(forced.task.status, "cancelled");
      for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
      await writeFile(join(root, "again"), "start");
      await delay(200);
      await assert.rejects(access(join(root, "late")), { code: "ENOENT" });
    } finally {
      const task = await repo.detail(taskId);
      if (task.settledAt === null) await signal(true);
    }
  },
);

test("retained tool calls are visible by exact reference outside the ten-event preview", async (context) => {
  const { fixture } = await import("../session/partition-display-interjections.test-helpers.js");
  const { openPartitionSessionReader } =
    await import("../../src/session/partition-storage/partition-session-reader.js");
  const { presentTasks } = await import("../../src/runtime/tool-tasks/task-presentation.js");
  const { journal, sessionId, append, appendLargeEvents } = await fixture(context);
  const envelope = await append({
    eventType: "tool_call_start",
    toolCallId: "old",
    tool: "execute_script",
    args: { command: "npm test --token=hidden_value", purpose: "Run tests" },
  });
  await appendLargeEvents();
  const repository = {
    requireSessionReader: () =>
      openPartitionSessionReader({ journal, sessionId, parentSessionId: "" }),
  };
  const task = {
    ...scopeFor("test"),
    sessionId,
    dialogProcessId: envelope.payload.dialogProcessId,
    turnScopeId: envelope.identity.turnScopeId,
    toolCallId: "old",
    taskId: "exact",
    status: "succeeded",
  };
  const wrong = { ...task, taskId: "wrong", turnScopeId: "wrong-turn" };
  const [summary] = await presentTasks(repository, task, [task], {
    persistenceContext: {},
    detail: false,
  });
  assert.equal(summary.title, "Run tests");
  assert.equal(summary.content, undefined);
  const [detail, missing] = await presentTasks(repository, task, [task, wrong], {
    persistenceContext: {},
    detail: true,
  });
  assert.match(detail.content, /npm test/);
  assert.doesNotMatch(JSON.stringify(detail), /hidden_value/);
  assert.equal(missing.content, "");
});

test(
  "lost executor reaches the end of a bounded check, accepts late result and keeps history",
  { timeout: 42000 },
  async () => {
    await using dir = await mkdtempDisposable(join(tmpdir(), "task-check-"));
    const scope = scopeFor(dir.path),
      repo = new TaskRepository(scope);
    const initial = await repo.accept(scope, { startedAt: 1, acceptedAt: 2, overdueAt: 3 });
    const start = Date.now();
    const task = await reconcileTask(scope, initial.taskId);
    assert.ok(Date.now() - start >= 29900);
    assert.equal(task.status, "unknown");
    assert.equal(task.operation, "reconcile_failed");
    assert.equal(task.reason, "disconnected");
    assert.equal(task.deadlineAt, null);
    assert.ok(taskActions(task).includes("reconcile"));
    const hidden = await repo.display(task.taskId, "hide");
    assert.ok(await repo.owner(task.taskId));
    const settled = await repo.transition(hidden, "succeeded", { stdout: "late" });
    assert.equal(settled.hidden, false);
    assert.equal((await repo.detail(task.taskId)).result.stdout, "late");
  },
);
test(
  "one activity batch publishes fresh output and progress without a lifecycle revision",
  { timeout: 20000 },
  async () => {
    await using dir = await mkdtempDisposable(join(tmpdir(), "task-activity-"));
    const scope = scopeFor(dir.path),
      repo = new TaskRepository(scope);
    const done = Promise.withResolvers(),
      events = new EventEmitter();
    let emit;
    const { taskId } = await superviseExecution({
      scope,
      events,
      foregroundMs: 5,
      overdueMs: 50000,
      execution: {
        start: (hooks) => {
          emit = hooks;
          return {
            completion: done.promise,
            cancel: () => done.resolve({ status: "cancelled", result: {} }),
          };
        },
      },
    });
    const { subscribeTasks } = await import("../../src/runtime/tool-tasks/task-supervisor.js");
    const { withTaskSnapshot } = await import("../../src/runtime/tool-tasks/task-repository.js");
    const snapshot = await withTaskSnapshot(scope, {}, (tasks, sequence) => ({ tasks, sequence }));
    const seen = Promise.withResolvers();
    const unsubscribe = subscribeTasks(
      scope,
      (task) => {
        if (task.progress) seen.resolve(task);
      },
      { snapshot, onError: seen.reject, taskId },
    );
    const timer = setTimeout(() => seen.reject(new Error("No activity update")), 15000);
    try {
      for (let i = 0; i < 1000; i++) emit.onOutput("stdout", "line\n");
      emit.onOutput("stdout", "hello --token=redactme");
      emit.onProgress({ completed: 3, total: 5 });
      const task = await seen.promise;
      assert.equal(task.revision, 1);
      assert.equal(task.progress.completed, 3);
      assert.equal(task.activityRevision, snapshot.tasks[0].activityRevision + 1);
      emit.onProgress({ completed: 3, total: 5 });
      await delay(750);
      assert.equal((await repo.detail(taskId)).activityRevision, task.activityRevision);
      assert.equal(task.health, "healthy");
      assert.doesNotMatch(JSON.stringify(await repo.detail(taskId)), /redactme/);
    } finally {
      clearTimeout(timer);
      unsubscribe();
      emit.onOutput("stdout", "\nlast line");
      await stopTask(scope, taskId);
      assert.equal((await repo.detail(taskId)).latestOutput, "last line");
    }
  },
);

test(
  "a Windows native script handles Ctrl+C inside its job without affecting another job",
  { skip: process.platform !== "win32", timeout: 15000 },
  async () => {
    const { launchWindowsTask } = await import("@noobot/platform-compatibility/process");
    const { once } = await import("node:events");
    await using dir = await mkdtempDisposable(join(tmpdir(), "job-native-"));
    const file = join(dir.path, "script.mjs");
    await writeFile(
      file,
      String.raw`
        const timer = setTimeout(() => {}, 10000);
        process.on("SIGINT", () => {
          process.stdout.write("flushed\n");
          process.exitCode = 130;
          clearTimeout(timer);
        });
        process.stdout.write("ready\n");
      `,
    );
    const launch = () =>
      launchWindowsTask(
        { executable: process.execPath, args: [file] },
        { cwd: dir.path },
        { native: true },
      );
    const first = launch(),
      other = launch();
    try {
      await Promise.all([once(first.child.stdout, "data"), once(other.child.stdout, "data")]);
      const flushed = once(first.child.stdout, "data");
      await first.job.interrupt();
      await first.job.finished;
      assert.match(String((await flushed)[0]), /flushed/);
      assert.equal(first.child.exitCode, 130);
      assert.ok(processResourceMatches(other.job.identity));
    } finally {
      await Promise.all([first.job.stop(3000), other.job.stop(3000)]);
      await Promise.all([first.job.finished, other.job.finished]);
    }
  },
);

test(
  "Windows owner crash during stop releases the job and recovery does not invent an exit result",
  { skip: process.platform !== "win32", timeout: 20000 },
  async () => {
    const { spawn } = await import("node:child_process");
    const { once } = await import("node:events");
    await using dir = await mkdtempDisposable(join(tmpdir(), "job-restart-"));
    const scope = scopeFor(dir.path);
    const modules = [
      "../../../shared/runtime-params.js",
      "../../src/runtime/tool-tasks/task-supervisor.js",
      "../../src/tools/execution/script-tool/process-exec.js",
    ].map((path) => new URL(path, import.meta.url).href);
    const script = `
 import {EventEmitter} from "node:events";
 const [params,supervisor,runner,serialized]=process.argv.slice(1);
 const {activateRuntimeParams,createDefaultRuntimeParamsDocument}=await import(params);
 activateRuntimeParams(createDefaultRuntimeParamsDocument());
 const {superviseExecution}=await import(supervisor);
 const {run}=await import(runner);
 const scope=JSON.parse(serialized);
 const ready=Promise.withResolvers();
 const {taskId}=await superviseExecution({scope,foregroundMs:50,overdueMs:40000,events:new EventEmitter(),execution:{
 start:({onResource})=>({
 ready:ready.promise,
 completion:run({command:process.execPath,args:["-e","require('fs').writeFileSync('child',String(process.pid));setInterval(()=>{},10000)"]},scope.sessionDir,15000,null,{generatedDataRoot:scope.sessionDir,onResource(resource,cwd){onResource(resource,cwd);ready.resolve(resource)}}),
 cancel:()=>new Promise(()=>{})
 })
 }});
 process.send(taskId);
 `;
    const owner = spawn(
      process.execPath,
      ["--input-type=module", "-e", script, ...modules, JSON.stringify(scope)],
      { windowsHide: true, stdio: ["ignore", "ignore", "inherit", "ipc"] },
    );
    try {
      const [id] = await once(owner, "message");
      const repo = new TaskRepository(scope);
      let pid;
      for (let i = 0; i < 100 && !pid; i++) {
        pid = Number(await readFile(join(dir.path, "child"), "utf8").catch(() => ""));
        if (!pid) await delay(30);
      }
      assert.ok(pid);
      const initial = await repo.detail(id);
      const requested = await repo.transition(initial, {
        operation: "stopping",
        operationId: "interrupted",
        stopRequestedAt: Date.now(),
        deadlineAt: Date.now() + 250,
      });
      const exited = once(owner, "exit");
      owner.kill();
      await exited;
      for (let i = 0; i < 100; i++) {
        try {
          process.kill(pid, 0);
        } catch (error) {
          if (error.code === "ESRCH") break;
          throw error;
        }
        await delay(30);
      }
      assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
      await delay(Math.max(0, requested.deadlineAt - Date.now()) + 20);
      const [task] = await reconcileUnownedTasks(scope);
      assert.equal(task.status, "unknown");
      assert.equal(task.operation, "stop_failed");
      assert.equal(task.operationId, "interrupted");
      assert.equal(task.settledAt, null);
      assert.equal(task.reason, "missing");
    } finally {
      if (owner.exitCode === null && owner.signalCode === null) owner.kill();
    }
  },
);

test(
  "overdue local execution checks its resource and accepts late completion",
  { timeout: 10000 },
  async () => {
    await using dir = await mkdtempDisposable(join(tmpdir(), "overdue-resource-"));
    const scope = scopeFor(dir.path),
      done = Promise.withResolvers(),
      released = Promise.withResolvers();
    const resource = createProcessTreeResource(process.pid);
    const { taskId } = await superviseExecution({
      scope,
      events: new EventEmitter(),
      foregroundMs: 2,
      overdueMs: 35,
      execution: {
        start: () => ({
          completion: done.promise,
          ready: Promise.resolve(resource),
          cancel: () => assert.fail("must not terminate"),
        }),
        release: () => released.resolve(),
      },
    });
    const repo = new TaskRepository(scope);
    try {
      let task;
      for (let i = 0; i < 100; i++) {
        task = await repo.detail(taskId);
        if (task.status === "unknown") break;
        await delay(20);
      }
      assert.equal(task.status, "unknown");
      assert.equal(task.reason, "identity");
      assert.ok(processResourceMatches(resource));
    } finally {
      done.resolve({ status: "succeeded", result: { ok: true } });
      await released.promise;
    }
    assert.equal((await repo.detail(taskId)).status, "succeeded");
  },
);
