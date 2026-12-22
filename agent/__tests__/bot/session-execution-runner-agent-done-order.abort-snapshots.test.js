/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import { createTestRuntimeContext } from "../helpers/test-runtime-context.js";
import { TEST_MODEL_GLOBAL_CONFIG } from "../helpers/test-model-config.js";
import { createModelContext } from "@noobot/context-protocol";
import {
  readContextMessageValue,
  resolveContextMessageKey,
  writeContextMessageMetadata,
} from "@noobot/context-protocol/message/codec";
import { createMessageUid } from "@noobot/session-protocol/message-identity";
import {
  assert,
  fs,
  os,
  path,
  createRunner,
  AGENT_LIFECYCLE_BRANCH_STATE,
  AGENT_LIFECYCLE_STATE,
  loadStoppedModelMessageSnapshot,
  collectLifecycleStates,
  findStoppedLifecycleEvent,
} from "./session-execution-runner-agent-done-order.fixtures.js";
import { initializeSessionTree, persistSession } from "../helpers/runtime-events-env.js";
import { SESSION_CALLER } from "@noobot/shared/session-caller";

function activeContextFor(messageBlocks) {
  return createModelContext({
    messageBlocks: Object.fromEntries(
      Object.entries(messageBlocks).map(([lane, messages]) => [
        lane,
        messages.map((message) =>
          writeContextMessageMetadata(message, { messageUid: createMessageUid() }),
        ),
      ]),
    ),
  });
}

test("runSession fails and logs unstructured abort errors", async () => {
  const callOrder = [];
  const events = [];
  const eventListener = {
    onEvent(event) {
      events.push(event);
    },
  };
  const abortError = new Error("aborted");
  abortError.name = "AbortError";
  const runner = createRunner({
    callOrder,
    eventListener,
    agentRunner: async () => {
      throw abortError;
    },
    finalizeRunSession: async () => ({ ok: true }),
  });

  await assert.rejects(
    () =>
      runner.runAcceptedSession({
        turnScopeId: "turn-default",
        userId: "u1",
        sessionId: "s1",
        message: "hello",
      }),
    /aborted/,
  );

  assert.deepEqual(collectLifecycleStates(events), [
    AGENT_LIFECYCLE_STATE.INITIALIZING,
    AGENT_LIFECYCLE_STATE.RUNNING,
    AGENT_LIFECYCLE_BRANCH_STATE.FAILED,
  ]);
  assert.ok(callOrder.includes("errorLogger.log"));
});

test("runSession projects the structured timeout reason into interrupted lifecycle state", async () => {
  const callOrder = [];
  const events = [];
  const abortController = new AbortController();
  abortController.abort({
    type: "run_timeout",
    reason: "run timeout after 18000000ms",
    timeoutMs: 18000000,
  });
  const abortError = new Error("Request was aborted.");
  abortError.name = "AbortError";
  const runner = createRunner({
    callOrder,
    eventListener: { onEvent: (event) => events.push(event) },
    agentRunner: async () => {
      throw abortError;
    },
    finalizeRunSession: async () => ({ ok: true }),
  });

  await assert.rejects(
    () =>
      runner.runAcceptedSession({
        turnScopeId: "turn-default",
        userId: "u1",
        sessionId: "s1",
        message: "hello",
        abortSignal: abortController.signal,
      }),
    /Request was aborted/,
  );

  const interruptedEvent = events.find(
    (item) => item.data?.state === AGENT_LIFECYCLE_BRANCH_STATE.INTERRUPTED,
  );
  assert.equal(interruptedEvent?.data?.stopType, "run_timeout");
  assert.equal(interruptedEvent?.data?.error, "run timeout after 18000000ms");
});

test("runSession persists stopped model message snapshot from runtime candidate on abort", async () => {
  const callOrder = [];
  const events = [];
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-runner-stop-snapshot-"));
  await initializeSessionTree(workspaceRoot, "u1");
  await persistSession(workspaceRoot, "u1", {
    sessionId: "session-used",
    parentSessionId: "",
    caller: SESSION_CALLER.USER,
  });
  const runtime = createTestRuntimeContext({
    globalConfig: { ...TEST_MODEL_GLOBAL_CONFIG, workspaceRoot },
    activeMessageContext: activeContextFor({
      system: [{ type: "system", content: "system" }],
      history: [],
      incremental: [
        writeContextMessageMetadata(
          { type: "human", content: "hello" },
          { dialogProcessId: "dialog-1", turnScopeId: "turn-1" },
        ),
      ],
    }),
    stoppedModelMessageSnapshotCandidate: {
      userId: "u1",
      sessionId: "session-used",
      parentSessionId: "",
      dialogProcessId: "dialog-1",
      turnScopeId: "turn-1",
    },
  });
  const eventListener = {
    onEvent(event) {
      events.push(event);
    },
  };
  const abortError = new Error("aborted");
  abortError.name = "AbortError";
  abortError.reason = { type: "user_stop" };
  const runner = createRunner({
    callOrder,
    eventListener,
    runtime,
    agentRunner: async () => {
      throw abortError;
    },
    finalizeRunSession: async () => ({ ok: true }),
  });

  await assert.rejects(
    () =>
      runner.runAcceptedSession({
        turnScopeId: "turn-1",
        userId: "u1",
        sessionId: "s1",
        message: "hello",
      }),
    /aborted/,
  );

  const loaded = await loadStoppedModelMessageSnapshot({
    globalConfig: { ...TEST_MODEL_GLOBAL_CONFIG, workspaceRoot },
    identity: {
      userId: "u1",
      sessionId: "session-used",
      dialogProcessId: "dialog-1",
      turnScopeId: "turn-1",
    },
  });
  assert.equal(loaded.messages[0].content, "system");
  assert.equal(loaded.messages.at(-1).content, "hello");
  assert.equal(loaded.messageBlocks.system[0].content, "system");
  const savedEvent = events.find((item) => item.event === "stopped_model_message_snapshot_saved");
  assert.equal(savedEvent?.data?.source, "runner_user_stop_catch");
  assert.deepEqual(savedEvent?.data?.roundIdentityAudit?.blocks?.incremental, {
    total: 1,
    complete: 1,
    missing: 0,
    partial: 0,
  });
  const stoppedEvent = findStoppedLifecycleEvent(events);
  assert.equal(stoppedEvent?.data?.stoppedSnapshotPersistence?.status, "saved");
  assert.equal(stoppedEvent?.data?.stoppedSnapshotPersistence?.source, "runner_user_stop_catch");
  assert.equal(stoppedEvent?.data?.canResume, true);
  assert.deepEqual(stoppedEvent?.data?.stoppedSnapshotPersistence?.identity, {
    userId: "u1",
    sessionId: "session-used",
    parentSessionId: "",
    dialogProcessId: "dialog-1",
    turnScopeId: "turn-1",
  });
  assert.equal(stoppedEvent?.data?.stoppedSnapshotPersistence?.messageCount, 2);
});

test("runSession persists stopped model message snapshot for plain user_stop error objects", async () => {
  const callOrder = [];
  const events = [];
  const workspaceRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "noobot-runner-plain-user-stop-snapshot-"),
  );
  await initializeSessionTree(workspaceRoot, "u1");
  await persistSession(workspaceRoot, "u1", {
    sessionId: "session-used",
    parentSessionId: "",
    caller: SESSION_CALLER.USER,
  });
  const runtime = createTestRuntimeContext({
    globalConfig: { ...TEST_MODEL_GLOBAL_CONFIG, workspaceRoot },
    activeMessageContext: activeContextFor({
      system: [{ type: "system", content: "system second" }],
      history: [{ type: "ai", content: "previous assistant" }],
      incremental: [{ type: "human", content: "second stop snapshot" }],
    }),
    stoppedModelMessageSnapshotCandidate: {
      userId: "u1",
      sessionId: "session-used",
      parentSessionId: "",
      dialogProcessId: "dialog-2",
      turnScopeId: "turn-2",
    },
  });
  const eventListener = {
    onEvent(event) {
      events.push(event);
    },
  };
  const runner = createRunner({
    callOrder,
    eventListener,
    runtime,
    agentRunner: async () => {
      throw { type: "user_stop", reason: "second user stop" };
    },
    finalizeRunSession: async () => ({ ok: true }),
  });

  await assert.rejects(
    () =>
      runner.runAcceptedSession({
        turnScopeId: "turn-2",
        userId: "u1",
        sessionId: "s1",
        message: "hello",
      }),
    (error) => error?.type === "user_stop" && error?.message === "second user stop",
  );

  const loaded = await loadStoppedModelMessageSnapshot({
    globalConfig: { ...TEST_MODEL_GLOBAL_CONFIG, workspaceRoot },
    identity: {
      userId: "u1",
      sessionId: "session-used",
      dialogProcessId: "dialog-2",
      turnScopeId: "turn-2",
    },
  });
  assert.equal(loaded.messages[0].content, "system second");
  assert.equal(loaded.messages[1].content, "previous assistant");
  assert.equal(loaded.messages.at(-1).content, "second stop snapshot");
  assert.equal(loaded.messageBlocks.system[0].content, "system second");
  const savedEvent = events.find((item) => item.event === "stopped_model_message_snapshot_saved");
  assert.equal(savedEvent?.data?.source, "runner_user_stop_catch");
  const stoppedEvent = findStoppedLifecycleEvent(events);
  assert.equal(stoppedEvent?.data?.state, AGENT_LIFECYCLE_BRANCH_STATE.USER_STOPPED);
  assert.equal(stoppedEvent?.data?.stoppedSnapshotPersistence?.status, "saved");
  assert.equal(stoppedEvent?.data?.canResume, true);
});

test("runSession seals stopped snapshot only after the abort reaches the terminal catch", async () => {
  const callOrder = [];
  const events = [];
  const workspaceRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "noobot-runner-stop-signal-snapshot-"),
  );
  await initializeSessionTree(workspaceRoot, "u1");
  await persistSession(workspaceRoot, "u1", {
    sessionId: "session-used",
    parentSessionId: "",
    caller: SESSION_CALLER.USER,
  });
  const abortController = new AbortController();
  const runtime = createTestRuntimeContext({
    globalConfig: { ...TEST_MODEL_GLOBAL_CONFIG, workspaceRoot },
    activeMessageContext: activeContextFor({
      system: [{ type: "system", content: "system" }],
      history: [],
      incremental: [{ type: "human", content: "hello before signal" }],
    }),
    stoppedModelMessageSnapshotCandidate: {
      userId: "u1",
      sessionId: "session-used",
      parentSessionId: "",
      dialogProcessId: "dialog-1",
      turnScopeId: "turn-signal",
    },
  });
  const eventListener = {
    onEvent(event) {
      events.push(event);
    },
  };
  const abortError = new Error("aborted after signal");
  abortError.name = "AbortError";
  const runner = createRunner({
    callOrder,
    eventListener,
    runtime,
    agentRunner: async () => {
      abortController.abort({ type: "user_stop", reason: "user stop action" });
      await new Promise((resolve) => setImmediate(resolve));
      runtime.activeMessageContext.messageBlocks.incremental.push(
        writeContextMessageMetadata(
          { type: "human", role: "user", content: "terminal hook injection after stop signal" },
          {
            contextMessageId: "cm_terminal_hook",
            injectedMessage: true,
            injectedMessageType: "separate_model_relay:guidance",
          },
        ),
      );
      throw abortError;
    },
    finalizeRunSession: async () => ({ ok: true }),
  });

  await assert.rejects(
    () =>
      runner.runAcceptedSession({
        turnScopeId: "turn-signal",
        userId: "u1",
        sessionId: "s1",
        message: "hello",
        abortSignal: abortController.signal,
      }),
    /aborted after signal/,
  );

  const loaded = await loadStoppedModelMessageSnapshot({
    globalConfig: { ...TEST_MODEL_GLOBAL_CONFIG, workspaceRoot },
    identity: {
      userId: "u1",
      sessionId: "session-used",
      dialogProcessId: "dialog-1",
      turnScopeId: "turn-signal",
    },
  });
  assert.equal(loaded.messages[0].content, "system");
  assert.equal(loaded.messages.at(-1).content, "terminal hook injection after stop signal");
  assert.equal(readContextMessageValue(loaded.messages.at(-1), "injectedMessage"), true);
  assert.equal(
    readContextMessageValue(loaded.messages.at(-1), "injectedMessageType"),
    "separate_model_relay:guidance",
  );
  const savedEvent = events.find((item) => item.event === "stopped_model_message_snapshot_saved");
  assert.equal(savedEvent?.data?.source, "runner_user_stop_catch");
  const stoppedEvent = findStoppedLifecycleEvent(events);
  assert.equal(stoppedEvent?.data?.stoppedSnapshotPersistence?.status, "saved");
  assert.equal(stoppedEvent?.data?.stoppedSnapshotPersistence?.source, "runner_user_stop_catch");
});

test("runSession drains accepted user interjections before sealing the stopped snapshot", async () => {
  const callOrder = [];
  const events = [];
  const workspaceRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "noobot-runner-stop-interjection-snapshot-"),
  );
  await initializeSessionTree(workspaceRoot, "u1");
  await persistSession(workspaceRoot, "u1", {
    sessionId: "session-used",
    parentSessionId: "",
    caller: SESSION_CALLER.USER,
  });
  const modelContext = createModelContext({
    activeTurnIdentity: {
      dialogProcessId: "dialog-1",
      turnScopeId: "turn-stop-interjection",
    },
    messageBlocks: {
      system: [
        writeContextMessageMetadata(
          { type: "system", content: "system" },
          { messageUid: createMessageUid() },
        ),
      ],
      history: [],
      incremental: [
        writeContextMessageMetadata(
          { type: "human", content: "hello" },
          { messageUid: createMessageUid() },
        ),
      ],
    },
  });
  const runtime = createTestRuntimeContext({
    identity: {
      userId: "u1",
      sessionId: "session-used",
      dialogProcessId: "dialog-1",
      turnScopeId: "turn-stop-interjection",
    },
    globalConfig: { ...TEST_MODEL_GLOBAL_CONFIG, workspaceRoot },
    activeMessageContext: modelContext,
    stoppedModelMessageSnapshotCandidate: {
      userId: "u1",
      sessionId: "session-used",
      parentSessionId: "",
      dialogProcessId: "dialog-1",
      turnScopeId: "turn-stop-interjection",
    },
  });
  const abortError = new Error("stopped with interjections");
  abortError.name = "AbortError";
  abortError.reason = { type: "user_stop" };
  const queued = [
    {
      commandId: "interjection-command-1",
      messageUid: "interjection-uid-interjection-command-1",
      message: "first interjection",
      receivedAt: "2026-05-21T00:00:01.000Z",
      interjectionSequence: 1,
    },
    {
      commandId: "interjection-command-2",
      messageUid: "interjection-uid-interjection-command-2",
      message: "second interjection",
      receivedAt: "2026-05-21T00:00:02.000Z",
      interjectionSequence: 2,
    },
  ];
  const runner = createRunner({
    callOrder,
    eventListener: { onEvent: (event) => events.push(event) },
    runtime,
    agentRunner: async () => {
      throw abortError;
    },
    finalizeRunSession: async () => ({ ok: true }),
  });

  await assert.rejects(
    () =>
      runner.runAcceptedSession({
        turnScopeId: "turn-stop-interjection",
        userId: "u1",
        sessionId: "s1",
        message: "hello",
        userInterjectionPort: {
          async consume(consumer) {
            callOrder.push("consumeUserInterjections");
            await consumer(queued);
            return queued;
          },
        },
      }),
    (error) => {
      assert.match(error.message, /stopped with interjections/);
      assert.equal(error.cause, abortError);
      return true;
    },
  );

  const stoppedEvent = findStoppedLifecycleEvent(events);
  const identity = stoppedEvent?.data?.stoppedSnapshotPersistence?.identity;
  assert.ok(identity, JSON.stringify(events));
  const loaded = await loadStoppedModelMessageSnapshot({
    globalConfig: { ...TEST_MODEL_GLOBAL_CONFIG, workspaceRoot },
    identity,
  });
  const restoredInterjections = loaded.messageBlocks.incremental.filter(
    (message) =>
      readContextMessageValue(message, "injectedMessageType") === "noobot.user_interjection",
  );
  assert.deepEqual(
    restoredInterjections
      .filter((message) => !readContextMessageValue(message, "sourceMessageUid"))
      .map((message) => [message.content, resolveContextMessageKey(message), message.type]),
    [
      ["first interjection", "interjection-uid-interjection-command-1", "human"],
      ["second interjection", "interjection-uid-interjection-command-2", "human"],
    ],
  );
  assert.equal(restoredInterjections.length, 4);
  for (let index = 0; index < queued.length; index += 1) {
    const meta = restoredInterjections[index * 2 + 1];
    assert.equal(readContextMessageValue(meta, "sourceMessageUid"), queued[index].messageUid);
    assert.match(meta.content, /"sessionId": "session-used"/);
    assert.match(meta.content, /"turnScopeId": "turn-stop-interjection"/);
  }
  const acceptedTurnCheck = callOrder.indexOf("assertReusedUserTurnIdentity");
  assert.ok(acceptedTurnCheck >= 0);
  assert.ok(acceptedTurnCheck < callOrder.indexOf("consumeUserInterjections"));
});

test("runSession emits stopped snapshot diagnostic when abort candidate is incomplete", async () => {
  const callOrder = [];
  const events = [];
  const eventListener = {
    onEvent(event) {
      events.push(event);
    },
  };
  const abortError = new Error("aborted");
  abortError.name = "AbortError";
  abortError.reason = { type: "user_stop" };
  const runner = createRunner({
    callOrder,
    eventListener,
    runtime: createTestRuntimeContext({
      activeMessageContext: activeContextFor({ system: [], history: [], incremental: [] }),
      stoppedModelMessageSnapshotCandidate: {
        userId: "u1",
        sessionId: "session-used",
        dialogProcessId: "dialog-1",
        turnScopeId: "",
      },
    }),
    agentRunner: async () => {
      throw abortError;
    },
    finalizeRunSession: async () => ({ ok: true }),
  });

  await assert.rejects(
    () =>
      runner.runAcceptedSession({
        turnScopeId: "turn-default",
        userId: "u1",
        sessionId: "s1",
        message: "hello",
      }),
    /aborted/,
  );

  const skippedEvent = events.find(
    (item) => item.event === "stopped_model_message_snapshot_save_skipped",
  );
  assert.equal(skippedEvent?.data?.reason, "missing_identity");
  assert.deepEqual(skippedEvent?.data?.missingIdentityFields, ["turnScopeId"]);
  const stoppedEvent = findStoppedLifecycleEvent(events);
  assert.equal(stoppedEvent?.data?.stoppedSnapshotPersistence?.status, "skipped");
  assert.equal(stoppedEvent?.data?.stoppedSnapshotPersistence?.reason, "missing_identity");
  assert.deepEqual(stoppedEvent?.data?.stoppedSnapshotPersistence?.missingIdentityFields, [
    "turnScopeId",
  ]);
});
