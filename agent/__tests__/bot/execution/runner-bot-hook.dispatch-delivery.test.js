/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  createRunner,
  createTestBotHookManager,
  createCanonicalHandledResult,
  createBotDispatchHandled,
  HOOK_POINT,
} from "./runner-bot-hook.fixtures.js";

for (const owner of ["agent", "workflow"]) {
  test(`${owner} execution waits for running lifecycle delivery`, async () => {
    const entered = Promise.withResolvers();
    const delivery = Promise.withResolvers();
    let executions = 0;
    const botHookManager = createTestBotHookManager();
    if (owner === "workflow") {
      botHookManager.on(HOOK_POINT.BOT.BEFORE_AGENT_DISPATCH, async (ctx) => {
        assert.equal(await ctx.claimAgentDispatch({ owner, source: "test" }), true);
        assert.equal(await ctx.claimAgentDispatch({ owner, source: "duplicate" }), false);
        executions += 1;
        return createBotDispatchHandled({ owner, result: createCanonicalHandledResult("done") });
      });
    }
    const runner = createRunner({
      botHookManager,
      agentRunner: async () => {
        executions += 1;
        return createCanonicalHandledResult("done");
      },
    });
    const run = runner.runAcceptedSession({
      userId: "u1",
      sessionId: "s1",
      turnScopeId: "turn-delivery",
      message: "hello",
      runConfig: {},
      eventListener: {
        onEvent({ event, data }) {
          if (event !== "agent_lifecycle_state_changed" || data.state !== "running") return;
          entered.resolve();
          return delivery.promise;
        },
      },
    });
    await entered.promise;
    assert.equal(executions, 0);
    delivery.resolve(true);
    await run;
    assert.equal(executions, 1);
  });

  test(`${owner} lifecycle delivery failure rejects without executing`, async () => {
    let executions = 0;
    const botHookManager = createTestBotHookManager();
    if (owner === "workflow") {
      botHookManager.on(HOOK_POINT.BOT.BEFORE_AGENT_DISPATCH, async (ctx) => {
        await ctx.claimAgentDispatch({ owner, source: "test" });
        executions += 1;
        return createBotDispatchHandled({ owner, result: createCanonicalHandledResult("done") });
      });
    }
    const runner = createRunner({
      botHookManager,
      agentRunner: async () => {
        executions += 1;
        return createCanonicalHandledResult("done");
      },
    });
    await assert.rejects(
      runner.runAcceptedSession({
        userId: "u1",
        sessionId: "s1",
        turnScopeId: "turn-rejected-delivery",
        message: "hello",
        runConfig: {},
        eventListener: {
          async onEvent({ event, data }) {
            if (event === "agent_lifecycle_state_changed" && data.state === "running") {
              throw new Error("processing-start delivery failed");
            }
          },
        },
      }),
      /processing-start delivery failed/,
    );
    assert.equal(executions, 0);
  });
}
