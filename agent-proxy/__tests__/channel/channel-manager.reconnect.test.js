/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";

import { ChannelManager } from "../../src/channel/channel-manager.js";
import { PENDING_COMMAND_KIND } from "../../src/channel/command-registry.js";
import { CHANNEL_ACTIVITY_PHASE } from "../../src/shared/constants.js";
import { createChannelKey } from "../../src/shared/utils.js";
import {
  canonicalInteractionRequest,
  canonicalMessageEvent,
  FakeUpstreamWebSocket,
  observeReconnectCommands,
  createMockSocket,
  deliverPendingCommand,
  getEvent,
  reconnectControl,
} from "./channel-manager.state-consistency.test-helpers.js";
import { INTERACTION_EVENT_TYPE } from "@noobot/event-protocol";
import { MESSAGE_EVENT_WIRE_EVENT } from "@noobot/event-protocol/message-event";

function getReconnectDataEvent(socket) {
  return socket.sentEvents.find((eventItem) => eventItem?.event === "reconnect_data");
}

function getReconnectCompleteEvent(socket) {
  return socket.sentEvents.find((eventItem) => eventItem?.event === "reconnect_complete");
}

test("reconnect echoes requestId on data and completion envelopes", async () => {
  const manager = new ChannelManager(observeReconnectCommands([]));
  const socket = createMockSocket();

  await manager.handleReconnect(
    socket,
    reconnectControl({
      sessionId: "session-missing",
      requestId: "reconnect-request-1",
    }),
  );

  assert.equal(getReconnectDataEvent(socket)?.data?.requestId, "reconnect-request-1");
  assert.equal(getReconnectCompleteEvent(socket)?.data?.requestId, "reconnect-request-1");
});

test("reconnect provisions a child session channel with the start_or_join key", async () => {
  const manager = new ChannelManager(observeReconnectCommands([]));
  const socket = createMockSocket({ userId: "user-1" });

  await manager.handleReconnect(
    socket,
    reconnectControl({
      sessionId: "child-1",
      parentSessionId: "parent-1",
    }),
  );

  const expectedKey = createChannelKey({
    userId: "user-1",
    sessionId: "child-1",
    parentSessionId: "parent-1",
  });
  assert.deepEqual(Array.from(manager.channelStore.keys()), [expectedKey]);
  const { identity } = manager.channelStore.get(expectedKey);
  assert.equal(identity.parentSessionId, "parent-1");
});

test("reconnect rejects a failed connection and permits a clean retry", async () => {
  const manager = new ChannelManager(FakeUpstreamWebSocket);
  const socket = createMockSocket();
  const control = reconnectControl({ sessionId: "session-unavailable" });
  const failed = manager.handleReconnect(socket, control);
  FakeUpstreamWebSocket.instances.at(-1).close(1011, "upstream unavailable");
  await assert.rejects(failed, /reconnect_upstream_connect_failed/);
  assert.equal(socket.__agentProxyReconnectTransaction, null);
  assert.equal(socket.__agentProxyChannelKeys.size, 0);
  assert.equal(manager.channelCount, 0);
  assert.equal(getReconnectCompleteEvent(socket), undefined);
  const retry = manager.handleReconnect(socket, control);
  FakeUpstreamWebSocket.instances.at(-1).emit("open");
  await retry;
  assert.ok(getReconnectCompleteEvent(socket));
});

test("a stalled upstream reaches its deadline without publishing reconnect completion", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const manager = new ChannelManager(FakeUpstreamWebSocket);
  const socket = createMockSocket();
  const pending = manager.handleReconnect(socket, reconnectControl({ sessionId: "stalled" }));
  t.mock.timers.tick(TIME_THRESHOLDS.agentProxy.reconnectSnapshotTimeoutMs);
  await assert.rejects(pending, /reconnect_upstream_connect_failed/);
  assert.equal(manager.channelCount, 0);
  assert.equal(getReconnectCompleteEvent(socket), undefined);
});

test("superseding a reconnect during connection setup waits for the same upstream and completes once", async () => {
  const manager = new ChannelManager(FakeUpstreamWebSocket);
  const socket = createMockSocket();
  const start = (requestId) =>
    manager.handleReconnect(socket, reconnectControl({ sessionId: "shared", requestId }));
  const first = start("first");
  const upstream = FakeUpstreamWebSocket.instances.at(-1);
  const second = start("second");
  assert.equal(getReconnectDataEvent(socket), undefined);
  assert.equal(FakeUpstreamWebSocket.instances.at(-1), upstream);
  upstream.emit("open");
  await Promise.all([first, second]);
  assert.deepEqual(
    socket.sentEvents
      .filter(({ event }) => event === "reconnect_complete")
      .map(({ data }) => data.requestId),
    ["second"],
  );
});

test("a disconnected requester cannot be resubscribed by a late upstream open", async () => {
  const manager = new ChannelManager(FakeUpstreamWebSocket);
  const socket = createMockSocket();
  const pending = manager.handleReconnect(socket, reconnectControl({ sessionId: "detached" }));
  manager.releaseSocket(socket);
  FakeUpstreamWebSocket.instances.at(-1).emit("open");
  await pending;
  assert.equal(socket.__agentProxyChannelKeys.size, 0);
  assert.equal(getReconnectCompleteEvent(socket), undefined);
  assert.equal(manager.channelCount, 0);
});

test("reusing a subscribed socket includes the requested channel and other active channels of its owner", async () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const socket = createMockSocket();
  const ensure = (sessionId, userId = "user-1") =>
    manager.ensureChannel(createChannelKey({ userId, sessionId }));
  manager.attachSubscriber(ensure("previous"), socket);
  ensure("current");
  ensure("running").activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;
  ensure("foreign", "user-2").activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;
  ensure("idle");
  await manager.handleReconnect(socket, reconnectControl({ sessionId: "current" }));
  const sessions = getReconnectDataEvent(socket).data.sessions;
  assert.deepEqual(sessions.map((entry) => entry.sessionId).sort(), [
    "current",
    "previous",
    "running",
  ]);
});

test("channel cleanup settles a reconnect waiting for its snapshot", async () => {
  const forwarded = [];
  const manager = new ChannelManager(observeReconnectCommands(forwarded));
  const sessionId = "removed-during-snapshot";
  const client = createMockSocket();
  const channel = manager.ensureChannel(createChannelKey({ userId: "user-1", sessionId }));
  const reconnect = manager.handleReconnect(
    client,
    reconnectControl({ sessionId, knownLifecycleSequenceMap: { [sessionId]: 1 } }),
  );
  await Promise.resolve();
  assert.equal(forwarded.length, 1);
  manager.deleteChannel(channel.key);
  manager.cleanupExpiredChannels();
  await assert.rejects(
    reconnect,
    /authoritative_snapshot_failed:removed-during-snapshot:channel_missing/,
  );
  assert.equal(client.__agentProxyReconnectTransaction, null);
  assert.equal(getEvent(client, "reconnect_complete"), null);
});

test("a late deletion reply cannot remove a replacement channel with the same key", async () => {
  const forwarded = [];
  const manager = new ChannelManager(observeReconnectCommands(forwarded));
  const sessionId = "replaced-during-snapshot";
  const client = createMockSocket();
  const channel = manager.ensureChannel(createChannelKey({ userId: "user-1", sessionId }));
  const reconnect = manager.handleReconnect(
    client,
    reconnectControl({ sessionId, knownLifecycleSequenceMap: { [sessionId]: 1 } }),
  );
  await Promise.resolve();
  manager.deleteChannel(channel.key);
  const replacement = manager.ensureChannel(channel.key);
  deliverPendingCommand(
    manager,
    channel,
    forwarded[0].commandId,
    PENDING_COMMAND_KIND.TURN_SNAPSHOT,
    {
      ok: false,
      reason: "session_not_found",
    },
  );
  await assert.rejects(reconnect, /reconnect_channel_changed/);
  assert.equal(manager.channelStore.get(channel.key), replacement);
  assert.equal(getEvent(client, "reconnect_complete"), null);
});

test("reconnect should not replay resolved interaction_request", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, { userId: "user-1", sessionId: "session-1" });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;

  manager.pushChannelEvent(channel, MESSAGE_EVENT_WIRE_EVENT, canonicalMessageEvent());
  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      requestId: "req-resolved",
      sessionId: "session-1",
      dialogProcessId: "dp-1",
      turnScopeId: "turn-1",
      content: "confirm",
      sequence: 2,
    }),
  );

  channel.pendingInteractionRequests.delete("req-resolved");

  const socket = createMockSocket();
  socket.__agentProxyChannelKeys.add(channelKey);

  manager.handleReconnect(
    socket,
    reconnectControl({
      sessionId: "session-1",
    }),
  );

  const reconnectDataEvent = getReconnectDataEvent(socket);
  assert.ok(reconnectDataEvent, "should send reconnect_data event");
  const pendingInteractions = reconnectDataEvent.data.sessions.flatMap(
    (session) => session.replayBatch.pendingInteractions,
  );
  assert.equal(
    pendingInteractions.some(
      (envelope) =>
        String(envelope?.event || "") === "interaction_request" &&
        String(envelope?.data?.requestId || "") === "req-resolved",
    ),
    false,
  );
});

test("reconnect should replay unresolved interaction_request with pending marker", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, { userId: "user-1", sessionId: "session-1" });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;

  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      requestId: "req-pending",
      sessionId: "session-1",
      dialogProcessId: "dp-1",
      turnScopeId: "turn-1",
      content: "confirm",
      sequence: 2,
    }),
  );

  const socket = createMockSocket();
  socket.__agentProxyChannelKeys.add(channelKey);

  manager.handleReconnect(
    socket,
    reconnectControl({
      sessionId: "session-1",
    }),
  );

  const reconnectDataEvent = getReconnectDataEvent(socket);
  assert.ok(reconnectDataEvent, "should send reconnect_data event");
  const sessionEntry = reconnectDataEvent.data.sessions.find(
    (entry) => entry.sessionId === "session-1",
  );
  const pendingInteractionEnvelope = sessionEntry?.replayBatch?.pendingInteractions?.find(
    (envelope) => envelope?.payload?.requestId === "req-pending",
  );
  assert.ok(
    pendingInteractionEnvelope,
    "should expose unresolved interaction in replayBatch.pendingInteractions",
  );
  assert.equal(
    JSON.stringify(reconnectDataEvent.data).includes("__agentProxyPendingInteraction"),
    false,
  );
});

test("reconnect excludes the data-plane journal even when it reached retention capacity", () => {
  const records = [];
  const manager = new ChannelManager(
    { OPEN: 1 },
    {
      sessionLogClient: { log: (_apiKey, event) => records.push(event) },
    },
  );
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, { userId: "user-1", sessionId: "session-1" });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;

  for (let seq = 1; seq <= 2000; seq += 1) {
    manager.pushChannelEvent(
      channel,
      MESSAGE_EVENT_WIRE_EVENT,
      canonicalMessageEvent({
        sequence: seq,
        presentationMessageId: "message-retention",
        text: "x".repeat(1024),
      }),
    );
  }

  const socket = createMockSocket();
  socket.__agentProxyChannelKeys.add(channelKey);

  manager.handleReconnect(socket, reconnectControl({ sessionId: "session-1" }));

  const reconnectDataEvent = getReconnectDataEvent(socket);
  assert.ok(reconnectDataEvent, "should send reconnect_data event");
  const sessionEntry = reconnectDataEvent.data.sessions[0];
  assert.equal("dialogProcesses" in sessionEntry, false);
  assert.deepEqual(sessionEntry.replayBatch.events, []);
  assert.equal(JSON.stringify(reconnectDataEvent).includes("message-retention"), false);
  assert.ok(
    getReconnectCompleteEvent(socket),
    "reconnect must complete without draining the data journal",
  );
  const prepared = records.find(
    (event) => event.event === "agentProxy.reconnect.authorityBatch.prepared",
  );
  assert.equal(prepared?.data?.excludedDataPlaneEventCount, 2000);
  assert.equal(prepared?.data?.lifecycleTailCount, 0);
});
