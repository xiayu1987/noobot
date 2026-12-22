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
import { createPluginActivationScopeSync } from "@noobot/plugin-runtime";
import { createAgentTurnResult } from "@noobot/agent-transport-protocol/agent-turn-result";
import { createRunner } from "./session-execution-runner-agent-done-order.fixtures.js";
import { createTestRuntimeContext } from "../helpers/test-runtime-context.js";
import { deliverManagedCall } from "../../src/runtime/tool-tasks/managed-call.js";
import { queryTasks } from "../../src/runtime/tool-tasks/task-query.js";

test("Runner finalization preserves leased execution until durable late settlement", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "background-runner-"));
  const completion = Promise.withResolvers();
  const disposed = Promise.withResolvers();
  let disposeCount = 0;
  const pluginScope = createPluginActivationScopeSync({
    entries: [
      {
        pluginId: "execution",
        surface: "service",
        manifest: {
          id: "execution",
          version: "1.0.0",
          protocolVersion: 2,
          requires: { ports: [] },
        },
        activate: () => ({
          protocolVersion: 2,
          pluginId: "execution",
          surface: "service",
          dispose() {
            disposeCount++;
            disposed.resolve();
          },
        }),
      },
    ],
    hostFactory: () => Object.freeze({}),
  });
  const runtime = createTestRuntimeContext({
    identity: {
      userId: "u1",
      sessionId: "session-used",
      dialogProcessId: "dialog-1",
      turnScopeId: "turn-default",
    },
  });
  let receipt;
  let executionRuntime;
  let finalized = false;
  const runner = createRunner({
    callOrder: [],
    runtime,
    runConfig: { pluginActivationScope: pluginScope },
    async agentRunner() {
      receipt = await deliverManagedCall(
        { runtime, call: { id: "late-call", name: "execute_script" } },
        async ({ runtime: ownedRuntime, managedExecution }) => {
          executionRuntime = ownedRuntime;
          managedExecution.begin();
          await completion.promise;
          assert.equal(finalized, true);
          assert.equal(pluginScope.disposed, false);
          assert.equal(ownedRuntime.projectCurrentTurnMessageEvent, undefined);
          assert.equal(ownedRuntime.activeMessageContext, null);
          return {
            result: {
              success: true,
              toolResultText: JSON.stringify({ ok: true, stdout: "late" }),
              resourceRefs: [],
              mutationRefs: [],
              transferEnvelopes: [],
            },
          };
        },
        { foregroundWaitMs: 5, backgroundOverdueMs: 10000 },
      );
      return createAgentTurnResult({
        output: "finished",
        modelMessageId: "final-message",
        traces: [],
        modelMessages: [],
        modelLoopRound: 1,
        turnMessages: [
          {
            messageUid: "sm_final",
            modelMessageId: "final-message",
            role: "assistant",
            type: "message",
            content: "finished",
            dialogProcessId: "dialog-1",
            turnScopeId: "turn-default",
          },
        ],
      });
    },
    async finalizeRunSession() {
      finalized = true;
      return { ok: true };
    },
  });
  const initialize = runner.initializeRunSessionRuntime;
  runner.initializeRunSessionRuntime = async (request) => ({
    ...(await initialize(request)),
    sessionDir: directory.path,
  });
  try {
    await runner.runAcceptedSession({
      turnScopeId: "turn-default",
      userId: "u1",
      sessionId: "s1",
      message: "run",
    });
    assert.equal(receipt.result.delivery.kind, "accepted");
    assert.equal(finalized, true);
    assert.equal(pluginScope.disposed, false);
    assert.throws(() => pluginScope.retain(), /closing/);
    runtime.activeMessageContext = null;
    completion.resolve();
    const { task } = await queryTasks(executionRuntime.systemRuntime, {
      id: receipt.result.delivery.taskId,
      "wait-ms": "30000",
    });
    await disposed.promise;
    assert.equal(task.status, "succeeded");
    assert.equal(task.turnScopeId, "turn-default");
    assert.equal(task.result.output.stdout, "late");
    assert.equal(disposeCount, 1);
  } finally {
    completion.resolve();
    pluginScope.dispose();
    if (receipt) await disposed.promise;
  }
});
