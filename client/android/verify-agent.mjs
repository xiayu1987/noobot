/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import {
  ADB_EXECUTION_TIME,
  ANDROID_VERIFICATION_TIME as timing,
} from "@noobot/shared/time-thresholds";
import { EXECUTION_PROVIDER, TOOL_EXECUTION_VIEW } from "@noobot/execution-isolation-protocol";
import fixture from "./verification-fixture.json" with { type: "json" };
import { mkdir, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { createWebSocketAuthProtocols } from "@noobot/shared/websocket-auth";
import { AGENT_COMMAND, createTurnRunCommand } from "@noobot/agent-transport-protocol";
import { createTurnLifecycleReceipt } from "@noobot/session-protocol/turn-lifecycle";
import path from "@noobot/path-resolver";
import { fileURLToPath } from "node:url";

import {
  runAdb as invoke,
  polling,
  probeRuntime,
  shell,
  verifyInstalledArtifact,
} from "./device-tools.mjs";
import { deviceStatus, requireProvider } from "./device-bridge.mjs";
const provider = process.argv[2];
if (process.argv.length > 4 || (process.argv[3] && process.argv[3] !== "adb"))
  throw new Error("Expected provider [adb]");
const adb = process.argv[3] === "adb";
const agentDeadlineMs =
  timing.agentMs + (adb ? ADB_EXECUTION_TIME.reviewMs + ADB_EXECUTION_TIME.commandMs : 0);
const useFileTool = provider === EXECUTION_PROVIDER.ANDROID;
const probe = process.env.NOOBOT_VERIFY_ADB_PROBE ?? "noobot-agent";
if (probe !== "noobot-agent" && (!adb || !/^noobot-agent-[0-9a-f]{32}$/u.test(probe)))
  throw new Error("Invalid ADB verification marker");
const instructions =
  (adb ? fixture.adb.replace("noobot-agent", probe) : "") +
  (useFileTool ? fixture.builtin : fixture.shell);
const sha256 = await verifyInstalledArtifact();
const initial = deviceStatus();
requireProvider(provider, initial);
if (adb) assert(initial.adbReady, "ADB Shell disconnected");
let port;
const events = [];
let reportRoot;
try {
  const ready = await polling(timing.retryMs)(probeRuntime, timing.startupMs);
  port = invoke(["forward", "tcp:0", `tcp:${new URL(ready).port}`]).trim();
  const config = JSON.parse(shell("cat", "files/global.config.json"));
  const selectedModel = config.default_provider;
  assert(config.providers[selectedModel]?.enabled, "Device default model is unavailable");
  assert(config.providers[selectedModel].used_for_conversation, "Expected a conversation model");
  const connected = await fetch(`http://127.0.0.1:${port}/api/internal/connect`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      userId: config.super_admin.user_id,
      connectCode: config.super_admin.connect_code,
    }),
  });
  const identity = await connected.json();
  if (!identity.ok) throw new Error("Device authentication failed");
  const sessionId = randomUUID();
  const fileName = `android-${provider}-${sessionId}.txt`;
  const expectedContent = `hello ${fixture.content} Android`;
  const turnScopeId = `android-verification:${randomUUID()}`;
  reportRoot = fileURLToPath(new URL(`./build/agent-verification-${sessionId}/`, import.meta.url));
  await mkdir(reportRoot, { recursive: true });
  const command = createTurnRunCommand({
    commandType: AGENT_COMMAND.SEND,
    identity: { sessionId, parentSessionId: "", turnScopeId },
    session: { createIfAbsent: true },
    input: {
      message: (instructions + fixture.task)
        .replaceAll("${fileName}", fileName)
        .replaceAll("${expectedContent}", expectedContent),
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
  if (process.env.NOOBOT_VERIFY_NATIVE === "1")
    command.input.message += fixture.native
      .replaceAll("${fileName}", fileName)
      .replaceAll("${expectedContent}", expectedContent);
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/chat/ws`,
      createWebSocketAuthProtocols(identity.apiKey),
    );
    let settled = false;
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error("Agent device verification timed out"));
    }, agentDeadlineMs);
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ws.close();
      error ? reject(error) : resolve();
    };
    ws.on("open", () => ws.send(JSON.stringify(command)));
    ws.on("error", finish);
    ws.on("close", (code, reason) => {
      if (!settled)
        finish(
          new Error(`Agent connection closed before completion (${code}, ${reason.toString()})`),
        );
    });
    ws.on("message", (raw) => {
      const event = JSON.parse(raw.toString());
      events.push(event);
      if (event.event === "turn_lifecycle") {
        ws.send(
          JSON.stringify(
            createTurnLifecycleReceipt({
              eventId: event.data.identity.eventId,
              sessionId: event.data.identity.sessionId,
              turnScopeId: event.data.identity.turnScopeId,
            }),
          ),
        );
      }
      if (event.event === "transport_error")
        return finish(new Error(`Agent transport failed (${event.data?.code})`));
      if (event.event === "transport_command_receipt" && event.data?.outcome === "failed")
        return finish(new Error(event.data.error?.message || "Agent command rejected"));
      const lifecycle = event.data?.payload;
      if (event.event === "turn_lifecycle" && lifecycle?.finishedAt) {
        if (lifecycle.state === "completed") finish();
        else
          finish(new Error(lifecycle.failure?.message || `Agent finished with ${lifecycle.state}`));
      }
    });
  });
  const results = events
    .filter(
      (event) =>
        event.event === "message_event" && event.data?.payload?.eventType === "tool_call_end",
    )
    .map((event) => ({ ...event.data.payload, parsed: JSON.parse(event.data.payload.result) }));
  assert(results.length >= 3, "Expected script and file tool results");
  const failedCalls = results.filter((result) => !result.success || !result.parsed.ok);
  assert.equal(failedCalls.length, 0, "Tool execution failure");
  if (process.env.NOOBOT_VERIFY_NATIVE === "1") {
    const native = results.find(
      (result) => result.tool === "execute_native_script" && result.success && result.parsed.ok,
    );
    assert(native, "Native script tool was not called");
    assert.equal(native.parsed.script_result?.verified, true);
    assert.equal(native.parsed.output_file_count, 1);
    assert.equal(native.parsed.artifactPublication?.status, "published");
    const nativeKey = native.parsed.artifactPublication.keys[0];
    const nativeDownload = await fetch(
      `http://127.0.0.1:${port}/api/internal/session/${encodeURIComponent(config.super_admin.user_id)}/${sessionId}/artifact-file/${encodeURIComponent(nativeKey)}`,
      { headers: { Authorization: `Bearer ${identity.apiKey}` } },
    );
    assert.equal(nativeDownload.status, 200);
    assert.equal(await nativeDownload.text(), expectedContent);
  }
  const scripts = results.filter((result) => result.tool === "execute_script");
  const finalStatus = deviceStatus();
  requireProvider(provider, finalStatus);
  if (adb) assert(finalStatus.adbSession === initial.adbSession, "ADB session changed");
  const adbCalls = results.filter((result) => result.tool === "execute_adb_shell");
  assert.equal(adbCalls.length, adb ? 1 : 0);
  if (adb) {
    const { state, exitCode, stdout, stderr } = adbCalls[0].parsed;
    assert.equal(state, "completed");
    assert.equal(exitCode, 0);
    assert.equal(stdout, probe);
    assert.equal(stderr, "");
  }
  assert.equal(scripts.length, useFileTool ? 0 : 1, "Unexpected script retry or missing execution");
  const matchesTarget = (locator) => locator?.view === "workspace" && locator.path === fileName;
  const read = results.find(
    ({ tool, parsed }) => tool === "read_file" && matchesTarget(parsed.path),
  );
  assert(read, "Expected a read of the exact workspace target");
  assert(read.parsed.numberedContent.includes(expectedContent));
  const searches = results.filter((result) => result.tool === "search");
  assert(
    searches.some((result) =>
      result.parsed.matches?.some(
        (match) =>
          matchesTarget(match.path) &&
          match.line === 1 &&
          match.column === 1 &&
          match.text === expectedContent,
      ),
    ),
    "Search must return the expected file, text, line and column",
  );
  const published = results.find(
    ({ tool, parsed }) =>
      tool === (useFileTool ? "write_file" : "execute_script") &&
      parsed.artifactPublication?.status === "published",
  );
  assert(published, "No output artifact published");
  assert.equal(published.parsed.artifactPublication.keys.length, 1);
  if (!useFileTool) {
    assert.equal(published.parsed.mode, provider);
    assert.equal(published.parsed.execution.view, TOOL_EXECUTION_VIEW.SERVICE_HOST_RESTRICTED);
    assert.deepEqual(published.parsed.workspace, { view: "workspace", path: "." });
    assert.equal(published.parsed.exitCode, 0);
    assert.deepEqual(published.parsed.workspaceChanges, [fileName]);
  }
  const artifactKey = published.parsed.artifactPublication.keys[0];
  const download = await fetch(
    `http://127.0.0.1:${port}/api/internal/session/${encodeURIComponent(config.super_admin.user_id)}/${sessionId}/artifact-file/${encodeURIComponent(artifactKey)}`,
    { headers: { Authorization: `Bearer ${identity.apiKey}` } },
  );
  assert.equal(download.status, 200, "Artifact download failed");
  const bytes = Buffer.from(await download.arrayBuffer());
  assert.deepEqual(bytes, Buffer.from(expectedContent, "utf8"));
  const artifactSha256 = createHash("sha256").update(bytes).digest("hex");
  assert.equal(artifactSha256, read.parsed.baseSha256, "Workspace and download versions differ");
  await writeFile(path.join(reportRoot, fileName), bytes);
  await writeFile(
    path.join(reportRoot, "verification.json"),
    JSON.stringify(
      {
        ok: true,
        sessionId,
        requestedModel: command.preferences.selectedModel,
        provider,
        sha256,
        nativeCoreVerified: process.env.NOOBOT_VERIFY_NATIVE === "1",
        adbCalls: adbCalls.length,
        scriptCalls: scripts.length,
        toolCalls: results.length,
        fileName,
        artifactKey,
        artifactSha256,
        downloadedBytes: bytes.length,
      },
      null,
      2,
    ),
  );
  console.log(`PASS ${provider} workspace write, read, search and artifact download`);
} finally {
  if (reportRoot)
    await writeFile(path.join(reportRoot, "events.json"), JSON.stringify(events, null, 2));
  if (port) invoke(["forward", "--remove", `tcp:${port}`]);
  if (reportRoot) console.log(`Report saved to ${reportRoot}`);
}
