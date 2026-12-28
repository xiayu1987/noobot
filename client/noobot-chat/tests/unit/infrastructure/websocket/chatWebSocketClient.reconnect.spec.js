/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { createChatWebSocketClient } from "../../../../src/infrastructure/websocket/chatWebSocketClient.js";
import { StreamEventEnum } from "../../../../src/modules/chat/model/chatConstants.js";
import { MESSAGE_EVENT_WIRE_EVENT } from "@noobot/event-protocol/message-event";
import { createExecutionQueryEnvelope } from "@noobot/event-protocol/execution-query";
import {
  createTurnLifecycleEnvelope,
  EXECUTION_QUERY_COMMAND,
  EXECUTION_SNAPSHOT_WIRE_EVENT,
  deriveAgentExecutionId,
  TURN_EVENT,
  TURN_PHASE,
  TURN_STATE,
} from "@noobot/session-protocol";
import {
  AGENT_COMMAND,
  AGENT_COMMAND_RECEIPT_OUTCOME,
  AGENT_TRANSPORT_EVENT,
  AGENT_TRANSPORT_ERROR_CODE,
  createAgentCommandReceipt,
  createAgentTransportError,
  createExecutionQueryCommand,
  ROOT_PARENT_SESSION_ID,
} from "@noobot/agent-transport-protocol";
import { canonicalMessageEvent } from "../../modules/chat/helpers/messageEventFixture.js";
import {
  MockWebSocket,
  emitReconnectComplete,
  rootCommandIdentity,
  setupWebSocketTestHooks,
  streamCommand,
  turnLifecycleProtocolEvent,
} from "./chatWebSocketClientTestFixtures.js";

setupWebSocketTestHooks();

function emitCompletedCommand(socket, commandId, sessionId, turnScopeId) {
  socket.emitChannel(
    sessionId,
    AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT,
    createAgentCommandReceipt({
      command: {
        commandId,
        commandType: AGENT_COMMAND.SEND,
        identity: { sessionId, turnScopeId },
      },
      outcome: AGENT_COMMAND_RECEIPT_OUTCOME.COMPLETED,
      occurredAt: "2026-01-01T00:00:00.000Z",
    }),
  );
}

function messageEvent(overrides = {}) {
  return canonicalMessageEvent({
    eventType: "llm_delta",
    presentationMessageId: "stream-message",
    text: "",
    ...overrides,
  });
}

describe("chatWebSocketClient reconnect and event dispatch", () => {
  it("reuses the bootstrap socket for the initial reconnect handshake", async () => {
    const client = createChatWebSocketClient({
      resolveWebSocketUrl: () => "ws://test",
    });
    client.connect();
    const bootstrapSocket = MockWebSocket.instances[0];

    const reconnectPromise = client.reconnect({
      identity: {
        sessionId: "s-1",
        parentSessionId: ROOT_PARENT_SESSION_ID,
      },
      knownLifecycleSequenceMap: { "s-1": 12 },
      onReconnectData: vi.fn(),
    });

    expect(MockWebSocket.instances).toHaveLength(1);
    expect(bootstrapSocket.sent).toHaveLength(1);
    expect(JSON.parse(bootstrapSocket.sent[0])).toMatchObject({
      action: "reconnect",
      identity: { sessionId: "s-1" },
      knownLifecycleSequenceMap: { "s-1": 12 },
    });
    emitReconnectComplete(bootstrapSocket, 0);
    await reconnectPromise;
  });

  it("keeps restored-session live events subscribed after reconnect completes", async () => {
    const onReconnectData = vi.fn();
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const reconnectPromise = client.reconnect({
      identity: {
        sessionId: "s-live-replay",
        parentSessionId: ROOT_PARENT_SESSION_ID,
      },
      knownLifecycleSequenceMap: {},
      onReconnectData,
    });
    const socket = MockWebSocket.instances[0];
    socket.onopen?.();

    emitReconnectComplete(socket, 1);
    await reconnectPromise;
    const thinkingEvent = canonicalMessageEvent({
      eventId: "thinking-live-replay",
      eventType: "thinking",
      sessionId: "s-live-replay",
      turnScopeId: "turn-live-replay",
      presentationMessageId: "message-live-replay",
      sequence: 2,
      text: "continued thinking",
    });
    const contentEvent = canonicalMessageEvent({
      eventId: "content-live-replay",
      eventType: "llm_delta",
      sessionId: "s-live-replay",
      turnScopeId: "turn-live-replay",
      presentationMessageId: "message-live-replay",
      sequence: 3,
      text: "continued answer",
    });
    socket.emitChannel("s-live-replay", MESSAGE_EVENT_WIRE_EVENT, thinkingEvent);
    socket.emitChannel("s-live-replay", MESSAGE_EVENT_WIRE_EVENT, contentEvent);

    expect(onReconnectData).toHaveBeenNthCalledWith(1, {
      event: MESSAGE_EVENT_WIRE_EVENT,
      channelSessionId: "s-live-replay",
      data: thinkingEvent,
    });
    expect(onReconnectData).toHaveBeenNthCalledWith(2, {
      event: MESSAGE_EVENT_WIRE_EVENT,
      channelSessionId: "s-live-replay",
      data: contentEvent,
    });
  });

  it("rejects a failed reconnect transaction without closing the shared transport", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const reconnectPromise = client.reconnect({
      identity: {
        sessionId: "s-failed-reconnect",
        parentSessionId: ROOT_PARENT_SESSION_ID,
      },
      knownLifecycleSequenceMap: {},
    });
    const socket = MockWebSocket.instances[0];
    const command = streamCommand({ sessionId: "s-failed-reconnect", turnScopeId: "turn-1" });
    const pendingCommand = client.requestJson(command, { expectedEvents: [] });

    socket.emit(
      AGENT_TRANSPORT_EVENT.ERROR,
      createAgentTransportError({
        code: AGENT_TRANSPORT_ERROR_CODE.RECONNECT_FAILED,
        message: "reconnect failed",
        identity: { sessionId: "s-failed-reconnect" },
        occurredAt: "2026-01-01T00:00:00.000Z",
      }),
    );

    await expect(reconnectPromise).rejects.toMatchObject({
      message: "reconnect failed",
      code: AGENT_TRANSPORT_ERROR_CODE.RECONNECT_FAILED,
    });
    expect(socket.readyState).toBe(MockWebSocket.OPEN);
    expect(client.getActiveSocket()).toBe(socket);
    expect(client.getTransportStatus().hasSocket).toBe(true);
    client.sendJson(command);
    expect(JSON.parse(socket.sent.at(-1))).toEqual(command);
    emitCompletedCommand(socket, command.commandId, "s-failed-reconnect", "turn-1");
    await expect(pendingCommand).resolves.toMatchObject({
      event: AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT,
    });
    client.dispose();
    expect(socket.readyState).toBe(MockWebSocket.CLOSED);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps a send stream alive when another session's reconnect fails", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const command = streamCommand({ sessionId: "sending-session", turnScopeId: "sending-turn" });
    const streamPromise = client.stream(command);
    const socket = MockWebSocket.instances[0];
    const reconnectPromise = client.reconnect({
      identity: { sessionId: "other-session", parentSessionId: ROOT_PARENT_SESSION_ID },
      knownLifecycleSequenceMap: {},
    });
    const rejected = expect(reconnectPromise).rejects.toThrow("snapshot timed out");

    socket.emit(
      AGENT_TRANSPORT_EVENT.ERROR,
      createAgentTransportError({
        code: AGENT_TRANSPORT_ERROR_CODE.RECONNECT_FAILED,
        message: "snapshot timed out",
        identity: { sessionId: "other-session" },
        occurredAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    expect(vi.getTimerCount()).toBe(0);
    await rejected;
    expect(client.getActiveSocket()).toBe(socket);
    emitCompletedCommand(socket, command.commandId, "sending-session", "sending-turn");
    await streamPromise;
  });

  it("routes a different session's stopped turn to the lifecycle subscriber during another send", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onReconnectData = vi.fn();
    const reconnectPromise = client.reconnect({
      identity: { sessionId: "stopped-session", parentSessionId: ROOT_PARENT_SESSION_ID },
      knownLifecycleSequenceMap: {},
      onReconnectData,
    });
    const socket = MockWebSocket.instances[0];
    socket.onopen?.();
    emitReconnectComplete(socket, 1);
    await reconnectPromise;

    const onStreamEvent = vi.fn();
    const command = streamCommand({ sessionId: "sending-session", turnScopeId: "sending-turn" });
    const streamPromise = client.stream(command, onStreamEvent);
    const stopped = turnLifecycleProtocolEvent(
      createTurnLifecycleEnvelope({
        occurredAt: "2026-01-01T00:00:01.000Z",
        startedAt: "2026-01-01T00:00:00.000Z",
        finishedAt: "2026-01-01T00:00:01.000Z",
        updatedAt: "2026-01-01T00:00:01.000Z",
        eventType: TURN_EVENT.STOP_COMPLETED,
        eventId: "event-stopped",
        commandId: "stop-command",
        sessionId: "stopped-session",
        parentSessionId: ROOT_PARENT_SESSION_ID,
        turnScopeId: "stopped-turn",
        presentationMessageId: "stopped-message",
        dialogProcessId: "stopped-dialog",
        revision: 5,
        sequence: 5,
        phase: TURN_PHASE.STOP,
        state: TURN_STATE.STOP_COMPLETED,
        completionCommitId: "stopped-turn:completed",
        summaryVersion: 1,
      }),
    );

    socket.emitChannel("stopped-session", StreamEventEnum.TURN_LIFECYCLE, stopped);
    expect(onReconnectData).toHaveBeenCalledWith({
      event: StreamEventEnum.TURN_LIFECYCLE,
      channelSessionId: "stopped-session",
      data: stopped,
    });
    expect(onStreamEvent).not.toHaveBeenCalled();
    emitCompletedCommand(socket, command.commandId, "sending-session", "sending-turn");
    await streamPromise;
  });

  it("delivers child canonical live events with a business requestId while reconnect replay is running", async () => {
    const onReconnectData = vi.fn();
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const reconnectPromise = client.reconnect({
      identity: {
        sessionId: "root-session",
        parentSessionId: ROOT_PARENT_SESSION_ID,
      },
      knownLifecycleSequenceMap: {},
      onReconnectData,
    });
    const socket = MockWebSocket.instances[0];
    socket.onopen?.();
    const reconnectRequestId = JSON.parse(socket.sent[0]).requestId;
    const childEventData = canonicalMessageEvent({
      eventId: "evt-child-tool-start",
      eventType: "tool_call_start",
      sessionId: "child-session",
      turnScopeId: "workflow-node:node-1",
      presentationMessageId: "child-message",
      sequence: 1,
      parentSessionId: "root-session",
      workflowRunId: "workflow-1",
      nodeExecutionId: "node-1",
      toolCallId: "call-1",
      tool: "read_file",
    });
    childEventData.causality.commandId = "stream:original-business-turn";

    socket.emitChannel("root-session", MESSAGE_EVENT_WIRE_EVENT, childEventData);

    expect(onReconnectData).toHaveBeenCalledWith({
      event: MESSAGE_EVENT_WIRE_EVENT,
      channelSessionId: "root-session",
      data: childEventData,
    });

    socket.emit(StreamEventEnum.RECONNECT_COMPLETE, {
      requestId: reconnectRequestId,
      totalSessions: 1,
    });
    await reconnectPromise;
  });

  it("does not use an inner message-event sequence as the reconnect transport cursor", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const reconnectPromise = client.reconnect({
      identity: {
        sessionId: "root-session",
        parentSessionId: ROOT_PARENT_SESSION_ID,
      },
      knownLifecycleSequenceMap: {},
      onReconnectData: vi.fn(),
    });
    const socket = MockWebSocket.instances[0];
    socket.onopen?.();

    socket.emitChannel(
      "root-session",
      MESSAGE_EVENT_WIRE_EVENT,
      canonicalMessageEvent({
        eventId: "child-tool-99",
        eventType: "tool_call_start",
        sessionId: "child-session",
        turnScopeId: "workflow-node:node-1",
        presentationMessageId: "child-message",
        sequence: 99,
        parentSessionId: "root-session",
        workflowRunId: "workflow-1",
        nodeExecutionId: "node-1",
        toolCallId: "call-99",
        tool: "read_file",
      }),
    );

    emitReconnectComplete(socket, 1);
    await reconnectPromise;
  });

  it("does not duplicate live events while an active stream owns the turn", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onStreamEvent = vi.fn();
    const onReconnectData = vi.fn();
    const streamPromise = client.stream(
      streamCommand({
        sessionId: "s-live-owner",
        turnScopeId: "turn-live-owner",
      }),
      onStreamEvent,
    );
    const socket = MockWebSocket.instances[0];
    const streamRequestId = JSON.parse(socket.sent[0]).commandId;
    const reconnectPromise = client.reconnect({
      identity: {
        sessionId: "s-live-owner",
        parentSessionId: ROOT_PARENT_SESSION_ID,
      },
      knownLifecycleSequenceMap: {},
      onReconnectData,
    });

    emitReconnectComplete(socket, 1);
    await reconnectPromise;
    const ownedEvent = messageEvent({
      eventId: "owned-message",
      sessionId: "s-live-owner",
      turnScopeId: "turn-live-owner",
      text: "owned by stream",
    });
    socket.emitChannel("s-live-owner", MESSAGE_EVENT_WIRE_EVENT, ownedEvent);

    expect(onStreamEvent).toHaveBeenCalledWith({
      event: MESSAGE_EVENT_WIRE_EVENT,
      channelSessionId: "s-live-owner",
      data: ownedEvent,
    });
    expect(onReconnectData).not.toHaveBeenCalled();

    emitCompletedCommand(socket, streamRequestId, "s-live-owner", "turn-live-owner");
    await streamPromise;
  });

  it("routes run events to the active stream while reconnect control is still in flight", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onStreamEvent = vi.fn();
    const onReconnectData = vi.fn();
    const overlapCommand = streamCommand({ sessionId: "s-overlap", turnScopeId: "turn-overlap" });
    const streamPromise = client.stream(overlapCommand, onStreamEvent);
    const socket = MockWebSocket.instances[0];
    const reconnectPromise = client.reconnect({
      identity: {
        sessionId: "s-overlap",
        parentSessionId: ROOT_PARENT_SESSION_ID,
      },
      knownLifecycleSequenceMap: {},
      onReconnectData,
    });
    const reconnectRequestId = JSON.parse(socket.sent[1]).requestId;

    const overlapLifecycle = turnLifecycleProtocolEvent(
      createTurnLifecycleEnvelope({
        occurredAt: "2026-01-01T00:00:00.000Z",
        startedAt: "2026-01-01T00:00:00.000Z",
        finishedAt: "",
        updatedAt: "2026-01-01T00:00:00.000Z",
        eventType: TURN_EVENT.ACTION_ACCEPTED,
        eventId: "lifecycle-overlap-1",
        commandId: overlapCommand.commandId,
        sessionId: "s-overlap",
        parentSessionId: ROOT_PARENT_SESSION_ID,
        turnScopeId: "turn-overlap",
        presentationMessageId: "presentation-overlap",
        dialogProcessId: "dp-overlap",
        revision: 1,
        sequence: 1,
        phase: TURN_PHASE.ACTION,
        state: TURN_STATE.ACTION_REQUESTING,
      }),
    );
    socket.emitChannel("s-overlap", StreamEventEnum.TURN_LIFECYCLE, overlapLifecycle);
    const overlapMessage = messageEvent({
      eventId: "overlap-message",
      sessionId: "s-overlap",
      turnScopeId: "turn-overlap",
      text: "run is active",
    });
    socket.emitChannel("s-overlap", MESSAGE_EVENT_WIRE_EVENT, overlapMessage);

    expect(onStreamEvent).toHaveBeenCalledWith({
      event: StreamEventEnum.TURN_LIFECYCLE,
      channelSessionId: "s-overlap",
      data: overlapLifecycle,
    });
    expect(onStreamEvent).toHaveBeenCalledWith({
      event: MESSAGE_EVENT_WIRE_EVENT,
      channelSessionId: "s-overlap",
      data: overlapMessage,
    });
    expect(onReconnectData).not.toHaveBeenCalled();

    socket.emit(StreamEventEnum.RECONNECT_COMPLETE, {
      requestId: reconnectRequestId,
      totalSessions: 1,
    });
    await reconnectPromise;
    expect(onStreamEvent).toHaveBeenCalledTimes(2);

    emitCompletedCommand(socket, overlapCommand.commandId, "s-overlap", "turn-overlap");
    await streamPromise;
  });

  it("multiplexes reconnect on the active stream socket without opening another connection", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onEvent = vi.fn();
    const streamPromise = client.stream(
      streamCommand({ sessionId: "s-1", turnScopeId: "turn-1" }),
      onEvent,
    );
    const socket = MockWebSocket.instances[0];
    const streamRequestId = JSON.parse(socket.sent[0]).commandId;

    const reconnectPromise = client.reconnect({
      identity: {
        sessionId: "s-1",
        parentSessionId: ROOT_PARENT_SESSION_ID,
      },
      knownLifecycleSequenceMap: {},
    });
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(JSON.parse(socket.sent[1])).toMatchObject({
      action: "reconnect",
      identity: { sessionId: "s-1" },
    });
    expect(JSON.parse(socket.sent[1])).not.toHaveProperty("currentTurnScopeId");
    emitReconnectComplete(socket, 1);
    await reconnectPromise;
    emitCompletedCommand(socket, streamRequestId, "s-1", "turn-1");

    await expect(streamPromise).resolves.toBeUndefined();
    expect(socket.readyState).toBe(MockWebSocket.OPEN);
  });

  it("retires the previous stream socket when reconnect replaces it", async () => {
    const client = createChatWebSocketClient({
      resolveWebSocketUrl: () => "ws://test",
    });
    client.connect();
    const streamSocket = MockWebSocket.instances[0];
    const onEvent = vi.fn();
    const streamPromise = client.stream(
      streamCommand({ sessionId: "s-1", turnScopeId: "turn-1" }),
      onEvent,
    );
    const streamRequestId = JSON.parse(streamSocket.sent[0]).commandId;
    streamSocket.readyState = MockWebSocket.CLOSING;

    const reconnectPromise = client.reconnect({
      identity: {
        sessionId: "s-1",
        parentSessionId: ROOT_PARENT_SESSION_ID,
      },
      knownLifecycleSequenceMap: {},
      onReconnectData: vi.fn(),
    });
    const reconnectSocket = MockWebSocket.instances[1];
    expect(MockWebSocket.instances).toHaveLength(2);
    reconnectSocket.onopen?.();
    emitReconnectComplete(reconnectSocket, 1);
    await reconnectPromise;

    expect(streamSocket.readyState).toBe(MockWebSocket.CLOSED);
    expect(reconnectSocket.readyState).toBe(MockWebSocket.OPEN);
    const continuedEvent = messageEvent({
      eventId: "continued-message",
      sessionId: "s-1",
      turnScopeId: "turn-1",
      text: "continued",
    });
    reconnectSocket.emitChannel("s-1", MESSAGE_EVENT_WIRE_EVENT, continuedEvent);
    emitCompletedCommand(reconnectSocket, streamRequestId, "s-1", "turn-1");
    await expect(streamPromise).resolves.toBeUndefined();
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: MESSAGE_EVENT_WIRE_EVENT,
        data: continuedEvent,
      }),
    );
  });

  it("keeps the permanent transport dispatcher on a replacement socket", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const streamPromise = client.stream(
      streamCommand({ sessionId: "s-1", turnScopeId: "turn-1" }),
      vi.fn(),
    );
    const firstSocket = MockWebSocket.instances[0];
    const streamRequestId = JSON.parse(firstSocket.sent[0]).commandId;
    firstSocket.readyState = MockWebSocket.CLOSING;
    const reconnectPromise = client.reconnect({
      identity: {
        sessionId: "s-1",
        parentSessionId: ROOT_PARENT_SESSION_ID,
      },
      knownLifecycleSequenceMap: {},
    });
    const replacementSocket = MockWebSocket.instances[1];

    replacementSocket.onopen?.();
    emitReconnectComplete(replacementSocket, 1);
    await reconnectPromise;
    replacementSocket.emit("transport_ready", { serverInstanceId: "proxy-after-reconnect" });

    expect(client.getTransportStatus().serverInstanceId).toBe("proxy-after-reconnect");
    emitCompletedCommand(replacementSocket, streamRequestId, "s-1", "turn-1");
    await streamPromise;
  });

  it("resolves command responses through the permanent dispatcher after reconnect", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onStream = vi.fn();
    const onReconnectData = vi.fn();
    const streamPromise = client.stream(
      streamCommand({ sessionId: "s-1", turnScopeId: "turn-1" }),
      onStream,
    );
    const firstSocket = MockWebSocket.instances[0];
    const streamRequestId = JSON.parse(firstSocket.sent[0]).commandId;
    firstSocket.readyState = MockWebSocket.CLOSING;
    const reconnectPromise = client.reconnect({
      onReconnectData,
      identity: {
        sessionId: "s-1",
        parentSessionId: ROOT_PARENT_SESSION_ID,
      },
      knownLifecycleSequenceMap: {},
    });
    const replacementSocket = MockWebSocket.instances[1];

    replacementSocket.onopen?.();
    emitReconnectComplete(replacementSocket, 1);
    await reconnectPromise;
    const executionId = deriveAgentExecutionId({ turnScopeId: "turn-1" });
    const commandPromise = client.requestJson(
      createExecutionQueryCommand({
        commandType: EXECUTION_QUERY_COMMAND.SNAPSHOT_GET,
        commandId: "snapshot-after-reconnect",
        identity: rootCommandIdentity(AGENT_COMMAND.EXECUTION_SNAPSHOT_GET, { sessionId: "s-1" }),
        query: { executionId, rootExecutionId: "" },
      }),
      { expectedEvents: [EXECUTION_SNAPSHOT_WIRE_EVENT] },
    );
    const envelope = createExecutionQueryEnvelope({
      wireEvent: EXECUTION_SNAPSHOT_WIRE_EVENT,
      commandId: "snapshot-after-reconnect",
      executionId,
      payload: {
        execution: {
          executionId,
          executionKind: "agent",
          parentExecutionId: "",
          rootExecutionId: executionId,
          sessionId: "s-1",
          turnScopeId: "turn-1",
          sequence: 1,
          revision: 1,
        },
      },
      occurredAt: "2026-10-17T00:00:00.000Z",
    });
    replacementSocket.emit(EXECUTION_SNAPSHOT_WIRE_EVENT, envelope);
    expect(onStream).not.toHaveBeenCalled();
    expect(onReconnectData).not.toHaveBeenCalled();

    await expect(commandPromise).resolves.toEqual({
      event: EXECUTION_SNAPSHOT_WIRE_EVENT,
      data: envelope,
    });
    emitCompletedCommand(replacementSocket, streamRequestId, "s-1", "turn-1");
    await streamPromise;
  });

  it("delivers replayed errors without rejecting reconnect", async () => {
    const onReconnectData = vi.fn();
    const client = createChatWebSocketClient({
      resolveWebSocketUrl: () => "ws://test",
    });
    const reconnectPromise = client.reconnect({
      identity: {
        sessionId: "s-1",
        parentSessionId: ROOT_PARENT_SESSION_ID,
      },
      knownLifecycleSequenceMap: {},
      onReconnectData,
    });
    const socket = MockWebSocket.instances[0];

    socket.onopen?.();
    const errorData = createAgentTransportError({
      code: AGENT_TRANSPORT_ERROR_CODE.UPSTREAM_UNAVAILABLE,
      message: "failed attempt",
      identity: { sessionId: "s-1", dialogProcessId: "dp-failed" },
      occurredAt: "2026-01-01T00:00:00.000Z",
    });
    socket.emitChannel("s-1", AGENT_TRANSPORT_EVENT.CHANNEL_ERROR, errorData);
    emitReconnectComplete(socket, 1);

    await expect(reconnectPromise).resolves.toEqual({
      requestId: JSON.parse(socket.sent[0]).requestId,
      totalSessions: 1,
    });
    expect(onReconnectData).toHaveBeenCalledWith({
      event: AGENT_TRANSPORT_EVENT.CHANNEL_ERROR,
      channelSessionId: "s-1",
      data: errorData,
    });
  });
});
