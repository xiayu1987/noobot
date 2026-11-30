/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { flushRuntimeEvents } from "@noobot/runtime-events";
import {
  recordServiceWebSocketRuntimeError,
  recordServiceWebSocketSendFailure,
} from "../../ws/chat-websocket-server.js";
import {
  startServerWithWs,
  closeServer,
  readJsonl,
  requestRawUpgrade,
} from "./chat-websocket-server.test-helpers.js";
import {
  initializeSessionTree,
  persistSession,
  sessionDirPath,
  withRuntimeEventsRoot,
} from "../runtime-events-root.test-helpers.js";
import { SESSION_CALLER } from "@noobot/shared/session-caller";

test("chat-websocket-server: invalid upgrade URL writes sanitized system runtime event", () =>
  withRuntimeEventsRoot("noobot-chat-ws-system-", async (workspaceRoot) => {
    const server = await startServerWithWs({ runSession: async () => ({}) });
    try {
      const { port } = server.address();
      const response = await requestRawUpgrade({
        port,
        pathName: "http://[?apikey=SECRET&authorization=Bearer-token&cookie=session&secret=value",
      });

      assert.match(response, /^HTTP\/1\.1 400 /);

      const eventFile = path.join(
        workspaceRoot,
        "system",
        "runtime",
        "events",
        "system",
        "service",
        "transport.jsonl",
      );
      await flushRuntimeEvents();
      const [record] = await readJsonl(eventFile);
      assert.equal(record.scope, "system");
      assert.equal(record.source, "service");
      assert.equal(record.channel, "direct");
      assert.equal(record.category, "transport");
      assert.equal(record.level, "warn");
      assert.equal(record.event, "service.websocket.upgradeUrlParse.failed");
      assert.equal(Object.prototype.hasOwnProperty.call(record, "sessionId"), false);
      assert.equal(record.data.urlPathPreview, "http://[");
      assert.equal(
        record.data.urlLength,
        "http://[?apikey=SECRET&authorization=Bearer-token&cookie=session&secret=value".length,
      );
      assert.equal(record.error.name, "TypeError");
      const serialized = JSON.stringify(record);
      assert.equal(serialized.includes("SECRET"), false);
      assert.equal(serialized.includes("Bearer-token"), false);
      assert.equal(serialized.includes("cookie=session"), false);
      assert.equal(serialized.includes("secret=value"), false);
    } finally {
      await closeServer(server);
    }
  }));

test("chat-websocket-server: service websocket send failures write direct system runtime event", () =>
  withRuntimeEventsRoot("noobot-service-runtime-events-", async (workspaceRoot) => {
    await initializeSessionTree(workspaceRoot, "u1");
    await persistSession(workspaceRoot, "u1", {
      sessionId: "s1",
      parentSessionId: "",
      caller: SESSION_CALLER.USER,
    });
    await recordServiceWebSocketSendFailure({
      eventName: "done",
      userId: "u1",
      sessionId: "s1",
      dialogProcessId: "dp1",
      turnScopeId: "turn1",
      error: new Error("send failed"),
    });

    const records = await readJsonl(
      path.join(await sessionDirPath(workspaceRoot, "u1", "s1"), "events", "system.jsonl"),
    );
    assert.equal(records.length, 1);
    assert.equal(records[0].source, "service");
    assert.equal(records[0].channel, "direct");
    assert.equal(records[0].category, "system");
    assert.equal(records[0].event, "service.websocket.sendEvent.failed");
    assert.equal(records[0].userId, "u1");
    assert.equal(records[0].sessionId, "s1");
    assert.equal(records[0].dialogProcessId, "dp1");
    assert.equal(records[0].turnScopeId, "turn1");
    assert.equal(records[0].data.eventName, "done");
    assert.equal(records[0].data.error, "send failed");
  }));

test("chat-websocket-server: service websocket runtime errors write direct system runtime event", () =>
  withRuntimeEventsRoot("noobot-service-runtime-events-error-", async (workspaceRoot) => {
    await initializeSessionTree(workspaceRoot, "u1");
    await persistSession(workspaceRoot, "u1", {
      sessionId: "p1",
      parentSessionId: "",
      caller: SESSION_CALLER.USER,
    });
    const childDir = await persistSession(workspaceRoot, "u1", {
      sessionId: "s1",
      parentSessionId: "p1",
      caller: SESSION_CALLER.USER,
    });
    assert.equal(childDir, path.join(await sessionDirPath(workspaceRoot, "u1", "p1"), "s1"));
    await recordServiceWebSocketRuntimeError({
      event: "service.websocket.run.failed",
      userId: "u1",
      sessionId: "s1",
      parentSessionId: "p1",
      dialogProcessId: "dp1",
      turnScopeId: "turn1",
      error: new Error("run failed"),
      data: { phase: "run" },
    });

    const records = await readJsonl(path.join(childDir, "events", "system.jsonl"));
    assert.equal(records.length, 1);
    assert.equal(records[0].source, "service");
    assert.equal(records[0].channel, "direct");
    assert.equal(records[0].category, "system");
    assert.equal(records[0].event, "service.websocket.run.failed");
    assert.equal(records[0].userId, "u1");
    assert.equal(records[0].sessionId, "s1");
    assert.equal(records[0].parentSessionId, "p1");
    assert.equal(records[0].dialogProcessId, "dp1");
    assert.equal(records[0].turnScopeId, "turn1");
    assert.equal(records[0].data.phase, "run");
    assert.equal(records[0].data.error, "run failed");
  }));

test("chat-websocket-server: runtime failure before session binding writes the system log", () =>
  withRuntimeEventsRoot("noobot-service-runtime-system-", async (workspaceRoot) => {
    await recordServiceWebSocketRuntimeError({
      event: "service.websocket.run.failed",
      error: new Error("session binding failed"),
      data: { phase: "binding" },
    });
    const records = await readJsonl(
      path.join(workspaceRoot, "system", "runtime", "events", "system", "service", "system.jsonl"),
    );
    assert.equal(records.length, 1);
    assert.equal(records[0].scope, "system");
    assert.equal(Object.hasOwn(records[0], "sessionId"), false);
    assert.equal(records[0].event, "service.websocket.run.failed");
    assert.equal(records[0].data.phase, "binding");
    assert.equal(records[0].data.error, "session binding failed");
  }));

test("chat-websocket-server: send failure without a session writes the system log", () =>
  withRuntimeEventsRoot("noobot-service-send-system-", async (workspaceRoot) => {
    await recordServiceWebSocketSendFailure({
      eventName: "error",
      error: new Error("disconnected"),
    });
    const records = await readJsonl(
      path.join(workspaceRoot, "system", "runtime", "events", "system", "service", "system.jsonl"),
    );
    assert.equal(records.length, 1);
    assert.equal(records[0].scope, "system");
    assert.equal(Object.hasOwn(records[0], "sessionId"), false);
    assert.equal(records[0].event, "service.websocket.sendEvent.failed");
    assert.equal(records[0].data.error, "disconnected");
  }));
