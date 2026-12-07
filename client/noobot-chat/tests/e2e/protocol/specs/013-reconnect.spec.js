/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { test, expect } from "../fixtures/noobot.fixture.js";
import { createSessionThroughUi } from "../fixtures/session.fixture.js";
import {
  countCanonicalThinkingDetailEvents,
  countCanonicalToolTimelineEvents,
} from "@noobot/event-protocol/tool-timeline";
import { sendMessage, waitForNaturalCompletion } from "../helpers/browser-actions.js";
import {
  beginReload,
  reloadAndWaitForReconnect,
  waitForReconnect,
} from "../helpers/reconnect-scenarios.js";
import {
  readSessionTurnMessages,
  waitForSessionExecutionEventTree,
} from "../helpers/persistence-audit.js";
import {
  commandsForSession,
  waitForCommand,
  waitForLifecycle,
} from "../helpers/scenario-assertions.js";
import { stopAfterModelInvocation, uniquePrompt } from "../helpers/turn-scenarios.js";
import { PROTOCOL_TIMEOUTS } from "../helpers/protocol-timeouts.js";
import { decodeWebSocketPayload, findLifecycleEnvelopes } from "../helpers/websocket-capture.js";

async function startDelayedReply(noobot, protocolCapture, testInfo) {
  await sendMessage(
    noobot.page,
    uniquePrompt(
      testInfo,
      [
        'Call execute_script exactly once with command `node -e "setTimeout(() => {}, 20000)"`, foreground mode and low risk.',
        "After that tool returns, reply with exactly CASE013-OK. Do not call any other tool.",
      ].join(" "),
    ),
  );
  const send = await waitForCommand(protocolCapture, noobot.sessionId, "turn.send");
  await waitForLifecycle(
    protocolCapture,
    noobot.sessionId,
    "turn.processing_started",
    0,
    send.identity.turnScopeId,
  );
  await waitForSessionExecutionEventTree(noobot.userId, noobot.sessionId, (records) =>
    records.some(
      (record) =>
        record.turnScopeId === send.identity.turnScopeId &&
        record.event === "tool_call_start" &&
        record.data?.tool === "execute_script",
    ),
  );
  return send.identity.turnScopeId;
}

function finalAssistantText(page) {
  return page
    .locator(".base-message-shell.assistant .base-markdown-content")
    .getByText("CASE013-OK", { exact: true });
}

async function dropReplyFrames(page, turnScopeId) {
  let droppedFinal = false;
  await page.routeWebSocket("**/api/agent-proxy/ws", (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      const { data } = decodeWebSocketPayload(message) ?? {};
      const eventType = data?.payload?.eventType;
      if (data?.identity?.turnScopeId === turnScopeId) {
        if (eventType === "authoritative_final_content") droppedFinal = true;
        if (["llm_delta", "authoritative_final_content"].includes(eventType)) return;
      }
      socket.send(message);
    });
  });
  return () => droppedFinal;
}

test("@core PBE-013 运行中刷新后执行记录可展开并收敛到终态", async ({
  noobot,
  protocolCapture,
}, testInfo) => {
  test.setTimeout(PROTOCOL_TIMEOUTS.model + PROTOCOL_TIMEOUTS.audit);
  const turnScopeId = await startDelayedReply(noobot, protocolCapture, testInfo);
  const liveShell = noobot.page.locator(".thinking-realtime-shell").last();
  await expect(liveShell).toBeVisible();
  await expect(liveShell.locator(".thinking-detail-action-button")).toHaveText(/\([1-9]\d*\)$/);
  const liveToolLine = liveShell.locator(".base-thinking-log-line.is-tool").first();
  await liveToolLine.locator(".base-thinking-log-line__text").click();
  await expect(liveToolLine.locator(".base-thinking-log-line__detail")).not.toBeEmpty();
  await liveToolLine.locator(".base-thinking-log-line__text").click();
  const didDropFinal = await dropReplyFrames(noobot.page, turnScopeId);
  const reconnectRequests = [];
  const captureReconnectRequest = (request) => reconnectRequests.push(request.url());
  noobot.page.on("request", captureReconnectRequest);
  await reloadAndWaitForReconnect(noobot.page, protocolCapture);
  noobot.page.off("request", captureReconnectRequest);
  expect(
    reconnectRequests.filter(
      (requestUrl) => new URL(requestUrl).searchParams.get("mode") === "full",
    ),
  ).toEqual([]);
  await createSessionThroughUi(noobot.page);
  const originalSession = noobot.page.locator(
    `.session-item[data-session-id="${noobot.sessionId}"]`,
  );
  await expect(originalSession).not.toHaveAttribute("aria-current", "true");
  await originalSession.click();
  await expect(originalSession).toHaveAttribute("aria-current", "true");
  await expect(noobot.page.locator(".stop-float-btn")).toBeVisible();
  const thinkingShell = noobot.page.locator(".thinking-realtime-shell").last();
  await expect(thinkingShell).toBeVisible();
  const thinkingHeader = thinkingShell.locator(".el-collapse-item__header");
  if ((await thinkingHeader.getAttribute("aria-expanded")) !== "true") {
    await thinkingHeader.click();
  }
  await expect(thinkingHeader).toHaveAttribute("aria-expanded", "true");
  await thinkingShell.locator(".thinking-detail-action-button").click();
  const detailsDrawer = noobot.page
    .locator(".el-drawer")
    .filter({ has: noobot.page.locator(".thinking-details-panel") })
    .last();
  await expect(detailsDrawer.locator(".thinking-details-panel")).toBeVisible();
  await expect(thinkingShell.locator(".thinking-detail-action-button")).toHaveText(/\([1-9]\d*\)$/);
  const runningToolLine = detailsDrawer.locator(".base-thinking-log-line.is-tool").first();
  await expect(runningToolLine).toBeVisible();
  await runningToolLine.locator(".base-thinking-log-line__text").click();
  await expect(
    detailsDrawer.locator(".thinking-details-panel .base-thinking-log-line__detail"),
  ).toHaveCount(1);
  await runningToolLine.locator(".base-thinking-log-line__text").click();
  await expect(
    detailsDrawer.locator(".thinking-details-panel .base-thinking-log-line__detail"),
  ).toHaveCount(0);
  await waitForNaturalCompletion({
    page: noobot.page,
    capture: protocolCapture,
    sessionId: noobot.sessionId,
    turnScopeId,
    timeoutMs: PROTOCOL_TIMEOUTS.model,
  });
  await waitForLifecycle(protocolCapture, noobot.sessionId, "turn.completed", 0, turnScopeId);
  await expect(thinkingShell).not.toHaveClass(/is-running/);
  const persistedAssistants = (
    await readSessionTurnMessages(noobot.userId, noobot.sessionId)
  ).filter((message) => message.role === "assistant" && message.turnScopeId === turnScopeId);
  expect(didDropFinal()).toBe(true);
  expect(persistedAssistants.some((message) => message.content === "CASE013-OK")).toBe(true);
  const persistedTools = persistedAssistants.flatMap((message) => message.toolTimeline || []);
  const persistedDetailCount = persistedAssistants.reduce(
    (count, message) => count + countCanonicalThinkingDetailEvents(message),
    0,
  );
  expect(persistedTools.map((entry) => [entry.tool, entry.status])).toEqual([
    ["execute_script", "completed"],
  ]);
  await expect(thinkingShell.locator(".thinking-detail-action-button")).toHaveText(
    new RegExp(`\\(${persistedDetailCount}\\)$`),
  );
  await noobot.page.keyboard.press("Escape");
  await expect(detailsDrawer.locator(".thinking-details-panel")).toBeHidden();
  const finalText = finalAssistantText(noobot.page);
  await expect(finalText).toHaveCount(1);
  await expect(finalText).toBeVisible();
  if ((await thinkingHeader.getAttribute("aria-expanded")) !== "true") {
    await thinkingHeader.click();
  }
  await thinkingShell.locator(".thinking-detail-action-button").click();
  await expect(detailsDrawer.locator(".thinking-details-panel")).toBeVisible();
  const completedToolLines = detailsDrawer.locator(".base-thinking-log-line.is-tool");
  await expect(completedToolLines).toHaveCount(countCanonicalToolTimelineEvents(persistedTools));
  for (const line of await completedToolLines.all()) {
    const trigger = line.locator(".base-thinking-log-line__text");
    await trigger.click();
    await expect(line.locator(".base-thinking-log-line__detail")).not.toBeEmpty();
  }
  expect(protocolCapture.websockets.length).toBeGreaterThanOrEqual(2);
});

test("@core PBE-060 刷新并切走后，后台完成的最终正文在切回时可见", async ({
  noobot,
  protocolCapture,
}, testInfo) => {
  test.setTimeout(PROTOCOL_TIMEOUTS.model + PROTOCOL_TIMEOUTS.audit);
  const { page, sessionId } = noobot;
  const turnScopeId = await startDelayedReply(noobot, protocolCapture, testInfo);
  const didDropFinal = await dropReplyFrames(page, turnScopeId);
  await reloadAndWaitForReconnect(page, protocolCapture);
  await expect(page.locator(".stop-float-btn")).toBeVisible();

  const originalSession = page.locator(`.session-item[data-session-id="${sessionId}"]`);
  await createSessionThroughUi(page);
  await expect(originalSession).not.toHaveAttribute("aria-current", "true");
  const completionOffset = protocolCapture.websocketReceived.length;
  await protocolCapture.waitForReceivedFrame(
    (frame) =>
      findLifecycleEnvelopes([frame]).find(
        (event) =>
          event.sessionId === sessionId &&
          event.turnScopeId === turnScopeId &&
          event.eventType === "turn.completed",
      ),
    PROTOCOL_TIMEOUTS.model,
    completionOffset,
  );
  await expect(originalSession).not.toHaveAttribute("aria-current", "true");
  expect(didDropFinal()).toBe(true);
  await expect(finalAssistantText(page)).toHaveCount(0);

  await originalSession.click();
  await expect(originalSession).toHaveAttribute("aria-current", "true");
  const finalText = finalAssistantText(page);
  await expect(finalText).toHaveCount(1);
  await expect(finalText).toBeVisible();
});

test("@core PBE-014 reconnect 与新 Continue 并发", async ({
  noobot,
  protocolCapture,
}, testInfo) => {
  await sendMessage(noobot.page, uniquePrompt(testInfo, "long run then stop"));
  const send = await waitForCommand(protocolCapture, noobot.sessionId, "turn.send");
  await waitForLifecycle(
    protocolCapture,
    noobot.sessionId,
    "turn.processing_started",
    0,
    send.identity.turnScopeId,
  );
  await stopAfterModelInvocation(noobot.page, noobot.sessionId, send.identity.turnScopeId);
  await waitForLifecycle(
    protocolCapture,
    noobot.sessionId,
    "turn.stop_completed",
    0,
    send.identity.turnScopeId,
  );
  const receivedAtStart = protocolCapture.websocketReceived.length;
  const reconnectStarted = Promise.withResolvers();
  const bufferedFrames = [];
  let replayHeld = true;
  let reconnectSocket;
  await noobot.page.routeWebSocket("**/api/agent-proxy/ws", (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const packet = decodeWebSocketPayload(message);
      if (packet?.action === "reconnect") {
        reconnectSocket = socket;
        reconnectStarted.resolve();
      }
      server.send(message);
    });
    server.onMessage((message) => {
      if (socket === reconnectSocket && replayHeld) bufferedFrames.push(message);
      else socket.send(message);
    });
  });
  await beginReload(noobot.page);
  await reconnectStarted.promise;
  await noobot.page
    .locator(".chat-input textarea")
    .fill(uniquePrompt(testInfo, "continue during reconnect"));
  const continueButton = noobot.page.locator(".send-btn");
  await expect(continueButton).toBeDisabled();
  replayHeld = false;
  for (const message of bufferedFrames) reconnectSocket.send(message);
  await waitForReconnect(protocolCapture, receivedAtStart);
  await expect(continueButton).toBeEnabled();
  await continueButton.click();
  const continued = await waitForCommand(protocolCapture, noobot.sessionId, "turn.continue");
  expect(continued.continuation.turnScopeId).toBe(send.identity.turnScopeId);
  await waitForLifecycle(
    protocolCapture,
    noobot.sessionId,
    "turn.processing_started",
    0,
    continued.identity.turnScopeId,
  );
  await stopAfterModelInvocation(noobot.page, noobot.sessionId, continued.identity.turnScopeId);
  await waitForLifecycle(
    protocolCapture,
    noobot.sessionId,
    "turn.stop_completed",
    0,
    continued.identity.turnScopeId,
  );
});

test("@core PBE-061 首轮结束后重连失败一次，同页恢复发送", async ({
  noobot,
  protocolCapture,
}, testInfo) => {
  const { page, sessionId } = noobot;
  await sendMessage(page, uniquePrompt(testInfo, "Do not call tools. Reply with: FIRST"));
  const first = await waitForCommand(protocolCapture, sessionId, "turn.send");
  await waitForNaturalCompletion({
    page,
    capture: protocolCapture,
    sessionId,
    turnScopeId: first.identity.turnScopeId,
  });

  await page
    .locator(".chat-input textarea")
    .fill(uniquePrompt(testInfo, "Do not call tools. Reply with: SECOND"));
  const sendButton = page.locator(".send-btn");
  await expect(sendButton).toBeEnabled();
  const receivedAtStart = protocolCapture.websocketReceived.length;
  await page.evaluate(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (typeof data === "string" && JSON.parse(data).action === "reconnect") {
        WebSocket.prototype.send = send;
        throw new Error("Injected one-shot reconnect send failure");
      }
      return send.call(this, data);
    };
    window.dispatchEvent(new Event("online"));
  });
  await expect(page.getByText(/断线重连失败|Reconnect failed/)).toBeVisible();
  await expect(sendButton).toBeDisabled();
  await expect(sendButton).toBeEnabled();
  await waitForReconnect(protocolCapture, receivedAtStart);

  const offset = commandsForSession(protocolCapture, sessionId).length;
  await sendButton.click();
  const second = await waitForCommand(protocolCapture, sessionId, "turn.send", offset);
  expect(second.identity.turnScopeId).not.toBe(first.identity.turnScopeId);
  await waitForNaturalCompletion({
    page,
    capture: protocolCapture,
    sessionId,
    turnScopeId: second.identity.turnScopeId,
  });
});
