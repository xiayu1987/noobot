/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { decodeToolDeliveryText } from "@noobot/event-protocol/tool-result";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliverManagedCall } from "../../../agent/src/runtime/tool-tasks/managed-call.js";
import { TaskRepository } from "../../../agent/src/runtime/tool-tasks/task-repository.js";
import { projectTaskSummary, TASK_HANDOFF } from "@noobot/session-protocol";
import { AGENT_TRANSPORT_EVENT, SESSION_EVENT } from "@noobot/agent-transport-protocol";
import { createSessionEventRouter } from "../../../client/noobot-chat/src/infrastructure/websocket/sessionEventRouter.js";
import { createBackgroundTaskStore } from "../../../client/noobot-chat/src/modules/chat/composables/backgroundTaskStore.js";

test(
  "durable handoff reaches the active turn without a subscription delta",
  { timeout: 10000 },
  async () => {
    await using dir = await mkdtempDisposable(join(tmpdir(), "task-handoff-"));
    const identity = {
      sessionDir: dir.path,
      userId: "alice",
      sessionId: "s",
      turnScopeId: "original-turn",
      dialogProcessId: "dialog",
    };
    const rows = { value: [] };
    const socket = { send() {} };
    const router = createSessionEventRouter({
      connect: () => socket,
      current: () => socket,
      owner: () => identity.userId,
      timeoutMs: 5000,
      fail: assert.fail,
    });
    router.subscribeSessionEvents({
      owner: identity.userId,
      sessionId: identity.sessionId,
      error: assert.fail,
      ...createBackgroundTaskStore(identity.userId, identity.sessionId, rows, () => {}),
    });
    router.ready(socket);
    const receive = (type, payload, sequence) =>
      router.route(socket, {
        event: AGENT_TRANSPORT_EVENT.SESSION,
        data: { subscriptionId: 1, sessionId: identity.sessionId, sequence, type, payload },
      });
    receive(SESSION_EVENT.SNAPSHOT, { tasks: [] }, 0);
    const finish = Promise.withResolvers();
    const released = Promise.withResolvers();
    const frames = [];
    const runtime = {
      systemRuntime: {
        ...identity,
        messageEventStream: {},
        pluginActivationScope: { retain: () => () => released.resolve() },
      },
      runConfig: {},
      eventListener: {
        onEvent(frame) {
          frames.push(frame);
          router.route(socket, { ...structuredClone(frame), channelSessionId: identity.sessionId });
        },
      },
    };
    try {
      const receipt = await deliverManagedCall(
        {
          runtime,
          call: { id: "call", name: "execute_script" },
          abortSignal: new AbortController().signal,
        },
        async ({ managedExecution }) => {
          managedExecution.begin();
          await finish.promise;
          return {
            result: {
              success: true,
              toolResultText: "{}",
              resourceRefs: [],
              mutationRefs: [],
              transferEnvelopes: [],
            },
          };
        },
        { foregroundWaitMs: 5, backgroundOverdueMs: 10000 },
      );
      const { taskId, task } = receipt.result.delivery;
      const accepted = decodeToolDeliveryText(receipt.result.toolResultText);
      assert.equal(accepted.kind, "accepted");
      assert.equal(accepted.taskId, taskId);
      assert.equal(accepted.acceptedAt, task.acceptedAt);
      const repository = new TaskRepository(identity);
      assert.deepEqual(task, projectTaskSummary(await repository.detail(taskId)));
      assert.deepEqual(frames, [
        { event: TASK_HANDOFF, data: { sessionId: identity.sessionId, task } },
      ]);
      assert.deepEqual(rows.value, [task]);
      assert.equal(task.turnScopeId, identity.turnScopeId);
      finish.resolve();
      await released.promise;
      const done = projectTaskSummary(await repository.detail(taskId));
      assert.equal(done.status, "succeeded");
      receive(SESSION_EVENT.UPSERT, done, 1);
      runtime.eventListener.onEvent(frames[0]);
      assert.deepEqual(rows.value, [done]);
    } finally {
      finish.resolve();
      router.release();
      await released.promise;
    }
  },
);
