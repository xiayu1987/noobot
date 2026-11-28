/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { WebSocket } from "ws";
import { registerChatWebSocketServer } from "../../ws/chat-websocket-server.js";
import { createServiceBotAccess } from "../../services/service-bot-access.js";
import { flushJsonLineBatches } from "@noobot/runtime-events";
import { registerLogWebSocketServer, writeSessionLogEvent } from "../../ws/log-websocket-server.js";
import {
  initializeSessionTree,
  persistSession,
  sessionDirPath,
  withRuntimeEventsEnv,
  withRuntimeEventsRoot,
} from "../runtime-events-root.test-helpers.js";
import { SESSION_CALLER } from "@noobot/shared/session-caller";
import { createWebSocketAuthProtocols } from "@noobot/shared/websocket-auth";
import { createAuthService } from "../../services/auth-service.js";

import {
  sessionEventFile,
  waitForJsonLines,
  startLogServer,
  closeLogServer,
  sendLogWs,
} from "./log-websocket-server.test-helpers.js";

test("log-websocket-server: writes session logs by category", () =>
  withRuntimeEventsRoot("noobot-session-logs-", async (workspaceRoot) => {
    await initializeSessionTree(workspaceRoot, "u1");
    await persistSession(workspaceRoot, "u1", {
      sessionId: "s1",
      parentSessionId: "",
      caller: SESSION_CALLER.USER,
    });
    const { server, registered } = await startLogServer();
    try {
      const { port } = server.address();
      const messages = await sendLogWs({
        port,
        payload: {
          source: "client",
          channel: "ws",
          category: "state",
          event: "state.changed",
          scope: "session",
          sessionId: "s1",
          data: { state: "sending" },
        },
      });
      assert.equal(messages[0]?.event, "session_log_policy");
      assert.equal(messages.at(-1)?.event, "ack");
      const content = await fs.readFile(
        await sessionEventFile(workspaceRoot, "s1", "state.jsonl"),
        "utf8",
      );
      const record = JSON.parse(content.trim());
      assert.equal(record.sessionId, "s1");
      assert.equal(record.category, "state");
      assert.equal(record.event, "state.changed");
    } finally {
      await closeLogServer(server, registered);
    }
  }));

test("log-websocket-server: detached scope writes through the session location contract", () =>
  withRuntimeEventsRoot("noobot-detached-session-logs-", async (workspaceRoot) => {
    await initializeSessionTree(workspaceRoot, "u1");
    await persistSession(workspaceRoot, "u1", {
      sessionId: "detached",
      parentSessionId: "",
      caller: SESSION_CALLER.USER,
    });
    const originalDir = await sessionDirPath(workspaceRoot, "u1", "detached");
    const persistenceScope = {
      scopeId: "agent:detached",
      parentSessionId: "parent",
      relativeDir: "runtime/agent/session/detached",
      allowedRoot: "runtime/agent/session",
    };
    const sessionDir = path.join(workspaceRoot, "u1", persistenceScope.relativeDir);
    await fs.mkdir(path.dirname(sessionDir), { recursive: true });
    await fs.rename(originalDir, sessionDir);
    const identities = [];
    const bot = {
      session: {
        async locateSessionScope(identity) {
          assert.equal(serviceBotAccess.getRetainedBot(), bot);
          identities.push(identity);
          return { sessionDir };
        },
      },
    };
    const serviceBotAccess = createServiceBotAccess({ getBot: () => bot });
    const { server, registered } = await startLogServer({ serviceBotAccess });
    try {
      const messages = await sendLogWs({
        port: server.address().port,
        payload: {
          source: "agent-proxy",
          channel: "ws",
          category: "transport",
          event: "agentProxy.channel.terminalLifecycle.receipt",
          scope: "session",
          sessionId: "detached",
          parentSessionId: "parent",
          persistenceScope,
        },
      });
      assert.equal(messages.at(-1).event, "ack");
      const [record] = await waitForJsonLines(path.join(sessionDir, "events/transport.jsonl"));
      assert.equal(record.sessionId, "detached");
      assert.deepEqual(record.persistenceScope, persistenceScope);
      assert.deepEqual(identities, [{ userId: "u1", sessionId: "detached", persistenceScope }]);
      await assert.rejects(fs.access(originalDir), { code: "ENOENT" });
    } finally {
      await closeLogServer(server, registered);
    }
  }));

test("log-websocket-server: announces the effective client policy before ACK", () =>
  withRuntimeEventsRoot("noobot-session-logs-", (workspaceRoot) =>
    withRuntimeEventsEnv({ debug: { workflowDiagnostics: true } }, async () => {
      await initializeSessionTree(workspaceRoot, "u1");
      await persistSession(workspaceRoot, "u1", {
        sessionId: "s-policy",
        parentSessionId: "",
        caller: SESSION_CALLER.USER,
      });
      const { server, registered } = await startLogServer();
      try {
        const { port } = server.address();
        const messages = await sendLogWs({
          port,
          payload: {
            source: "client",
            channel: "ws",
            category: "state",
            event: "state.policy",
            scope: "session",
            sessionId: "s-policy",
          },
        });
        assert.deepEqual(
          messages.map(({ event }) => event),
          ["session_log_policy", "ack"],
        );
        assert.equal(messages[0].policy.debug["workflow-diagnostics"], true);
        assert.equal(messages[0].policy.limits.maxDebugQueue > 0, true);
        assert.equal(messages[0].policy.limits.maxDebugBytes > 0, true);
        assert.equal(messages[0].policy.limits.debugTtlMs > 0, true);
      } finally {
        await closeLogServer(server, registered);
      }
    }),
  ));

test("log-websocket-server: mixed batches ACK after reliable writes without waiting for debug", () =>
  withRuntimeEventsEnv({ debug: { frontendToolLogWindow: true } }, async () => {
    let releaseDebug;
    const pendingDebug = new Promise((resolve) => {
      releaseDebug = resolve;
    });
    const writes = [];
    const server = createServer((_req, res) => res.end("not-found"));
    const registered = registerLogWebSocketServer(server, {
      resolveAuthByApiKey: () => ({ userId: "u1" }),
      writeLogEvent: async (event) => {
        writes.push(event);
        if (event.category === "debug") return pendingDebug;
        return { ok: true };
      },
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const messages = await sendLogWs({
        port: server.address().port,
        payload: {
          events: [
            {
              source: "client",
              channel: "ws",
              category: "debug",
              debugType: "tool-log-window",
              event: "debug.pending",
              scope: "session",
              sessionId: "s-mixed",
            },
            {
              source: "client",
              channel: "ws",
              scope: "session",
              category: "state",
              event: "state.reliable",
              sessionId: "s-mixed",
            },
          ],
        },
      });
      assert.equal(messages.at(-1)?.event, "ack");
      assert.equal(messages.at(-1)?.count, 2);
      assert.deepEqual(
        writes.map(({ event }) => event),
        ["debug.pending", "state.reliable"],
      );
    } finally {
      releaseDebug({ ok: true });
      await closeLogServer(server, registered);
    }
  }));

test("log-websocket-server: reliable write failures return error and never ACK", async () => {
  const server = createServer((_req, res) => res.end("not-found"));
  const registered = registerLogWebSocketServer(server, {
    resolveAuthByApiKey: () => ({ userId: "u1" }),
    writeLogEvent: async () => ({ ok: false, error: new Error("simulated reliable failure") }),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const messages = await sendLogWs({
      port: server.address().port,
      payload: {
        source: "client",
        channel: "ws",
        scope: "session",
        category: "state",
        event: "state.failed",
        sessionId: "s-failed",
      },
    });
    assert.deepEqual(
      messages.map(({ event }) => event),
      ["session_log_policy", "error"],
    );
    assert.equal(
      messages.some(({ event }) => event === "ack"),
      false,
    );
    assert.equal(messages.at(-1).error, "simulated reliable failure");
    assert.equal(messages.at(-1).count, 1);
  } finally {
    await closeLogServer(server, registered);
  }
});

test("log-websocket-server: failed batch diagnostics identify only the rejected record", () =>
  withRuntimeEventsRoot("noobot-session-log-rejection-", async (workspaceRoot) => {
    const server = createServer((_req, res) => res.end("not-found"));
    const registered = registerLogWebSocketServer(server, {
      resolveAuthByApiKey: () => ({ userId: "u1" }),
      writeLogEvent: async (record) =>
        record.event === "state.failed"
          ? { ok: false, error: new Error("simulated reliable failure") }
          : { ok: true },
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const rejectedEvent = {
        source: "client",
        channel: "ws",
        scope: "session",
        category: "state",
        event: "state.failed",
        sessionId: "s-failed",
        parentSessionId: "s-parent",
        dialogProcessId: "dialog-failed",
        turnScopeId: "turn-failed",
      };
      const messages = await sendLogWs({
        port: server.address().port,
        payload: {
          events: [
            { ...rejectedEvent, event: "state.succeeded", sessionId: "s-success" },
            { ...rejectedEvent, data: { secret: "not-for-diagnostics" } },
          ],
        },
      });
      assert.equal(messages.at(-1).event, "error");
      assert.equal(messages.at(-1).count, 2);
      const records = await waitForJsonLines(
        path.join(workspaceRoot, "system/runtime/events/system/service/transport.jsonl"),
        (items) => items.some((item) => item.event === "service.logWebSocket.write.failed"),
      );
      const failure = records.find((item) => item.event === "service.logWebSocket.write.failed");
      const { category: _category, ...identity } = rejectedEvent;
      assert.deepEqual(failure.data.rejectedEvent, identity);
      assert.equal(JSON.stringify(failure).includes("not-for-diagnostics"), false);
    } finally {
      await closeLogServer(server, registered);
    }
  }));

test("log-websocket-server: a partially failed batch settles before later messages", async () => {
  let releasePending;
  let markPendingStarted;
  const pending = new Promise((resolve) => {
    releasePending = resolve;
  });
  const pendingStarted = new Promise((resolve) => {
    markPendingStarted = resolve;
  });
  const writes = [];
  const server = createServer((_req, res) => res.end("not-found"));
  const registered = registerLogWebSocketServer(server, {
    resolveAuthByApiKey: () => ({ userId: "u1" }),
    writeLogEvent: async (record) => {
      writes.push(record.event);
      if (record.event === "failed") return { ok: false, error: new Error("write rejected") };
      if (record.event === "pending") {
        markPendingStarted();
        return pending;
      }
      return { ok: true };
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const socket = new WebSocket(
    `ws://127.0.0.1:${server.address().port}/logs/ws`,
    createWebSocketAuthProtocols("test-key"),
  );
  const receipts = [];
  const finished = new Promise((resolve, reject) => {
    socket.on("error", reject);
    socket.on("message", (raw) => {
      const message = JSON.parse(String(raw));
      if (message.event === "session_log_policy") return;
      receipts.push(message);
      if (receipts.length === 2) resolve();
    });
  });
  try {
    await new Promise((resolve) => socket.once("open", resolve));
    const record = (event) => ({
      source: "client",
      channel: "ws",
      scope: "session",
      sessionId: "s-1",
      category: "state",
      event,
    });
    socket.send(JSON.stringify({ events: [record("failed"), record("pending")] }));
    socket.send(JSON.stringify(record("later")));
    await pendingStarted;
    assert.deepEqual(writes, ["failed", "pending"]);
    assert.deepEqual(receipts, []);
    releasePending({ ok: true });
    await finished;
    assert.deepEqual(receipts, [
      { event: "error", count: 2, error: "write rejected" },
      { event: "ack", count: 1 },
    ]);
    assert.deepEqual(writes, ["failed", "pending", "later"]);
  } finally {
    releasePending({ ok: true });
    socket.close();
    await closeLogServer(server, registered);
  }
});

test("log-websocket-server: records are owned by the authenticated user, not the client-supplied userId", async () => {
  const writes = [];
  const server = createServer((_req, res) => res.end("not-found"));
  const registered = registerLogWebSocketServer(server, {
    resolveAuthByApiKey: () => ({ userId: "u1" }),
    writeLogEvent: async (event) => {
      writes.push(event);
      return { ok: true };
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const messages = await sendLogWs({
      port: server.address().port,
      payload: {
        source: "client",
        channel: "ws",
        scope: "session",
        category: "state",
        event: "state.spoofed",
        sessionId: "s-spoofed",
        userId: "u2",
      },
    });
    assert.equal(messages.at(-1)?.event, "ack");
    assert.deepEqual(
      writes.map(({ userId }) => userId),
      ["u1"],
    );
  } finally {
    await closeLogServer(server, registered);
  }
});

test("log-websocket-server: batches containing a record without category return error and never ACK", () =>
  withRuntimeEventsRoot("noobot-session-logs-", async (workspaceRoot) => {
    await initializeSessionTree(workspaceRoot, "u1");
    await persistSession(workspaceRoot, "u1", {
      sessionId: "s-batch",
      parentSessionId: "",
      caller: SESSION_CALLER.USER,
    });
    const { server, registered } = await startLogServer();
    try {
      const base = { source: "client", channel: "ws", scope: "session", sessionId: "s-batch" };
      const messages = await sendLogWs({
        port: server.address().port,
        payload: {
          events: [
            { ...base, category: "state", event: "state.valid" },
            { ...base, event: "state.nocategory" },
          ],
        },
      });
      assert.deepEqual(
        messages.map(({ event }) => event),
        ["session_log_policy", "error"],
      );
      assert.match(messages.at(-1).error, /Invalid runtime event category: undefined/);
    } finally {
      await closeLogServer(server, registered);
    }
  }));

test("log-websocket-server: writes tool log window debug to its dedicated file", () =>
  withRuntimeEventsRoot("noobot-session-logs-", (workspaceRoot) =>
    withRuntimeEventsEnv({ debug: { frontendToolLogWindow: true } }, async () => {
      await initializeSessionTree(workspaceRoot, "u1");
      await persistSession(workspaceRoot, "u1", {
        sessionId: "s-tool-window",
        parentSessionId: "",
        caller: SESSION_CALLER.USER,
      });
      const { server, registered } = await startLogServer();
      try {
        const { port } = server.address();
        const messages = await sendLogWs({
          port,
          payload: {
            source: "frontend",
            channel: "ws",
            category: "debug",
            level: "debug",
            debugType: "tool-log-window",
            event: "frontend.toolLogWindow.rendererReceived",
            scope: "session",
            sessionId: "s-tool-window",
            data: { debugType: "tool-log-window", selectedCount: 10 },
          },
        });
        assert.equal(messages[0]?.event, "session_log_policy");
        assert.equal(messages.at(-1)?.event, "ack");
        const file = await sessionEventFile(
          workspaceRoot,
          "s-tool-window",
          "debug-tool-log-window.jsonl",
        );
        const [record] = await waitForJsonLines(file);
        assert.equal(record.event, "frontend.toolLogWindow.rendererReceived");
        assert.equal(record.data.selectedCount, 10);
      } finally {
        await closeLogServer(server, registered);
      }
    }),
  ));

test("log-websocket-server: writes to the user runtime session events directory", () =>
  withRuntimeEventsRoot("noobot-workspace-", async (workspaceRoot) => {
    await initializeSessionTree(workspaceRoot, "u1");
    await persistSession(workspaceRoot, "u1", {
      sessionId: "s-runtime",
      parentSessionId: "",
      caller: SESSION_CALLER.USER,
    });
    const result = await writeSessionLogEvent({
      userId: "u1",
      source: "client",
      channel: "ws",
      category: "message",
      event: "message.created",
      scope: "session",
      sessionId: "s-runtime",
    });
    const expectedFile = await sessionEventFile(workspaceRoot, "s-runtime", "message.jsonl");
    assert.equal(result.file, expectedFile);
    await flushJsonLineBatches();
    const record = JSON.parse((await fs.readFile(expectedFile, "utf8")).trim());
    assert.equal(record.sessionId, "s-runtime");
    assert.equal(record.category, "message");
  }));

test("log-websocket-server: works when chat websocket server is registered first", () =>
  withRuntimeEventsRoot("noobot-session-logs-", async (workspaceRoot) => {
    await initializeSessionTree(workspaceRoot, "u1");
    await persistSession(workspaceRoot, "u1", {
      sessionId: "combined-s1",
      parentSessionId: "",
      caller: SESSION_CALLER.USER,
    });
    const server = createServer((_req, res) => {
      res.statusCode = 404;
      res.end("not-found");
    });
    registerChatWebSocketServer(server, {
      serviceBotAccess: createServiceBotAccess({ getBot: () => ({}) }),
      resolveRequestLocale: () => "zh-CN",
      resolveAuthByApiKey: () => ({ userId: "u1" }),
      normalizeRunConfig: (config = {}) => config || {},
      normalizeLocale: (locale = "") => String(locale || "zh-CN"),
      defaultLocale: "zh-CN",
      translateText: (key = "") => String(key || ""),
    });
    const registered = registerLogWebSocketServer(server, {
      resolveAuthByApiKey: () => ({ userId: "u1" }),
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address();
      const messages = await sendLogWs({
        port,
        payload: {
          source: "client",
          channel: "ws",
          category: "system",
          event: "system.log",
          scope: "session",
          sessionId: "combined-s1",
        },
      });
      assert.equal(messages[0]?.event, "session_log_policy");
      assert.equal(messages.at(-1)?.event, "ack");
      await flushJsonLineBatches();
      const content = await fs.readFile(
        await sessionEventFile(workspaceRoot, "combined-s1", "system.jsonl"),
        "utf8",
      );
      assert.equal(JSON.parse(content.trim()).event, "system.log");
    } finally {
      await closeLogServer(server, registered);
    }
  }));

test("log-websocket-server: skips registered debug types by default", () =>
  withRuntimeEventsRoot("noobot-session-logs-", async (workspaceRoot) => {
    await initializeSessionTree(workspaceRoot, "u1");
    await persistSession(workspaceRoot, "u1", {
      sessionId: "s-debug",
      parentSessionId: "",
      caller: SESSION_CALLER.USER,
    });
    const result = await writeSessionLogEvent({
      source: "client",
      channel: "ws",
      userId: "u1",
      category: "debug",
      debugType: "state-machine",
      scope: "session",
      sessionId: "s-debug",
      event: "debug.off",
    });
    assert.equal(result.ok, true);
    assert.equal(result.skipped, true);
    const debugDir = await sessionDirPath(workspaceRoot, "u1", "s-debug");
    await assert.rejects(() => fs.stat(path.join(debugDir, "events")));
  }));

test("log-websocket-server: rejects debug logs without a registered debug type", () =>
  withRuntimeEventsRoot("noobot-session-logs-", async (workspaceRoot) => {
    await initializeSessionTree(workspaceRoot, "u1");
    await persistSession(workspaceRoot, "u1", {
      sessionId: "s-debug",
      parentSessionId: "",
      caller: SESSION_CALLER.USER,
    });
    await assert.rejects(
      () =>
        writeSessionLogEvent({
          source: "client",
          channel: "ws",
          userId: "u1",
          category: "debug",
          scope: "session",
          sessionId: "s-debug",
          event: "debug.untyped",
        }),
      /Invalid runtime event debugType: undefined/,
    );
    const debugDir = await sessionDirPath(workspaceRoot, "u1", "s-debug");
    await assert.rejects(() => fs.stat(path.join(debugDir, "events")));
  }));

test("log-websocket-server: rejects records without an explicit scope", () =>
  withRuntimeEventsRoot("noobot-session-logs-", async (workspaceRoot) => {
    await initializeSessionTree(workspaceRoot, "u1");
    await persistSession(workspaceRoot, "u1", {
      sessionId: "s-noscope",
      parentSessionId: "",
      caller: SESSION_CALLER.USER,
    });
    await assert.rejects(
      () =>
        writeSessionLogEvent({
          source: "client",
          channel: "ws",
          userId: "u1",
          category: "state",
          sessionId: "s-noscope",
          event: "state.noscope",
        }),
      /Invalid runtime event scope: undefined/,
    );
  }));

test("log-websocket-server: rejects records whose sender did not declare a session log channel", () =>
  withRuntimeEventsRoot("noobot-session-logs-", async (workspaceRoot) => {
    await initializeSessionTree(workspaceRoot, "u1");
    await persistSession(workspaceRoot, "u1", {
      sessionId: "s-nochannel",
      parentSessionId: "",
      caller: SESSION_CALLER.USER,
    });
    const base = {
      source: "client",
      userId: "u1",
      scope: "session",
      category: "state",
      sessionId: "s-nochannel",
      event: "state.nochannel",
    };
    await assert.rejects(
      () => writeSessionLogEvent(base),
      /Invalid session log channel: undefined/,
    );

    await assert.rejects(
      () => writeSessionLogEvent({ ...base, channel: "direct" }),
      /Invalid session log channel: direct/,
    );
  }));

test("log-websocket-server: rejects records without an explicit category", () =>
  withRuntimeEventsRoot("noobot-session-logs-", async (workspaceRoot) => {
    await initializeSessionTree(workspaceRoot, "u1");
    await persistSession(workspaceRoot, "u1", {
      sessionId: "s-nocategory",
      parentSessionId: "",
      caller: SESSION_CALLER.USER,
    });
    await assert.rejects(
      () =>
        writeSessionLogEvent({
          source: "client",
          channel: "ws",
          userId: "u1",
          scope: "session",
          sessionId: "s-nocategory",
          event: "state.nocategory",
        }),
      /Invalid runtime event category: undefined/,
    );
    const sessionDir = await sessionDirPath(workspaceRoot, "u1", "s-nocategory");
    await assert.rejects(() => fs.stat(path.join(sessionDir, "events")));
  }));

test("log-websocket-server: debug records follow only their debugType switch", () =>
  withRuntimeEventsRoot("noobot-session-logs-", async (workspaceRoot) => {
    await initializeSessionTree(workspaceRoot, "u1");
    await withRuntimeEventsEnv(
      { log: { system: false }, debug: { stateMachine: true } },
      async () => {
        await persistSession(workspaceRoot, "u1", {
          sessionId: "s-debug-on",
          parentSessionId: "",
          caller: SESSION_CALLER.USER,
        });
        const debug = await writeSessionLogEvent({
          source: "client",
          channel: "ws",
          userId: "u1",
          category: "debug",
          debugType: "state-machine",
          scope: "session",
          sessionId: "s-debug-on",
          event: "debug.on",
        });
        assert.equal(debug.ok, true);
        assert.notEqual(debug.skipped, true);
        const system = await writeSessionLogEvent({
          source: "client",
          channel: "ws",
          userId: "u1",
          category: "system",
          scope: "session",
          sessionId: "s-debug-on",
          event: "system.off",
        });
        assert.equal(system.ok, true);
        assert.equal(system.skipped, true);
      },
    );
  }));

test("log-websocket-server: failed writes are not reported as written", () =>
  withRuntimeEventsRoot("noobot-session-logs-", (workspaceRoot) =>
    withRuntimeEventsEnv({ debug: { sessionLogWs: true } }, async () => {
      await initializeSessionTree(workspaceRoot, "u1");
      await persistSession(workspaceRoot, "u1", {
        sessionId: "s-ok",
        parentSessionId: "",
        caller: SESSION_CALLER.USER,
      });
      await assert.rejects(
        () =>
          writeSessionLogEvent({
            source: "client",
            channel: "ws",
            userId: "u1",
            category: "state",
            sessionId: "s-failed",
            event: "state.failed",
          }),
        /Invalid runtime event scope: undefined/,
      );
      const written = await writeSessionLogEvent({
        source: "client",
        channel: "ws",
        userId: "u1",
        category: "state",
        scope: "session",
        sessionId: "s-ok",
        event: "state.ok",
      });
      assert.equal(written.ok, true);
      const diagnosticFile = path.join(
        workspaceRoot,
        "system",
        "runtime",
        "events",
        "system",
        "service",
        "debug.jsonl",
      );
      const isWritten = (record) => record.data?.message === "written";
      const isSessionWritten = (record) => isWritten(record) && record.data.sessionId === "s-ok";
      const diagnostics = (
        await waitForJsonLines(diagnosticFile, (records) => records.some(isSessionWritten))
      ).filter(isWritten);
      assert.deepEqual(
        diagnostics.map((record) => record.data.sessionId),
        ["s-ok"],
      );
    }),
  ));

test("log-websocket-server: rejects unauthorized upgrade", async () => {
  const { server, registered } = await startLogServer({
    resolveAuthByApiKey: () => null,
  });
  try {
    const { port } = server.address();
    await assert.rejects(() => sendLogWs({ port, payload: { sessionId: "s1" } }));
  } finally {
    await closeLogServer(server, registered);
  }
});

test("log-websocket-server: authenticates real handshakes without query credentials", async () => {
  const auth = createAuthService({ translateText: (key) => key });
  const apiKey = auth.issueApiKey({ userId: "u1", role: "user" });
  const { server, registered } = await startLogServer(auth);
  try {
    const { port } = server.address();
    const url = `ws://127.0.0.1:${port}/logs/ws`;
    const handshake = (target, protocols = []) =>
      new Promise((resolve, reject) => {
        const socket = new WebSocket(target, protocols);
        socket.once("error", reject);
        socket.once("open", () => socket.close());
        socket.once("close", () => resolve());
      });
    await handshake(url, createWebSocketAuthProtocols(apiKey));
    await assert.rejects(handshake(`${url}?apikey=${apiKey}`), /401/);
    await assert.rejects(handshake(url, createWebSocketAuthProtocols("invalid-key")), /401/);
    await handshake(url, createWebSocketAuthProtocols(apiKey));
  } finally {
    await closeLogServer(server, registered);
  }
});

test("log-websocket-server: rejects too large payload and batch", async () => {
  const { server, registered } = await startLogServer();
  try {
    const { port } = server.address();
    const tooLarge = await sendLogWs({ port, payload: "x".repeat(256 * 1024 + 1) });
    assert.equal(tooLarge.at(-1)?.event, "error");
    const tooMany = await sendLogWs({
      port,
      payload: {
        events: Array.from({ length: 101 }, (_, i) => ({ sessionId: "s1", event: `e${i}` })),
      },
    });
    assert.equal(tooMany.at(-1)?.event, "error");
  } finally {
    await closeLogServer(server, registered);
  }
});
