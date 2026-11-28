/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { commitTurnLifecycle } from "@noobot/authoritative-state/application";
import { compactAuthorityEventOutbox } from "@noobot/event-protocol";
import {
  acknowledgeCommittedDelivery as acknowledgeAuthorityEventDelivery,
  normalizeCommittedOutbox as normalizeAuthorityEventOutbox,
  listPendingCommittedEvents as listPendingAuthorityEvents,
  recordCommittedDeliveryAttempt as recordAuthorityEventDeliveryAttempt,
} from "./committed-outbox.fixtures.js";
import { AGENT_TRANSPORT_EVENT } from "@noobot/agent-transport-protocol";
import {
  MESSAGE_REMOVED_FIELD_NAME,
  TURN_EVENT,
  TURN_LIFECYCLE_WIRE_EVENT,
  TURN_PHASE,
  SESSION_ERROR_CODE,
  createEmptyTurnLifecycle,
} from "@noobot/session-protocol";
import { SESSION_CALLER } from "@noobot/shared/session-caller";
import { createTurnLifecycleBridge } from "../../ws/chat-websocket/turn-lifecycle-bridge.js";
import {
  AUTHORITY_EVENT_CONSUMER,
  createAuthorityEventDispatcher,
} from "../../ws/chat-websocket/authority-event-dispatcher.js";
import {
  attachRunTransport,
  findActiveRun,
  publishRunEvent,
} from "../../ws/chat-websocket/run-registry.js";
import {
  acceptFakeAgentTurnLifecycleEvent,
  createAcceptedAgentExecutionIdentity,
  startAuthoritativeServerWithWs,
  closeServer,
  callChatWs,
} from "./chat-websocket-server.test-helpers.js";

import {
  createAuthoritativeBot,
  payload,
} from "./chat-websocket-server.turn-lifecycle.fixtures.js";
import { useProvisionedRuntimeEventsWorkspace } from "../runtime-events-root.test-helpers.js";

const LEGACY_MESSAGE_ID = MESSAGE_REMOVED_FIELD_NAME.MESSAGE_ID;

useProvisionedRuntimeEventsWorkspace(["primary-user", "u1"], {
  "primary-user": ["s-stale-aggregate"],
  u1: [payload.sessionId, "s-workflow-identity", "s-deduplicated-ack"],
});

test("run event publishing awaits the actual transport send result", async () => {
  const handle = {};
  assert.equal(
    await publishRunEvent(handle, TURN_LIFECYCLE_WIRE_EVENT, { eventId: "event-0" }),
    false,
  );
  attachRunTransport(handle, async () => false);
  assert.equal(
    await publishRunEvent(handle, TURN_LIFECYCLE_WIRE_EVENT, { eventId: "event-1" }),
    false,
  );
  attachRunTransport(handle, async () => true);
  assert.equal(
    await publishRunEvent(handle, TURN_LIFECYCLE_WIRE_EVENT, { eventId: "event-2" }),
    true,
  );
  attachRunTransport(handle, async () => {
    throw new Error("send failed");
  });
  await assert.rejects(
    publishRunEvent(handle, TURN_LIFECYCLE_WIRE_EVENT, { eventId: "event-3" }),
    /send failed/,
  );
});

test("authoritative lifecycle follows accepted -> running -> processed -> summary completed", async () => {
  const authoritative = createAuthoritativeBot();
  const server = await startAuthoritativeServerWithWs({
    bot: authoritative.bot,
    resolveAuthByApiKey: () => ({ userId: "u1" }),
  });
  try {
    const events = await callChatWs({ port: server.address().port, payload });
    assert.deepEqual(authoritative.committed(), [
      TURN_EVENT.ACTION_ACCEPTED,
      TURN_EVENT.PROCESSING_STARTED,
      TURN_EVENT.PROCESSING_COMPLETED,
      TURN_EVENT.COMPLETED,
    ]);
    const wireEvents = events
      .filter((item) => item?.event === "turn_lifecycle")
      .map((item) => item.data.payload.eventType);
    assert.deepEqual(wireEvents, authoritative.committed());
    assert.equal(
      events.some(
        (item) =>
          item?.event === AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT &&
          item?.data?.outcome === "completed",
      ),
      true,
    );
    const turn = authoritative.lifecycle().turns[payload.turnScopeId];
    assert.equal(turn.state, "completed");
    assert.equal(turn.summaryVersion, 1);
    const inputs = authoritative.commitInputs();
    assert.equal(inputs[0].createSessionIfAbsent, true);
    assert.equal(inputs[0].action, "send");

    assert.equal(Object.hasOwn(inputs[0], "startedAt"), false);
    assert.equal(Number.isNaN(Date.parse(turn.startedAt)), false);
    assert.equal(Object.hasOwn(authoritative.lastRunConfig(), "thinkingStartedAt"), false);
    assert.equal(Object.hasOwn(turn, LEGACY_MESSAGE_ID), false);
    assert.equal(turn.presentationMessageId, authoritative.lastRunConfig().presentationMessageId);
    const completedEnvelope = events.find(
      (item) =>
        item?.event === "turn_lifecycle" && item?.data?.payload?.eventType === TURN_EVENT.COMPLETED,
    );
    assert.equal(completedEnvelope.data.payload.startedAt, turn.startedAt);
    assert.equal(Object.hasOwn(completedEnvelope.data.identity, "messageId"), false);
    assert.equal(completedEnvelope.data.payload.presentationMessageId, turn.presentationMessageId);
    assert.equal(Boolean(completedEnvelope.data.payload.finishedAt), true);
    assert.equal(
      inputs.slice(1).some((input) => "createSessionIfAbsent" in input),
      false,
    );
  } finally {
    await closeServer(server);
  }
});

test("declared workflow execution identity is stable from acceptance through completion", async () => {
  const authoritative = createAuthoritativeBot();
  authoritative.bot.resolveExecutionIntent = async ({ turnScopeId }) => ({
    executionId: `workflow:${turnScopeId}`,
    executionKind: "workflow",
    parentExecutionId: "",
    rootExecutionId: `workflow:${turnScopeId}`,
    origin: { type: "workflow", workflowRunId: `workflow:${turnScopeId}` },
    stage: "planning",
  });
  const server = await startAuthoritativeServerWithWs({
    bot: authoritative.bot,
    resolveAuthByApiKey: () => ({ userId: "u1" }),
  });
  try {
    await callChatWs({
      port: server.address().port,
      payload: {
        ...payload,
        sessionId: "s-workflow-identity",
        turnScopeId: "turn-workflow-identity",
        config: payload.config,
      },
    });
    const envelopes = authoritative.eventOutbox().map((item) => item.envelope);
    assert.equal(envelopes.length, 4);
    for (const envelope of envelopes) {
      assert.equal(envelope.identity.executionId, "workflow:turn-workflow-identity");
      assert.equal(envelope.payload.executionKind, "workflow");
    }
    const turn = authoritative.lifecycle().turns["turn-workflow-identity"];
    assert.equal(turn.executionId, "workflow:turn-workflow-identity");
    assert.equal(turn.executionKind, "workflow");
    assert.equal(turn.revision, 4);
  } finally {
    await closeServer(server);
  }
});

test("rejected initial provision does not start Agent execution", async () => {
  const authoritative = createAuthoritativeBot();
  authoritative.bot.session.applyTurnLifecycleEvent = async (input) => {
    assert.equal(input.eventType, TURN_EVENT.ACTION_ACCEPTED);
    assert.equal(input.createSessionIfAbsent, true);
    return { applied: false, reason: "session_identity_conflict" };
  };
  const server = await startAuthoritativeServerWithWs({
    bot: authoritative.bot,
  });
  try {
    const events = await callChatWs({
      port: server.address().port,
      payload: {
        ...payload,
        sessionId: "s-provision-rejected",
        turnScopeId: "turn-provision-rejected",
      },
    });
    assert.equal(authoritative.runCount(), 0);
    assert.equal(
      events.some(
        (item) =>
          item?.event === AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT &&
          item?.data?.outcome === "completed",
      ),
      false,
    );
    assert.equal(events.at(-1)?.event, AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT);
    assert.equal(events.at(-1)?.data?.error?.code, "session_identity_conflict");
  } finally {
    await closeServer(server);
  }
});

test("stale aggregate version is rejected before lifecycle state and Agent execution", async () => {
  const authoritative = createAuthoritativeBot();
  let lifecycleCalls = 0;
  authoritative.bot.session.applyTurnLifecycleEvent = async (input) => {
    lifecycleCalls += 1;
    assert.equal(input.eventType, TURN_EVENT.ACTION_ACCEPTED);
    assert.equal(input.expectedAggregateVersion, 2);
    return {
      applied: false,
      reason: SESSION_ERROR_CODE.AGGREGATE_VERSION_CONFLICT,
      currentVersion: 3,
    };
  };
  const server = await startAuthoritativeServerWithWs({
    bot: authoritative.bot,
  });
  try {
    const events = await callChatWs({
      port: server.address().port,
      payload: {
        ...payload,
        sessionId: "s-stale-aggregate",
        turnScopeId: "turn-stale-aggregate",
        expectedAggregateVersion: 2,
        config: payload.config,
      },
    });
    assert.equal(lifecycleCalls, 1);
    assert.equal(authoritative.runCount(), 0);
    assert.equal(
      events.some((item) => item?.event === "turn_lifecycle"),
      false,
    );
    const receipt = events.find(
      (item) => item?.event === AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT,
    )?.data;
    assert.equal(receipt?.error?.code, SESSION_ERROR_CODE.AGGREGATE_VERSION_CONFLICT);
    assert.equal(receipt?.error?.currentVersion, 3);
    assert.equal(receipt?.identity?.turnScopeId, "turn-stale-aggregate");
    assert.equal(
      findActiveRun({
        userId: "primary-user",
        sessionId: "s-stale-aggregate",
        turnScopeId: "turn-stale-aggregate",
      }),
      null,
    );
  } finally {
    await closeServer(server);
  }
});

test("deduplicated lifecycle commands do not bypass the acknowledged authority outbox", async () => {
  const sent = [];
  let lifecycle = createEmptyTurnLifecycle();
  let eventOutbox = [];
  let eventIdSequence = 0;
  let committedOrdinal = 0;
  const bot = {
    session: {
      readServerNow: () => new Date().toISOString(),
      applyTurnLifecycleEvent: async ({ persistenceScope, ...event }) => {
        const { lifecycleEvent } = acceptFakeAgentTurnLifecycleEvent(lifecycle, event);
        const result = commitTurnLifecycle({
          parentSessionId: "",
          lifecycle,
          event: lifecycleEvent,
          readPreparedEvent: (eventId) => eventOutbox.find((item) => item.eventId === eventId),
          createEventId: () => `deduplicated-event-${++eventIdSequence}`,
          now: () => "2026-01-01T00:00:00.000Z",
        });
        if (result.applied) {
          lifecycle = result.lifecycle;
          if (result.committedEvent) {
            eventOutbox = [
              ...eventOutbox,
              { ...result.committedEvent, ordinal: ++committedOrdinal, deliveries: {} },
            ];
          }
        }
        return result;
      },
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
      async compactAuthorityEvents({ retainDeliveredAfter }) {
        const result = compactAuthorityEventOutbox(normalizeAuthorityEventOutbox(eventOutbox), {
          retainDeliveredAfter,
        });
        eventOutbox = result.outbox;
        return {
          compacted: result.compacted,
          removed: result.removed,
          nextRetainedDeliveryAt: result.nextRetainedDeliveryAt,
        };
      },
      async acknowledgeAuthorityEvents({ consumerId, acknowledgements = [] } = {}) {
        let result = { found: true };
        for (const receipt of acknowledgements) {
          result = acknowledgeAuthorityEventDelivery(eventOutbox, {
            eventId: receipt.eventId,
            consumerId,
            orderingDomain: receipt.orderingDomain,
            orderingScopeId: receipt.orderingScopeId,
            sequence: receipt.sequence,
            deliveredAt: new Date().toISOString(),
          });
          if (!result.found) break;
          eventOutbox = result.outbox;
        }
        return {
          acknowledged: result.found,
          drained: listPendingAuthorityEvents(eventOutbox, { consumerId }).length === 0,
          deduplicated: result.deduplicated,
          reason: result.reason,
        };
      },
    },
  };
  const dispatchAuthorityEvents = createAuthorityEventDispatcher({
    runNewOperation: (operation) => operation(),
    consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET,
    resolveBot: () => bot,
    sendEvent: (eventName, data) => {
      sent.push({ event: eventName, data });
      return true;
    },
  });
  const commit = createTurnLifecycleBridge({
    resolveBot: () => bot,
    dispatchAuthorityEvents,
    persistenceScope: null,
  });
  const event = {
    userId: "u1",
    sessionId: "s-deduplicated-ack",
    turnScopeId: "turn-deduplicated-ack",
    commandId: "command-deduplicated-ack",
    causationId: "command-deduplicated-ack",
    eventType: TURN_EVENT.ACTION_ACCEPTED,
    ...createAcceptedAgentExecutionIdentity({ turnScopeId: "turn-deduplicated-ack" }),
    phase: TURN_PHASE.ACTION,
    action: "send",
    presentationMessageId: "presentation-deduplicated-ack",
    sessionCaller: SESSION_CALLER.USER,
    userMessage: {
      userMessageId: "user-message-deduplicated-ack",
      content: "hello",
      messageOrigin: "natural",
    },
  };

  const first = await commit(event);
  const replay = await commit(event);

  assert.equal(first.applied, true);
  assert.equal(replay.deduplicated, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.event, TURN_LIFECYCLE_WIRE_EVENT);
  assert.equal(sent[0]?.data?.causality?.commandId, event.commandId);
  assert.equal(sent[0]?.data?.identity?.eventId, first.envelope.identity.eventId);
  assert.equal(
    listPendingAuthorityEvents(eventOutbox, { consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET })
      .length,
    0,
  );
});
