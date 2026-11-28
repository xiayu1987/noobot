/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { commitTurnLifecycle } from "@noobot/authoritative-state/application";
import { createPluginArtifactEnvelope, PLUGIN_ARTIFACT_EVENT } from "@noobot/event-protocol";
import { projectAuthorityOutboxEnvelope } from "@noobot/event-protocol/outbox";
import {
  acknowledgeCommittedDelivery as acknowledgeAuthorityEventDelivery,
  listPendingCommittedEvents as listPendingAuthorityEvents,
  recordCommittedDeliveryAttempt as recordAuthorityEventDeliveryAttempt,
} from "./committed-outbox.fixtures.js";
import {
  createEmptyTurnLifecycle,
  TURN_EVENT,
  TURN_LIFECYCLE_WIRE_EVENT,
  TURN_PHASE,
} from "@noobot/session-protocol";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import {
  AUTHORITY_EVENT_CONSUMER,
  createAuthorityEventDispatcher,
} from "../../ws/chat-websocket/authority-event-dispatcher.js";
import { createOutboundEventSender } from "../../ws/chat-websocket/outbound-event-sender.js";
import { createRunEventListener } from "../../ws/chat-websocket/run-event-listener.js";
import {
  attachRunTransport,
  publishRunEvent,
  registerActiveRun,
  unregisterActiveRun,
} from "../../ws/chat-websocket/run-registry.js";

import { createTestLifecycleEnvelope } from "./chat-websocket-server.turn-lifecycle.fixtures.js";
import { createAcceptedAgentExecutionIdentity } from "./chat-websocket-server.test-helpers.js";

test("plugin artifact outbox commit is sent through the active WebSocket before acknowledgement", async () => {
  const envelope = createPluginArtifactEnvelope({
    sequence: 1,
    revision: 1,
    occurredAt: "2026-10-22T00:00:00.000Z",
    operation: "created",
    baseRevision: null,
    pluginId: "character",
    artifactType: "character.animation",
    artifactId: "animation.live",
    sessionId: "s-artifact-live",
    turnScopeId: "turn-artifact-live",
    data: { protocol: { animationId: "animation.live" }, assets: [] },
  });
  let pending = [{ eventId: envelope.identity.eventId, envelope, ordinal: 1 }];
  let acknowledged = 0;
  const bot = {
    session: {
      readServerNow: () => new Date().toISOString(),
      async prepareAuthorityEventDelivery() {
        return { found: true, events: pending };
      },
      async compactAuthorityEvents() {
        return { compacted: false, removed: 0, nextRetainedDeliveryAt: null };
      },
      async acknowledgeAuthorityEvents({ acknowledgements = [] }) {
        acknowledged += acknowledgements.length;
        const ackedIds = new Set(acknowledgements.map((receipt) => receipt.eventId));
        pending = pending.filter((item) => !ackedIds.has(item.eventId));
        return { acknowledged: true, drained: pending.length === 0 };
      },
    },
  };
  const packets = [];
  const logs = [];
  const webSocket = {
    readyState: WebSocket.OPEN,
    send(packet, callback) {
      packets.push(JSON.parse(packet));
      callback();
    },
  };
  const sendEvent = createOutboundEventSender({
    webSocket,
    state: {},
    logConnection: (event, data) => logs.push({ event, data }),
  });
  const runHandle = registerActiveRun({
    userId: "u1",
    sessionId: "s-artifact-live",
    turnScopeId: "turn-artifact-live",
  });
  attachRunTransport(runHandle, sendEvent);
  const dispatch = createAuthorityEventDispatcher({
    runNewOperation: (operation) => operation(),
    consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET,
    resolveBot: () => bot,
    sendEvent: (...args) => publishRunEvent(runHandle, ...args),
  });

  try {
    const result = await dispatch({
      userId: "u1",
      sessionId: "s-artifact-live",
      persistenceScope: null,
    });

    assert.deepEqual(result, { dispatched: true, delivered: 1 });
    assert.deepEqual(packets, [
      {
        event: PLUGIN_ARTIFACT_EVENT,
        data: projectAuthorityOutboxEnvelope(envelope, 1),
        persistenceScope: null,
      },
    ]);
    assert.equal(acknowledged, 1);
    assert.equal(
      logs.some(
        (item) =>
          item.event === "service.authorityOutbox.eventSent" &&
          item.data.eventId === envelope.identity.eventId,
      ),
      true,
    );
  } finally {
    unregisterActiveRun(runHandle);
  }
});

test("authority dispatcher keeps a failed send pending and reconnect retries the same envelope once", async () => {
  let eventOutbox = [];
  const committed = commitTurnLifecycle({
    parentSessionId: "",
    lifecycle: createEmptyTurnLifecycle(),
    createEventId: () => "authority-event-send-retry",
    now: () => "2026-01-01T00:00:00.000Z",
    event: {
      userId: "u1",
      sessionId: "s-send-retry",
      turnScopeId: "turn-send-retry",
      commandId: "command-send-retry",
      causationId: "command-send-retry",
      eventType: TURN_EVENT.ACTION_ACCEPTED,
      ...createAcceptedAgentExecutionIdentity({ turnScopeId: "turn-send-retry" }),
      phase: TURN_PHASE.ACTION,
      action: "send",
      dialogProcessId: "dp-send-retry",
      presentationMessageId: "presentation-send-retry",
    },
  });
  assert.equal(committed.applied, true);
  eventOutbox = [{ ...committed.committedEvent, ordinal: 1, deliveries: {} }];

  const sent = [];
  let socketAvailable = false;
  const bot = {
    session: {
      readServerNow: () => new Date().toISOString(),
      async prepareAuthorityEventDelivery({ consumerId }) {
        const events = listPendingAuthorityEvents(eventOutbox, { consumerId });
        for (const { eventId } of events) {
          const result = recordAuthorityEventDeliveryAttempt(eventOutbox, {
            eventId,
            consumerId,
            attemptedAt: new Date().toISOString(),
          });
          assert.equal(result.found, true);
          eventOutbox = result.outbox;
        }
        return {
          found: true,
          events: listPendingAuthorityEvents(eventOutbox, { consumerId }),
          hasMore: false,
        };
      },
      async compactAuthorityEvents() {
        return { compacted: false, removed: 0, nextRetainedDeliveryAt: null };
      },
      async acknowledgeAuthorityEvents({ consumerId, acknowledgements = [] } = {}) {
        for (const receipt of acknowledgements) {
          const result = acknowledgeAuthorityEventDelivery(eventOutbox, {
            eventId: receipt.eventId,
            consumerId,
            orderingDomain: receipt.orderingDomain,
            orderingScopeId: receipt.orderingScopeId,
            sequence: receipt.sequence,
            deliveredAt: new Date().toISOString(),
          });
          if (!result.found) return { acknowledged: false, reason: result.reason };
          eventOutbox = result.outbox;
        }
        return {
          acknowledged: true,
          drained: listPendingAuthorityEvents(eventOutbox, { consumerId }).length === 0,
        };
      },
    },
  };
  const createDispatcher = () =>
    createAuthorityEventDispatcher({
      runNewOperation: (operation) => operation(),
      consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET,
      resolveBot: () => bot,
      sendEvent: (_eventName, envelope) => {
        if (!socketAvailable) return false;
        sent.push(structuredClone(envelope));
        return true;
      },
    });

  const failed = await createDispatcher()({
    userId: "u1",
    sessionId: "s-send-retry",
    persistenceScope: null,
  });
  assert.deepEqual(failed, {
    dispatched: false,
    reason: "authority_event_send_failed",
    delivered: 0,
  });
  assert.equal(
    listPendingAuthorityEvents(eventOutbox, { consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET })
      .length,
    1,
  );
  assert.equal(eventOutbox[0].deliveries[AUTHORITY_EVENT_CONSUMER.WEBSOCKET].attempts, 1);

  socketAvailable = true;
  const retried = await createDispatcher()({
    userId: "u1",
    sessionId: "s-send-retry",
    persistenceScope: null,
  });
  assert.deepEqual(retried, { dispatched: true, delivered: 1 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].identity.eventId, "authority-event-send-retry");
  assert.deepEqual(sent[0], projectAuthorityOutboxEnvelope(committed.envelope, 1));
  assert.equal(
    listPendingAuthorityEvents(eventOutbox, { consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET })
      .length,
    0,
  );

  const afterAcknowledgement = await createDispatcher()({
    userId: "u1",
    sessionId: "s-send-retry",
    persistenceScope: null,
  });
  assert.deepEqual(afterAcknowledgement, { dispatched: true, delivered: 0 });
  assert.equal(sent.length, 1);
});

test("authority dispatcher preserves the child persistence scope through idle maintenance", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const persistenceScope = Object.freeze({
    scopeId: "agent:child-turn",
    parentSessionId: "root-session",
    relativeDir: "runtime/plugin-data/workflow/session/root-session/child-turn",
    allowedRoot: "runtime/plugin-data/workflow/session",
  });
  const calls = [];
  let pending = true;
  const envelope = createTestLifecycleEnvelope({
    eventId: "authority-event-child-context",
    sequence: 9,
    sessionId: "child-session",
    parentSessionId: "root-session",
    persistenceScope,
  });
  const bot = {
    session: {
      readServerNow: () => new Date().toISOString(),
      async prepareAuthorityEventDelivery(input) {
        calls.push({ method: "prepare", input });
        return {
          found: true,
          events: pending ? [{ eventId: envelope.identity.eventId, envelope, ordinal: 1 }] : [],
        };
      },
      async acknowledgeAuthorityEvents(input) {
        calls.push({ method: "acknowledge", input });
        pending = false;
        return { acknowledged: true, drained: true };
      },
      async compactAuthorityEvents(input) {
        calls.push({ method: "compact", input });
        return { compacted: true, nextRetainedDeliveryAt: null };
      },
    },
  };
  const dispatch = createAuthorityEventDispatcher({
    runNewOperation: (operation) => operation(),
    consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET,
    resolveBot: () => bot,
    sendEvent: () => true,
  });

  const result = await dispatch({
    userId: "u1",
    sessionId: "child-session",
    persistenceScope,
  });

  assert.deepEqual(result, { dispatched: true, delivered: 1 });
  assert.deepEqual(
    calls.map(({ method }) => method),
    ["prepare", "acknowledge"],
  );
  t.mock.timers.tick(TIME_THRESHOLDS.agent.authorityOutboxCompactIntervalMs);
  assert.deepEqual(
    calls.map(({ method }) => method),
    ["prepare", "acknowledge", "compact"],
  );
  for (const { input } of calls) {
    assert.equal(input.persistenceScope, persistenceScope);
    assert.equal(input.sessionId, "child-session");
  }
  assert.equal(calls[0].input.consumerId, AUTHORITY_EVENT_CONSUMER.WEBSOCKET);
  assert.equal(calls[1].input.consumerId, AUTHORITY_EVENT_CONSUMER.WEBSOCKET);
  assert.deepEqual(
    calls[1].input.acknowledgements.map((receipt) => receipt.eventId),
    [envelope.identity.eventId],
  );
  assert.equal("consumerId" in calls[2].input, false);
  assert.equal("deliveredThroughSequence" in calls[2].input, false);
  assert.equal(
    Date.now() - Date.parse(calls[2].input.retainDeliveredAfter) >=
      TIME_THRESHOLDS.agent.authorityOutboxDeliveredRetentionMs,
    true,
  );
});

test("a detached child lifecycle commit drains its complete scoped outbox to the root transport", async () => {
  const persistenceScope = Object.freeze({
    scopeId: "agent:workflow-node:child-turn",
    parentSessionId: "root-session",
    relativeDir: "runtime/plugin-data/workflow/session/root-session/child-turn",
    allowedRoot: "runtime/plugin-data/workflow/session",
  });
  const eventTypes = [
    TURN_EVENT.ACTION_ACCEPTED,
    TURN_EVENT.PROCESSING_STARTED,
    TURN_EVENT.PROCESSING_COMPLETED,
    TURN_EVENT.COMPLETED,
  ];
  let pending = eventTypes.map((eventType, index) => {
    const eventId = `child-authority-${index + 1}`;
    return {
      eventId,
      ordinal: index + 1,
      envelope: createTestLifecycleEnvelope({
        eventId,
        eventType,
        sequence: index + 1,
        persistenceScope,
      }),
    };
  });
  const calls = [];
  const sent = [];
  const bot = {
    session: {
      readServerNow: () => new Date().toISOString(),
      async prepareAuthorityEventDelivery(input) {
        calls.push({ method: "prepare", input });
        return { found: true, events: pending };
      },
      async compactAuthorityEvents() {
        return { compacted: false, removed: 0, nextRetainedDeliveryAt: null };
      },
      async acknowledgeAuthorityEvents(input) {
        calls.push({ method: "acknowledge", input });
        const ackedIds = new Set(input.acknowledgements.map((receipt) => receipt.eventId));
        pending = pending.filter((item) => !ackedIds.has(item.eventId));
        return { acknowledged: true, drained: pending.length === 0 };
      },
    },
  };
  const dispatchAuthorityEvents = createAuthorityEventDispatcher({
    runNewOperation: (operation) => operation(),
    consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET,
    resolveBot: () => bot,
    sendEvent: (event, envelope) => {
      sent.push({ event, envelope });
      return true;
    },
  });
  const listener = createRunEventListener({
    sessionId: "root-session",
    onCommittedTurnLifecycle: (envelope, context) =>
      dispatchAuthorityEvents({
        userId: envelope.payload.userId,
        sessionId: envelope.identity.sessionId,
        persistenceScope: context.persistenceScope,
      }),
  });

  const result = await listener.onEvent({
    event: "turn_lifecycle_committed",
    data: { envelope: pending.at(-1).envelope, persistenceScope },
  });

  assert.deepEqual(result, { dispatched: true, delivered: 4 });
  assert.deepEqual(
    sent.map(({ event }) => event),
    eventTypes.map(() => TURN_LIFECYCLE_WIRE_EVENT),
  );
  assert.deepEqual(
    sent.map(({ envelope }) => envelope.payload.eventType),
    eventTypes,
  );
  assert.equal(
    sent.every(({ envelope }) => envelope.identity.sessionId === "child-session"),
    true,
  );
  assert.equal(
    calls.every(
      ({ input }) => JSON.stringify(input.persistenceScope) === JSON.stringify(persistenceScope),
    ),
    true,
  );
  assert.equal(
    sent.every(({ envelope }) => "persistenceScope" in envelope.payload === false),
    true,
  );
  assert.equal(pending.length, 0);
});

test("authority dispatcher sees a commit during send in its next read without an extra confirmation pass", async () => {
  const sendBarrier = Promise.withResolvers();
  const sending = Promise.withResolvers();
  let reads = 0;
  const sent = [];
  const acknowledged = [];
  const envelope = createTestLifecycleEnvelope({
    eventId: "authority-event-single-flight",
    sequence: 3,
    sessionId: "child-session",
    parentSessionId: "root-session",
  });
  const later = createTestLifecycleEnvelope({
    eventId: "authority-event-during-send",
    sequence: 4,
    sessionId: "child-session",
    parentSessionId: "root-session",
  });
  const pending = new Map([[envelope.identity.eventId, { envelope, ordinal: 1 }]]);
  const bot = {
    session: {
      readServerNow: () => new Date().toISOString(),
      async prepareAuthorityEventDelivery() {
        reads += 1;
        return {
          found: true,
          events: Array.from(pending, ([eventId, event]) => ({ eventId, ...event })),
        };
      },
      async compactAuthorityEvents() {
        return { compacted: false, removed: 0, nextRetainedDeliveryAt: null };
      },
      async acknowledgeAuthorityEvents({ acknowledgements }) {
        for (const { eventId } of acknowledgements) {
          assert.equal(pending.delete(eventId), true);
          acknowledged.push(eventId);
        }
        return { acknowledged: true, drained: pending.size === 0 };
      },
    },
  };
  const dispatch = createAuthorityEventDispatcher({
    runNewOperation: (operation) => operation(),
    consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET,
    resolveBot: () => bot,
    sendEvent: async (_eventName, { identity: { eventId } }) => {
      sent.push(eventId);
      if (eventId === envelope.identity.eventId) {
        sending.resolve();
        await sendBarrier.promise;
      }
      return true;
    },
  });
  const persistenceScope = Object.freeze({
    scopeId: "agent:child-turn",
    parentSessionId: "root-session",
    relativeDir: "runtime/plugin-data/workflow/session/root-session/child-turn",
    allowedRoot: "runtime/plugin-data/workflow/session",
  });
  const payload = {
    userId: "u1",
    sessionId: "child-session",
    persistenceScope,
  };

  const first = dispatch(payload);
  await sending.promise;
  pending.set(later.identity.eventId, { envelope: later, ordinal: 2 });
  const second = dispatch(payload);
  assert.equal(first, second);
  sendBarrier.resolve();
  assert.deepEqual(await Promise.all([first, second]), [
    { dispatched: true, delivered: 2 },
    { dispatched: true, delivered: 2 },
  ]);
  assert.deepEqual(sent, [envelope.identity.eventId, later.identity.eventId]);
  assert.deepEqual(acknowledged, sent);
  assert.equal(pending.size, 0);
  assert.equal(reads, 2);
});

test("authority dispatcher repeats a scoped drain when a lifecycle commit arrives after acknowledgement observes the tail", async () => {
  let pending = [
    {
      eventId: "authority-event-running",
      ordinal: 1,
      envelope: createTestLifecycleEnvelope({
        eventId: "authority-event-running",
        eventType: TURN_EVENT.PROCESSING_STARTED,
        sequence: 1,
      }),
    },
  ];
  let releaseAck;
  const ackBarrier = new Promise((resolve) => {
    releaseAck = resolve;
  });
  let ackStarted;
  const ackObserved = new Promise((resolve) => {
    ackStarted = resolve;
  });
  let reads = 0;
  const sent = [];
  const bot = {
    session: {
      readServerNow: () => new Date().toISOString(),
      async prepareAuthorityEventDelivery() {
        reads += 1;
        const events = pending.slice();
        return { found: true, events };
      },
      async compactAuthorityEvents() {
        return { compacted: false, removed: 0, nextRetainedDeliveryAt: null };
      },
      async acknowledgeAuthorityEvents({ acknowledgements = [] }) {
        const ackedIds = new Set(acknowledgements.map((receipt) => receipt.eventId));
        pending = pending.filter((item) => !ackedIds.has(item.eventId));
        const drained = pending.length === 0;
        if (reads === 1) {
          ackStarted();
          await ackBarrier;
        }
        return { acknowledged: true, drained };
      },
    },
  };
  const dispatch = createAuthorityEventDispatcher({
    runNewOperation: (operation) => operation(),
    consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET,
    resolveBot: () => bot,
    sendEvent: (_eventName, envelope) => {
      sent.push(envelope.identity.eventId);
      return true;
    },
  });
  const payload = {
    userId: "u1",
    sessionId: "child-session",
    persistenceScope: Object.freeze({
      scopeId: "agent:child-turn",
      parentSessionId: "root-session",
      relativeDir: "runtime/plugin-data/workflow/session/root-session/child-turn",
      allowedRoot: "runtime/plugin-data/workflow/session",
    }),
  };

  const runningDrain = dispatch(payload);
  await ackObserved;
  pending.push({
    eventId: "authority-event-completed",
    ordinal: 2,
    envelope: createTestLifecycleEnvelope({
      eventId: "authority-event-completed",
      eventType: TURN_EVENT.COMPLETED,
      sequence: 2,
    }),
  });
  const terminalDrain = dispatch(payload);
  assert.equal(terminalDrain, runningDrain);
  releaseAck();

  assert.deepEqual(await Promise.all([runningDrain, terminalDrain]), [
    { dispatched: true, delivered: 2 },
    { dispatched: true, delivered: 2 },
  ]);
  assert.deepEqual(sent, ["authority-event-running", "authority-event-completed"]);
  assert.equal(pending.length, 0);
  assert.equal(reads, 2);
});

test("authority dispatcher leaves an event pending when acknowledgement persistence fails", async () => {
  let eventOutbox = [];
  const committed = commitTurnLifecycle({
    parentSessionId: "",
    lifecycle: createEmptyTurnLifecycle(),
    createEventId: () => "authority-event-ack-retry",
    now: () => "2026-01-01T00:00:00.000Z",
    event: {
      userId: "u1",
      sessionId: "s-ack-retry",
      turnScopeId: "turn-ack-retry",
      commandId: "command-ack-retry",
      causationId: "command-ack-retry",
      eventType: TURN_EVENT.ACTION_ACCEPTED,
      ...createAcceptedAgentExecutionIdentity({ turnScopeId: "turn-ack-retry" }),
      phase: TURN_PHASE.ACTION,
      action: "send",
      dialogProcessId: "dp-ack-retry",
      presentationMessageId: "presentation-ack-retry",
    },
  });
  assert.equal(committed.applied, true);
  eventOutbox = [{ ...committed.committedEvent, ordinal: 1, deliveries: {} }];

  let acknowledgementAvailable = false;
  const sentEventIds = [];
  const bot = {
    session: {
      readServerNow: () => new Date().toISOString(),
      async prepareAuthorityEventDelivery({ consumerId }) {
        const events = listPendingAuthorityEvents(eventOutbox, { consumerId });
        for (const { eventId } of events) {
          const result = recordAuthorityEventDeliveryAttempt(eventOutbox, {
            eventId,
            consumerId,
            attemptedAt: new Date().toISOString(),
          });
          assert.equal(result.found, true);
          eventOutbox = result.outbox;
        }
        return {
          found: true,
          events: listPendingAuthorityEvents(eventOutbox, { consumerId }),
          hasMore: false,
        };
      },
      async compactAuthorityEvents() {
        return { compacted: false, removed: 0, nextRetainedDeliveryAt: null };
      },
      async acknowledgeAuthorityEvents({ consumerId, acknowledgements = [] } = {}) {
        if (!acknowledgementAvailable) {
          return { acknowledged: false, reason: "session_save_failed" };
        }
        const [receipt = {}] = acknowledgements;
        const { eventId, orderingDomain, orderingScopeId, sequence } = receipt;
        const result = acknowledgeAuthorityEventDelivery(eventOutbox, {
          eventId,
          consumerId,
          orderingDomain,
          orderingScopeId,
          sequence,
          deliveredAt: new Date().toISOString(),
        });
        if (result.found) eventOutbox = result.outbox;
        return {
          acknowledged: result.found,
          reason: result.reason,
          drained: listPendingAuthorityEvents(eventOutbox, { consumerId }).length === 0,
        };
      },
    },
  };
  const dispatch = createAuthorityEventDispatcher({
    runNewOperation: (operation) => operation(),
    consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET,
    resolveBot: () => bot,
    sendEvent: (_eventName, envelope) => {
      sentEventIds.push(envelope.identity.eventId);
      return true;
    },
  });

  const failedAcknowledgement = await dispatch({
    userId: "u1",
    sessionId: "s-ack-retry",
    persistenceScope: null,
  });
  assert.deepEqual(failedAcknowledgement, {
    dispatched: false,
    reason: "session_save_failed",
    delivered: 0,
  });
  assert.equal(
    listPendingAuthorityEvents(eventOutbox, { consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET })
      .length,
    1,
  );
  assert.equal(eventOutbox[0].deliveries[AUTHORITY_EVENT_CONSUMER.WEBSOCKET].attempts, 1);

  acknowledgementAvailable = true;
  const retry = await dispatch({ userId: "u1", sessionId: "s-ack-retry", persistenceScope: null });
  assert.deepEqual(retry, { dispatched: true, delivered: 1 });
  assert.deepEqual(sentEventIds, ["authority-event-ack-retry", "authority-event-ack-retry"]);
  assert.equal(eventOutbox[0].deliveries[AUTHORITY_EVENT_CONSUMER.WEBSOCKET].attempts, 2);
  assert.equal(
    listPendingAuthorityEvents(eventOutbox, { consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET })
      .length,
    0,
  );

  await dispatch({ userId: "u1", sessionId: "s-ack-retry", persistenceScope: null });
  assert.equal(sentEventIds.length, 2);
});

test("dispatcher requires a known authority event consumer", () => {
  for (const consumerId of [undefined, "", "  ", "service.unknown"]) {
    assert.throws(
      () =>
        createAuthorityEventDispatcher({
          runNewOperation: (operation) => operation(),
          resolveBot: () => ({}),
          sendEvent: () => true,
          consumerId,
        }),
      /authority event consumerId is required/,
    );
  }
});

test("CLI dispatcher acknowledges immediately and schedules idle compaction", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const envelope = createTestLifecycleEnvelope({
    eventId: "authority-event-cli-consumer",
    sequence: 1,
    sessionId: "s-cli-consumer",
  });
  const calls = [];
  let pending = true;
  const bot = {
    session: {
      readServerNow: () => new Date().toISOString(),
      async prepareAuthorityEventDelivery(input) {
        calls.push({ method: "prepare", input });
        return {
          found: true,
          events: pending ? [{ eventId: envelope.identity.eventId, envelope, ordinal: 1 }] : [],
        };
      },
      async acknowledgeAuthorityEvents(input) {
        calls.push({ method: "acknowledge", input });
        pending = false;
        return { acknowledged: true, drained: true };
      },
      async compactAuthorityEvents(input) {
        calls.push({ method: "compact", input });
        return { compacted: true, nextRetainedDeliveryAt: null };
      },
    },
  };
  const dispatch = createAuthorityEventDispatcher({
    runNewOperation: (operation) => operation(),
    consumerId: AUTHORITY_EVENT_CONSUMER.CLI,
    resolveBot: () => bot,
    sendEvent: () => true,
  });

  const result = await dispatch({
    userId: "u1",
    sessionId: "s-cli-consumer",
    persistenceScope: null,
  });

  assert.deepEqual(result, { dispatched: true, delivered: 1 });
  assert.equal(
    calls.some(({ method }) => method === "compact"),
    false,
  );
  t.mock.timers.tick(TIME_THRESHOLDS.agent.authorityOutboxCompactIntervalMs);
  const consumerIdsByMethod = Object.fromEntries(
    calls.map(({ method, input }) => [method, input.consumerId]),
  );
  assert.equal(consumerIdsByMethod.acknowledge, AUTHORITY_EVENT_CONSUMER.CLI);
  assert.equal(Object.hasOwn(consumerIdsByMethod, "compact"), true);
  assert.equal(consumerIdsByMethod.compact, undefined);
  assert.equal(AUTHORITY_EVENT_CONSUMER.CLI, "service.cli");
});
