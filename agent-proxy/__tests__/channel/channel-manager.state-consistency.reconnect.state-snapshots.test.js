/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { ChannelManager } from "../../src/channel/channel-manager.js";
import { CHANNEL_ACTIVITY_PHASE } from "../../src/shared/constants.js";
import { AGENT_CHANNEL_STATE } from "@noobot/agent-transport-protocol";
import { createChannelKey } from "../../src/shared/utils.js";
import {
  createMockSocket,
  canonicalInteractionRequest,
  canonicalMessageEvent,
  getEvent,
  observeReconnectCommands,
  sortReconnectSessions,
  reconnectControl,
} from "./channel-manager.state-consistency.test-helpers.js";
import { INTERACTION_EVENT_TYPE } from "@noobot/event-protocol";
import { MESSAGE_EVENT_WIRE_EVENT } from "@noobot/event-protocol/message-event";

test("reconnect state should be consistent for all same-user clients across channel statuses", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const statusMatrix = [
    { status: "idle", apply: () => {} },
    {
      status: "running",
      apply: (channel) => (channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING),
    },
    {
      status: "completed",
      apply: (channel) => manager.markChannelTerminal(channel, AGENT_CHANNEL_STATE.COMPLETED),
    },
    {
      status: "user_stopped",
      apply: (channel) => manager.markChannelTerminal(channel, AGENT_CHANNEL_STATE.USER_STOPPED),
    },
    {
      status: "error",
      apply: (channel) => manager.markChannelTerminal(channel, AGENT_CHANNEL_STATE.ERROR),
    },
  ];

  for (const item of statusMatrix) {
    const sessionId = `session-${item.status}`;

    const channelKey = createChannelKey({ userId: "user-1", sessionId });
    const channel = manager.ensureChannel(channelKey, { userId: "user-1", sessionId });
    manager.pushChannelEvent(
      channel,
      MESSAGE_EVENT_WIRE_EVENT,
      canonicalMessageEvent({
        sessionId,
        turnScopeId: `turn-${item.status}`,
        text: item.status,
      }),
    );
    item.apply(channel);
  }

  const clientA = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });
  const clientB = createMockSocket({ apiKey: "api-key-2", userId: "user-1" });

  manager.handleReconnect(clientA, reconnectControl({ sessionId: "" }));
  manager.handleReconnect(clientB, reconnectControl({ sessionId: "" }));

  const reconnectDataA = getEvent(clientA, "reconnect_data");
  const reconnectDataB = getEvent(clientB, "reconnect_data");
  assert.ok(reconnectDataA, "clientA should receive reconnect_data");
  assert.ok(reconnectDataB, "clientB should receive reconnect_data");

  const normalizedSessionsA = sortReconnectSessions(reconnectDataA.data);
  const normalizedSessionsB = sortReconnectSessions(reconnectDataB.data);
  assert.deepEqual(
    normalizedSessionsA.map((entry) => ({
      sessionId: entry.sessionId,
      replayBatch: entry.replayBatch,
    })),
    normalizedSessionsB.map((entry) => ({
      sessionId: entry.sessionId,
      replayBatch: entry.replayBatch,
    })),
    "all same-user clients should see identical replay protocol state",
  );

  for (const item of statusMatrix) {
    const sessionEntry = normalizedSessionsA.find(
      (entry) => entry.sessionId === `session-${item.status}`,
    );
    assert.ok(sessionEntry, `missing session for status=${item.status}`);
    assert.equal("hasRunningTask" in sessionEntry, false);
    assert.equal("currentRun" in sessionEntry, false);
    assert.equal("dialogProcesses" in sessionEntry, false);
    const rawSessionEntry = (reconnectDataA.data?.sessions || []).find(
      (entry) => String(entry?.sessionId || "") === `session-${item.status}`,
    );
    assert.equal("conversationStates" in rawSessionEntry, false);
  }
});

test("a same-named session of another owner cannot block or supply reconnect", async () => {
  const manager = new ChannelManager(observeReconnectCommands([]));
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, { userId: "user-1", sessionId: "session-1" });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;
  manager.pushChannelEvent(
    channel,
    MESSAGE_EVENT_WIRE_EVENT,
    canonicalMessageEvent({ text: "hello" }),
  );

  const otherUserClient = createMockSocket({ apiKey: "api-key-2", userId: "user-2" });
  await manager.handleReconnect(
    otherUserClient,
    reconnectControl({
      sessionId: "session-1",
    }),
  );

  const reconnectData = getEvent(otherUserClient, "reconnect_data");
  assert.ok(reconnectData);
  assert.deepEqual(
    reconnectData.data.sessions.map(({ sessionId }) => sessionId),
    ["session-1"],
  );
  const ownKey = createChannelKey({ userId: "user-2", sessionId: "session-1" });
  assert.deepEqual([...otherUserClient.__agentProxyChannelKeys], [ownKey]);
  assert.equal(channel.subscribers.size, 0);
  assert.equal(manager.channelStore.get(ownKey).subscribers.has(otherUserClient), true);
});

test("reconnect should include pending interactions without a conversationStates snapshot", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, { userId: "user-1", sessionId: "session-1" });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;
  manager.pushChannelEvent(channel, MESSAGE_EVENT_WIRE_EVENT, canonicalMessageEvent());
  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      sessionId: "session-1",
      dialogProcessId: "dp-1",
      turnScopeId: "turn-1",
      requestId: "req-1",
      content: "confirm",
      sequence: 2,
    }),
  );

  const client = createMockSocket({ apiKey: "api-key-2", userId: "user-1" });
  manager.handleReconnect(
    client,
    reconnectControl({
      sessionId: "session-1",
    }),
  );
  const reconnectData = getEvent(client, "reconnect_data");
  assert.ok(reconnectData);
  const sessionEntry = (reconnectData?.data?.sessions || []).find(
    (item) => String(item?.sessionId || "") === "session-1",
  );
  const pendingInteraction = sessionEntry?.replayBatch?.pendingInteractions?.find(
    (item) => item?.payload?.requestId === "req-1",
  );
  assert.equal(pendingInteraction?.payload?.dialogProcessId, "dp-1");
  assert.equal("conversationStates" in sessionEntry, false);
  assert.equal("currentRun" in sessionEntry, false);
});

test("reconnect preserves cached authoritative states without synthesizing currentRun", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-current-run" });
  const channel = manager.ensureChannel(channelKey, {
    userId: "user-1",
    sessionId: "session-current-run",
    turnScopeId: "turn-current",
  });
  manager.updateConversationState(channel, {
    sessionId: "session-current-run",
    dialogProcessId: "dp-old",
    turnScopeId: "turn-old",
    scope: "turn",
    state: "user_stopped",
    sourceEvent: "turn.stop.completed",
    seq: 12,
  });
  manager.updateConversationState(channel, {
    sessionId: "session-current-run",
    dialogProcessId: "dp-current",
    turnScopeId: "turn-current",
    scope: "turn",
    state: "completed",
    sourceEvent: "turn.completed",
    seq: 20,
  });
  assert.equal(manager.markChannelTerminal(channel, AGENT_CHANNEL_STATE.COMPLETED), true);

  const client = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });
  manager.handleReconnect(
    client,
    reconnectControl({
      sessionId: "session-current-run",
    }),
  );

  const reconnectData = getEvent(client, "reconnect_data");
  const sessionEntry = (reconnectData?.data?.sessions || []).find(
    (item) => String(item?.sessionId || "") === "session-current-run",
  );
  assert.equal("hasRunningTask" in sessionEntry, false);
  assert.equal("currentRun" in sessionEntry, false);
  assert.equal("conversationStates" in sessionEntry, false);
});

test("reconnect does not expose the removed data-plane cache-expiry branch", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, { userId: "user-1", sessionId: "session-1" });
  manager.pushChannelEvent(channel, MESSAGE_EVENT_WIRE_EVENT, canonicalMessageEvent());

  const client = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });
  manager.handleReconnect(
    client,
    reconnectControl({
      sessionId: "session-1",
    }),
  );
  const reconnectData = getEvent(client, "reconnect_data");
  assert.ok(reconnectData);
  const sessionEntry = (reconnectData?.data?.sessions || []).find(
    (item) => String(item?.sessionId || "") === "session-1",
  );
  assert.equal("conversationStates" in sessionEntry, false);
  assert.equal("cacheExpired" in sessionEntry.replayBatch, false);
  assert.equal("cacheExpired" in reconnectData.data, false);
});
