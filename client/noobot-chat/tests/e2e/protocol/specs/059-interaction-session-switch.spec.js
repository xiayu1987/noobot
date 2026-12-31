/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { test, expect } from "../fixtures/noobot.fixture.js";
import { createSessionThroughUi } from "../fixtures/session.fixture.js";
import { sendMessage, waitForNaturalCompletion } from "../helpers/browser-actions.js";
import { commandsForSession, waitForCommand } from "../helpers/scenario-assertions.js";
import { uniquePrompt } from "../helpers/turn-scenarios.js";
import { findProtocolObjects, waitForCaptured } from "../helpers/websocket-capture.js";
import { readSessionExecutionEventTree } from "../helpers/persistence-audit.js";
import { reloadAndWaitForReconnect } from "../helpers/reconnect-scenarios.js";
import { PROTOCOL_TIMEOUTS } from "../helpers/protocol-timeouts.js";
import { registerSuiteSession } from "../suite-session-cleanup.js";

async function expectSelectedSession(page, sessionId) {
  await expect(page.locator('.session-item[aria-current="true"]')).toHaveAttribute(
    "data-session-id",
    sessionId,
  );
  await expect(page).toHaveURL((url) => url.searchParams.get("session") === sessionId);
}

async function selectSession(page, sessionId) {
  await page.locator(`.session-item[data-session-id="${sessionId}"]`).click();
  await expectSelectedSession(page, sessionId);
}

test("@core PBE-063 pending interaction survives Session switching and another Session completing", async ({
  noobot,
  protocolCapture,
}, testInfo) => {
  test.setTimeout(PROTOCOL_TIMEOUTS.model * 4 + PROTOCOL_TIMEOUTS.audit);
  const { page, sessionId, userId } = noobot;
  const interaction = page.locator(".interaction-card");

  for (const background of [false, true]) {
    await test.step(
      background ? "request arrives in background" : "request arrives before switch",
      async () => {
        const label = `CASE063-${background ? "BACKGROUND" : "FOREGROUND"}`;
        const value = `${label}-VALUE`;
        const commandOffset = commandsForSession(protocolCapture, sessionId).length;
        await sendMessage(
          page,
          uniquePrompt(
            testInfo,
            [
              background
                ? "先仅调用一次 execute_script 执行 node -e \"setTimeout(() => console.log('READY'), 8000)\"，等待成功后再进行下一步。"
                : "不要调用 execute_script。",
              `只调用一次 user_interaction，完整参数为 ${JSON.stringify({
                content: label,
                fields: {
                  fields: [
                    { name: "verificationCode", displayName: "Verification Code", required: true },
                  ],
                },
              })}。`,
              "等待用户提交后，只回复提交的 verificationCode 值，不调用其他工具。",
            ].join(" "),
          ),
        );
        const command = await waitForCommand(
          protocolCapture,
          sessionId,
          "turn.send",
          commandOffset,
        );
        const pending = () =>
          findProtocolObjects(protocolCapture.websocketReceived).find(
            (event) =>
              event.event === "interaction_request" &&
              event.data?.identity?.sessionId === sessionId &&
              event.data?.identity?.turnScopeId === command.identity.turnScopeId &&
              event.data?.payload?.lifecycle === "pending",
          );
        if (!background) {
          await waitForCaptured(pending, { timeoutMs: PROTOCOL_TIMEOUTS.model });
          await expect(interaction).toBeVisible();
          await expect(interaction.locator(".interaction-title")).toContainText(label);
        }

        const otherSessionId = await createSessionThroughUi(page);
        const pendingAtSwitch = background && pending();
        await registerSuiteSession({ userId, sessionId: otherSessionId });
        await expect(page).toHaveURL((url) => !url.searchParams.has("session"));
        if (background)
          expect(pendingAtSwitch, "A's request must arrive after B becomes active").toBeUndefined();
        await expect(interaction).toBeHidden();
        const request = await waitForCaptured(pending, { timeoutMs: PROTOCOL_TIMEOUTS.model });
        expect(request.data.payload.content).toBe(label);
        const requestId = request.data.payload.requestId;
        expect(requestId).toBeTruthy();
        await expect(interaction).toBeHidden();

        await sendMessage(
          page,
          uniquePrompt(testInfo, "Reply only CASE063-B-DONE. Do not use tools."),
        );
        const otherCommand = await waitForCommand(protocolCapture, otherSessionId, "turn.send");
        await waitForNaturalCompletion({
          page,
          capture: protocolCapture,
          sessionId: otherSessionId,
          turnScopeId: otherCommand.identity.turnScopeId,
        });
        await expectSelectedSession(page, otherSessionId);
        await expect(interaction).toBeHidden();
        await expect(
          page.locator(".base-message-shell.assistant .base-markdown-content").last(),
        ).toContainText("CASE063-B-DONE");

        await selectSession(page, sessionId);
        await expect(interaction).toBeVisible();
        await expect(interaction.locator(".interaction-title")).toContainText(label);
        await selectSession(page, otherSessionId);
        await expect(interaction).toBeHidden();
        await selectSession(page, sessionId);
        await expect(interaction).toBeVisible();
        await expect(interaction.locator(".interaction-title")).toContainText(label);
        await expect(interaction).toContainText("Verification Code");
        await interaction.locator(".el-input input").fill(value);
        await interaction.locator(".el-button--primary").click();
        await expect(interaction).toBeHidden();
        const response = await waitForCommand(
          protocolCapture,
          sessionId,
          "interaction.response",
          commandOffset,
        );
        expect(response.identity.turnScopeId).toBe(command.identity.turnScopeId);
        expect(response.interaction).toEqual({
          requestId,
          response: { confirmed: true, verificationCode: value },
        });
        await waitForNaturalCompletion({
          page,
          capture: protocolCapture,
          sessionId,
          turnScopeId: command.identity.turnScopeId,
        });
        await expect(
          page.locator(".base-message-shell.assistant .base-markdown-content").last(),
        ).toContainText(value);

        const records = await readSessionExecutionEventTree(userId, sessionId);
        const toolEvents = records.filter(
          (event) =>
            event.turnScopeId === command.identity.turnScopeId &&
            event.data?.tool === "user_interaction" &&
            ["tool_call_start", "tool_call_end"].includes(event.event),
        );
        expect(toolEvents.map((event) => event.event)).toEqual([
          "tool_call_start",
          "tool_call_end",
        ]);
        expect(toolEvents[1].data.toolCallId).toBe(toolEvents[0].data.toolCallId);
        expect(toolEvents[1].data.success).toBe(true);
        expect(String(toolEvents[1].data.result)).toContain(value);
        expect(
          commandsForSession(protocolCapture, sessionId).filter(
            (item) =>
              item.commandType === "interaction.response" &&
              item.interaction.requestId === requestId,
          ),
        ).toHaveLength(1);
        await selectSession(page, otherSessionId);
        await expect(interaction).toBeHidden();
        await selectSession(page, sessionId);
        await expect(interaction).toBeHidden();
        await reloadAndWaitForReconnect(page, protocolCapture);
        await expectSelectedSession(page, sessionId);
        await expect(
          page.locator(".base-message-shell.assistant .base-markdown-content").last(),
        ).toContainText(value);
        await expect(interaction).toBeHidden();
      },
    );
  }
});
