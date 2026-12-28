/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { ChannelManager } from "../../src/channel/channel-manager.js";
import { createChannelKey } from "../../src/shared/utils.js";
import {
  AGENT_CHANNEL_STATE,
  AGENT_COMMAND,
  AGENT_COMMAND_RECEIPT_OUTCOME,
} from "@noobot/agent-transport-protocol";
import { deriveInteractionCommandId } from "@noobot/session-protocol/turn-command-id";
import { CONVERSATION_SOURCE_EVENT } from "../../src/shared/constants.js";
import {
  canonicalMessageEvent,
  canonicalInteractionRequest,
  createMockSocket,
} from "./channel-manager.state-consistency.test-helpers.js";
import { MESSAGE_EVENT_WIRE_EVENT } from "@noobot/event-protocol/message-event";
import { authoritativeLifecycle } from "./channel-manager.state-consistency.reconnect.fixtures.js";
import { TURN_EVENT, createTurnLifecycleReceipt } from "@noobot/session-protocol";
import { INTERACTION_EVENT_TYPE } from "@noobot/event-protocol";

test("detached interaction responses retain the request scope for every state transition", () => {
  const records = [];
  const manager = new ChannelManager(
    { OPEN: 1 },
    { sessionLogClient: { log: (_key, event) => records.push(event) } },
  );
  const channel = manager.ensureChannel(
    createChannelKey({ userId: "user-1", sessionId: "parent-session" }),
  );
  const persistenceScope = {
    scopeId: "agent:child",
    parentSessionId: "parent-session",
    relativeDir: "runtime/agent/session/child-session",
    allowedRoot: "runtime/agent/session",
  };
  records.length = 0;
  for (const requestId of ["child-request-1", "child-request-2"]) {
    manager.pushChannelEvent(
      channel,
      INTERACTION_EVENT_TYPE.REQUEST,
      canonicalInteractionRequest({
        requestId,
        sessionId: "child-session",
        parentSessionId: "parent-session",
        turnScopeId: "child-turn",
        dialogProcessId: "child-dialog",
      }),
      persistenceScope,
    );
  }
  const receipt = (requestId) => ({
    identity: {
      sessionId: "child-session",
      turnScopeId: "child-turn",
      dialogProcessId: "child-dialog",
    },
    commandId: deriveInteractionCommandId(requestId),
    commandType: AGENT_COMMAND.INTERACTION_RESPONSE,
    outcome: AGENT_COMMAND_RECEIPT_OUTCOME.COMPLETED,
  });
  manager.applyInteractionResponseReceipt(channel, receipt("child-request-1"));
  assert.equal(
    channel.conversationStateByScope.get(JSON.stringify(["child-session", "child-turn"])).state,
    AGENT_CHANNEL_STATE.INTERACTION_PENDING,
  );
  manager.applyInteractionResponseReceipt(channel, receipt("child-request-2"));
  assert.equal(
    channel.conversationStateByScope.get(JSON.stringify(["child-session", "child-turn"])).state,
    AGENT_CHANNEL_STATE.SENDING,
  );
  assert.equal(channel.pendingInteractionRequests.size, 0);
  const states = records.filter((record) => record.event === "agentProxy.conversation.state");
  assert.equal(states.length, 4);
  for (const record of states) {
    assert.equal(record.sessionId, "child-session");
    assert.deepEqual(record.persistenceScope, persistenceScope);
  }
});

test("child lifecycle states preserve authoritative parent identity in state and log", () => {
  const records = [];
  const manager = new ChannelManager(
    { OPEN: 1 },
    {
      sessionLogClient: { log: (_key, event) => records.push(event) },
    },
  );
  const channel = manager.ensureChannel(
    createChannelKey({ userId: "user-1", sessionId: "parent-session" }),
  );
  records.length = 0;
  manager.pushChannelEvent(
    channel,
    "turn_lifecycle",
    authoritativeLifecycle({
      eventId: "child-processing-event",
      sessionId: "child-session",
      parentSessionId: "parent-session",
      turnScopeId: "child-turn",
      dialogProcessId: "child-dialog",
      eventType: TURN_EVENT.PROCESSING_STARTED,
      state: "processing",
      revision: 2,
      sequence: 2,
    }),
  );
  const record = records.find((event) => event.event === "agentProxy.conversation.state");
  assert.equal(record.sessionId, "child-session");
  assert.equal(record.parentSessionId, "parent-session");
  assert.equal(
    channel.conversationStateByScope.get(JSON.stringify(["child-session", "child-turn"]))
      .parentSessionId,
    "parent-session",
  );
});

test("detached lifecycle scope survives upstream delivery, receipt and replay logging", () => {
  const records = [];
  const manager = new ChannelManager(
    { OPEN: 1 },
    { sessionLogClient: { log: (_key, event) => records.push(event) } },
  );
  const channel = manager.ensureChannel(
    createChannelKey({ userId: "user-1", sessionId: "parent-session" }),
  );
  const socket = createMockSocket();
  manager.attachSubscriber(channel, socket);
  const persistenceScope = {
    scopeId: "agent:child",
    parentSessionId: "parent-session",
    relativeDir: "runtime/agent/session/child-session",
    allowedRoot: "runtime/agent/session",
  };
  const data = authoritativeLifecycle({
    eventId: "detached-completed",
    sessionId: "child-session",
    parentSessionId: "parent-session",
    turnScopeId: "child-turn",
    dialogProcessId: "child-dialog",
    eventType: TURN_EVENT.COMPLETED,
    state: "completed",
    revision: 3,
    sequence: 3,
  });
  records.length = 0;
  manager.handleUpstreamMessage(
    channel,
    JSON.stringify({ event: "turn_lifecycle", data, persistenceScope }),
  );
  const receipt = createTurnLifecycleReceipt({
    eventId: data.identity.eventId,
    sessionId: data.identity.sessionId,
    turnScopeId: data.identity.turnScopeId,
  });
  assert.equal(manager.acknowledgeTurnLifecycleDelivery(socket, receipt).acknowledged, true);
  const replay = createMockSocket();
  manager.replayChannelEvents(channel, replay, 0);
  assert.equal(manager.acknowledgeTurnLifecycleDelivery(replay, receipt).acknowledged, true);
  const sessionRecords = records.filter((record) => record.scope === "session");
  assert.equal(sessionRecords.filter((record) => record.event.endsWith(".receipt")).length, 2);
  for (const record of sessionRecords) assert.deepEqual(record.persistenceScope, persistenceScope);
  assert.equal(
    channel.eventJournal.events[0].data,
    channel.lifecycleWindowsBySessionId.get("child-session")[0],
  );
  assert.equal(socket.sentEvents.at(-1).persistenceScope, undefined);
});

test("ChannelManager omits successful data-plane logs but retains state logs", () => {
  const records = [];
  const sessionLogClient = {
    log(apiKey, event) {
      records.push({ apiKey, event });
      return true;
    },
  };
  const manager = new ChannelManager({ OPEN: 1 }, { sessionLogClient });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, {
    sessionId: "session-1",
    dialogProcessId: "dialog-start",
    turnScopeId: "turn-start",
  });
  channel.apiKey = "api-key-1";

  records.length = 0;
  manager.pushChannelEvent(
    channel,
    MESSAGE_EVENT_WIRE_EVENT,
    canonicalMessageEvent({
      text: "full message should not be mirrored into summary",
    }),
  );
  manager.updateConversationState(channel, {
    scope: "turn",
    sessionId: "session-1",
    dialogProcessId: "dialog-1",
    turnScopeId: "turn-1",
    state: AGENT_CHANNEL_STATE.SENDING,
    sourceEvent: CONVERSATION_SOURCE_EVENT.INIT,
    seq: 1,
    requestId: "request-1",
    broadcast: false,
  });

  assert.equal(records.length, 1);
  assert.equal(records[0].apiKey, "api-key-1");
  assert.equal(records[0].event.category, "state");
  assert.equal(records[0].event.event, "agentProxy.conversation.state");
  assert.equal(records[0].event.sessionId, "session-1");
  assert.equal(records[0].event.dialogProcessId, "dialog-1");
  assert.equal(records[0].event.turnScopeId, "turn-1");
  assert.deepEqual(records[0].event.data, {
    channelKey,
    scope: "turn",
    state: AGENT_CHANNEL_STATE.SENDING,
    sourceEvent: CONVERSATION_SOURCE_EVENT.INIT,
    seq: 1,
    requestId: "request-1",
  });
});

test("ChannelManager counts nested authoritative message events without session logging", () => {
  const records = [];
  const manager = new ChannelManager(
    { OPEN: 1 },
    {
      sessionLogClient: { log: (apiKey, event) => records.push({ apiKey, event }) },
    },
  );
  const channel = manager.ensureChannel(
    createChannelKey({ userId: "user-1", sessionId: "session-1" }),
    { sessionId: "session-1" },
  );
  channel.apiKey = "api-key-1";
  records.length = 0;

  manager.pushChannelEvent(
    channel,
    MESSAGE_EVENT_WIRE_EVENT,
    canonicalMessageEvent({
      presentationMessageId: "message-1",
      text: "authoritative result",
    }),
  );

  assert.equal(records.length, 0);
  assert.equal(manager.drainSuccessfulDataPlaneMetrics()?.channelEvents, 1);
});

test("ChannelManager conversation state requires an explicit sessionId", () => {
  const records = [];
  const manager = new ChannelManager(
    { OPEN: 1 },
    {
      sessionLogClient: { log: (apiKey, event) => records.push({ apiKey, event }) },
    },
  );
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-from-key" });
  const channel = manager.ensureChannel(channelKey);
  assert.deepEqual(channel.identity, {
    userId: "user-1",
    sessionId: "session-from-key",
    parentSessionId: "",
  });
  assert.ok(Object.isFrozen(channel.identity));
  channel.apiKey = "upstream-key";

  records.length = 0;
  assert.throws(
    () =>
      manager.updateConversationState(channel, {
        scope: "session",
        state: AGENT_CHANNEL_STATE.SENDING,
        sourceEvent: CONVERSATION_SOURCE_EVENT.CHANNEL_STATUS,
        seq: 2,
        broadcast: false,
      }),
    /missing_channel_state_session_id/,
  );
  assert.equal(records.length, 0);

  manager.updateConversationState(channel, {
    scope: "session",
    sessionId: "session-from-key",
    state: AGENT_CHANNEL_STATE.SENDING,
    sourceEvent: CONVERSATION_SOURCE_EVENT.CHANNEL_STATUS,
    seq: 2,
    broadcast: false,
  });

  assert.equal(records.length, 1);
  assert.equal(records[0].apiKey, "upstream-key");
  assert.equal(records[0].event.sessionId, "session-from-key");
  assert.equal(records[0].event.category, "state");
});

test("ChannelManager rejects channel keys outside the canonical encoding", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  assert.throws(() => manager.ensureChannel("user-1::session-1"), TypeError);
  assert.equal(manager.channelStore.size, 0);
});

test("channel keys require userId and sessionId on both encode and decode", () => {
  assert.throws(() => createChannelKey({ userId: "user-1" }), /requires sessionId/);
  assert.throws(() => createChannelKey({ sessionId: "session-1" }), /requires userId/);
  const manager = new ChannelManager({ OPEN: 1 });
  assert.throws(() => manager.ensureChannel("user-1::::parent"), /requires sessionId/);
  assert.throws(() => manager.ensureChannel("::session-1::"), /requires userId/);
  assert.equal(manager.channelStore.size, 0);
});

test("ChannelManager does not infer a parent session from the channel key", () => {
  const records = [];
  const manager = new ChannelManager(
    { OPEN: 1 },
    {
      sessionLogClient: { log: (apiKey, event) => records.push({ apiKey, event }) },
    },
  );
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "root-session" });
  const channel = manager.ensureChannel(channelKey, { sessionId: "root-session" });

  records.length = 0;
  manager.logSessionEvent(channel, {
    category: "transport",
    event: "agentProxy.child.transport",
    sessionId: "workflow-child-session",
  });

  assert.equal(records.length, 1);
  assert.equal(records[0].event.sessionId, "workflow-child-session");
  assert.equal(records[0].event.parentSessionId, undefined);

  records.length = 0;
  manager.logSessionEvent(channel, {
    category: "transport",
    event: "agentProxy.child.transport",
    sessionId: "workflow-child-session",
    parentSessionId: "root-session",
  });
  assert.equal(records[0].event.parentSessionId, "root-session");
});

test("ChannelManager ignores placeholder parent session ids", () => {
  const records = [];
  const manager = new ChannelManager(
    { OPEN: 1 },
    {
      sessionLogClient: { log: (apiKey, event) => records.push({ apiKey, event }) },
    },
  );
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "root-session" });
  const channel = manager.ensureChannel(channelKey, {
    sessionId: "root-session",
    parentSessionId: "undefined",
  });

  records.length = 0;
  manager.logSessionEvent(channel, {
    category: "transport",
    event: "agentProxy.root.transport",
    sessionId: "root-session",
    parentSessionId: "UNDEFINED",
    data: { parentSessionId: "null" },
  });

  assert.equal(records.length, 1);
  assert.equal(records[0].event.sessionId, "root-session");
  assert.equal(records[0].event.parentSessionId, undefined);
  assert.equal(records[0].event.data.parentSessionId, "null");
});

test("ChannelManager session logs require sessionId; channel observations do not require registration", () => {
  const records = [];
  const manager = new ChannelManager(
    { OPEN: 1 },
    {
      sessionLogClient: { log: (apiKey, event) => records.push({ apiKey, event }) },
    },
  );
  const channel = manager.ensureChannel(
    createChannelKey({ userId: "user-1", sessionId: "session-1" }),
    { sessionId: "session-1", turnScopeId: "stale-start-turn" },
  );

  records.length = 0;
  assert.throws(
    () => manager.logSessionEvent(channel, { category: "transport", event: "agentProxy.x" }),
    /logSessionEvent requires sessionId/,
  );
  assert.equal(records.length, 0);

  manager.logChannelEvent(channel, {
    category: "transport",
    event: "agentProxy.transport.observed",
  });

  assert.equal(records.length, 1);
  assert.equal(records[0].event.scope, "system");
  assert.equal(records[0].event.sessionId, undefined);
  assert.equal(records[0].event.turnScopeId, undefined);
  assert.equal(records[0].event.dialogProcessId, undefined);
  assert.deepEqual(records[0].event.data.targetIdentity, {
    sessionId: "session-1",
    parentSessionId: "",
    dialogProcessId: "",
    turnScopeId: "",
  });
});

test("ChannelManager channel logs reject caller-supplied session identity", () => {
  const manager = new ChannelManager({ OPEN: 1 }, { sessionLogClient: { log: () => true } });
  const channel = manager.ensureChannel(
    createChannelKey({ userId: "user-1", sessionId: "session-1" }),
  );
  for (const key of ["sessionId", "parentSessionId", "dialogProcessId", "turnScopeId"]) {
    assert.throws(
      () => manager.logChannelEvent(channel, { event: "agentProxy.x", [key]: "other" }),
      new RegExp(`logChannelEvent does not accept ${key}`),
    );
  }
});

test("ChannelManager reports an unlocatable invalid upstream frame on the channel log", () => {
  const records = [];
  const manager = new ChannelManager(
    { OPEN: 1 },
    {
      sessionLogClient: { log: (apiKey, event) => records.push({ apiKey, event }) },
    },
  );
  const channel = manager.ensureChannel(
    createChannelKey({ userId: "user-1", sessionId: "session-1" }),
  );
  records.length = 0;

  const rawData = JSON.stringify({
    event: MESSAGE_EVENT_WIRE_EVENT,
    data: {
      identity: { sessionId: "claimed-session", turnScopeId: "claimed-turn" },
      payload: { dialogProcessId: "claimed-dialog" },
    },
  });
  let entryError = null;
  try {
    manager.handleUpstreamMessage(channel, rawData);
  } catch (error) {
    entryError = error;
  }
  assert.ok(entryError instanceof TypeError);
  assert.equal(channel.eventJournal.events.length, 0);
  assert.equal(records.length, 0);

  manager.reportUpstreamMessageError(channel, entryError);

  const reported = records.find((item) => item.event.event === "agentProxy.upstream.message.error");
  assert.ok(reported);
  assert.equal(reported.event.scope, "system");
  assert.equal(reported.event.sessionId, undefined);
  assert.equal(reported.event.data.targetIdentity.sessionId, "session-1");
  assert.equal(reported.event.data.error, entryError.message);
});
