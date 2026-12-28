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

test("system parameters wait for a handed-off task while HTTP remains available", async (t) => {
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
          owner: bot,
          start: () => ({ completion: completed.promise, cancel }),
        },
      }),
    );
    assert.equal(handedOff.kind, "accepted");
    const { revision } = service.readSystemConfigParams();
    await service.saveSystemConfigParams({ revision, values: {} });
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
