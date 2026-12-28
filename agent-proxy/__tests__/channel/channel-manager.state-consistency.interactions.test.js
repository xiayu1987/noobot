/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { ChannelManager } from "../../src/channel/channel-manager.js";
import { createChannelKey } from "../../src/shared/utils.js";
import { CHANNEL_ACTIVITY_PHASE } from "../../src/shared/constants.js";
import {
  canonicalInteractionRequest,
  createMockSocket,
  getEvent,
  listEvents,
  reconnectControl,
} from "./channel-manager.state-consistency.test-helpers.js";
import { TURN_EVENT } from "@noobot/session-protocol";
import {
  AGENT_COMMAND,
  AGENT_COMMAND_RECEIPT_OUTCOME,
  AGENT_TRANSPORT_EVENT,
  createAgentCommandReceipt,
  createInteractionResponseCommand,
} from "@noobot/agent-transport-protocol";
import { rootCommandIdentity } from "../shared/command-identity.js";
import { INTERACTION_EVENT_TYPE } from "@noobot/event-protocol";
import { authoritativeLifecycle } from "./channel-manager.state-consistency.reconnect.fixtures.js";

const hasPendingRequest = (replayBatch, requestId) =>
  replayBatch?.pendingInteractions?.some((item) => item?.payload?.requestId === requestId) === true;

function interactionResponse({
  sessionId,
  dialogProcessId,
  turnScopeId,
  requestId,
  response = { confirmed: true },
}) {
  return createInteractionResponseCommand({
    identity: rootCommandIdentity(AGENT_COMMAND.INTERACTION_RESPONSE, {
      sessionId,
      dialogProcessId,
      turnScopeId,
    }),
    interaction: { requestId, response },
  });
}

test("interaction_request resolved by one client should be consistent across all clients", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, { userId: "user-1", sessionId: "session-1" });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;
  channel.transport.socket = {
    readyState: 1,
    sent: [],
    send(raw) {
      this.sent.push(String(raw || ""));
    },
  };

  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      requestId: "req-1",
      sessionId: "session-1",
      dialogProcessId: "dp-1",
      turnScopeId: "turn-1",
      sequence: 2,
      content: "confirm",
    }),
  );

  const clientA = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });
  const clientB = createMockSocket({ apiKey: "api-key-2", userId: "user-1" });

  manager.handleReconnect(
    clientA,
    reconnectControl({
      sessionId: "session-1",
    }),
  );
  manager.handleReconnect(
    clientB,
    reconnectControl({
      sessionId: "session-1",
    }),
  );

  const beforeResolveA = JSON.stringify(getEvent(clientA, "reconnect_data")?.data || {});
  const beforeResolveB = JSON.stringify(getEvent(clientB, "reconnect_data")?.data || {});
  assert.equal(beforeResolveA.includes("__agentProxyPendingInteraction"), false);
  assert.equal(beforeResolveB.includes("__agentProxyPendingInteraction"), false);
  for (const data of [
    getEvent(clientA, "reconnect_data")?.data,
    getEvent(clientB, "reconnect_data")?.data,
  ]) {
    assert.equal(hasPendingRequest(data?.sessions?.[0]?.replayBatch, "req-1"), true);
  }

  const command = interactionResponse({
    sessionId: "session-1",
    dialogProcessId: "dp-1",
    turnScopeId: "turn-1",
    requestId: "req-1",
  });
  const forwarded = manager.forwardToUpstream(channel, command);
  assert.equal(forwarded, true, "interaction_response should be forwarded");
  const { requestId } = command.interaction;
  function receiveReceipt(outcome, error, responseCommand = command) {
    manager.handleUpstreamMessage(
      channel,
      JSON.stringify({
        event: AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT,
        data: createAgentCommandReceipt({
          command: responseCommand,
          outcome,
          error,
          occurredAt: new Date().toISOString(),
        }),
      }),
    );
  }
  assert.equal(channel.pendingInteractionRequests.has(requestId), true);
  const wrongTurn = interactionResponse({ ...command.identity, turnScopeId: "other", requestId });
  assert.throws(
    () => receiveReceipt(AGENT_COMMAND_RECEIPT_OUTCOME.COMPLETED, undefined, wrongTurn),
    /interaction_receipt_identity_mismatch/,
  );
  assert.equal(channel.pendingInteractionRequests.has(requestId), true);
  receiveReceipt(AGENT_COMMAND_RECEIPT_OUTCOME.FAILED, { code: "rejected", message: "Rejected" });
  assert.equal(channel.pendingInteractionRequests.has(requestId), true);
  receiveReceipt(AGENT_COMMAND_RECEIPT_OUTCOME.COMPLETED);

  const clientBAfterResolve = createMockSocket({ apiKey: "api-key-2", userId: "user-1" });
  manager.handleReconnect(
    clientBAfterResolve,
    reconnectControl({
      sessionId: "session-1",
    }),
  );
  const afterResolve = JSON.stringify(getEvent(clientBAfterResolve, "reconnect_data")?.data || {});
  assert.equal(
    afterResolve.includes("__agentProxyPendingInteraction"),
    false,
    "resolved interaction should not be replayed to any client",
  );
  const resolvedSession = getEvent(clientBAfterResolve, "reconnect_data")?.data?.sessions?.[0];
  assert.equal(hasPendingRequest(resolvedSession?.replayBatch, "req-1"), false);
  assert.equal("conversationStates" in resolvedSession, false);
});

test("interaction_pending channel_state carries state only; interaction events own request payloads", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-snapshot" });
  const channel = manager.ensureChannel(channelKey, {
    userId: "user-1",
    sessionId: "session-snapshot",
  });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;
  const client = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });
  manager.attachSubscriber(channel, client);
  client.sentEvents = [];

  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      requestId: "req-a",
      sessionId: "session-snapshot",
      dialogProcessId: "dp-snapshot",
      turnScopeId: "turn-snapshot",
      sequence: 2,
      content: "first",
    }),
  );
  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      requestId: "req-b",
      sessionId: "session-snapshot",
      dialogProcessId: "dp-snapshot",
      turnScopeId: "turn-snapshot",
      sequence: 3,
      content: "second",
    }),
  );

  const stateEvents = listEvents(client, "channel_state");
  assert.equal(stateEvents.length, 2);
  const latestState = stateEvents.at(-1);
  assert.equal(latestState?.data?.state, "interaction_pending");
  assert.equal("pendingInteraction" in latestState.data, false);
  assert.equal("pendingInteractions" in latestState.data, false);
  assert.equal("pendingRequestIds" in latestState.data, false);
  assert.deepEqual([...channel.pendingInteractionRequests.keys()], ["req-a", "req-b"]);
});

test("failed interaction lifecycle closes the pending request across proxy and reconnect", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-timeout" });
  const channel = manager.ensureChannel(channelKey, {
    userId: "user-1",
    sessionId: "session-timeout",
  });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;
  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      requestId: "req-timeout",
      sessionId: "session-timeout",
      dialogProcessId: "dp-timeout",
      turnScopeId: "turn-timeout",
      content: "confirm",
    }),
  );
  assert.equal(channel.pendingInteractionRequests.has("req-timeout"), true);

  const terminal = manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      requestId: "req-timeout",
      sessionId: "session-timeout",
      dialogProcessId: "dp-timeout",
      turnScopeId: "turn-timeout",
      content: "confirm",
      lifecycle: "failed",
      resolvedBy: "system",
      interactionData: { reason: "timeout" },
      sequence: 2,
    }),
  );
  assert.ok(terminal);
  assert.equal(channel.pendingInteractionRequests.has("req-timeout"), false);
  assert.equal(
    channel.conversationStateByScope.get(JSON.stringify(["session-timeout", "turn-timeout"]))
      ?.state,
    "sending",
  );

  const client = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });
  manager.handleReconnect(client, reconnectControl({ sessionId: "session-timeout" }));
  const replay = getEvent(client, "reconnect_data")?.data?.sessions?.[0]?.replayBatch;
  assert.equal(hasPendingRequest(replay, "req-timeout"), false);
});

test("resolving one concurrent interaction atomically publishes the remaining pending snapshot", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-concurrent" });
  const channel = manager.ensureChannel(channelKey, {
    userId: "user-1",
    sessionId: "session-concurrent",
  });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;
  channel.transport.socket = {
    readyState: 1,
    sent: [],
    send(raw) {
      this.sent.push(String(raw || ""));
    },
  };
  const client = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });
  manager.attachSubscriber(channel, client);
  client.sentEvents = [];

  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      requestId: "req-a",
      sessionId: "session-concurrent",
      dialogProcessId: "dp-concurrent",
      turnScopeId: "turn-concurrent",
      sequence: 2,
      content: "first concurrent confirmation",
    }),
  );
  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      requestId: "req-b",
      sessionId: "session-concurrent",
      dialogProcessId: "dp-concurrent",
      turnScopeId: "turn-concurrent",
      sequence: 3,
      content: "second concurrent confirmation",
    }),
  );
  const stateEventsBeforeResponse = listEvents(client, "channel_state").length;
  const command = interactionResponse({
    sessionId: "session-concurrent",
    dialogProcessId: "dp-concurrent",
    turnScopeId: "turn-concurrent",
    requestId: "req-a",
  });
  const forwarded = manager.forwardToUpstream(channel, command);

  assert.equal(forwarded, true);
  const { requestId } = command.interaction;
  function receiveReceipt(outcome, error) {
    manager.handleUpstreamMessage(
      channel,
      JSON.stringify({
        event: AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT,
        data: createAgentCommandReceipt({
          command,
          outcome,
          error,
          occurredAt: new Date().toISOString(),
        }),
      }),
    );
  }
  assert.equal(channel.pendingInteractionRequests.has(requestId), true);
  receiveReceipt(AGENT_COMMAND_RECEIPT_OUTCOME.FAILED, { code: "rejected", message: "Rejected" });
  assert.equal(channel.pendingInteractionRequests.has(requestId), true);
  receiveReceipt(AGENT_COMMAND_RECEIPT_OUTCOME.COMPLETED);
  const stateEventsAfterResponse = listEvents(client, "channel_state");
  assert.equal(stateEventsAfterResponse.length, stateEventsBeforeResponse + 1);
  const latestState = stateEventsAfterResponse.at(-1);
  assert.equal(latestState?.data?.state, "interaction_pending");
  assert.equal(latestState?.data?.sourceEvent, "interaction.response");
  assert.equal("pendingRequestIds" in latestState.data, false);
  assert.equal("pendingInteraction" in latestState.data, false);
  assert.equal(channel.pendingInteractionRequests.has("req-a"), false);
  assert.equal(channel.pendingInteractionRequests.has("req-b"), true);
});

test("channel_state snapshot never duplicates the pending interaction payload", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-1" });
  const channel = manager.ensureChannel(channelKey, { userId: "user-1", sessionId: "session-1" });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;

  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      requestId: "req-snapshot",
      sessionId: "session-1",
      dialogProcessId: "dp-snapshot",
      turnScopeId: "turn-snapshot",
      interactionType: "confirm",
      content: "confirm snapshot",
      sequence: 8,
    }),
  );

  const client = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });
  manager.attachSubscriber(channel, client);
  const stateEvents = listEvents(client, "channel_state");
  const interactionPendingState = stateEvents.find(
    (eventItem) => eventItem?.data?.state === "interaction_pending",
  );
  assert.ok(interactionPendingState);
  assert.equal("pendingInteraction" in interactionPendingState.data, false);
  assert.equal("pendingInteractions" in interactionPendingState.data, false);
});

test("workflow child terminal events cannot discard a pending interaction owned by the root channel", async () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "root-session" });
  const channel = manager.ensureChannel(channelKey, {
    userId: "user-1",
    sessionId: "root-session",
    turnScopeId: "root-turn",
  });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;

  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      requestId: "req-child",
      sessionId: "child-session",
      parentSessionId: "root-session",
      dialogProcessId: "child-dialog",
      turnScopeId: "root-turn",
      content: "confirm child action",
      sequence: 49,
    }),
  );
  manager.pushChannelEvent(
    channel,
    "turn_lifecycle",
    authoritativeLifecycle({
      eventId: "sibling-terminal",
      eventType: TURN_EVENT.COMPLETED,
      sessionId: "sibling-session",
      parentSessionId: "root-session",
      dialogProcessId: "sibling-dialog",
      turnScopeId: "workflow-node-turn",
      sequence: 50,
      revision: 1,
    }),
  );

  assert.equal(channel.retention.phase, "active");
  assert.equal(channel.activity.phase, "running");
  assert.equal(channel.pendingInteractionRequests.has("req-child"), true);

  const client = createMockSocket({ apiKey: "api-key-1", userId: "user-1" });
  await manager.handleReconnect(
    client,
    reconnectControl({
      sessionId: "root-session",
    }),
  );

  const reconnectData = getEvent(client, "reconnect_data");
  const rootSession = reconnectData?.data?.sessions?.find(
    (item) => item?.sessionId === "root-session",
  );
  const childInteraction = rootSession?.replayBatch?.pendingInteractions?.find(
    (item) => item?.payload?.requestId === "req-child",
  );
  assert.equal(childInteraction?.payload?.dialogProcessId, "child-dialog");
  assert.equal("conversationStates" in rootSession, false);
});

test("shared turn IDs keep independent states and only the terminal child loses its requests", async () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channel = manager.ensureChannel(createChannelKey({ userId: "user-1", sessionId: "root" }));
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;
  const child = {
    sessionId: "child",
    parentSessionId: "root",
    turnScopeId: "shared",
    dialogProcessId: "child-dialog",
  };
  const push = (requestId, scope) =>
    manager.pushChannelEvent(
      channel,
      INTERACTION_EVENT_TYPE.REQUEST,
      canonicalInteractionRequest({ requestId, ...scope }),
    );
  push("root-action", { sessionId: "root", turnScopeId: "shared", dialogProcessId: "root-dialog" });
  push("first", child);
  push("second", child);
  assert.throws(
    () =>
      push("first", {
        ...child,
        sessionId: "sibling",
        lifecycle: "failed",
        resolvedBy: "system",
        sequence: 2,
      }),
    /interaction_lifecycle_identity_mismatch/,
  );
  assert.equal(channel.pendingInteractionRequests.has("first"), true);
  push("first", { ...child, lifecycle: "failed", resolvedBy: "system", sequence: 2 });
  const states = () =>
    manager
      .buildChannelStateSnapshot(channel)
      .map(({ data }) => data)
      .filter((state) => state.turnScopeId === "shared");
  assert.deepEqual(
    states()
      .map(({ sessionId, state }) => [sessionId, state])
      .sort(),
    [
      ["child", "interaction_pending"],
      ["root", "interaction_pending"],
    ],
  );
  assert.equal(states().find((item) => item.sessionId === "child").parentSessionId, "root");
  manager.pushChannelEvent(
    channel,
    "turn_lifecycle",
    authoritativeLifecycle({
      ...child,
      eventId: "child-terminal",
      eventType: TURN_EVENT.COMPLETED,
      sequence: 1,
      revision: 1,
    }),
  );
  assert.deepEqual([...channel.pendingInteractionRequests.keys()], ["root-action"]);
  push("second", { ...child, lifecycle: "failed", resolvedBy: "system", sequence: 3 });
  assert.equal(states().find((item) => item.sessionId === "child").state, "completed");
  assert.equal(channel.activity.phase, CHANNEL_ACTIVITY_PHASE.RUNNING);
  const socket = createMockSocket();
  await manager.handleReconnect(socket, reconnectControl({ sessionId: "root" }));
  const [session] = getEvent(socket, "reconnect_data").data.sessions;
  assert.deepEqual(
    session.replayBatch.pendingInteractions.map(({ payload }) => payload.requestId),
    ["root-action"],
  );
});

test("root retention starts when the last outstanding child interaction ends", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channel = manager.ensureChannel(createChannelKey({ userId: "user-1", sessionId: "root" }));
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;
  const child = {
    sessionId: "child",
    parentSessionId: "root",
    turnScopeId: "shared",
    dialogProcessId: "child-dialog",
  };
  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({ ...child, requestId: "pending" }),
  );
  const complete = (scope) =>
    manager.pushChannelEvent(
      channel,
      "turn_lifecycle",
      authoritativeLifecycle({
        ...scope,
        eventId: scope.sessionId + "-done",
        eventType: TURN_EVENT.COMPLETED,
        sequence: 1,
        revision: 1,
      }),
    );
  complete({ sessionId: "root", turnScopeId: "shared", dialogProcessId: "root-dialog" });
  assert.equal(channel.activity.phase, CHANNEL_ACTIVITY_PHASE.RUNNING);
  assert.equal(channel.pendingInteractionRequests.size, 1);
  complete(child);
  assert.equal(channel.activity.phase, CHANNEL_ACTIVITY_PHASE.IDLE);
  assert.equal(channel.retention.terminalStatus, "completed");
  assert.equal(channel.pendingInteractionRequests.size, 0);
});

test("workflow child terminal state does not own root channel retention", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "root-session" });
  const channel = manager.ensureChannel(channelKey, {
    userId: "user-1",
    sessionId: "root-session",
  });
  channel.activity.phase = CHANNEL_ACTIVITY_PHASE.RUNNING;

  manager.pushChannelEvent(
    channel,
    "turn_lifecycle",
    authoritativeLifecycle({
      eventId: "child-terminal",
      eventType: TURN_EVENT.COMPLETED,
      sessionId: "child-session",
      parentSessionId: "root-session",
      dialogProcessId: "child-dialog",
      turnScopeId: "child-turn",
      sequence: 10,
      revision: 1,
    }),
  );

  assert.equal(channel.activity.phase, "running");
  assert.equal(channel.retention.phase, "active");
  assert.equal(
    channel.conversationStateByScope.get(JSON.stringify(["child-session", "child-turn"]))?.state,
    "completed",
  );
});

test("authoritative terminal lifecycle closes pending interactions for the same turn", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channel = manager.ensureChannel(
    createChannelKey({ userId: "user-1", sessionId: "session-terminal" }),
    {
      userId: "user-1",
      sessionId: "session-terminal",
    },
  );
  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      requestId: "req-terminal",
      sessionId: "session-terminal",
      dialogProcessId: "dp-terminal",
      turnScopeId: "turn-terminal",
      interactionType: "confirm",
      content: "confirm",
      sequence: 2,
    }),
  );
  manager.pushChannelEvent(
    channel,
    "turn_lifecycle",
    authoritativeLifecycle({
      eventId: "terminal-1",
      eventType: "turn.completed",
      sessionId: "session-terminal",
      turnScopeId: "turn-terminal",
      dialogProcessId: "dp-terminal",
      presentationMessageId: "message-terminal",
      revision: 3,
      sequence: 3,
      phase: "completion",
      state: "completed",
      action: "send",
      executionState: "completed",
      summaryVersion: 1,
      completionCommitId: "terminal-commit",
      capabilities: { actionLocked: false, canStop: false },
    }),
  );
  assert.equal(channel.pendingInteractionRequests.has("req-terminal"), false);
  assert.equal(manager.getChannelByRequestId("req-terminal"), null);
});

test("invalid upstream interaction_request is rejected at the entry with no journal, route, pending, or state side effects", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channel = manager.ensureChannel(
    createChannelKey({ userId: "user-1", sessionId: "session-invalid" }),
    {
      userId: "user-1",
      sessionId: "session-invalid",
    },
  );
  const invalidRequest = canonicalInteractionRequest({
    requestId: "req-invalid",
    sessionId: "session-invalid",
    dialogProcessId: "dp-invalid",
    turnScopeId: "turn-invalid",
  });
  delete invalidRequest.payload.requestId;
  assert.throws(
    () =>
      manager.handleUpstreamMessage(
        channel,
        JSON.stringify({ event: INTERACTION_EVENT_TYPE.REQUEST, data: invalidRequest }),
      ),
    TypeError,
  );
  assert.equal(channel.eventJournal.events.length, 0);
  assert.equal(channel.pendingInteractionRequests.has("req-invalid"), false);
  assert.equal(manager.getChannelByRequestId("req-invalid"), null);
  assert.equal(
    channel.conversationStateByScope.has(JSON.stringify(["session-invalid", "turn-invalid"])),
    false,
  );
});

test("only an authoritative lifecycle envelope projects conversation state", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channel = manager.ensureChannel(
    createChannelKey({ userId: "user-1", sessionId: "session-authority" }),
    {
      userId: "user-1",
      sessionId: "session-authority",
    },
  );
  manager.pushChannelEvent(
    channel,
    "turn_lifecycle",
    authoritativeLifecycle({
      eventId: "authority-1",
      eventType: "turn.processing_started",
      sessionId: "session-authority",
      turnScopeId: "turn-authority",
      dialogProcessId: "dp-authority",
      presentationMessageId: "message-authority",
      revision: 1,
      sequence: 1,
      state: "processing",
      phase: "processing",
    }),
  );
  assert.equal(
    channel.conversationStateByScope.get(JSON.stringify(["session-authority", "turn-authority"]))
      ?.state,
    "sending",
  );
});

test("interaction_response should resolve channel by pending requestId", () => {
  const manager = new ChannelManager({ OPEN: 1 });
  const channelKey = createChannelKey({ userId: "user-1", sessionId: "session-resolve" });
  const channel = manager.ensureChannel(channelKey, {
    userId: "user-1",
    sessionId: "session-resolve",
  });

  manager.pushChannelEvent(
    channel,
    INTERACTION_EVENT_TYPE.REQUEST,
    canonicalInteractionRequest({
      requestId: "req-resolve",
      sessionId: "session-resolve",
      dialogProcessId: "dp-resolve",
      turnScopeId: "turn-resolve",
      content: "confirm",
      sequence: 1,
    }),
  );

  const resolvedChannel = manager.resolveChannelFromSocketMessage(
    createMockSocket({ apiKey: "api-key-2", userId: "user-1" }),
    interactionResponse({
      sessionId: "session-resolve",
      dialogProcessId: "dp-resolve",
      turnScopeId: "turn-resolve",
      requestId: "req-resolve",
    }),
  );

  assert.equal(resolvedChannel, channel);
});
