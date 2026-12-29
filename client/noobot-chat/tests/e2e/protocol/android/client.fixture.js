/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { waitForReconnect } from "../helpers/reconnect-scenarios.js";
import { MODEL_INVOCATION_EVENT } from "@noobot/model-protocol/protocol";
import { readFileSync } from "node:fs";
import { chromium, expect } from "@playwright/test";
import { captureTest } from "../fixtures/protocol-capture.fixture.js";
import { createSessionThroughUi } from "../fixtures/session.fixture.js";
import {
  selectPlugins,
  selectScenario,
  setHarnessCapability,
  sendMessage,
  waitForNaturalCompletion,
  stopActiveTurn,
  editLatestUserMessage,
} from "../helpers/browser-actions.js";
import {
  waitForLifecycle,
  assertContinuation,
  assertCommandChain,
  assertTurnLifecycle,
  waitForCommand,
} from "../helpers/scenario-assertions.js";
import { findProtocolObjects } from "../helpers/websocket-capture.js";
import { ANDROID_VERIFICATION_TIME as timing } from "@noobot/shared/time-thresholds";

export const model = "gpt_6_2_sol";
export const fixture = JSON.parse(
  readFileSync(
    new URL("../../../../../android/verification-fixture.json", import.meta.url),
    "utf8",
  ),
);

function audit(device, sessionId, scopes, event = MODEL_INVOCATION_EVENT.COMPLETED) {
  const records = device.shell(
    "grep",
    "-F",
    event,
    `${device.workspace}/runtime/session/${sessionId}/events/system.jsonl`,
  );
  const main = new Set();
  for (const line of records.split("\n")) {
    const record = JSON.parse(line);
    if (record.event !== event || !scopes.has(record.turnScopeId)) continue;
    expect(record.sessionId).toBe(sessionId);
    expect(record.data.model.alias).toBe(model);
    const { flow } = record.data.invocation;
    if (flow === "agent.main") main.add(record.turnScopeId);
  }
  expect(main).toEqual(scopes);
}

export const test = captureTest.extend({
  device: [
    async ({}, use) => {
      const device = await import("../../../../../android/device-tools.mjs");
      const { appId, invoke, open, probeRuntime, polling, verifyInstalledArtifact } = device;
      expect(appId).toBe("dev.noobot.mobile.nativecheck");
      await verifyInstalledArtifact();
      const client = { invoke, open, shell: device.shell };
      async function connect(usePage, cold = true) {
        if (cold) invoke("shell", "am", "force-stop", appId);
        invoke("shell", "cmd", "statusbar", "collapse");
        open();
        const origin = await polling(timing.retryMs)(probeRuntime, timing.startupMs);
        const pid = invoke("shell", "pidof", appId);
        expect(pid).toMatch(/^[1-9]\d*$/);
        const port = invoke("forward", "tcp:0", `localabstract:webview_devtools_remote_${pid}`);
        try {
          const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
            timeout: timing.readyMs,
          });
          try {
            const expectedOrigin = new URL(origin).origin;
            const pages = await polling(timing.retryMs)(() => {
              const found = browser
                .contexts()
                .flatMap((c) => c.pages())
                .filter((p) => new URL(p.url()).origin === expectedOrigin);
              return found.length && found;
            });
            expect(pages).toHaveLength(1);
            const userId = JSON.parse(device.shell("cat", "files/global.config.json")).super_admin
              .user_id;
            expect(userId).toMatch(/^[\w-]+$/);
            const isResumed = () => {
              const activity = invoke(
                "shell",
                "dumpsys activity activities | sed -n '/topResumedActivity=/p'",
              );
              const matches = [
                ...activity.matchAll(/topResumedActivity=ActivityRecord\{\S+ u\d+ (\S+) /g),
              ];
              if (!matches.length) return null;
              if (matches.length !== 1) throw new Error("Expected one top resumed activity");
              return matches[0][1] === `${appId}/dev.noobot.mobile.Main`;
            };
            Object.assign(client, {
              page: pages[0],
              workspace: `files/workspace/${userId}`,
              isResumed,
              pid,
            });
            await usePage(client);
          } finally {
            await browser.close();
          }
        } finally {
          invoke("forward", "--remove", `tcp:${port}`);
        }
      }
      const release = Promise.withResolvers();
      let restarted;
      client.restart = async (callback) => {
        const old = client.pid;
        const ready = Promise.withResolvers();
        restarted = connect(async (current) => {
          expect(current.pid).not.toBe(old);
          await expect(current.page.locator(".sidebar-settings-btn.connected")).toHaveCount(1);
          ready.resolve(current.page);
          await release.promise;
        });
        await callback(await Promise.race([ready.promise, restarted]));
      };
      try {
        await connect(use, process.env.NOOBOT_ANDROID_REUSE_PROCESS !== "1");
      } finally {
        release.resolve();
        await restarted;
      }
    },
    { scope: "worker" },
  ],
  context: async ({ device }, use) => use(device.page.context()),
  page: async ({ device }, use) => use(device.page),
  session: async ({ page, protocolCapture, device }, use) => {
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator(".sidebar-settings-btn.connected")).toHaveCount(1);
    if (
      await page.locator('.session-item[aria-current="true"][data-session-local="false"]').count()
    )
      await waitForReconnect(protocolCapture);
    await expect(page.locator(".chat-input textarea")).toBeEnabled();
    if (await page.locator(".mobile-menu-btn[title='打开侧栏']").isVisible())
      await page.locator(".mobile-menu-btn[title='打开侧栏']").click();
    const sessionId = await createSessionThroughUi(page);
    expect(sessionId).toMatch(/^[a-f0-9-]{36}$/);
    await expect(page.locator(".sidebar.mobile.mobile-open")).toHaveCount(0);
    await selectScenario(page, "full");
    await selectPlugins(page, ["harness"]);
    const planning = test.info().title.startsWith("PBE-033 ");
    if (!planning) await setHarnessCapability(page, "Planning Acceptance", false);
    await setHarnessCapability(page, "Planning", planning);
    if (planning) await setHarnessCapability(page, "Planning Acceptance", true);
    const capture = protocolCapture;
    expect(
      findProtocolObjects(capture.websocketReceived).some((e) => e.event === "transport_ready"),
    ).toBe(true);
    const scopes = new Set();
    const files = new Set();
    let offset = 0;
    async function send(
      prompt,
      onSent,
      { type = "turn.send", previous, stop = false, attachment } = {},
    ) {
      const page = device.page;
      const start = capture.websocketReceived.length;
      if (type === "turn.resend") {
        const [response] = await Promise.all([
          page.waitForResponse((r) => r.url().includes("replace-turn"), { timeout: 15000 }),
          editLatestUserMessage(page, prompt),
        ]);
        expect(response.status()).toBe(200);
      } else await sendMessage(page, prompt);
      const command = await waitForCommand(capture, sessionId, type, offset);
      offset = assertCommandChain(capture, sessionId).length;
      if (previous) assertContinuation(previous, command);
      const { turnScopeId } = command.identity;
      expect(command.preferences.selectedModel).toBe(model);
      expect(command.input.attachments).toHaveLength(attachment ? 1 : 0);
      if (attachment) expect(JSON.stringify(command.input.attachments)).toContain(attachment);
      expect(scopes.has(turnScopeId)).toBe(false);
      if (stop) {
        const processing = await waitForLifecycle(
          capture,
          sessionId,
          "turn.processing_started",
          0,
          turnScopeId,
        );
        await expect(() =>
          audit(device, sessionId, new Set([turnScopeId]), MODEL_INVOCATION_EVENT.STARTED),
        ).toPass({ timeout: timing.startupMs });
        const dir = `${device.workspace}/runtime/session/${sessionId}/model-message-snapshots`;
        const snapshot = `${processing.dialogProcessId}__${turnScopeId.replace(":", "_")}.json`;
        await stopActiveTurn(page);
        await waitForLifecycle(capture, sessionId, "turn.stop_completed", 0, turnScopeId);
        await assertTurnLifecycle(capture, sessionId, turnScopeId);
        await expect
          .poll(() =>
            device
              .shell("ls", "-1", dir)
              .split("\n")
              .map((x) => x.trim()),
          )
          .toContain(snapshot);
        return {
          ...command,
          identity: { ...command.identity, dialogProcessId: processing.dialogProcessId },
        };
      }
      scopes.add(turnScopeId);
      if (onSent) await onSent({ turnScopeId, start });
      await waitForNaturalCompletion({ page, capture, sessionId, turnScopeId });
      await assertTurnLifecycle(capture, sessionId, turnScopeId);
      assertCommandChain(capture, sessionId);
      return findProtocolObjects(capture.websocketReceived.slice(start))
        .filter(
          (e) =>
            e.event === "message_event" &&
            e.data.identity.sessionId === sessionId &&
            e.data.identity.turnScopeId === turnScopeId &&
            e.data.payload.eventType === "tool_call_end",
        )
        .map((e) => e.data.payload);
    }
    try {
      await use({ send, sessionId, files });
      if (scopes.size) audit(device, sessionId, scopes);
      else if (test.info().status === "passed") throw Error("No audited turns");
    } finally {
      if (test.info().status !== test.info().expectedStatus) {
        await test.info().attach("android-protocol", {
          body: Buffer.from(JSON.stringify(capture)),
          contentType: "application/json",
        });
      }
      for (const file of files) {
        if (!file.includes(sessionId) || !/^android-[a-f0-9-]+\.txt$/.test(file))
          throw Error("Invalid test filename");
        device.shell("rm", "-f", `${device.workspace}/${file}`);
        device.shell("test", "!", "-e", `${device.workspace}/${file}`);
      }
      if (planning) {
        await setHarnessCapability(device.page, "Planning Acceptance", false);
        await setHarnessCapability(device.page, "Planning", false);
      }
      await removeSession(device.page, sessionId);
    }
  },
});

async function removeSession(page, id) {
  const menu = page.locator(".mobile-menu-btn[title='打开侧栏']");
  if (await menu.isVisible()) await menu.click();
  const row = page.locator(`.session-item[data-session-id="${id}"]`);
  await row.hover({ timeout: 10000 });
  await row.locator(".session-delete-btn").click({ timeout: 10000 });
  await page.locator(".el-message-box:visible .el-button--primary").click({ timeout: 10000 });
  await expect(row).toHaveCount(0);
}
