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
import { deliverManagedCall } from "../../src/runtime/tool-tasks/managed-call.js";
import { TaskRepository } from "../../src/runtime/tool-tasks/task-repository.js";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "../../../shared/runtime-params.js";
import { getRuntimeThresholdSnapshot } from "../../../shared/runtime-threshold-state.js";

if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

test(
  "a task retains execution resources through cross-turn durable settlement",
  { timeout: 5000 },
  async () => {
    await using directory = await mkdtempDisposable(join(tmpdir(), "managed-lifecycle-"));
    const completed = Promise.withResolvers();
    const released = Promise.withResolvers();
    const abort = new AbortController();
    const identity = {
      sessionDir: directory.path,
      userId: "alice",
      sessionId: "session",
      turnScopeId: "original-turn",
      dialogProcessId: "original-dialog",
    };
    let releases = 0;
    const runtime = {
      systemRuntime: {
        ...identity,
        messageEventStream: {},
        pluginActivationScope: {
          retain: () => async () => {
            releases++;
            try {
              const record = await new TaskRepository(identity).detail(
                receipt.result.delivery.taskId,
              );
              assert.equal(record.status, "succeeded");
              assert.equal(record.turnScopeId, "original-turn");
              assert.deepEqual(record.result.resourceRefs, [{ attachmentRef: "generated-output" }]);
              released.resolve();
            } catch (error) {
              released.reject(error);
            }
          },
        },
      },
      runConfig: {},
      projectCurrentTurnMessageEvent: () => assert.fail("closed turn must not receive events"),
    };
    let executing;
    const receipt = await deliverManagedCall(
      { runtime, call: { id: "call", name: "execute_script" }, abortSignal: abort.signal },
      async ({ runtime: executionRuntime, managedExecution }) => {
        executing = executionRuntime;
        managedExecution.begin();
        await completed.promise;
        assert.equal(executionRuntime.abortSignal.aborted, false);
        assert.equal(executionRuntime.projectCurrentTurnMessageEvent, undefined);
        return {
          result: {
            success: true,
            toolResultText: JSON.stringify({ ok: true, stdout: "completed after turn closure" }),
            resourceRefs: [{ attachmentRef: "generated-output" }],
            mutationRefs: [],
            transferEnvelopes: [],
          },
        };
      },
      { foregroundWaitMs: 5, backgroundOverdueMs: 10000 },
    );
    assert.equal(receipt.result.delivery.kind, "accepted");
    assert.notEqual(executing, runtime);
    assert.equal(releases, 0);
    abort.abort();
    runtime.systemRuntime.turnScopeId = "next-turn";
    completed.resolve();
    await released.promise;
    assert.equal(releases, 1);
  },
);

test("foreground execution releases resources when settlement fails", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "managed-failure-"));
  let releases = 0;
  const runtime = {
    systemRuntime: {
      sessionDir: directory.path,
      userId: "alice",
      sessionId: "session",
      turnScopeId: "turn",
      dialogProcessId: "dialog",
      messageEventStream: {},
      pluginActivationScope: {
        retain: () => () => {
          releases++;
        },
      },
    },
    runConfig: {},
  };
  await assert.rejects(
    deliverManagedCall(
      { runtime, call: { id: "call", name: "execute_script" } },
      async () => {
        throw new Error("settlement failed");
      },
      { foregroundWaitMs: 5, backgroundOverdueMs: 10000 },
    ),
    /settlement failed/,
  );
  assert.equal(releases, 1);
});
