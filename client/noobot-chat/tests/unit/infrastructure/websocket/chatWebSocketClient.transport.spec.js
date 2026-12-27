/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createChatWebSocketClient } from "../../../../src/infrastructure/websocket/chatWebSocketClient.js";
import { setTransportDiagnosticsLogSink } from "../../../../src/modules/debug/loggers/transportDiagnosticsLogger.js";
import {
  emitCommandReceipt,
  emitReconnectComplete,
  MockWebSocket,
  setupWebSocketTestHooks,
  streamCommand,
  turnLifecycleProtocolEvent,
} from "./chatWebSocketClientTestFixtures.js";
import {
  AGENT_COMMAND_RECEIPT_OUTCOME,
  AGENT_TRANSPORT_EVENT,
  createAgentCommandReceipt,
  createAgentCommandRejection,
  ROOT_PARENT_SESSION_ID,
} from "@noobot/agent-transport-protocol";
import { createPluginArtifactEnvelope } from "@noobot/event-protocol/plugin-artifact-event";
import { MESSAGE_EVENT_WIRE_EVENT } from "@noobot/event-protocol/message-event";
import { canonicalMessageEvent } from "../../modules/chat/helpers/messageEventFixture.js";
import {
  createTurnLifecycleEnvelope,
  TURN_EVENT,
  TURN_PHASE,
  TURN_STATE,
} from "@noobot/session-protocol";

setupWebSocketTestHooks();

describe("chatWebSocketClient transport lifecycle and failures", () => {
  afterEach(() => setTransportDiagnosticsLogSink(null));

  it("does not reuse a websocket authenticated for a previous account", () => {
    let owner = "admin";
    let apiKey = "admin-key";
    const client = createChatWebSocketClient({
      resolveWebSocketUrl: () => `ws://test?apikey=${apiKey}`,
      resolveTransportOwner: () => owner,
    });

    const adminSocket = client.connect();
    owner = "xiayu";
    apiKey = "xiayu-key";
    const xiayuSocket = client.connect();

    expect(xiayuSocket).not.toBe(adminSocket);
    expect(adminSocket.readyState).toBe(MockWebSocket.CLOSED);
    expect(xiayuSocket.url).toBe("ws://test?apikey=xiayu-key");
    expect(client.getActiveSocket()).toBe(xiayuSocket);
  });

  it("settles a deleted Turn stream as an intentional cancellation", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const streamPromise = client.stream(
      streamCommand({
        sessionId: "session-delete",
        turnScopeId: "turn-delete",
      }),
      vi.fn(),
    );

    expect(
      client.cancelStreamForTurn({
        sessionId: "session-delete",
        turnScopeId: "turn-delete",
      }),
    ).toBe(true);
    await expect(streamPromise).resolves.toBeUndefined();
  });

  it("records every received protocol event at the shared websocket transport boundary", async () => {
    const debug = vi.fn((_debugType, factory) => factory());
    setTransportDiagnosticsLogSink({
      debug,
      isEnabled: (type) => type === "transport-diagnostics",
    });
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onEvent = vi.fn();
    const payload = streamCommand({
      sessionId: "session-transport-log",
      turnScopeId: "turn-transport-log",
    });
    const streamPromise = client.stream(payload, onEvent);
    const socket = MockWebSocket.instances[0];
    const authoritativeEvent = canonicalMessageEvent({
      eventId: "event-transport-log",
      eventType: "authoritative_final_content",
      sessionId: "session-transport-log",
      parentSessionId: "parent-transport-log",
      dialogProcessId: "dialog-transport-log",
      turnScopeId: "turn-transport-log",
      presentationMessageId: "assistant-transport-log",
      sequence: 9,
      content: "complete assistant body",
      attachments: [{ path: "/workspace/result.txt" }],
      transferEnvelopes: [{ id: "transfer-1" }],
    });

    socket.emitChannel("session-transport-log", MESSAGE_EVENT_WIRE_EVENT, authoritativeEvent);

    expect(onEvent).toHaveBeenCalledWith({
      event: MESSAGE_EVENT_WIRE_EVENT,
      channelSessionId: "session-transport-log",
      data: authoritativeEvent,
    });
    const received = debug.mock.results
      .map((result) => result.value)
      .filter((record) => record.event === "frontend.websocket.transportEventReceived");
    expect(debug).toHaveBeenCalledWith("transport-diagnostics", expect.any(Function));
    expect(received[0]).toEqual({
      scope: "system",
      category: "debug",
      level: "debug",
      debugType: "transport-diagnostics",
      event: "frontend.websocket.transportEventReceived",
      data: expect.objectContaining({
        targetIdentity: {
          sessionId: "session-transport-log",
          parentSessionId: "parent-transport-log",
          dialogProcessId: "dialog-transport-log",
          turnScopeId: "turn-transport-log",
        },
        protocolEvent: "message_event",
        eventId: "event-transport-log",
        eventType: "authoritative_final_content",
        presentationMessageId: "assistant-transport-log",
        transportSequence: null,
        authoritativeSequence: 9,
        contentLength: 23,
        attachmentCount: 1,
        transferEnvelopeCount: 1,
      }),
    });

    emitCommandReceipt(socket, payload);
    await streamPromise;
  });

  it("preserves stream-scoped runtime events received before the stream handler binds", async () => {
    MockWebSocket.initialReadyState = MockWebSocket.CONNECTING;
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onEvent = vi.fn();
    const payload = streamCommand({
      sessionId: "session-bind-race",
      turnScopeId: "turn-bind-race",
    });
    const streamPromise = client.stream(payload, onEvent);
    const socket = MockWebSocket.instances[0];
    const artifact = createPluginArtifactEnvelope({
      sequence: 1,
      revision: 1,
      occurredAt: "2026-10-22T00:00:00.000Z",
      operation: "created",
      baseRevision: null,
      pluginId: "character",
      artifactType: "character.animation",
      artifactId: "animation.bind-race",
      sessionId: "session-bind-race",
      turnScopeId: "turn-bind-race",
      data: { protocol: { animationId: "animation.bind-race" } },
    });

    socket.emitChannel("session-bind-race", "plugin.artifact.committed", artifact);
    expect(onEvent).not.toHaveBeenCalled();

    socket.readyState = MockWebSocket.OPEN;
    socket.onopen?.();
    expect(onEvent).toHaveBeenCalledWith({
      event: "plugin.artifact.committed",
      channelSessionId: "session-bind-race",
      data: artifact,
    });

    emitCommandReceipt(socket, payload);
    await streamPromise;
  });

  it("acknowledges lifecycle received before the stream handler binds exactly once", async () => {
    MockWebSocket.initialReadyState = MockWebSocket.CONNECTING;
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onEvent = vi.fn();
    const payload = streamCommand({ sessionId: "session-early", turnScopeId: "turn-early" });
    const streamPromise = client.stream(payload, onEvent);
    const socket = MockWebSocket.instances[0];
    const lifecycle = createTurnLifecycleEnvelope({
      occurredAt: "2026-01-01T00:00:00.000Z",
      startedAt: "2026-01-01T00:00:00.000Z",
      finishedAt: "",
      updatedAt: "2026-01-01T00:00:00.000Z",
      eventType: TURN_EVENT.PROCESSING_STARTED,
      eventId: "event-early",
      commandId: "command-early",
      sessionId: "session-early",
      parentSessionId: ROOT_PARENT_SESSION_ID,
      turnScopeId: "turn-early",
      presentationMessageId: "assistant-early",
      dialogProcessId: "dialog-early",
      revision: 2,
      sequence: 2,
      phase: TURN_PHASE.PROCESSING,
      state: TURN_STATE.PROCESSING,
    });
    const receipts = () =>
      socket.sent
        .map((raw) => JSON.parse(raw))
        .filter((item) => item.action === "turn.lifecycle.received");

    socket.emitChannel("session-early", "turn_lifecycle", turnLifecycleProtocolEvent(lifecycle));
    expect(onEvent).not.toHaveBeenCalled();
    expect(receipts().map((item) => item.eventId)).toEqual(["event-early"]);

    socket.readyState = MockWebSocket.OPEN;
    socket.onopen?.();
    expect(onEvent).toHaveBeenCalledWith({
      event: "turn_lifecycle",
      channelSessionId: "session-early",
      data: turnLifecycleProtocolEvent(lifecycle),
    });
    expect(receipts()).toHaveLength(1);

    emitCommandReceipt(socket, payload);
    await streamPromise;
  });

  it("notifies transport-closed subscribers only for passive disconnects", () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onClosed = vi.fn();
    client.subscribeTransportClosed(onClosed);

    const first = client.connect();
    first.closeFromServer(1011, "delivery_receipt_exhausted");
    expect(onClosed).toHaveBeenCalledTimes(1);

    const second = client.connect();
    second.onerror?.({});
    expect(onClosed).toHaveBeenCalledTimes(2);

    const third = client.connect();
    client.dispose();
    third.close(1000, "after_dispose");
    expect(onClosed).toHaveBeenCalledTimes(2);
  });

  it("uses channelSessionId only as transport routing identity", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onEvent = vi.fn();
    const payload = streamCommand({ sessionId: "session-route", turnScopeId: "turn-route" });
    const streamPromise = client.stream(payload, onEvent);
    const socket = MockWebSocket.instances[0];
    const data = canonicalMessageEvent({
      eventId: "route-event",
      sessionId: "session-route",
      turnScopeId: "turn-route",
      presentationMessageId: "route-message",
      eventType: "llm_delta",
      text: "routed",
    });

    socket.emitChannel("another-session", MESSAGE_EVENT_WIRE_EVENT, data);
    expect(onEvent).not.toHaveBeenCalled();

    socket.emitChannel("session-route", MESSAGE_EVENT_WIRE_EVENT, data);
    expect(onEvent).toHaveBeenCalledWith({
      event: MESSAGE_EVENT_WIRE_EVENT,
      data,
      channelSessionId: "session-route",
    });
    expect(data.identity.sessionId).toBe("session-route");

    emitCommandReceipt(socket, payload);
    await streamPromise;
  });

  it("acknowledges authoritative lifecycle before handing it to the business reducer", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onEvent = vi.fn();
    const payload = streamCommand({
      sessionId: "session-receipt-1",
      turnScopeId: "turn-receipt-1",
    });
    const streamPromise = client.stream(payload, onEvent);
    const socket = MockWebSocket.instances[0];
    socket.sent = [];
    const lifecycle = createTurnLifecycleEnvelope({
      occurredAt: "2026-01-01T00:00:00.000Z",
      startedAt: "2026-01-01T00:00:00.000Z",
      finishedAt: "",
      updatedAt: "2026-01-01T00:00:00.000Z",
      eventType: TURN_EVENT.PROCESSING_STARTED,
      eventId: "event-receipt-1",
      commandId: "command-receipt-1",
      sessionId: "session-receipt-1",
      parentSessionId: ROOT_PARENT_SESSION_ID,
      turnScopeId: "turn-receipt-1",
      presentationMessageId: "assistant-receipt-1",
      dialogProcessId: "dialog-receipt-1",
      revision: 2,
      sequence: 2,
      phase: TURN_PHASE.PROCESSING,
      state: TURN_STATE.PROCESSING,
    });

    socket.emitChannel(
      "session-receipt-1",
      "turn_lifecycle",
      turnLifecycleProtocolEvent(lifecycle),
    );

    expect(onEvent).toHaveBeenCalledWith({
      event: "turn_lifecycle",
      channelSessionId: "session-receipt-1",
      data: turnLifecycleProtocolEvent(lifecycle),
    });
    expect(socket.sent.map((raw) => JSON.parse(raw))).toEqual([
      {
        action: "turn.lifecycle.received",
        protocolVersion: 1,
        eventId: "event-receipt-1",
        sessionId: "session-receipt-1",
        turnScopeId: "turn-receipt-1",
      },
    ]);
    emitCommandReceipt(socket, payload);
    await streamPromise;
  });

  it("keeps lifecycle delivery acknowledged when the business reducer throws", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onEvent = vi.fn(() => {
      throw new Error("reducer failed");
    });
    const streamPromise = client.stream(
      streamCommand({
        sessionId: "session-receipt-before-reducer",
        turnScopeId: "turn-receipt-before-reducer",
      }),
      onEvent,
    );
    const socket = MockWebSocket.instances[0];
    socket.sent = [];
    const lifecycle = createTurnLifecycleEnvelope({
      occurredAt: "2026-01-01T00:00:00.000Z",
      startedAt: "2026-01-01T00:00:00.000Z",
      finishedAt: "",
      updatedAt: "2026-01-01T00:00:00.000Z",
      eventType: TURN_EVENT.PROCESSING_STARTED,
      eventId: "event-receipt-before-reducer",
      commandId: "command-receipt-before-reducer",
      sessionId: "session-receipt-before-reducer",
      parentSessionId: ROOT_PARENT_SESSION_ID,
      turnScopeId: "turn-receipt-before-reducer",
      presentationMessageId: "assistant-receipt-before-reducer",
      dialogProcessId: "dialog-receipt-before-reducer",
      revision: 2,
      sequence: 2,
      phase: TURN_PHASE.PROCESSING,
      state: TURN_STATE.PROCESSING,
    });

    socket.emitChannel(
      "session-receipt-before-reducer",
      "turn_lifecycle",
      turnLifecycleProtocolEvent(lifecycle),
    );

    expect(socket.sent.map((raw) => JSON.parse(raw))).toEqual([
      expect.objectContaining({
        action: "turn.lifecycle.received",
        eventId: "event-receipt-before-reducer",
      }),
    ]);
    await expect(streamPromise).rejects.toThrow("reducer failed");
  });

  it("does not acknowledge malformed lifecycle data", () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const socket = client.connect();

    socket.emitChannel("session-invalid", "turn_lifecycle", { eventId: "event-invalid" });

    expect(socket.sent).toEqual([]);
  });

  it("still dispatches authoritative lifecycle when writing its receipt fails", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onEvent = vi.fn();
    const payload = streamCommand({
      sessionId: "session-receipt-failure",
      turnScopeId: "turn-receipt-failure",
    });
    const streamPromise = client.stream(payload, onEvent);
    const socket = MockWebSocket.instances[0];
    socket.send = () => {
      throw new Error("receipt send failed");
    };
    const lifecycle = createTurnLifecycleEnvelope({
      occurredAt: "2026-01-01T00:00:00.000Z",
      startedAt: "2026-01-01T00:00:00.000Z",
      finishedAt: "",
      updatedAt: "2026-01-01T00:00:00.000Z",
      eventType: TURN_EVENT.PROCESSING_STARTED,
      eventId: "event-receipt-failure",
      commandId: "command-receipt-failure",
      sessionId: "session-receipt-failure",
      parentSessionId: ROOT_PARENT_SESSION_ID,
      turnScopeId: "turn-receipt-failure",
      presentationMessageId: "assistant-receipt-failure",
      dialogProcessId: "dialog-receipt-failure",
      revision: 2,
      sequence: 2,
      phase: TURN_PHASE.PROCESSING,
      state: TURN_STATE.PROCESSING,
    });

    socket.emitChannel(
      "session-receipt-failure",
      "turn_lifecycle",
      turnLifecycleProtocolEvent(lifecycle),
    );

    expect(onEvent).toHaveBeenCalledWith({
      event: "turn_lifecycle",
      channelSessionId: "session-receipt-failure",
      data: turnLifecycleProtocolEvent(lifecycle),
    });
    emitCommandReceipt(socket, payload);
    await streamPromise;
  });

  it("sends the active session parent identity and no user identity in reconnect payload", async () => {
    const client = createChatWebSocketClient({
      resolveWebSocketUrl: () => "ws://test",
    });
    const reconnectPromise = client.reconnect({
      identity: { sessionId: "s-1", parentSessionId: "p-1" },
      knownLifecycleSequenceMap: {},
      onReconnectData: vi.fn(),
    });
    const socket = MockWebSocket.instances[0];

    socket.onopen?.();

    const sent = JSON.parse(socket.sent[0]);
    expect(sent).toEqual({
      action: "reconnect",
      protocolVersion: 1,
      identity: { sessionId: "s-1", parentSessionId: "p-1" },
      requestId: expect.stringMatching(/^reconnect:/),
      knownLifecycleSequenceMap: {},
    });

    emitReconnectComplete(socket, 0);
    await reconnectPromise;
  });

  it("records transport_ready without forwarding it into a business stream", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const onEvent = vi.fn();
    const payload = streamCommand({ sessionId: "s-ready", turnScopeId: "turn-ready" });
    const streamPromise = client.stream(payload, onEvent);
    const socket = MockWebSocket.instances[0];

    socket.emit("transport_ready", { serverInstanceId: "proxy-instance-1", protocolVersion: 2 });
    expect(client.getTransportStatus().serverInstanceId).toBe("proxy-instance-1");
    expect(onEvent).not.toHaveBeenCalled();

    emitCommandReceipt(socket, payload);
    await streamPromise;
  });

  it("extracts a readable message from structured stream errors", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const payload = streamCommand({
      sessionId: "s-error-object",
      turnScopeId: "turn-error-object",
    });
    const streamPromise = client.stream(payload, vi.fn());
    const socket = MockWebSocket.instances[0];

    const receipt = createAgentCommandReceipt({
      command: {
        commandId: payload.commandId,
        commandType: payload.commandType,
        identity: payload.identity,
      },
      outcome: AGENT_COMMAND_RECEIPT_OUTCOME.FAILED,
      error: {
        code: "SESSION_AGGREGATE_VERSION_CONFLICT",
        message: "session version conflict",
        currentVersion: 3,
      },
      occurredAt: "2026-01-01T00:00:00.000Z",
    });
    socket.emitChannel(payload.identity.sessionId, AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT, receipt);

    await expect(streamPromise).rejects.toMatchObject({
      message: "session version conflict",
      data: expect.objectContaining({
        error: expect.objectContaining({ code: "SESSION_AGGREGATE_VERSION_CONFLICT" }),
      }),
    });
  });

  it("rejects the stream when the proxy rejects the command directly", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const payload = streamCommand({ sessionId: "s-rejected", turnScopeId: "turn-rejected" });
    const streamPromise = client.stream(payload, vi.fn());
    const socket = MockWebSocket.instances[0];

    socket.emit(
      AGENT_TRANSPORT_EVENT.COMMAND_REJECTED,
      createAgentCommandRejection({
        command: payload,
        error: { code: "PERMISSION_DENIED", message: "permission denied" },
        occurredAt: "2026-01-01T00:00:00.000Z",
      }),
    );

    await expect(streamPromise).rejects.toMatchObject({
      message: "permission denied",
      event: AGENT_TRANSPORT_EVENT.COMMAND_REJECTED,
    });
  });

  it("physically closes an errored idle business socket without waiting for close", () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const socket = client.connect();

    socket.onerror?.(new Event("error"));

    expect(socket.readyState).toBe(MockWebSocket.CLOSED);
    expect(client.getActiveSocket()).toBe(null);
  });

  it("refreshes authentication and retries a stream handshake before sending the payload", async () => {
    MockWebSocket.initialReadyState = MockWebSocket.CONNECTING;
    let apiKey = "stale-key";
    const refreshAuthentication = vi.fn(async () => {
      apiKey = "fresh-key";
      return true;
    });
    const client = createChatWebSocketClient({
      resolveWebSocketUrl: () => `ws://test?apikey=${apiKey}`,
      refreshAuthentication,
    });
    const payload = streamCommand({ sessionId: "s-auth-retry", turnScopeId: "turn-auth-retry" });
    const streamPromise = client.stream(payload, vi.fn());
    const failedSocket = MockWebSocket.instances[0];

    failedSocket.onerror?.(new Event("error"));
    await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(2));

    expect(refreshAuthentication).toHaveBeenCalledTimes(1);
    expect(failedSocket.sent).toEqual([]);
    const recoveredSocket = MockWebSocket.instances[1];
    expect(recoveredSocket.url).toContain("fresh-key");
    recoveredSocket.readyState = MockWebSocket.OPEN;
    recoveredSocket.onopen?.();
    expect(recoveredSocket.sent.map((item) => JSON.parse(item))).toEqual([payload]);

    emitCommandReceipt(recoveredSocket, payload);
    await expect(streamPromise).resolves.toBeUndefined();
  });

  it("rejects stream send failures and releases the failed transport", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const socket = client.connect();
    socket.send = () => {
      throw new DOMException("socket closing", "InvalidStateError");
    };

    await expect(
      client.stream(
        streamCommand({ sessionId: "s-send-failed", turnScopeId: "turn-send-failed" }),
        vi.fn(),
      ),
    ).rejects.toMatchObject({ name: "InvalidStateError" });
    expect(client.getActiveSocket()).toBe(null);
    expect(socket.readyState).toBe(MockWebSocket.CLOSED);
  });

  it("rejects duplicate commands and incomplete cancellation without losing the owner", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const payload = streamCommand({ sessionId: "s-original", turnScopeId: "turn-original" });
    const original = client.stream(payload);
    await expect(client.stream(payload)).rejects.toThrow("unique active commandId");
    expect(client.cancelStreamForTurn()).toBe(false);
    expect(client.cancelStreamForTurn({ sessionId: payload.identity.sessionId })).toBe(false);
    const socket = MockWebSocket.instances[0];
    expect(socket.sent).toHaveLength(1);
    emitCommandReceipt(socket, payload);
    await expect(original).resolves.toBeUndefined();
    client.dispose();
  });

  it("isolates a throwing event handler from other streams on the same socket", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const payload = streamCommand({ sessionId: "s-invalid-event", turnScopeId: "turn-invalid" });
    const handlerError = new Error("invalid_event_payload");
    const streamPromise = client.stream(payload, () => {
      throw handlerError;
    });
    const socket = MockWebSocket.instances[0];
    const other = streamCommand({ sessionId: "s-other", turnScopeId: "turn-other" });
    const otherPromise = client.stream(other);

    socket.emitChannel(payload.identity.sessionId, "runtime_event", {
      sessionId: payload.identity.sessionId,
      turnScopeId: "turn-invalid",
    });

    await expect(streamPromise).rejects.toBe(handlerError);
    expect(client.cancelStreamForTurn(payload.identity)).toBe(false);
    expect(socket.readyState).toBe(MockWebSocket.OPEN);
    emitCommandReceipt(socket, other);
    await expect(otherPromise).resolves.toBeUndefined();
    client.dispose();
  });

  it("rejects a malformed reconnect control without leaving reconnect in progress", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });

    await expect(
      client.reconnect({ identity: { sessionId: " s-1 " }, knownLifecycleSequenceMap: {} }),
    ).rejects.toMatchObject({ code: "INVALID_RECONNECT_CONTROL" });
    expect(MockWebSocket.instances).toHaveLength(0);

    const reconnectPromise = client.reconnect({
      identity: {
        sessionId: "s-1",
        parentSessionId: ROOT_PARENT_SESSION_ID,
      },
      knownLifecycleSequenceMap: {},
    });
    const socket = MockWebSocket.instances[0];
    socket.onopen?.();
    emitReconnectComplete(socket, 0);
    await reconnectPromise;
  });

  it("rejects reconnect immediately when command send fails", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const socket = client.connect();
    socket.send = () => {
      throw new Error("send failed");
    };

    await expect(
      client.reconnect({
        identity: {
          sessionId: "s-1",
          parentSessionId: ROOT_PARENT_SESSION_ID,
        },
        knownLifecycleSequenceMap: {},
      }),
    ).rejects.toThrow("send failed");
    expect(client.getActiveSocket()).toBe(null);
    expect(socket.readyState).toBe(MockWebSocket.CLOSED);
  });

  it("contains websocket constructor failures in connect and reconnect", async () => {
    globalThis.WebSocket = class ThrowingWebSocket {
      static OPEN = 1;
      static CONNECTING = 0;
      static CLOSED = 3;
      constructor() {
        throw new DOMException("invalid websocket url", "SyntaxError");
      }
    };
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "invalid" });

    expect(() => client.connect()).not.toThrow();
    expect(client.connect()).toBe(null);
    await expect(
      client.reconnect({
        identity: {
          sessionId: "s-1",
          parentSessionId: ROOT_PARENT_SESSION_ID,
        },
        knownLifecycleSequenceMap: {},
      }),
    ).rejects.toThrow();
    expect(client.getTransportStatus()).toMatchObject({
      phase: "idle",
      hasSocket: false,
      lastFailureReason: "SyntaxError",
    });
  });

  it("calls onPayloadSent only after the stream payload is written to the websocket", async () => {
    const client = createChatWebSocketClient({
      resolveWebSocketUrl: () => "ws://test",
    });
    client.connect();
    const socket = MockWebSocket.instances[0];
    const onPayloadSent = vi.fn();

    const payload = streamCommand({ sessionId: "s-continue", turnScopeId: "turn-continue" });
    const streamPromise = client.stream(payload, vi.fn(), { onPayloadSent });

    expect(socket.sent.map((item) => JSON.parse(item))).toContainEqual(payload);
    expect(socket.sent.some((item) => Object.hasOwn(JSON.parse(item), "requestId"))).toBe(false);
    expect(onPayloadSent).toHaveBeenCalledTimes(1);
    expect(onPayloadSent).toHaveBeenCalledWith(payload);

    emitCommandReceipt(socket, payload);
    await streamPromise;
  });
});
