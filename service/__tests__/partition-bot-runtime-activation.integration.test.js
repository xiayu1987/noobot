/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { SYSTEM_CONFIG_PARAMS_ACTIVATION as ACTIVATION } from "@noobot/agent-config-protocol";
import { waitForCondition } from "./routes/chat-websocket-server.test-helpers.js";
import { superviseExecution } from "../../agent/src/runtime/tool-tasks/task-supervisor.js";
import { BACKGROUND_TASK_STATE } from "@noobot/session-protocol";
import { selectMainSessionDetailEntry } from "@noobot/session-protocol/session-detail";
import { express, registerSessionRoutes, withTestServer } from "./routes/session-routes.helpers.js";
import {
  createPartitionBotFixture,
  firstSend,
  identity,
} from "./partition-bot-assembly.test-helpers.js";

test("concurrent shutdown shares cleanup and retries only failed steps", async (t) => {
  const { service } = await createPartitionBotFixture(t);
  const { bot } = await service.rebuildRuntimeConfig();
  const runner = t.mock.method(bot.sessionRunner, "close");
  const session = t.mock.method(bot.sessionRuntime, "close");
  runner.mock.mockImplementationOnce(async () => {
    throw new Error("runner failed");
  });
  const first = bot.drainBackgroundTasks();
  assert.equal(bot.drainBackgroundTasks(), first);
  await assert.rejects(first, /runner failed/);
  assert.equal(session.mock.callCount(), 0);
  await Promise.all([bot.drainBackgroundTasks(), bot.close(), bot.close()]);
  await service.closeRuntime();
  assert.equal(runner.mock.callCount(), 2);
  assert.equal(session.mock.callCount(), 1);
});

test("a handed-off task allows model rotation but protects storage during runtime replacement", async (t) => {
  const fixture = await createPartitionBotFixture(t);
  const { service, access, state } = fixture;
  const { bot } = await service.rebuildRuntimeConfig();
  const turn = firstSend();
  await bot.session.applyTurnLifecycleEvent(turn);
  const { sessionDir } = await bot.session.locateSessionScope(identity);
  const detail = selectMainSessionDetailEntry(await bot.session.getSessionDisplayData(identity));
  const { dialogProcessId } = detail.messages.find((message) => message.role === "assistant");
  const completed = Promise.withResolvers();
  const finish = (status) => completed.resolve({ status, result: {} });
  const cancel = t.mock.fn(() => finish(BACKGROUND_TASK_STATE.CANCELLED));
  const app = express();
  registerSessionRoutes(app, { bot: access, runBotOperation: access.runOperation });

  try {
    const handedOff = await access.runOperation(() =>
      superviseExecution({
        scope: {
          ...turn,
          sessionDir,
          dialogProcessId,
          toolCallId: "task",
          toolName: "execute_script",
        },
        events: new EventEmitter(),
        foregroundMs: 5,
        overdueMs: 60000,
        execution: {
          owner: bot.taskOwner,
          start: () => ({ completion: completed.promise, cancel }),
        },
      }),
    );
    assert.equal(handedOff.kind, "accepted");
    const { revision } = service.readSystemConfigParams();
    const values = { OPENAI_API_KEY: "test-new", OPENAI_API_ADDRESS: "https://next.example/v1" };
    const saved = await service.saveSystemConfigParams({ revision, values });
    assert.equal(service.readSystemConfigParamsActivation().state, ACTIVATION.APPLIED);
    assert.equal(bot.readActiveConfig().modelRevision, saved.revision);
    assert.equal(fixture.assemblyAttempts, 1);
    assert.equal(state.bot, bot);
    assert.equal(cancel.mock.callCount(), 0);
    await service.saveSystemConfigParams({
      revision: saved.revision,
      values: { ...values, OTHER_PARAM: "changed" },
    });
    await waitForCondition(() => fixture.assemblyAttempts === 2);

    await withTestServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/internal/session/user/session`);
      await response.json();
      assert.equal(response.status, 200);
      assert.equal(service.readSystemConfigParamsActivation().state, ACTIVATION.PENDING);
      assert.equal(state.bot, bot);
      assert.equal(cancel.mock.callCount(), 0);

      finish(BACKGROUND_TASK_STATE.SUCCEEDED);
      await waitForCondition(
        () => service.readSystemConfigParamsActivation().state === ACTIVATION.APPLIED,
      );
      const reopened = await fetch(`${baseUrl}/internal/session/user/session`);
      await reopened.json();
      assert.equal(reopened.status, 200);
      assert.notEqual(state.bot, bot);
      assert.equal(cancel.mock.callCount(), 0);
    });
  } finally {
    finish(BACKGROUND_TASK_STATE.SUCCEEDED);
    await service.closeRuntime();
  }
});
