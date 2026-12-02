/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { ChannelManager } from "../../src/channel/channel-manager.js";
import {
  CHANNEL_ACTIVITY_PHASE,
  TRANSPORT_TRACE_PROTOCOL_KIND,
} from "../../src/shared/constants.js";
import { createChannelKey, resolveMessageEventTrace } from "../../src/shared/utils.js";
import { createMockSocket } from "./channel-manager.state-consistency.test-helpers.js";
import { createEventEnvelope, EVENT_FAMILY, getEventFamily } from "@noobot/event-protocol";
import {
  createPluginArtifactEnvelope,
  PLUGIN_ARTIFACT_EVENT,
} from "@noobot/event-protocol/plugin-artifact-event";
import {
  MESSAGE_EVENT_SEQUENCE_DOMAIN,
  MESSAGE_EVENT_TYPE,
  MESSAGE_EVENT_WIRE_EVENT,
} from "@noobot/event-protocol/message-event";

function messageEnvelope({
  sequence = 1,
  sessionId = "session-1",
  turnScopeId = "turn-1",
  dialogProcessId = "dialog-1",
  presentationMessageId = "message-1",
  eventType = MESSAGE_EVENT_TYPE.THINKING,
  text = "content",
} = {}) {
  return createEventEnvelope({
    family: EVENT_FAMILY.MESSAGE_TIMELINE,
    schemaVersion: getEventFamily(EVENT_FAMILY.MESSAGE_TIMELINE).schemaVersion,
    identity: {
      eventId: `event-${sequence}`,
      eventType: MESSAGE_EVENT_WIRE_EVENT,
      sessionId,
      turnScopeId,
    },
    causality: { commandId: "command-1" },
    ordering: {
      domain: MESSAGE_EVENT_SEQUENCE_DOMAIN,
      scopeId: presentationMessageId,
      sequence,
    },
    producer: { type: "agent", id: "agent-1" },
    occurredAt: "2026-08-17T00:00:00.000Z",
    payload: {
      eventType,
      presentationMessageId,
      dialogProcessId,
      activityId: `activity-${sequence}`,
      activityKind: "model_analysis",
      text,
    },
  });
}

test("live business event broadcast should include channel sessionId without overriding upstream sessionId", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, {
    userId: "user-1",
    sessionId: "session-1",
    requestId: "stream-command-request",
  });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;

  const client = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });
  manager.attachSubscriber(channel, client);

  const thinkingEnvelope = manager.pushChannelEvent(
    channel,
    MESSAGE_EVENT_WIRE_EVENT,
    messageEnvelope({ sequence: 1 }),
  );
  manager.broadcastChannelEvent(channel, thinkingEnvelope);

  const deltaEnvelope = manager.pushChannelEvent(
    channel,
    MESSAGE_EVENT_WIRE_EVENT,
    messageEnvelope({ sequence: 2, sessionId: "upstream-session" }),
  );
  manager.broadcastChannelEvent(channel, deltaEnvelope);

  const businessEvents = client.sentEvents.filter((item) => item?.event !== "channel_state");
  assert.equal(businessEvents[0]?.channelSessionId, "session-1");
  assert.equal(businessEvents[0]?.data?.identity?.sessionId, "session-1");
  assert.equal(businessEvents[1]?.data?.identity?.sessionId, "upstream-session");
  assert.equal(businessEvents[1]?.channelSessionId, "session-1");
  assert.equal(businessEvents[0]?.data?.requestId, undefined);
  assert.equal(businessEvents[1]?.data?.requestId, undefined);
  assert.equal(thinkingEnvelope?.data?.identity?.sessionId, "session-1");
});

test("event replay should include channel sessionId without mutating cached envelope", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, { userId: "user-1", sessionId: "session-1" });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;

  const envelope = manager.pushChannelEvent(
    channel,
    MESSAGE_EVENT_WIRE_EVENT,
    messageEnvelope({ sequence: 1 }),
  );
  const client = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });

  manager.replayChannelEvents(channel, client, 0);

  assert.equal(client.sentEvents[0]?.channelSessionId, "session-1");
  assert.equal(client.sentEvents[0]?.data?.identity?.sessionId, "session-1");
  assert.equal(envelope?.data?.identity?.sessionId, "session-1");
});

test("normal JOIN replay includes committed events during a socket gap", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, {
    userId: "user-1",
    sessionId: "session-1",
  });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;
  const artifact = createPluginArtifactEnvelope({
    sequence: 1,
    revision: 1,
    occurredAt: "2026-10-22T00:00:00.000Z",
    operation: "created",
    baseRevision: null,
    pluginId: "character",
    artifactType: "character.animation",
    artifactId: "animation-1",
    sessionId: "session-1",
    turnScopeId: "turn-1",
    data: { protocol: {}, assets: [] },
  });
  const eventEnvelope = manager.pushChannelEvent(channel, PLUGIN_ARTIFACT_EVENT, artifact);
  const client = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });

  manager.replayChannelEvents(channel, client, 0);

  assert.deepEqual(client.sentEvents, [
    {
      event: PLUGIN_ARTIFACT_EVENT,
      data: artifact,
      channelSessionId: "session-1",
    },
  ]);
  assert.equal(client.__agentProxyLastSequenceByChannel[channelKey], eventEnvelope.sequence);
});

test("broadcast event order should be identical across same-channel clients", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, { userId: "user-1", sessionId: "session-1" });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;

  const clientA = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });
  const clientB = createMockSocket({ apiKey: "api-key-2", userId: "user-1" });
  manager.attachSubscriber(channel, clientA);
  manager.attachSubscriber(channel, clientB);

  const eventSpecs = Array.from({ length: 5 }, (_, index) => ({
    event: MESSAGE_EVENT_WIRE_EVENT,
    data: messageEnvelope({
      sequence: index + 1,
      eventType: index % 2 ? MESSAGE_EVENT_TYPE.THINKING : MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
      text: `content-${index + 1}`,
    }),
  }));

  for (const spec of eventSpecs) {
    const envelope = manager.pushChannelEvent(channel, spec.event, spec.data);
    manager.broadcastChannelEvent(channel, envelope);
  }

  const businessEventsA = clientA.sentEvents.filter((item) => item?.event !== "channel_state");
  const businessEventsB = clientB.sentEvents.filter((item) => item?.event !== "channel_state");
  assert.equal(businessEventsA.length, eventSpecs.length);
  assert.equal(businessEventsB.length, eventSpecs.length);
  assert.deepEqual(clientA.sentEvents, clientB.sentEvents);
  assert.deepEqual(
    businessEventsA.map((item) => `${item.event}:${Number(item?.data?.ordering?.sequence || 0)}`),
    ["message_event:1", "message_event:2", "message_event:3", "message_event:4", "message_event:5"],
  );
  assert.equal(clientA.__agentProxyLastSequenceByChannel[channelKey], 5);
  assert.equal(clientB.__agentProxyLastSequenceByChannel[channelKey], 5);
});

test("message event tracing only accepts the shared authoritative envelope", () => {
  const authoritative = messageEnvelope({ sequence: 7 });
  assert.deepEqual(resolveMessageEventTrace(MESSAGE_EVENT_WIRE_EVENT, authoritative, 9), {
    protocolKind: TRANSPORT_TRACE_PROTOCOL_KIND.MESSAGE_EVENT,
    transportEvent: "message_event",
    transportSequence: 9,
    eventId: "event-7",
    eventType: MESSAGE_EVENT_WIRE_EVENT,
    presentationMessageId: "message-1",
    authoritativeSequence: 7,
    sessionId: "session-1",
    turnScopeId: "turn-1",
    dialogProcessId: "dialog-1",
  });
  assert.equal(
    resolveMessageEventTrace("subagent_message_event", authoritative, 11).protocolKind,
    TRANSPORT_TRACE_PROTOCOL_KIND.NON_MESSAGE_EVENT,
  );
  assert.equal(
    resolveMessageEventTrace("thinking", authoritative, 9).protocolKind,
    TRANSPORT_TRACE_PROTOCOL_KIND.NON_MESSAGE_EVENT,
  );
  assert.equal(
    resolveMessageEventTrace(MESSAGE_EVENT_WIRE_EVENT, { eventId: "loose" }, 9).protocolKind,
    TRANSPORT_TRACE_PROTOCOL_KIND.NON_MESSAGE_EVENT,
  );
});

test("message event tracing rejects malformed protocol sections without partial identities", () => {
  const authoritative = messageEnvelope({ sequence: 0, eventType: MESSAGE_EVENT_TYPE.LLM_DELTA });
  assert.equal(
    resolveMessageEventTrace(MESSAGE_EVENT_WIRE_EVENT, authoritative, 2).authoritativeSequence,
    0,
  );
  for (const section of ["identity", "ordering", "payload"]) {
    const trace = resolveMessageEventTrace(
      MESSAGE_EVENT_WIRE_EVENT,
      { ...authoritative, [section]: null },
      3,
    );
    assert.deepEqual(trace, {
      protocolKind: TRANSPORT_TRACE_PROTOCOL_KIND.NON_MESSAGE_EVENT,
      transportEvent: MESSAGE_EVENT_WIRE_EVENT,
      transportSequence: 3,
      eventId: "",
      eventType: "",
      presentationMessageId: "",
      authoritativeSequence: 0,
      sessionId: "",
      turnScopeId: "",
      dialogProcessId: "",
    });
  }
});

test("broadcast only records unsuccessful delivery results", () => {
  const records = [];
  const manager = new ChannelManager(
    { OPEN: 1 },
    {
      sessionLogClient: { log: (_apiKey, event) => records.push(event) },
    },
  );
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, { userId: "user-1", sessionId: "session-1" });
  const openSocket = createMockSocket();
  const closedSocket = createMockSocket();
  closedSocket.readyState = 3;
  channel.subscribers.add(openSocket);
  channel.subscribers.add(closedSocket);

  const envelope = manager.pushChannelEvent(
    channel,
    MESSAGE_EVENT_WIRE_EVENT,
    messageEnvelope({ sequence: 1 }),
  );
  manager.broadcastChannelEvent(channel, envelope);

  const deliveries = records.filter(
    (item) =>
      item.event === "agentProxy.channel.broadcast.delivery" &&
      item.data.transportEvent === MESSAGE_EVENT_WIRE_EVENT,
  );
  assert.deepEqual(
    deliveries.map((item) => item.data.result),
    ["skipped"],
  );
  assert.equal(deliveries[0]?.data?.dropReason, "socket_not_open");
  assert.ok(deliveries.every((item) => item.data.connectionId));
  assert.equal(openSocket.__agentProxyLastSequenceByChannel[channelKey], 1);
  assert.equal(closedSocket.__agentProxyLastSequenceByChannel?.[channelKey], undefined);
});

test("failed subscriber logs share event identities within each broadcast and refresh on the next", () => {
  const records = [];
  const manager = new ChannelManager(
    { OPEN: 1 },
    { sessionLogClient: { log: (_apiKey, event) => records.push(event) } },
  );
  const channel = manager.ensureChannel(
    createChannelKey({ userId: "user-1", sessionId: "session-1" }),
    { userId: "user-1", sessionId: "session-1" },
  );
  const first = createMockSocket();
  const second = createMockSocket();
  first.readyState = 3;
  second.readyState = 3;
  channel.subscribers.add(first);
  channel.subscribers.add(second);
  for (const sequence of [1, 2]) {
    const envelope = manager.pushChannelEvent(
      channel,
      MESSAGE_EVENT_WIRE_EVENT,
      messageEnvelope({ sequence }),
    );
    manager.broadcastChannelEvent(channel, envelope);
  }
  const deliveries = records
    .filter((item) => item.event === "agentProxy.channel.broadcast.delivery")
    .map((item) => item.data);
  assert.deepEqual(
    deliveries.map(({ eventId, authoritativeSequence, transportSequence, connectionId }) => ({
      eventId,
      authoritativeSequence,
      transportSequence,
      connectionId,
    })),
    [1, 2].flatMap((sequence) =>
      [first, second].map((socket) => ({
        eventId: `event-${sequence}`,
        authoritativeSequence: sequence,
        transportSequence: sequence,
        connectionId: socket.__agentProxySocketId,
      })),
    ),
  );
});

test("transport-only deltas broadcast live without entering the journal or moving cursors", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, { userId: "user-1", sessionId: "session-1" });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;
  const client = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });
  manager.attachSubscriber(channel, client);

  const durable = manager.pushChannelEvent(
    channel,
    MESSAGE_EVENT_WIRE_EVENT,
    messageEnvelope({ sequence: 1 }),
  );
  manager.broadcastChannelEvent(channel, durable);
  for (const index of [1, 2, 3]) {
    const delta = manager.pushChannelEvent(
      channel,
      MESSAGE_EVENT_WIRE_EVENT,
      messageEnvelope({
        sequence: 0,
        eventType: MESSAGE_EVENT_TYPE.LLM_DELTA,
        text: `chunk-${index}`,
      }),
    );
    assert.ok(delta, "transport delta must pass data-plane validation");
    manager.broadcastChannelEvent(channel, delta);
  }

  const delivered = client.sentEvents.filter((item) => item?.event === MESSAGE_EVENT_WIRE_EVENT);
  assert.deepEqual(
    delivered.map((item) => item.data.payload.text),
    ["content", "chunk-1", "chunk-2", "chunk-3"],
  );
  assert.equal(channel.eventJournal.events.length, 1);
  assert.equal(channel.eventJournal.sequence, 1);
  assert.equal(client.__agentProxyLastSequenceByChannel[channelKey], 1);

  const joiner = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });
  manager.replayChannelEvents(channel, joiner, 0);
  assert.deepEqual(
    joiner.sentEvents
      .filter((item) => item?.event === MESSAGE_EVENT_WIRE_EVENT)
      .map((item) => item.data.payload.text),
    ["content"],
  );
});
