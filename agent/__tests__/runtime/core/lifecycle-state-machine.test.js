/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  AGENT_LIFECYCLE_BRANCH_STATE,
  AGENT_LIFECYCLE_STATE,
  createAgentLifecycleMachine,
  resolveInitialLifecycleState,
  syncLifecycleRuntimeState,
} from "../../../src/runtime/lifecycle/state-machine.js";
import { AGENT_RUN_EVENT } from "../../../src/events/run-event.js";

test("resume identity is immutable and owned by lifecycle base payload", async () => {
  const events = [];
  const machine = createAgentLifecycleMachine({
    now: () => "2026-01-01T00:00:00.000Z",
    basePayload: { resumeFromStoppedSnapshot: true },
    eventListener: { onEvent: (event) => events.push(event) },
  });
  for (const resumeFromStoppedSnapshot of [true, false, undefined]) {
    assert.throws(
      () => machine.enterRunning({ resumeFromStoppedSnapshot }),
      /owned by basePayload/,
    );
  }
  assert.equal(events.length, 0);
  assert.equal((await machine.enterRunning()).resumeFromStoppedSnapshot, true);
  assert.equal(events[0].data.sequence, 1);
});

test("rejected identity changes preserve lifecycle state and event ordering", async () => {
  const events = [];
  const basePayload = {
    resumeFromStoppedSnapshot: false,
    executionId: "execution-1",
    executionKind: "chat",
    parentExecutionId: "parent-1",
    rootExecutionId: "root-1",
    stage: "main",
    origin: { source: "user" },
  };
  const machine = createAgentLifecycleMachine({
    now: () => "2026-01-01T00:00:00.000Z",
    basePayload,
    eventListener: { onEvent: (event) => events.push(event) },
  });
  await machine.enterRunning();
  const snapshot = machine.snapshot;
  const conflicts = [
    { executionId: "other" },
    { executionKind: "other" },
    { parentExecutionId: "other" },
    { rootExecutionId: "other" },
    { stage: "other" },
    { origin: { source: "other" } },
  ];
  for (const extra of conflicts) {
    for (const state of [AGENT_LIFECYCLE_STATE.MEMORY, AGENT_LIFECYCLE_BRANCH_STATE.FAILED]) {
      assert.throws(() => machine.transition(state, extra), {
        code: "AGENT_LIFECYCLE_EXECUTION_IDENTITY_CONFLICT",
      });
      assert.equal(machine.state, AGENT_LIFECYCLE_STATE.RUNNING);
      assert.equal(machine.branchState, "");
      assert.deepEqual(machine.snapshot, snapshot);
      assert.equal(events.length, 1);
    }
  }
  const next = await machine.enterPersisting();
  assert.equal(next.previousState, AGENT_LIFECYCLE_STATE.RUNNING);
  assert.equal(next.revision, 2);
  assert.equal(next.sequence, 2);
});

test("agent lifecycle machine emits normalized state change payload", async () => {
  const events = [];
  const machine = createAgentLifecycleMachine({
    eventListener: { onEvent: (event) => events.push(event) },
    now: () => "2026-01-01T00:00:00.000Z",
    basePayload: {
      sessionId: "s1",
      dialogProcessId: "d1",
      turnScopeId: "t1",
      resumeFromStoppedSnapshot: true,
    },
  });

  await machine.transition(AGENT_LIFECYCLE_STATE.RESUME_INITIALIZING);
  await machine.transition(AGENT_LIFECYCLE_STATE.RUNNING);
  await machine.transition(AGENT_LIFECYCLE_BRANCH_STATE.FAILED, { error: "boom" });

  assert.deepEqual(
    events.map((item) => item.event),
    [
      AGENT_RUN_EVENT.LIFECYCLE_STATE_CHANGED,
      AGENT_RUN_EVENT.LIFECYCLE_STATE_CHANGED,
      AGENT_RUN_EVENT.LIFECYCLE_STATE_CHANGED,
    ],
  );
  assert.equal(events[0].data.state, "resume_initializing");
  assert.equal(events[0].data.previousState, "");
  assert.equal(events[1].data.previousState, "resume_initializing");
  assert.equal(events[2].data.state, "failed");
  assert.equal(events[2].data.branchState, "failed");
  assert.equal(events[2].data.previousState, "running");
  assert.equal(events[2].data.error, "boom");
  assert.equal(machine.state, "running");
  assert.equal(machine.branchState, "failed");
});

test("agent lifecycle helpers resolve initial state and sync runtime fields", async () => {
  assert.equal(resolveInitialLifecycleState({}), AGENT_LIFECYCLE_STATE.INITIALIZING);
  assert.equal(
    resolveInitialLifecycleState({ resumeFromStoppedSnapshot: true }),
    AGENT_LIFECYCLE_STATE.RESUME_INITIALIZING,
  );

  const machine = createAgentLifecycleMachine({
    now: () => "2026-01-01T00:00:00.000Z",
    basePayload: { resumeFromStoppedSnapshot: true },
  });
  await machine.transition(resolveInitialLifecycleState({ resumeFromStoppedSnapshot: true }));
  const runtime = {};

  syncLifecycleRuntimeState(runtime, machine);
  assert.equal(runtime.agentLifecycle, machine);
  assert.equal(runtime.agentLifecycle.state, AGENT_LIFECYCLE_STATE.RESUME_INITIALIZING);

  await machine.enterRunning();
  syncLifecycleRuntimeState(runtime, machine);
  assert.equal(runtime.agentLifecycle.state, AGENT_LIFECYCLE_STATE.RUNNING);
  assert.equal(Object.hasOwn(runtime, "agentLifecycleState"), false);
});

test("agent lifecycle phase methods and terminal branch payloads are standardized", async () => {
  const events = [];
  const machine = createAgentLifecycleMachine({
    eventListener: { onEvent: (event) => events.push(event) },
    now: () => "2026-01-01T00:00:00.000Z",
    basePayload: { resumeFromStoppedSnapshot: false },
  });

  await machine.transition(resolveInitialLifecycleState({ resumeFromStoppedSnapshot: false }));
  await machine.enterRunning();
  await machine.enterPersisting();
  await machine.enterMemory();
  await machine.complete();

  assert.deepEqual(
    events.map((item) => item.data.state),
    [
      AGENT_LIFECYCLE_STATE.INITIALIZING,
      AGENT_LIFECYCLE_STATE.RUNNING,
      AGENT_LIFECYCLE_STATE.PERSISTING,
      AGENT_LIFECYCLE_STATE.MEMORY,
      AGENT_LIFECYCLE_STATE.COMPLETED,
    ],
  );

  assert.equal(typeof machine.stop, "undefined");

  const skippedPersistence = {
    status: "skipped",
    reason: "non_user_abort",
    source: "runner_abort_catch",
    messageCount: 0,
    systemCount: 0,
    historyCount: 0,
    incrementalCount: 0,
  };
  await machine.userStop({
    reason: "user stopped",
    stoppedSnapshotPersistence: skippedPersistence,
  });
  assert.equal(events.at(-1).data.state, AGENT_LIFECYCLE_BRANCH_STATE.USER_STOPPED);
  assert.equal(events.at(-1).data.branchState, AGENT_LIFECYCLE_BRANCH_STATE.USER_STOPPED);
  assert.equal(events.at(-1).data.stopType, "user_stop");
  assert.equal(events.at(-1).data.canResume, false);
  assert.equal(events.at(-1).data.error, "user stopped");
  assert.deepEqual(events.at(-1).data.stoppedSnapshotPersistence, skippedPersistence);

  await machine.userStop({
    reason: "user stopped",
    stoppedSnapshotPersistence: {
      status: "saved",
      source: "runner_user_stop_catch",
      identity: { userId: "u1", sessionId: "s1", dialogProcessId: "d1", turnScopeId: "t1" },
      messageCount: 2,
      systemCount: 1,
      historyCount: 0,
      incrementalCount: 1,
    },
  });
  assert.equal(events.at(-1).data.stoppedSnapshotPersistence.status, "saved");
  assert.equal(events.at(-1).data.stoppedSnapshotPersistence.source, "runner_user_stop_catch");
  assert.equal(events.at(-1).data.stoppedSnapshotPersistence.messageCount, 2);
  assert.equal(events.at(-1).data.canResume, true);

  const eventCount = events.length;
  assert.throws(() => machine.userStop({ reason: "user stopped" }), /stoppedSnapshotPersistence/);
  assert.throws(
    () => machine.userStop({ reason: "", stoppedSnapshotPersistence: skippedPersistence }),
    /reason text/,
  );
  assert.throws(
    () =>
      machine.interrupt({
        reason: "timeout",
        stopType: "",
        stoppedSnapshotPersistence: skippedPersistence,
      }),
    /protocol abort stopType/,
  );
  assert.throws(
    () =>
      machine.interrupt({
        reason: "timeout",
        stopType: "user_stop",
        stoppedSnapshotPersistence: skippedPersistence,
      }),
    /protocol abort stopType/,
  );
  assert.equal(events.length, eventCount);

  await machine.interrupt({
    reason: "run timeout",
    stopType: "run_timeout",
    stoppedSnapshotPersistence: skippedPersistence,
  });
  assert.equal(events.at(-1).data.state, AGENT_LIFECYCLE_BRANCH_STATE.INTERRUPTED);
  assert.equal(events.at(-1).data.branchState, AGENT_LIFECYCLE_BRANCH_STATE.INTERRUPTED);
  assert.equal(events.at(-1).data.stopType, "run_timeout");
  assert.equal(events.at(-1).data.error, "run timeout");
  assert.equal(events.at(-1).data.canResume, false);

  await machine.fail({ error: new Error("boom") });
  assert.equal(events.at(-1).data.state, AGENT_LIFECYCLE_BRANCH_STATE.FAILED);
  assert.equal(events.at(-1).data.branchState, AGENT_LIFECYCLE_BRANCH_STATE.FAILED);
  assert.equal(events.at(-1).data.error, "boom");
});
