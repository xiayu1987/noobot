/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WsRouter } from "../../src/websocket/ws-router.js";
import { ChannelManager } from "../../src/channel/channel-manager.js";
import { createChannelKey } from "../../src/shared/utils.js";
import {
  canonicalInteractionRequest,
  FakeUpstreamWebSocket,
  createMockSocket as createDownstreamSocket,
} from "../channel/channel-manager.state-consistency.test-helpers.js";
import { CommandRegistry, PENDING_COMMAND_KIND } from "../../src/channel/command-registry.js";
import { rootCommandIdentity } from "../shared/command-identity.js";
import { INTERACTION_EVENT_TYPE } from "@noobot/event-protocol";
import {
  AGENT_COMMAND,
  AGENT_COMMAND_RECEIPT_OUTCOME,
  AGENT_CHANNEL_STATE,
  AGENT_TRANSPORT_EVENT,
  AGENT_TRANSPORT_ERROR_CODE,
  createAgentCommandReceipt,
  createExecutionQueryCommand,
  createInteractionResponseCommand,
  createReconnectControl,
  createTurnInterjectionCommand,
  createTurnRunCommand,
  createTurnStopCommand,
} from "@noobot/agent-transport-protocol";

const WEBSOCKET_MESSAGE_EVENT = "message";
function createChannel(sessionId = "session-1") {
  return new ChannelManager(FakeUpstreamWebSocket).ensureChannel(
    createChannelKey({ userId: "user-1", sessionId }),
    {},
  );
}

function runCommand({
  commandType = AGENT_COMMAND.CONTINUE,
  sessionId = "session-1",
  turnScopeId = "turn-new",
} = {}) {
  return createTurnRunCommand({
    commandType,
    identity: rootCommandIdentity(commandType, { sessionId, turnScopeId }),
    input: { message: "continue", attachments: [] },
    preferences: {},
    presentation: {
      userMessageId: `user:${turnScopeId}`,
      presentationMessageId: `assistant:${turnScopeId}`,
    },
    concurrency: { expectedTurnRevision: 0, expectedAggregateVersion: 0 },
    continuation: { dialogProcessId: "dialog-stopped", turnScopeId: "turn-stopped" },
  });
}

function stopCommand({ sessionId = "session-1", turnScopeId = "turn-1" } = {}) {
  return createTurnStopCommand({
    identity: rootCommandIdentity(AGENT_COMMAND.STOP, { sessionId, turnScopeId }),
    concurrency: { expectedTurnRevision: 1 },
    stop: {},
  });
}

function interjectionCommand({ sessionId = "session-1", turnScopeId = "turn-1" } = {}) {
  return createTurnInterjectionCommand({
    commandId: `interject:${turnScopeId}`,
    identity: rootCommandIdentity(AGENT_COMMAND.INTERJECT, {
      sessionId,
      dialogProcessId: "dialog-1",
      turnScopeId,
    }),
    interaction: { message: "apply this constraint" },
  });
}

async function waitForFile(filePath, timeoutMs = 5000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (existsSync(filePath)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for ${filePath}`);
}

function createMockSocket() {
  const handlers = new Map();
  return {
    __agentProxySocketId: "socket-1",
    __agentProxyApiKey: "api-key-1",
    __agentProxyLocale: "zh-CN",
    __agentProxyUserId: "user-1",
    on(eventName, handler) {
      handlers.set(eventName, handler);
    },
    emit(eventName, data) {
      const handler = handlers.get(eventName);
      if (handler) handler(data);
    },
    closeCalls: [],
    close(code, reason) {
      this.closeCalls.push({ code, reason });
    },
  };
}

function createForwardingChannelManager({
  targetChannel = createChannel(),
  hasPermission = true,
  forwardResult = true,
} = {}) {
  const calls = {
    resolve: [],
    permission: [],
    forward: [],
    errors: [],
    events: [],
    lifecycleReceipts: [],
  };
  return {
    WebSocket: { OPEN: 1 },
    calls,
    resolveChannelFromSocketMessage(socket, payload) {
      calls.resolve.push({ socket, payload });
      return targetChannel;
    },
    hasChannelPermission(channel, socket) {
      calls.permission.push({ channel, socket });
      return hasPermission;
    },
    forwardToUpstream(channel, payload) {
      calls.forward.push({ channel, payload });
      return forwardResult;
    },
    sendSocketError(socket, error) {
      calls.errors.push({ socket, ...error });
    },
    sendSocketEvent(socket, envelope) {
      calls.events.push({ socket, envelope });
      return { result: "sent", reason: "" };
    },
    acknowledgeTurnLifecycleDelivery(socket, payload) {
      calls.lifecycleReceipts.push({ socket, payload });
      return { acknowledged: true, reason: "" };
    },
  };
}

test("ws router settles lifecycle receipts at the downstream transport boundary", () => {
  const channelManager = createForwardingChannelManager();
  const socket = createMockSocket();
  const payload = {
    action: "turn.lifecycle.received",
    protocolVersion: 1,
    eventId: "event-1",
    sessionId: "session-1",
    turnScopeId: "turn-1",
  };

  new WsRouter(channelManager).handle(socket);
  socket.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify(payload));

  assert.deepEqual(channelManager.calls.lifecycleReceipts, [{ socket, payload }]);
  assert.equal(channelManager.calls.resolve.length, 0);
  assert.equal(channelManager.calls.forward.length, 0);
});

test("ws router forwards execution queries by authoritative commandType", () => {
  const targetChannel = createChannel();
  const channelManager = createForwardingChannelManager({ targetChannel });
  channelManager.commandRegistry = new CommandRegistry({
    now: () => 0,
    ttlMs: 1000,
    onRemove: () => {},
    maxRemovals: 1,
  });
  const socket = createMockSocket();
  const payload = createExecutionQueryCommand({
    commandType: AGENT_COMMAND.EXECUTION_TREE_GET,
    commandId: "execution-query-1",
    identity: rootCommandIdentity(AGENT_COMMAND.EXECUTION_TREE_GET, { sessionId: "session-1" }),
    query: { executionId: "", rootExecutionId: "workflow-root" },
  });

  new WsRouter(channelManager).handle(socket);
  socket.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify(payload));

  assert.equal(channelManager.calls.errors.length, 0);
  assert.equal(channelManager.calls.forward.length, 1);
  assert.deepEqual(channelManager.calls.forward[0].payload, payload);
  const record = channelManager.commandRegistry.commands.get("execution-query-1");
  assert.equal(record.channelKey, targetChannel.key);
  assert.equal(record.kind, PENDING_COMMAND_KIND.EXECUTION_QUERY);
  assert.equal(record.socket, socket);
});

test("an interaction receipt belongs to the first submitting socket", () => {
  const manager = new ChannelManager(FakeUpstreamWebSocket);
  const identity = { sessionId: "session-1", turnScopeId: "turn-1", dialogProcessId: "dialog-1" };
  const requestId = "request-1";
  const channel = manager.ensureChannel(
    createChannelKey({ userId: "user-1", sessionId: identity.sessionId }),
  );
  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({ ...identity, requestId }),
  );
  const sent = [];
  channel.transport.socket = {
    readyState: FakeUpstreamWebSocket.OPEN,
    send: (raw) => sent.push(JSON.parse(raw)),
  };
  const router = new WsRouter(manager);
  const first = Object.assign(createMockSocket(), createDownstreamSocket());
  const second = Object.assign(createMockSocket(), createDownstreamSocket());
  router.handle(first);
  router.handle(second);
  const command = createInteractionResponseCommand({
    identity,
    interaction: { requestId, response: { value: "first" } },
  });
  first.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify(command));
  second.emit(
    WEBSOCKET_MESSAGE_EVENT,
    JSON.stringify({ ...command, interaction: { requestId, response: { value: "second" } } }),
  );
  assert.deepEqual(sent, [command]);
  assert.equal(
    second.sentEvents.at(-1).data.error.code,
    AGENT_TRANSPORT_ERROR_CODE.COMMAND_ALREADY_PENDING,
  );
  const receipt = createAgentCommandReceipt({
    command,
    outcome: AGENT_COMMAND_RECEIPT_OUTCOME.COMPLETED,
    occurredAt: new Date().toISOString(),
  });
  manager.handleUpstreamMessage(
    channel,
    JSON.stringify({ event: AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT, data: receipt }),
  );
  assert.deepEqual(first.sentEvents.at(-1), {
    event: AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT,
    data: receipt,
  });
  assert.equal(second.sentEvents.at(-1).event, AGENT_TRANSPORT_EVENT.COMMAND_REJECTED);
  assert.equal(channel.pendingInteractionRequests.has(requestId), false);
});

test("ws router admits continue through the shared run channel flow", () => {
  const channelManager = createForwardingChannelManager();
  const started = [];
  channelManager.startOrJoinChannel = (options) => started.push(options);
  const socket = createMockSocket();
  const payload = runCommand();

  new WsRouter(channelManager).handle(socket);
  socket.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify(payload));

  assert.equal(channelManager.calls.errors.length, 0);
  assert.equal(channelManager.calls.resolve.length, 0);
  assert.equal(channelManager.calls.forward.length, 0);
  assert.deepEqual(started, [{ socket, payload }]);
});

test("ws router contains channel-start failures and closes only the failed connection", () => {
  const errors = [];
  const channelManager = {
    startOrJoinChannel() {
      throw Object.assign(new Error("constructor failed"), { code: "ERR_INVALID_URL" });
    },
    sendSocketError(socket, error) {
      errors.push({ socket, ...error });
    },
  };
  const socket = createMockSocket();
  new WsRouter(channelManager).handle(socket);

  assert.doesNotThrow(() =>
    socket.emit(
      WEBSOCKET_MESSAGE_EVENT,
      JSON.stringify(
        runCommand({
          commandType: AGENT_COMMAND.SEND,
          sessionId: "s-1",
          turnScopeId: "turn-1",
        }),
      ),
    ),
  );
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, AGENT_TRANSPORT_ERROR_CODE.ROUTE_FAILED);
  assert.deepEqual(socket.closeCalls, [{ code: 1011, reason: "route_failed" }]);
});

test("ws router contains action-handler failures and does not rethrow through EventEmitter", () => {
  const errors = [];
  const channelManager = {
    resolveChannelFromSocketMessage() {
      throw new TypeError("invalid channel state");
    },
    sendSocketError(socket, error) {
      errors.push({ socket, ...error });
    },
  };
  const socket = createMockSocket();
  new WsRouter(channelManager).handle(socket);

  assert.doesNotThrow(() => socket.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify(stopCommand())));
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, AGENT_TRANSPORT_ERROR_CODE.ROUTE_FAILED);
  assert.deepEqual(socket.closeCalls, [{ code: 1011, reason: "route_failed" }]);
});

test("ws router reports reconnect transaction failure without closing the shared transport", async () => {
  const errors = [];
  const channelManager = {
    handleReconnect() {
      return Promise.reject(new Error("authoritative_snapshot_failed"));
    },
    sendSocketError(socket, error) {
      errors.push({ socket, ...error });
    },
  };
  const socket = createMockSocket();
  new WsRouter(channelManager).handle(socket);

  socket.emit(
    WEBSOCKET_MESSAGE_EVENT,
    JSON.stringify(
      createReconnectControl({
        requestId: "reconnect-1",
        identity: { sessionId: "s-reconnect", parentSessionId: "" },
        knownLifecycleSequenceMap: {},
      }),
    ),
  );
  await Promise.resolve();

  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, AGENT_TRANSPORT_ERROR_CODE.RECONNECT_FAILED);
  assert.deepEqual(errors[0].identity, { sessionId: "s-reconnect" });
  assert.deepEqual(socket.closeCalls, []);
});

test("ws router stop forwards request without synthesizing user_stopped", () => {
  const calls = {
    updateState: [],
    forward: [],
    push: [],
    mark: [],
    broadcast: [],
    errors: [],
  };
  const targetChannel = createChannel();
  const channelManager = {
    resolveChannelFromSocketMessage() {
      return targetChannel;
    },
    hasChannelPermission() {
      return true;
    },
    updateConversationState(channel, state) {
      calls.updateState.push({ channel, state });
    },
    forwardToUpstream(channel, payload) {
      calls.forward.push({ channel, payload });
      return true;
    },
    pushChannelEvent(channel, eventName, data) {
      calls.push.push({ channel, eventName, data });
      return { event: eventName, data };
    },
    markChannelTerminal(channel, status) {
      calls.mark.push({ channel, status });
    },
    broadcastChannelEvent(channel, envelope) {
      calls.broadcast.push({ channel, envelope });
    },
    sendSocketError(socket, error) {
      calls.errors.push({ socket, ...error });
    },
  };
  const socket = createMockSocket();
  const payload = stopCommand();

  new WsRouter(channelManager).handle(socket);
  socket.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify(payload));

  assert.equal(calls.errors.length, 0);
  assert.equal(calls.forward.length, 1);
  assert.equal(calls.updateState.length, 0);
  assert.equal(calls.push.length, 0);
  assert.equal(calls.mark.length, 0);
  assert.equal(calls.broadcast.length, 0);
});

test("ws router forwards user interjections to the active scoped channel", () => {
  const channelManager = createForwardingChannelManager();
  const socket = createMockSocket();
  const payload = interjectionCommand();

  new WsRouter(channelManager).handle(socket);
  socket.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify(payload));

  assert.equal(channelManager.calls.errors.length, 0);
  assert.equal(channelManager.calls.forward.length, 1);
  assert.equal(
    channelManager.calls.forward[0].channel.key,
    createChannelKey({ userId: "user-1", sessionId: "session-1" }),
  );
  assert.deepEqual(channelManager.calls.forward[0].payload, payload);
  assert.equal(channelManager.calls.permission[0].socket, socket);
});

test("ws router stop reports transport failure without creating a Turn error", () => {
  const calls = {
    push: [],
    mark: [],
    broadcast: [],
    errors: [],
  };
  const targetChannel = createChannel();
  const channelManager = {
    resolveChannelFromSocketMessage() {
      return targetChannel;
    },
    hasChannelPermission() {
      return true;
    },
    updateConversationState() {},
    forwardToUpstream() {
      return false;
    },
    pushChannelEvent(channel, eventName, data) {
      calls.push.push({ channel, eventName, data });
      return { event: eventName, data };
    },
    markChannelTerminal(channel, status) {
      calls.mark.push({ channel, status });
    },
    broadcastChannelEvent(channel, envelope) {
      calls.broadcast.push({ channel, envelope });
    },
    sendSocketEvent(socket, envelope) {
      if (envelope.data.error) calls.errors.push({ socket, ...envelope.data.error });
    },
  };
  const socket = createMockSocket();

  new WsRouter(channelManager).handle(socket);
  socket.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify(stopCommand()));

  assert.equal(calls.errors.length, 1);
  assert.equal(calls.errors[0].code, AGENT_TRANSPORT_ERROR_CODE.UPSTREAM_UNAVAILABLE);
  assert.equal(calls.push.length, 0);
  assert.equal(calls.mark.length, 0);
  assert.equal(calls.broadcast.length, 0);
});

test("ws router recreates a missing continue channel after proxy restart", () => {
  const channelManager = createForwardingChannelManager({ targetChannel: null });
  channelManager.calls.start = [];
  channelManager.startOrJoinChannel = (options) => channelManager.calls.start.push(options);
  const socket = createMockSocket();
  const payload = runCommand();

  new WsRouter(channelManager).handle(socket);
  socket.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify(payload));

  assert.equal(channelManager.calls.errors.length, 0);
  assert.equal(channelManager.calls.start.length, 1);
  assert.deepEqual(Object.keys(channelManager.calls.start[0]), ["socket", "payload"]);
  assert.equal(channelManager.calls.start[0].socket, socket);
  assert.equal(channelManager.calls.start[0].payload.identity.sessionId, "session-1");
});

test("ws router does not reuse previous session active channel for another session continue", () => {
  const previousSessionChannel = { key: "user-1::session-old::" };
  const calls = {
    permission: [],
    forward: [],
    errors: [],
  };
  const channelManager = {
    calls,
    resolveChannelFromSocketMessage(socket, payload = {}) {
      const sessionId = String(payload?.identity?.sessionId || "").trim();
      const activeChannelKey = String(socket?.__agentProxyActiveChannelKey || "").trim();
      if (activeChannelKey === previousSessionChannel.key) {
        const activeSessionId = activeChannelKey.split("::")[1] || "";
        if (sessionId && activeSessionId !== sessionId) return null;
        return previousSessionChannel;
      }
      return null;
    },
    hasChannelPermission(channel, socket) {
      calls.permission.push({ channel, socket });
      return true;
    },
    forwardToUpstream(channel, payload) {
      calls.forward.push({ channel, payload });
      return true;
    },
    sendSocketError(socket, error) {
      calls.errors.push({ socket, ...error });
    },
    startOrJoinChannel(options) {
      calls.start.push(options);
    },
  };
  calls.start = [];
  const socket = createMockSocket();
  socket.__agentProxyActiveChannelKey = previousSessionChannel.key;

  new WsRouter(channelManager).handle(socket);
  socket.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify(runCommand({ sessionId: "session-new" })));

  assert.equal(channelManager.calls.permission.length, 0);
  assert.equal(channelManager.calls.forward.length, 0);
  assert.equal(channelManager.calls.errors.length, 0);
  assert.equal(channelManager.calls.start.length, 1);
  assert.equal(channelManager.calls.start[0].payload.identity.sessionId, "session-new");
});

for (const closed of [false, true]) {
  test(`continue replaces the terminal run transport when old socket is ${closed ? "closed" : "open"}`, () => {
    const manager = new ChannelManager(FakeUpstreamWebSocket);
    const socket = Object.assign(createMockSocket(), createDownstreamSocket());
    const first = runCommand({ commandType: AGENT_COMMAND.SEND, turnScopeId: "turn-first" });
    const router = new WsRouter(manager);
    router.handle(socket);
    try {
      socket.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify(first));
      const channel = manager.resolveIdentityChannel(socket, first).channel;
      const old = channel.transport.socket;
      old.emit("open");
      assert.equal(manager.markChannelTerminal(channel, AGENT_CHANNEL_STATE.USER_STOPPED), true);
      if (closed) old.close(1000, "user_stopped");
      const continued = runCommand({ turnScopeId: "turn-resume" });
      socket.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify(continued));
      const next = channel.transport.socket;
      assert.notEqual(next, old);
      next.emit("open");
      assert.deepEqual(
        next.sent.map((raw) => JSON.parse(raw)),
        [continued],
      );
      assert.deepEqual(
        old.sent.map((raw) => JSON.parse(raw)),
        [first],
      );
      assert.equal(channel.retention.terminalStatus, "");
      assert.deepEqual(channel.startPayload, continued);
    } finally {
      for (const channel of manager.channelStore.values())
        manager.closeUpstreamChannel(channel, 1000, "test_cleanup");
    }
  });
}

test("ws router rejects legacy agent actions instead of using a compatibility route", () => {
  const channelManager = createForwardingChannelManager();
  const socket = createMockSocket();
  new WsRouter(channelManager).handle(socket);

  socket.emit(
    WEBSOCKET_MESSAGE_EVENT,
    JSON.stringify({ action: "continue", sessionId: "session-1" }),
  );

  assert.equal(channelManager.calls.forward.length, 0);
  assert.equal(channelManager.calls.errors[0].code, AGENT_TRANSPORT_ERROR_CODE.UNSUPPORTED_ACTION);
  assert.deepEqual(channelManager.calls.errors[0].params, { action: "continue" });
});

for (const action of ["constructor", "__proto__", "hasOwnProperty", "toString"]) {
  test(`ws router rejects undeclared control action ${action}`, () => {
    const channelManager = createForwardingChannelManager();
    const socket = createMockSocket();
    new WsRouter(channelManager).handle(socket);

    socket.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify({ action }));

    assert.equal(channelManager.calls.forward.length, 0);
    assert.equal(channelManager.calls.lifecycleReceipts.length, 0);
    assert.equal(channelManager.calls.errors.length, 1);
    assert.equal(
      channelManager.calls.errors[0].code,
      AGENT_TRANSPORT_ERROR_CODE.UNSUPPORTED_ACTION,
    );
    assert.deepEqual(channelManager.calls.errors[0].params, { action: action.toLowerCase() });
    assert.deepEqual(socket.closeCalls, []);
  });
}

test("ws router rejects an empty frame as invalid JSON", () => {
  const channelManager = createForwardingChannelManager();
  const socket = createMockSocket();
  new WsRouter(channelManager).handle(socket);

  socket.emit(WEBSOCKET_MESSAGE_EVENT, Buffer.alloc(0));

  assert.equal(channelManager.calls.errors.length, 1);
  assert.equal(
    channelManager.calls.errors[0].code,
    AGENT_TRANSPORT_ERROR_CODE.INVALID_JSON_PAYLOAD,
  );
  assert.deepEqual(socket.closeCalls, []);
});

test("ws router reports strict protocol validation errors without a generic route failure", () => {
  const channelManager = createForwardingChannelManager();
  const socket = createMockSocket();
  const command = {
    ...runCommand({ commandType: AGENT_COMMAND.SEND }),
    requestId: "legacy-stream-request-id",
  };
  new WsRouter(channelManager).handle(socket);

  socket.emit(WEBSOCKET_MESSAGE_EVENT, JSON.stringify(command));

  assert.equal(channelManager.calls.forward.length, 0);
  assert.equal(channelManager.calls.events.length, 1);
  const failure = channelManager.calls.events[0];
  assert.equal(failure.socket, socket);
  assert.equal(failure.envelope.event, AGENT_TRANSPORT_EVENT.COMMAND_REJECTED);
  assert.deepEqual(Object.keys(failure.envelope.data).sort(), [
    "commandId",
    "commandType",
    "error",
    "identity",
    "occurredAt",
    "protocolVersion",
  ]);
  assert.equal(failure.envelope.data.commandId, command.commandId);
  assert.equal(failure.envelope.data.commandType, command.commandType);
  assert.equal(failure.envelope.data.identity.sessionId, command.identity.sessionId);
  assert.equal(failure.envelope.data.identity.turnScopeId, command.identity.turnScopeId);
  assert.equal(Object.hasOwn(failure.envelope.data.identity, "parentSessionId"), false);
  assert.deepEqual(failure.envelope.data.error, {
    code: "INVALID_AGENT_COMMAND",
    message: "invalid_agent_command: unknown_top_level_field:requestId",
  });
  assert.deepEqual(socket.closeCalls, [{ code: 1008, reason: "invalid_agent_command" }]);
});

test("ws router writes sanitized system event for invalid JSON payload", async () => {
  const workspaceRoot = await mkdtemp(path.join(tmpdir(), "agent-proxy-ws-system-events-"));
  const previousWorkspaceRoot = process.env.NOOBOT_WORKSPACE_ROOT;
  const previousDefaultWorkspaceRoot = process.env.NOOBOT_WORKSPACE_ROOT;
  process.env.NOOBOT_WORKSPACE_ROOT = workspaceRoot;

  const eventFile = path.join(
    workspaceRoot,
    "system",
    "runtime",
    "events",
    "system",
    "agent-proxy",
    "transport.jsonl",
  );
  const sendSocketErrors = [];
  const channelManager = {
    sendSocketError(socket, error) {
      sendSocketErrors.push({ socket, ...error });
    },
  };
  const socket = createMockSocket();
  const rawData = '{"apikey":"secret-token","authorization":"Bearer hidden"';

  try {
    new WsRouter(channelManager).handle(socket);
    socket.emit(WEBSOCKET_MESSAGE_EVENT, rawData);

    assert.equal(sendSocketErrors.length, 1);
    assert.equal(sendSocketErrors[0].socket, socket);
    assert.equal(sendSocketErrors[0].code, AGENT_TRANSPORT_ERROR_CODE.INVALID_JSON_PAYLOAD);

    await waitForFile(eventFile);
    const raw = await readFile(eventFile, "utf8");
    const records = raw
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const record = records.find((item) => item.event === "agentProxy.ws.invalidJsonPayload");

    assert.ok(record);
    assert.equal(record.scope, "system");
    assert.equal(record.source, "agent-proxy");
    assert.equal(record.category, "transport");
    assert.equal(record.level, "warn");
    assert.equal(record.channel, "agent-proxy-ws");
    assert.equal(record.sessionId, undefined);
    assert.equal(record.workspaceRoot, undefined);
    assert.equal(record.data.rawDataType, "string");
    assert.equal(record.data.rawDataLength, rawData.length);
    assert.equal(JSON.stringify(record).includes("secret-token"), false);
    assert.equal(JSON.stringify(record).includes("authorization"), false);
    assert.equal(JSON.stringify(record).includes("apikey"), false);
  } finally {
    if (previousWorkspaceRoot === undefined) delete process.env.NOOBOT_WORKSPACE_ROOT;
    else process.env.NOOBOT_WORKSPACE_ROOT = previousWorkspaceRoot;
    if (previousDefaultWorkspaceRoot === undefined) delete process.env.NOOBOT_WORKSPACE_ROOT;
    else process.env.NOOBOT_WORKSPACE_ROOT = previousDefaultWorkspaceRoot;
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});
