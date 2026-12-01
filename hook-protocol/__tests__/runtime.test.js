/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import assert from "node:assert/strict";
import test from "node:test";
import {
  assertOptionalHookManager,
  requireSessionDeletionHookCompletion,
  createHookManager,
  HookExecutionError,
  HOOK_OUTCOME_STATUS,
  HOOK_CANCELLATION_MODE,
  HOOK_POINT,
  requireHookPointDescriptor,
} from "../src/index.js";

test("session deletion handlers complete without returning ownership claims", () => {
  requireSessionDeletionHookCompletion({ outcomes: [] });
  requireSessionDeletionHookCompletion({ outcomes: [{ handlerId: "cleanup", value: undefined }] });
  assert.throws(
    () => requireSessionDeletionHookCompletion({ outcomes: [{ handlerId: "cleanup", value: {} }] }),
    /must complete without returning session ownership claims/,
  );
});

test("session deletion reports hook failures instead of returning successful cleanup", async () => {
  const manager = createHookManager();
  const cause = new Error("cleanup failed");
  manager.on(
    HOOK_POINT.SERVICE.AFTER_SESSION_DELETE,
    () => {
      throw cause;
    },
    { id: "cleanup-failure" },
  );
  await assert.rejects(
    manager.emit(HOOK_POINT.SERVICE.AFTER_SESSION_DELETE, {}),
    (error) => error instanceof HookExecutionError && error.cause === cause,
  );
});

test("hook point descriptors own cancellation policy", () => {
  assert.equal(
    requireHookPointDescriptor(HOOK_POINT.AGENT.BEFORE_LLM_CALL).cancellationMode,
    HOOK_CANCELLATION_MODE.PROPAGATE,
  );
  assert.equal(
    requireHookPointDescriptor(HOOK_POINT.AGENT.ON_ABORT).cancellationMode,
    HOOK_CANCELLATION_MODE.DETACHED,
  );
  assert.equal(
    requireHookPointDescriptor(HOOK_POINT.BOT.SESSION_RUN_ERROR).cancellationMode,
    HOOK_CANCELLATION_MODE.DETACHED,
  );
  assert.equal(
    requireHookPointDescriptor(HOOK_POINT.AGENT.BEFORE_STATE_COMMIT).cancellationMode,
    HOOK_CANCELLATION_MODE.DETACHED,
  );
  assert.equal(
    requireHookPointDescriptor(HOOK_POINT.AGENT.AFTER_STATE_COMMIT).cancellationMode,
    HOOK_CANCELLATION_MODE.DETACHED,
  );
});

test("protocol rejects unknown hook points and anonymous handlers", () => {
  const manager = createHookManager();
  assert.throws(() => manager.on("before_turn", () => {}, { id: "legacy" }), /unknown hook point/);
  assert.throws(() => manager.on(HOOK_POINT.AGENT.BEFORE_TURN, () => {}), /handler id is required/);
});

test("once registration is consumed atomically before concurrent invocations", async () => {
  const manager = createHookManager();
  let invocationCount = 0;
  manager.once(
    HOOK_POINT.AGENT.AFTER_TURN,
    async () => {
      invocationCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
    },
    { id: "test.once" },
  );
  await Promise.all([
    manager.emit(HOOK_POINT.AGENT.AFTER_TURN),
    manager.emit(HOOK_POINT.AGENT.AFTER_TURN),
  ]);
  assert.equal(invocationCount, 1);
});

test("duplicate handler ids are rejected", () => {
  const manager = createHookManager();
  manager.on(HOOK_POINT.AGENT.AFTER_TURN, () => {}, { id: "test.duplicate" });
  assert.throws(
    () => manager.on(HOOK_POINT.AGENT.AFTER_TURN, () => {}, { id: "test.duplicate" }),
    /duplicate hook handler id/,
  );
});

test("timeout aborts the handler signal and fail-flow points throw", async () => {
  const manager = createHookManager();
  let observedAbort = false;
  manager.on(
    HOOK_POINT.AGENT.BEFORE_TURN,
    async (_context, invocation) => {
      await new Promise((resolve) => {
        invocation.signal.addEventListener(
          "abort",
          () => {
            observedAbort = true;
            resolve();
          },
          { once: true },
        );
      });
    },
    { id: "test.timeout", timeoutMs: 10 },
  );
  await assert.rejects(
    manager.emit(HOOK_POINT.AGENT.BEFORE_TURN),
    (error) => error instanceof HookExecutionError && error.cause?.code === "HOOK_TIMEOUT",
  );
  assert.equal(observedAbort, true);
});

test("parent cancellation propagates the single abort fact without hook failure reporting", async () => {
  const reportedErrors = [];
  const manager = createHookManager({
    onError: (event) => reportedErrors.push(event),
  });
  const controller = new AbortController();
  const abortReason = Object.assign(new Error("stopped by user"), {
    name: "AbortError",
    code: "USER_STOP",
    type: "user_stop",
  });
  let secondHandlerCalls = 0;
  manager.on(
    HOOK_POINT.AGENT.BEFORE_TURN,
    async (_context, invocation) => {
      await new Promise((resolve) => {
        invocation.signal.addEventListener("abort", resolve, { once: true });
      });
    },
    { id: "test.parent-abort.first" },
  );
  manager.on(
    HOOK_POINT.AGENT.BEFORE_TURN,
    () => {
      secondHandlerCalls += 1;
    },
    { id: "test.parent-abort.second" },
  );

  const emitted = manager.emit(HOOK_POINT.AGENT.BEFORE_TURN, {}, { signal: controller.signal });
  controller.abort(abortReason);

  await assert.rejects(emitted, (error) => error === abortReason);
  assert.equal(secondHandlerCalls, 0);
  assert.deepEqual(reportedErrors, []);
});

for (const point of [
  HOOK_POINT.BOT.BEFORE_AGENT_DISPATCH,
  HOOK_POINT.WORKFLOW.NODE_AGENT_EXECUTE,
]) {
  test(`${point} retains operation ownership until cancelled execution finishes`, async () => {
    const manager = createHookManager();
    const controller = new AbortController();
    const started = Promise.withResolvers();
    const cleanup = Promise.withResolvers();
    const events = [];
    manager.on(
      point,
      async (_context, { signal }) => {
        const cancelled = new Promise((resolve) =>
          signal.addEventListener("abort", resolve, { once: true }),
        );
        started.resolve();
        await cancelled;
        await cleanup.promise;
        events.push("terminal-event-delivered");
      },
      { id: "execution-owner" },
    );
    const reason = new Error("user stop");
    const operation = manager.emit(point, {}, { signal: controller.signal }).finally(() => {
      events.push("operation-released");
    });
    const rejected = assert.rejects(operation, (error) => error === reason);
    await started.promise;
    controller.abort(reason);
    await new Promise((resolve) => setImmediate(resolve));
    const eventsBeforeCleanup = [...events];
    cleanup.resolve();
    await rejected;
    assert.deepEqual(eventsBeforeCleanup, []);
    assert.deepEqual(events, ["terminal-event-delivered", "operation-released"]);
  });
}

test("observer point returns a canonical failure outcome without failing the flow", async () => {
  const manager = createHookManager();
  manager.on(
    HOOK_POINT.AGENT.AFTER_TURN,
    () => {
      throw new Error("observer failure");
    },
    { id: "test.observer" },
  );
  const result = await manager.emit(HOOK_POINT.AGENT.AFTER_TURN);
  assert.equal(result.failures.length, 1);
  assert.equal(result.outcomes[0].status, HOOK_OUTCOME_STATUS.FAILED);
  assert.equal(result.outcomes[0].error.message, "observer failure");
});

test("assertOptionalHookManager accepts a hook manager or null and rejects everything else", () => {
  const manager = createHookManager();
  assert.equal(assertOptionalHookManager(manager), manager);
  assert.equal(assertOptionalHookManager(null), null);
  for (const invalid of [undefined, {}, { on() {} }, { emit() {} }, "manager", 1]) {
    assert.throws(
      () => assertOptionalHookManager(invalid, "testManager"),
      /testManager must be a hook manager with on\/emit or null/,
    );
  }
});
