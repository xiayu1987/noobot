/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { test, expect } from "../fixtures/noobot.fixture.js";
import { sendMessage, waitForNaturalCompletion } from "../helpers/browser-actions.js";
import { assertNoForbiddenErrors } from "../helpers/log-assertions.js";
import {
  assertCommandChain,
  assertTurnLifecycle,
  commandsForSession,
  waitForCommand,
} from "../helpers/scenario-assertions.js";
import { uniquePrompt } from "../helpers/turn-scenarios.js";
import { findProtocolObjects } from "../helpers/websocket-capture.js";

test("@smoke PBE-002 连接、创建 Session 并在同页完成两轮无附件发送", async ({
  noobot,
  protocolCapture,
}, testInfo) => {
  expect(noobot.sessionId).toBeTruthy();
  const received = findProtocolObjects(protocolCapture.websocketReceived);
  expect(received.some(({ event }) => event === "transport_ready")).toBe(true);
  const turnScopes = new Set();
  for (const reply of ["CASE002-FIRST", "CASE002-SECOND"]) {
    const offset = commandsForSession(protocolCapture, noobot.sessionId).length;
    await sendMessage(
      noobot.page,
      uniquePrompt(testInfo, `Do not call any tool. Reply with exactly: ${reply}`),
    );
    const command = await waitForCommand(protocolCapture, noobot.sessionId, "turn.send", offset);
    const { turnScopeId } = command.identity;
    expect(command.input.attachments).toEqual([]);
    expect(turnScopes.has(turnScopeId)).toBe(false);
    turnScopes.add(turnScopeId);
    await waitForNaturalCompletion({
      page: noobot.page,
      capture: protocolCapture,
      sessionId: noobot.sessionId,
      turnScopeId,
    });
    await assertTurnLifecycle(protocolCapture, noobot.sessionId, turnScopeId);
  }
  assertCommandChain(protocolCapture, noobot.sessionId);
  assertNoForbiddenErrors(protocolCapture.console);
});
