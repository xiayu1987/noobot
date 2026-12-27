/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { WebSocket } from "ws";
import { createWebSocketAuthProtocols } from "@noobot/shared/websocket-auth";
import { AGENT_COMMAND, createTurnRunCommand } from "@noobot/agent-transport-protocol";
import { createTurnLifecycleReceipt } from "@noobot/session-protocol/turn-lifecycle";
import { ANDROID_VERIFICATION_TIME as timing } from "@noobot/shared/time-thresholds";
import {
  installedArtifact,
  reportDirectory,
  saveReport,
  probeRuntime,
  runAdb,
  polling,
} from "../../device-tools.mjs";
import {
  appId,
  shell,
  rows,
  tap,
  tapText,
  accessPage,
  grantApps,
  fixture,
  fixtureApp,
  deviceStatus,
} from "./ui-verification.mjs";

const directory = await reportDirectory("accessibility-agent");
const apk = await installedArtifact();
const events = [];
const report = { appId, apk: apk.digest, startedAt: new Date().toISOString(), status: "running" };
const wait = polling(300);
let cleanupAllowed = false;
let port;
let ws;
let approvalTimer;
let deadline;
try {
  await accessPage();
  assert(
    !/<set name="persistent_apps">[\s\S]*?<string>/u.test(
      shell("cat", "shared_prefs/ui_access.xml"),
    ),
    "Refusing to replace existing isolated-package consent",
  );
  cleanupAllowed = true;
  await grantApps([fixtureApp("a")]);
  await wait(() => deviceStatus().accessibilityReady);
  const initialSession = deviceStatus().accessibilitySession;
  const ready = await probeRuntime();
  port = runAdb(["forward", "tcp:0", `tcp:${new URL(ready).port}`]).trim();
  const origin = `http://127.0.0.1:${port}`;
  const config = JSON.parse(shell("cat", "files/global.config.json"));
  const selectedModel = config.default_provider;
  assert(
    config.providers[selectedModel]?.enabled &&
      config.providers[selectedModel].used_for_conversation,
    "The isolated runtime needs an enabled conversation model",
  );
  const connection = await fetch(`${origin}/api/internal/connect`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      userId: config.super_admin.user_id,
      connectCode: config.super_admin.connect_code,
    }),
  });
  const identity = await connection.json();
  assert.equal(identity.ok, true, "Device authentication failed");
  await fixture("simple");
  const sessionId = randomUUID();
  const turnScopeId = `accessibility-verification:${randomUUID()}`;
  report.sessionId = sessionId;
  report.requestedModel = selectedModel;
  const command = createTurnRunCommand({
    commandType: AGENT_COMMAND.SEND,
    identity: { sessionId, parentSessionId: "", turnScopeId },
    session: { createIfAbsent: true },
    input: {
      message:
        "请先通过 help 查看 execute_android_accessibility 的脚本接口，再实际调用一次该工具，编写 JavaScript 获取当前页面快照并截取当前授权窗口。通过 return 返回页面信息和截图元数据，最后给出截图附件链接。仅用 help 和 execute_android_accessibility，不使用 ADB、Shell、文件或其他工具，不重试设备动作。这是已授权的独立测试应用。",
      attachments: [],
    },
    preferences: {
      scenario: "programming",
      selectedModel,
      safeConfirm: false,
      allowUserInteraction: false,
      sanitizeOutput: true,
      streaming: false,
    },
    presentation: {
      userMessageId: `user:${turnScopeId}`,
      presentationMessageId: `assistant:${turnScopeId}`,
    },
    concurrency: { expectedTurnRevision: 0, expectedAggregateVersion: 0 },
  });
  await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      clearInterval(approvalTimer);
      ws.close();
      error ? reject(error) : resolve();
    };
    ws = new WebSocket(
      `ws://127.0.0.1:${port}/chat/ws`,
      createWebSocketAuthProtocols(identity.apiKey),
    );
    deadline = setTimeout(
      () => finish(new Error("Accessibility agent verification timed out")),
      timing.agentMs,
    );
    approvalTimer = setInterval(() => {
      try {
        const button = rows().find((row) => ["仅允许本次", "Approve once"].includes(row.text));
        if (button) tap(button);
      } catch (error) {
        finish(error);
      }
    }, 1000);
    ws.on("open", () => ws.send(JSON.stringify(command)));
    ws.on("error", finish);
    ws.on("close", (code) => {
      if (!settled) finish(new Error(`Agent disconnected: ${code}`));
    });
    ws.on("message", (raw) => {
      try {
        const event = JSON.parse(raw.toString());
        events.push(event);
        if (event.event === "turn_lifecycle") {
          ws.send(
            JSON.stringify(
              createTurnLifecycleReceipt({
                eventId: event.data.identity.eventId,
                sessionId,
                turnScopeId,
              }),
            ),
          );
          if (event.data.payload.finishedAt)
            finish(
              event.data.payload.state === "completed"
                ? undefined
                : new Error(`Agent finished: ${event.data.payload.state}`),
            );
        }
        if (event.event === "transport_error") finish(new Error(`Transport: ${event.data.code}`));
        if (event.event === "transport_command_receipt" && event.data.outcome === "failed")
          finish(new Error(event.data.error.message));
      } catch (error) {
        finish(error);
      }
    });
  });
  const results = events
    .filter(
      (event) =>
        event.event === "message_event" && event.data.payload.eventType === "tool_call_end",
    )
    .map((event) => ({ ...event.data.payload, parsed: JSON.parse(event.data.payload.result) }));
  assert(
    results.every((result) => ["help", "execute_android_accessibility"].includes(result.tool)),
  );
  assert(results.some((result) => result.tool === "help" && result.success));
  const calls = results.filter((result) => result.tool === "execute_android_accessibility");
  assert.equal(calls.length, 1, "Expected one script call without retry");
  const result = calls[0].parsed;
  assert(calls[0].success && result.ok, JSON.stringify(result));
  assert.equal(result.state, "completed");
  assert.equal(result.artifactPublication.status, "published");
  assert.equal(result.artifactPublication.keys.length, 1);
  assert.equal(deviceStatus().accessibilitySession, initialSession);
  const key = result.artifactPublication.keys[0];
  const download = await fetch(
    `${origin}/api/internal/session/${encodeURIComponent(config.super_admin.user_id)}/${sessionId}/artifact-file/${encodeURIComponent(key)}`,
    { headers: { Authorization: `Bearer ${identity.apiKey}` } },
  );
  assert.equal(download.status, 200);
  const bytes = Buffer.from(await download.arrayBuffer());
  assert.equal(bytes.readUInt16BE(0), 0xffd8);
  await writeFile(`${directory}/window.jpg`, bytes);
  Object.assign(report, {
    status: "passed",
    deviceCalls: result.metrics.deviceCalls,
    artifactKey: key,
    artifactBytes: bytes.length,
    artifactSha256: createHash("sha256").update(bytes).digest("hex"),
  });
} catch (error) {
  report.status = "failed";
  report.error = error.stack;
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  clearInterval(approvalTimer);
  ws?.terminate();
  if (port) runAdb(["forward", "--remove", `tcp:${port}`]);
  try {
    if (cleanupAllowed) {
      await accessPage();
      await tapText("撤销所有授权并清空应用");
      await wait(() => !deviceStatus().accessibilityReady);
      report.cleanup =
        "test grants revoked; evidence session retained for artifact recovery inspection";
    }
  } catch (error) {
    report.cleanupError = error.message;
    report.status = "failed";
    process.exitCode = 1;
  }
  report.finishedAt = new Date().toISOString();
  await writeFile(`${directory}/events.json`, JSON.stringify(events, null, 2));
  await saveReport(directory, report);
}
