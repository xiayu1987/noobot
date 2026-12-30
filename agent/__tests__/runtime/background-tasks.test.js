/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { spawn } from "node:child_process";
import { mkdir, mkdtempDisposable, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TaskRepository } from "../../src/runtime/tool-tasks/task-repository.js";
import { queryTasks } from "../../src/runtime/tool-tasks/task-query.js";
import {
  drainSessionTasks,
  subscribeTasks,
  stopTask,
  superviseExecution,
  reconcileUnownedTasks,
} from "../../src/runtime/tool-tasks/task-supervisor.js";
import { parseHelpCommand } from "../../src/tools/collaboration/help-command-parser.js";
import { run } from "../../src/tools/execution/script-tool/process-exec.js";
import {
  appendTaskControls,
  arbitrateTaskCompletion,
  planTaskControls,
} from "../../src/runtime/tool-tasks/task-controls.js";
import { createCurrentTurnMessagesStore } from "../../src/runtime/turn/current-turn-ledger.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { SCRIPT_TERMINATION } from "@noobot/execution-isolation-protocol";
import { createMessageUid } from "@noobot/session-protocol/message-identity";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "../../../shared/runtime-params.js";
import { getRuntimeThresholdSnapshot } from "../../../shared/runtime-threshold-state.js";
import {
  createProcessTreeResource,
  processResourceMatches,
} from "@noobot/platform-compatibility/process";
import { terminateExecutionResource } from "../../src/runtime/tool-tasks/execution-resource.js";

if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

function setup(sessionDir, onCancel) {
  const scope = {
    sessionDir,
    userId: "alice",
    sessionId: "session",
    turnScopeId: "first",
    dialogProcessId: "dialog",
    toolCallId: "call",
    toolName: "execute_script",
  };
  const events = new EventEmitter();
  const outcome = Promise.withResolvers();
  const released = Promise.withResolvers();
  const execution = {
    release: released.resolve,
    start: () => ({
      completion: outcome.promise,
      cancel:
        onCancel ?? (() => outcome.resolve({ status: "cancelled", result: { reason: "stop" } })),
    }),
  };
  return {
    scope,
    events,
    execution,
    outcome,
    released: released.promise,
    foregroundMs: 5,
    overdueMs: TIME_THRESHOLDS.tools.backgroundOverdueMs,
  };
}

test("short completion creates no task", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const fixture = setup(directory.path);
  fixture.outcome.resolve({ status: "succeeded", result: { ok: true } });
  assert.equal((await superviseExecution(fixture)).kind, "completed");
  assert.deepEqual(await queryTasks(fixture.scope, {}), { tasks: [] });
});

test("receipt, overdue, authorized query and a single durable settlement", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const fixture = setup(directory.path);
  const { scope, events, outcome } = fixture;
  const receipt = await superviseExecution({ ...fixture, overdueMs: 20 });
  assert.equal(receipt.kind, "accepted");
  const { taskId } = receipt;
  const [overdue] = await once(events, "change");
  assert.equal(overdue.health, "overdue");
  assert.equal((await queryTasks(scope, { status: "overdue" })).tasks.length, 1);
  await assert.rejects(stopTask({ ...scope, userId: "bob" }, taskId), /Unknown/);
  assert.deepEqual(await queryTasks({ ...scope, turnScopeId: "next" }, { scope: "turn" }), {
    tasks: [],
  });
  const parsed = parseHelpCommand(`--tasks --id ${taskId} --wait-ms 500`);
  assert.equal(parsed.ok, true);
  const pending = queryTasks(scope, parsed.options);
  outcome.resolve({ status: "succeeded", result: { stdout: "完成" } });
  const { task } = await pending;
  assert.equal(task.status, "succeeded");
  assert.equal(task.result.stdout, "完成");
  assert.equal(events.listenerCount("change"), 0);
  const repository = new TaskRepository(scope);
  await assert.rejects(repository.transition(overdue, "failed", {}), /conflict/);
  await assert.rejects(repository.transition(task, "running"), /Invalid/);
  await assert.rejects(
    repository.accept(scope, { startedAt: 1, acceptedAt: 2, overdueAt: 3 }),
    /Record store insert conflict/,
  );
  assert.equal((await repository.list({ status: "overdue" })).length, 0);
});

test("cross-process cancellation wins a concurrent completion without duplicate terminal events", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const stopRequested = Promise.withResolvers();
  const fixture = setup(directory.path, stopRequested.resolve);
  const { taskId } = await superviseExecution(fixture);
  const repository = new TaskRepository(fixture.scope);
  const accepted = await repository.detail(taskId);
  let localChanges = 0;
  fixture.events.on("change", () => localChanges++);

  const stopping = await repository.transition(accepted, {
    operation: "stopping",
    operationId: "manual",
    deadlineAt: Date.now() + 5000,
    stopRequestedAt: Date.now(),
  });
  await stopRequested.promise;
  const cancelled = await repository.transition(stopping, "cancelled", {
    reason: "external stop",
    terminationEvidence: { confirmedExited: true },
  });
  fixture.outcome.resolve({ status: "succeeded", result: { stdout: "late completion" } });
  await fixture.released;

  const settled = await repository.detail(taskId);
  assert.equal(settled.status, "cancelled");
  assert.equal(settled.revision, cancelled.revision);
  assert.deepEqual(settled.result, {
    reason: "external stop",
    terminationEvidence: { confirmedExited: true },
  });
  assert.equal(localChanges, 0);
});

test("a remote stop request preserves the live owner's final output and artifact references", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const stopRequested = Promise.withResolvers();
  const fixture = setup(directory.path, stopRequested.resolve);
  const { taskId } = await superviseExecution(fixture);
  const repository = new TaskRepository(fixture.scope);
  await repository.transition(await repository.detail(taskId), {
    operation: "stopping",
    operationId: "manual",
    deadlineAt: Date.now() + 5000,
    stopRequestedAt: Date.now(),
  });
  await stopRequested.promise;
  const pending = queryTasks(fixture.scope, { id: taskId, "wait-ms": "2000" });
  const result = {
    stdout: "output produced before termination",
    resourceRefs: [{ attachmentRef: "test-output" }],
    mutationRefs: [{ id: "test-mutation" }],
  };
  fixture.outcome.resolve({ status: "cancelled", result });
  await fixture.released;
  const { task } = await pending;
  assert.equal(task.status, "cancelled");
  assert.deepEqual(task.result, result);
  assert.equal(task.revision, 3);
});

test("abort removes subscription, repeated termination joins once", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const fixture = setup(directory.path);
  const { taskId } = await superviseExecution(fixture);
  const controller = new AbortController();
  const pending = queryTasks(fixture.scope, { id: taskId, "wait-ms": "1000" }, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(fixture.events.listenerCount("change"), 0);
  const results = await Promise.all([
    stopTask(fixture.scope, taskId),
    stopTask(fixture.scope, taskId),
  ]);
  assert.deepEqual(
    results.map((record) => record.status),
    ["cancelled", "cancelled"],
  );
});

test("real process crosses budget without relaunch", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const fixture = setup(directory.path);
  const controller = new AbortController();
  let starts = 0;
  fixture.execution.start = () => {
    starts++;
    const completion = run(
      {
        command: process.execPath,
        args: ["-e", "console.log(process.pid);setTimeout(()=>console.log(process.pid),150)"],
      },
      directory.path,
      5000,
      controller.signal,
      { generatedDataRoot: directory.path },
    ).then((result) => ({ status: result.ok ? "succeeded" : "failed", result }));
    return { completion, cancel: () => controller.abort() };
  };
  const { taskId } = await superviseExecution({ ...fixture, overdueMs: 10000 });
  const { task } = await queryTasks(fixture.scope, { id: taskId, "wait-ms": "6000" });
  assert.equal(task.status, "succeeded");
  assert.match(task.result.stdout, /^(\d+)\r?\n\1\r?\n$/);
  assert.equal(starts, 1);
});

test("task controls deduplicate from the restored turn ledger, not process memory", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const { scope } = setup(directory.path);
  const repo = new TaskRepository(scope);
  const accepted = await repo.accept(scope, { startedAt: 1, acceptedAt: 2, overdueAt: 3 });
  const record = await repo.transition(accepted, { health: "overdue" });
  const messages = [];
  async function consume(options) {
    const runtime = {
      systemRuntime: scope,
      currentTurnMessages: createCurrentTurnMessagesStore(messages),
    };
    const controls = await planTaskControls(runtime, options);
    appendTaskControls(runtime, controls, ({ taskControlKey, internalType, content }) =>
      messages.push({
        messageUid: createMessageUid(),
        taskControlKey,
        role: "user",
        type: "message",
        injectedMessage: true,
        injectedMessageType: internalType,
        chatPresentation: false,
        content,
        turnScopeId: scope.turnScopeId,
        dialogProcessId: scope.dialogProcessId,
      }),
    );
    return controls.length;
  }
  assert.equal(await consume({ ending: true }), 1);
  assert.equal(await consume({ ending: true }), 0);
  assert.equal(await consume({ userMessageUid: "a" }), 1);
  assert.equal(await consume({ userMessageUid: "a" }), 0);
  assert.equal(await consume({ userMessageUid: "b" }), 1);
  await repo.transition(record, "succeeded", { ok: true });
  assert.equal(await consume({ userMessageUid: "c" }), 0);
  assert.equal(await consume({}), 1);
  assert.equal(await consume({ ending: true }), 0);
});

test("a committed task completion is delivered before the turn can seal", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-seal-test-"));
  const { scope } = setup(directory.path);
  const repository = new TaskRepository(scope);
  const accepted = await repository.accept(scope, { startedAt: 1, acceptedAt: 2, overdueAt: 3 });
  await repository.transition(accepted, "succeeded", { stdout: "completed before seal" });
  let seals = 0;
  const consumed = new Set();
  const runtime = {
    systemRuntime: scope,
    currentTurnMessages: { readByTaskControlKey: (key) => consumed.has(key) },
    sealUserInterjectionQueueIfEmpty() {
      seals++;
      return true;
    },
  };
  const first = await arbitrateTaskCompletion(runtime, { allowTaskReview: true });
  assert.equal(first.sealed, false);
  assert.equal(first.controls.length, 1);
  assert.equal(JSON.parse(first.controls[0].content).tasks[0].status, "succeeded");
  assert.equal(seals, 0);
  consumed.add(first.controls[0].taskControlKey);
  assert.deepEqual(await arbitrateTaskCompletion(runtime, { allowTaskReview: true }), {
    controls: [],
    sealed: true,
  });
  assert.equal(seals, 1);
});

test("a completion competing with the seal commits after the arbitration lock is released", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-seal-test-"));
  const { scope } = setup(directory.path);
  const repository = new TaskRepository(scope);
  const accepted = await repository.accept(scope, { startedAt: 1, acceptedAt: 2, overdueAt: 3 });
  const order = [];
  let completion;
  const runtime = {
    systemRuntime: scope,
    currentTurnMessages: { readByTaskControlKey: () => true },
    sealUserInterjectionQueueIfEmpty() {
      completion = repository
        .transition(accepted, "succeeded", { stdout: "late artifact" })
        .then((task) => {
          order.push("completion");
          return task;
        });
      order.push("seal");
      return true;
    },
  };
  assert.deepEqual(await arbitrateTaskCompletion(runtime, { allowTaskReview: true }), {
    controls: [],
    sealed: true,
  });
  const terminal = await completion;
  assert.deepEqual(order, ["seal", "completion"]);
  assert.equal(terminal.status, "succeeded");
  assert.equal((await repository.detail(accepted.taskId)).result.stdout, "late artifact");
});

test("forced finalization seals without requesting another model review", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-seal-test-"));
  const { scope } = setup(directory.path);
  const repository = new TaskRepository(scope);
  await repository.accept(scope, { startedAt: 1, acceptedAt: 2, overdueAt: 3 });
  const runtime = {
    systemRuntime: scope,
    currentTurnMessages: { readByTaskControlKey: () => false },
    sealUserInterjectionQueueIfEmpty: () => true,
  };
  assert.deepEqual(await arbitrateTaskCompletion(runtime, { allowTaskReview: false }), {
    controls: [],
    sealed: true,
  });
});

test("real cancellation joins the child before publishing cancelled", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const fixture = setup(directory.path);
  const controller = new AbortController();
  let control;
  fixture.execution.start = ({ onResource }) => ({
    cancel: (force) => (control ? control(force) : controller.abort()),
    completion: run(
      {
        command: process.execPath,
        args: ["-e", "console.log(process.pid);setTimeout(()=>{},10000)"],
      },
      directory.path,
      12000,
      controller.signal,
      {
        generatedDataRoot: directory.path,
        onResource,
        onControl: (fn) => {
          control = fn;
        },
      },
    ).then((result) => ({
      status: result.termination === SCRIPT_TERMINATION.ABORTED ? "cancelled" : "failed",
      result,
    })),
  });
  const { taskId } = await superviseExecution({ ...fixture, foregroundMs: 500 });
  await stopTask(fixture.scope, taskId);
  const { task } = await queryTasks(fixture.scope, { id: taskId });
  assert.equal(task.status, "cancelled");
  assert.match(task.result.stdout, /^\d+\s*$/);
  assert.throws(() => process.kill(Number(task.result.stdout), 0), { code: "ESRCH" });
});

test("recovery marks unowned non-terminal tasks reconciling and is idempotent", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const fixture = setup(directory.path);
  const repository = new TaskRepository(fixture.scope);
  const accepted = await repository.accept(fixture.scope, {
    startedAt: 1,
    acceptedAt: 2,
    overdueAt: 1000,
  });

  const recovered = await reconcileUnownedTasks({ ...fixture.scope, sessionDir: directory.path });
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].taskId, accepted.taskId);
  assert.equal(recovered[0].operation, "reconcile_failed");

  const repeated = await reconcileUnownedTasks({ ...fixture.scope, sessionDir: directory.path });
  assert.equal(repeated.length, 1);
  assert.equal(repeated[0].taskId, recovered[0].taskId);
  assert.equal(repeated[0].status, recovered[0].status);
  assert.equal(repeated[0].revision, recovered[0].revision);
  assert.equal((await repository.detail(accepted.taskId)).status, "unknown");

  const terminal = await repository.transition(recovered[0], "failed", {
    error: "execution owner unavailable",
  });
  assert.deepEqual(await reconcileUnownedTasks(fixture.scope), []);
  assert.equal((await repository.detail(terminal.taskId)).status, "failed");
});

test("session removal releases task directory watchers and blocks resubscription", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const { scope } = setup(join(directory.path, "session"));
  await mkdir(scope.sessionDir);
  const repository = new TaskRepository(scope);
  const task = await repository.accept(scope, { startedAt: 1, acceptedAt: 2, overdueAt: 3 });
  await repository.transition(task, "succeeded", { ok: true });
  const errors = [];
  const subscribe = () =>
    subscribeTasks(scope, () => {}, { onError: (error) => errors.push(error) });
  const unsubscribe = subscribe();
  try {
    await drainSessionTasks(scope, async () => {
      await rename(scope.sessionDir, join(directory.path, "staged"));
      assert.equal(errors.length, 1);
      assert.match(errors[0].message, /unavailable for task subscriptions/);
      assert.throws(subscribe, (error) => error === errors[0]);
    });
  } finally {
    unsubscribe();
  }
});

test("deletion joins a terminal task still releasing its leases", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-release-"));
  const fixture = setup(directory.path);
  const releasing = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const order = [];
  fixture.execution.owner = { retainBackgroundTask: () => () => order.push("runtime") };
  fixture.execution.release = async () => {
    releasing.resolve();
    await gate.promise;
    order.push("plugin");
  };
  await superviseExecution(fixture);
  fixture.outcome.resolve({ status: "succeeded", result: {} });
  await releasing.promise;
  const timer = setTimeout(gate.resolve, 250);
  try {
    await drainSessionTasks(fixture.scope, () => order.push("remove"));
    assert.deepEqual(order, ["plugin", "runtime", "remove"]);
  } finally {
    clearTimeout(timer);
    gate.resolve();
  }
});

test("deletion reports a failed plugin release and still releases the runtime", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-release-"));
  const fixture = setup(directory.path);
  const failure = new Error("plugin release failed");
  const errors = [];
  fixture.events.on("error", (error) => errors.push(error));
  let releases = 0;
  fixture.execution.owner = { retainBackgroundTask: () => () => releases++ };
  fixture.execution.release = async () => {
    throw failure;
  };
  await superviseExecution(fixture);
  await assert.rejects(
    drainSessionTasks(fixture.scope, assert.fail),
    (error) => error instanceof AggregateError && error.errors.includes(failure),
  );
  assert.deepEqual(errors, [failure]);
  assert.equal(releases, 1);
});

test("deletion joins an in-flight handoff", { timeout: 10000 }, async (t) => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-admission-"));
  const accepted = Promise.withResolvers();
  const cancelled = Promise.withResolvers();
  const accept = TaskRepository.prototype.accept;
  t.mock.method(TaskRepository.prototype, "accept", async function (...args) {
    const record = await accept.apply(this, args);
    accepted.resolve();
    await cancelled.promise;
    return record;
  });
  const order = [];
  const fixture = setup(directory.path, () => {
    order.push("cancel");
    fixture.outcome.resolve({ status: "cancelled", result: {} });
    cancelled.resolve();
  });
  fixture.execution.release = async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    order.push("release");
  };
  const delivery = superviseExecution(fixture);
  await accepted.promise;
  await drainSessionTasks(fixture.scope, () => order.push("remove"));
  assert.equal((await delivery).kind, "accepted");
  assert.deepEqual(order, ["cancel", "release", "remove"]);
});

test("deletion waits for join and rejects unconfirmed owners", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const fixture = setup(directory.path);
  const repo = new TaskRepository(fixture.scope);
  const terminal = [];
  fixture.events.on("change", (task) => {
    if (task.status === "cancelled") terminal.push(task.revision);
  });
  const { taskId } = await superviseExecution(fixture);
  await drainSessionTasks(fixture.scope, async () => {
    const task = await repo.detail(taskId);
    assert.equal(task.status, "cancelled");
    assert.deepEqual(terminal, [task.revision]);
    await assert.rejects(superviseExecution(fixture), /unavailable/);
  });
  await assert.rejects(
    repo.accept(
      { ...fixture.scope, toolCallId: "late" },
      { startedAt: 1, acceptedAt: 2, overdueAt: 3 },
    ),
    /unavailable/,
  );
});

test("deletion rejects unconfirmed execution owners", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const fixture = setup(directory.path);
  await new TaskRepository(fixture.scope).accept(fixture.scope, {
    startedAt: 1,
    acceptedAt: 2,
    overdueAt: 3,
  });
  await assert.rejects(drainSessionTasks(fixture.scope, assert.fail), /Cannot confirm/);
});

test("retrying termination during reconciliation preserves history and confirms exit", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-retry-"));
  const { scope } = setup(directory.path);
  const repository = new TaskRepository(scope);
  const child = spawn(process.execPath, ["-e", "setTimeout(()=>{},10000)"], {
    cwd: directory.path,
    detached: true,
    stdio: "ignore",
  });
  try {
    const accepted = await repository.accept(scope, {
      startedAt: 1,
      acceptedAt: 2,
      overdueAt: 1000,
      resource: createProcessTreeResource(child.pid),
    });
    const stopping = await repository.transition(accepted, {
      operation: "stopping",
      operationId: "manual",
      deadlineAt: Date.now() + 5000,
      stopRequestedAt: Date.now(),
    });
    await repository.transition(stopping, { operation: "reconciling", deadlineAt: 0 });
    await reconcileUnownedTasks(scope);
    const settled = await stopTask(scope, accepted.taskId, { force: true });
    assert.deepEqual(
      settled.changes.map((change) => change.operation),
      ["idle", "stopping", "reconciling", "stop_failed", "stopping", "idle"],
    );
    assert.equal(settled.result.terminationEvidence.confirmedExited, true);
    assert.deepEqual(await stopTask(scope, accepted.taskId), settled);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
});

test("overdue recovery follows a live tree through backoff until it disappears", async (t) => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-backoff-"));
  const { scope } = setup(directory.path);
  const child = spawn(process.execPath, ["-e", "process.stdin.resume()"]);
  const exited = once(child, "exit");
  t.after(() => child.stdin.end());
  const repo = new TaskRepository(scope);
  const task = await repo.accept(scope, {
    startedAt: 1,
    acceptedAt: 2,
    overdueAt: 3,
    resource: createProcessTreeResource(child.pid),
  });
  const interval = TIME_THRESHOLDS.tools.taskRecoveryMs;
  const timers = [];
  const start = setTimeout;
  t.mock.method(globalThis, "setTimeout", (callback, ms, ...args) => {
    const timer = start(callback, ms, ...args);
    if (ms >= interval && ms % interval === 0) {
      clearTimeout(timer);
      timers.push({ callback, ms });
    }
    return timer;
  });
  const [live] = await reconcileUnownedTasks(scope);
  for (const factor of [1, 2, 4, 8]) {
    assert.equal(timers.length, 1);
    const { callback, ms } = timers.shift();
    assert.equal(ms, interval * factor);
    await callback();
  }
  assert.equal((await repo.detail(task.taskId)).revision, live.revision);
  child.stdin.end();
  await exited;
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 16 * interval);
  await timers.shift().callback();
  const missing = await repo.detail(task.taskId);
  assert.equal(missing.status, "unknown");
  assert.equal(missing.reason, "missing");
  await repo.transition(missing, "succeeded", { late: true });
  assert.equal(timers.length, 0);
});

test("recovery checks the persisted tree without killing it", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const fixture = setup(directory.path);
  const child = spawn(process.execPath, ["-e", "setTimeout(()=>{},10000)"], {
    cwd: directory.path,
    detached: true,
    stdio: "ignore",
  });
  const resource = createProcessTreeResource(child.pid);
  const repository = new TaskRepository(fixture.scope);
  const accepted = await repository.accept(fixture.scope, {
    startedAt: 1,
    acceptedAt: 2,
    overdueAt: 1000,
    resource,
  });
  const [recovered] = await reconcileUnownedTasks(fixture.scope);
  assert.equal(recovered.taskId, accepted.taskId);
  assert.equal(recovered.status, "running");
  assert.equal(recovered.health, "overdue");
  assert.ok(processResourceMatches(resource));
  const stopped = await stopTask(fixture.scope, accepted.taskId, { force: true });
  assert.equal(stopped.result.terminationEvidence.confirmedExited, true);
});
test("a separate process requests cancellation through the live execution owner and retains output", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-remote-stop-"));
  const fixture = setup(directory.path);
  const controller = new AbortController();
  let completion;
  let taskId;
  fixture.execution.start = ({ onResource }) => {
    const ready = Promise.withResolvers();
    completion = run(
      {
        command: process.execPath,
        args: ["-e", "console.log('retained output');setTimeout(()=>{},10000)"],
      },
      directory.path,
      15000,
      controller.signal,
      {
        generatedDataRoot: directory.path,
        onResource(resource) {
          onResource(resource);
          ready.resolve(resource);
        },
      },
    ).then(async (result) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { status: "cancelled", result };
    });
    return { completion, ready: ready.promise, cancel: () => controller.abort() };
  };
  try {
    ({ taskId } = await superviseExecution({ ...fixture, foregroundMs: 100 }));
    const supervisorUrl = new URL(
      "../../src/runtime/tool-tasks/task-supervisor.js",
      import.meta.url,
    ).href;
    const paramsUrl = new URL("../../../shared/runtime-params.js", import.meta.url).href;
    const script = `const {activateRuntimeParams,createDefaultRuntimeParamsDocument}=await import(${JSON.stringify(paramsUrl)});activateRuntimeParams(createDefaultRuntimeParamsDocument());const {stopTask}=await import(${JSON.stringify(supervisorUrl)});const task=await stopTask(${JSON.stringify(fixture.scope)},${JSON.stringify(taskId)});if(task.status!=="cancelled"||!task.result.stdout.includes("retained output"))throw new Error("Cancellation lost execution output");`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
      stdio: "inherit",
    });
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    assert.equal(code, 0);
    const record = await new TaskRepository(fixture.scope).detail(taskId);
    assert.equal(record.status, "cancelled");
    assert.match(record.result.stdout, /retained output/);
    assert.equal(record.result.termination, SCRIPT_TERMINATION.ABORTED);
  } finally {
    controller.abort();
    await completion;
    if (taskId) await stopTask(fixture.scope, taskId);
  }
});

test("cross-process stop terminates the persisted owner and publishes a terminal record", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const fixture = setup(directory.path);
  const child = spawn(process.execPath, ["-e", "setTimeout(()=>{},10000)"], {
    cwd: directory.path,
    detached: true,
    stdio: "ignore",
  });
  const resource = createProcessTreeResource(child.pid);
  const repository = new TaskRepository(fixture.scope);
  const accepted = await repository.accept(fixture.scope, {
    startedAt: 1,
    acceptedAt: 2,
    overdueAt: 1000,
    resource,
  });

  await reconcileUnownedTasks(fixture.scope);
  const stopped = await stopTask(fixture.scope, accepted.taskId, { force: true });
  assert.equal(stopped.status, "cancelled");
  assert.equal(stopped.result.terminationEvidence.confirmedExited, true);
  assert.equal((await repository.detail(accepted.taskId)).status, "cancelled");
  assert.throws(() => process.kill(child.pid, 0), { code: "ESRCH" });
});

test("recovery preserves a task owned by another live supervisor process", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const fixture = setup(directory.path);
  const child = spawn(process.execPath, ["-e", "setTimeout(()=>{},10000)"], {
    cwd: directory.path,
    detached: true,
    stdio: "ignore",
  });
  const resource = createProcessTreeResource(child.pid);
  const owner = createProcessTreeResource(process.pid);
  const repository = new TaskRepository(fixture.scope);
  const accepted = await repository.accept(fixture.scope, {
    startedAt: 1,
    acceptedAt: 2,
    overdueAt: 1000,
    resource,
    supervisorResource: owner,
  });

  const [recovered] = await reconcileUnownedTasks(fixture.scope);
  assert.equal(recovered.taskId, accepted.taskId);
  assert.equal(recovered.status, "running");
  assert.equal(processResourceMatches(resource), true);
  await terminateExecutionResource(resource);
});

test("process identity requires the host platform and the current process start token", () => {
  const resource = createProcessTreeResource(process.pid);
  assert.equal(resource.platform, process.platform);
  assert.ok(resource.startToken);
  assert.doesNotMatch(resource.startToken, /^unverifiable:/u);
  assert.equal(processResourceMatches(resource), true);
  const foreignPlatform = resource.platform === "darwin" ? "win32" : "darwin";
  assert.equal(processResourceMatches({ ...resource, platform: foreignPlatform }), false);
  assert.equal(processResourceMatches({ ...resource, startToken: "stale" }), false);
});

test("task subscriptions observe and deduplicate a transition committed by another process", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const fixture = setup(directory.path);
  const repository = new TaskRepository(fixture.scope);
  const startedAt = Date.now();
  const accepted = await repository.accept(fixture.scope, {
    startedAt,
    acceptedAt: startedAt + 1,
    overdueAt: startedAt + 1000,
  });
  const changes = [];
  const changed = Promise.withResolvers();
  const unsubscribe = subscribeTasks(
    fixture.scope,
    (record) => {
      changes.push(record);
      if (record.taskId === accepted.taskId && record.health === "overdue") changed.resolve(record);
    },
    { taskId: accepted.taskId, afterRevision: accepted.revision, onError: changed.reject },
  );
  try {
    const script = `
      const [runtimeParamsUrl, moduleUrl, scope, taskId] = process.argv.slice(1);
      const {activateRuntimeParams, createDefaultRuntimeParamsDocument} = await import(runtimeParamsUrl);
      activateRuntimeParams(createDefaultRuntimeParamsDocument());
      const {TaskRepository} = await import(moduleUrl);
      const repo = new TaskRepository(JSON.parse(scope));
      let task = await repo.detail(taskId);
      task = await repo.transition(task,{health:"overdue"});
      task = await repo.transition(task,{operation:"reconciling",deadlineAt:0});
      await repo.transition(task, "failed", {error: "test settlement"});
    `;
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        script,
        new URL("../../../shared/runtime-params.js", import.meta.url).href,
        new URL("../../src/runtime/tool-tasks/task-repository.js", import.meta.url).href,
        JSON.stringify(fixture.scope),
        accepted.taskId,
      ],
      { stdio: "inherit" },
    );
    const exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => resolve(code));
    });
    assert.equal(exitCode, 0);
    const record = await Promise.race([
      changed.promise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Cross-process task change was not observed")), 2000),
      ),
    ]);
    assert.equal(record.revision, 2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(
      changes
        .filter((item) => item.taskId === accepted.taskId)
        .map(({ revision, status, health, operation }) => ({
          revision,
          status: operation !== "idle" ? operation : health === "overdue" ? health : status,
        })),
      [
        { revision: 2, status: "overdue" },
        { revision: 3, status: "reconciling" },
        { revision: 4, status: "failed" },
      ],
    );
  } finally {
    unsubscribe();
  }
});
