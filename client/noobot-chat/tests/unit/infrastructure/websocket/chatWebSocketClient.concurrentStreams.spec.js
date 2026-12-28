/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { createChatWebSocketClient } from "../../../../src/infrastructure/websocket/chatWebSocketClient.js";
import { isEventForStreamScope } from "../../../../src/infrastructure/websocket/chatWebSocketProtocol.js";
import { canonicalMessageEvent } from "../../modules/chat/helpers/messageEventFixture.js";
import { MESSAGE_EVENT_WIRE_EVENT } from "@noobot/event-protocol/message-event";
import {
  AGENT_COMMAND_RECEIPT_OUTCOME,
  AGENT_TRANSPORT_EVENT,
  createAgentCommandReceipt,
  createInteractionResponseCommand,
} from "@noobot/agent-transport-protocol";
import {
  emitCommandReceipt,
  MockWebSocket,
  setupWebSocketTestHooks,
  streamCommand,
} from "./chatWebSocketClientTestFixtures.js";

setupWebSocketTestHooks();

function startStream(client, sessionId, turnScopeId = `turn-${sessionId}`) {
  const command = streamCommand({ sessionId, turnScopeId });
  const onEvent = vi.fn();
  const settled = vi.fn();
  const promise = client.stream(command, onEvent).then(settled);
  return { command, onEvent, settled, promise };
}

function emitMessage(socket, stream) {
  const { sessionId, turnScopeId } = stream.command.identity;
  const message = canonicalMessageEvent({
    eventId: `event-${turnScopeId}`,
    eventType: "authoritative_final_content",
    sessionId,
    parentSessionId: "",
    dialogProcessId: `dialog-${turnScopeId}`,
    turnScopeId,
    presentationMessageId: `assistant-${turnScopeId}`,
    sequence: 3,
    content: `result-${turnScopeId}`,
  });
  socket.emitChannel(sessionId, MESSAGE_EVENT_WIRE_EVENT, message);
  return { event: MESSAGE_EVENT_WIRE_EVENT, channelSessionId: sessionId, data: message };
}

describe("chatWebSocketClient concurrent stream ownership", () => {
  it("only settles an interaction from a receipt for the submitted turn and dialog", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const socket = client.connect();
    const command = createInteractionResponseCommand({
      identity: { sessionId: "child", turnScopeId: "turn", dialogProcessId: "dialog" },
      interaction: { requestId: "question", response: { confirmed: true } },
    });
    const pending = client.requestJson(command, { expectedEvents: [] });
    const receipt = createAgentCommandReceipt({
      command,
      outcome: AGENT_COMMAND_RECEIPT_OUTCOME.COMPLETED,
      occurredAt: "2026-01-01T00:00:00.000Z",
    });
    socket.emit(AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT, {
      ...receipt,
      identity: { ...receipt.identity, dialogProcessId: "another-dialog" },
    });
    socket.emit(AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT, receipt);
    await expect(pending).resolves.toMatchObject({ data: receipt });
    client.dispose();
  });

  it("a child receipt on the parent channel cannot settle the parent stream", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const root = startStream(client, "parent");
    const socket = MockWebSocket.instances[0];
    socket.emitChannel(
      "parent",
      AGENT_TRANSPORT_EVENT.COMMAND_RECEIPT,
      createAgentCommandReceipt({
        command: { ...root.command, identity: { ...root.command.identity, sessionId: "child" } },
        outcome: AGENT_COMMAND_RECEIPT_OUTCOME.COMPLETED,
        occurredAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    emitCommandReceipt(socket, root.command);
    await root.promise;
    expect(root.onEvent.mock.calls[0][0].data.identity.sessionId).toBe("parent");
    client.dispose();
  });

  it("rejects pending requests before notifying passive disconnect subscribers", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const socket = client.connect();
    const command = streamCommand({ sessionId: "s", turnScopeId: "t" });
    const failed = vi.fn();
    const pending = client.requestJson(command, { expectedEvents: [] }).catch(failed);
    const closed = vi.fn();
    client.subscribeTransportClosed(() => closed(vi.getTimerCount()));
    socket.closeFromServer(1006);
    await Promise.resolve();
    expect(closed).toHaveBeenCalledExactlyOnceWith(0);
    expect(failed).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    await pending;
    client.dispose();
  });

  it("ignores late messages and receipts from a released socket", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const old = client.connect();
    old.closeFromServer(1006);
    const stream = startStream(client, "session-a");
    emitMessage(old, stream);
    emitCommandReceipt(old, stream.command);
    expect(stream.onEvent).not.toHaveBeenCalled();
    emitCommandReceipt(client.getActiveSocket(), stream.command);
    await stream.promise;
    client.dispose();
  });

  it("matches child events by channel and compares turn identity only within a session", () => {
    const root = { sessionId: "root", turnScopeId: "turn-a", dialogProcessId: "dialog-a" };
    const child = { sessionId: "child", turnScopeId: "turn-b", dialogProcessId: "dialog-b" };
    expect(isEventForStreamScope(child, root, "root")).toBe(true);
    expect(isEventForStreamScope(child, root, "other")).toBe(false);
    expect(isEventForStreamScope(child, root, undefined)).toBe(false);
    expect(isEventForStreamScope({ ...child, sessionId: "root" }, root, "root")).toBe(false);
  });

  it("isolates serialization failure from other streams on the shared socket", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const other = startStream(client, "session-b");
    const command = streamCommand({ sessionId: "session-a", turnScopeId: "turn-a" });
    await expect(client.stream({ ...command, invalid: 1n })).rejects.toThrow(TypeError);
    expect(client.cancelStreamForTurn(command.identity)).toBe(false);
    const socket = MockWebSocket.instances[0];
    expect(socket.readyState).toBe(MockWebSocket.OPEN);
    emitCommandReceipt(socket, other.command);
    await other.promise;
    client.dispose();
  });

  it("rejects both streams if the shared retry handshake fails", async () => {
    MockWebSocket.initialReadyState = MockWebSocket.CONNECTING;
    const refreshAuthentication = vi.fn(async () => true);
    const client = createChatWebSocketClient({
      resolveWebSocketUrl: () => "ws://test",
      refreshAuthentication,
    });
    const streams = [startStream(client, "session-a"), startStream(client, "session-b")];
    const results = Promise.allSettled(streams.map(({ promise }) => promise));
    MockWebSocket.instances[0].closeFromServer(1006);
    await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(2));
    MockWebSocket.instances[1].closeFromServer(1006);
    expect((await results).map(({ status }) => status)).toEqual(["rejected", "rejected"]);
    expect(refreshAuthentication).toHaveBeenCalledTimes(1);
    for (const { command } of streams)
      expect(client.cancelStreamForTurn(command.identity)).toBe(false);
    client.dispose();
  });

  it("releases a failed send observer without cancelling the other stream", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const other = startStream(client, "session-b");
    const command = streamCommand({ sessionId: "session-a", turnScopeId: "turn-a" });
    const failure = new Error("observer failed");
    const promise = client.stream(command, vi.fn(), {
      onPayloadSent() {
        throw failure;
      },
    });
    await expect(promise).rejects.toBe(failure);
    expect(client.cancelStreamForTurn(command.identity)).toBe(false);
    emitCommandReceipt(MockWebSocket.instances[0], other.command);
    await other.promise;
    client.dispose();
  });

  it.each([false, true])(
    "preserves both Session streams when the newest finishes first: %s",
    async (newestFirst) => {
      const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
      const a = startStream(client, "session-a");
      const b = startStream(client, "session-b");
      const socket = MockWebSocket.instances[0];
      expect(MockWebSocket.instances).toHaveLength(1);
      const [first, second] = newestFirst ? [b, a] : [a, b];
      expect(first.onEvent).not.toHaveBeenCalled();
      const firstMessage = emitMessage(socket, first);
      expect(first.onEvent).toHaveBeenCalledExactlyOnceWith(firstMessage);
      expect(second.onEvent).not.toHaveBeenCalled();
      emitCommandReceipt(socket, first.command);
      await first.promise;
      expect(second.settled).not.toHaveBeenCalled();
      const secondMessage = emitMessage(socket, second);
      expect(second.onEvent).toHaveBeenCalledExactlyOnceWith(secondMessage);
      expect(first.onEvent).toHaveBeenCalledTimes(2);
      emitCommandReceipt(socket, second.command);
      await second.promise;
      expect(first.settled).toHaveBeenCalledTimes(1);
      expect(second.settled).toHaveBeenCalledTimes(1);
      client.dispose();
    },
  );

  it("routes different Turn envelopes within the same Session by their identity", async () => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const a = startStream(client, "session-a", "turn-a");
    const b = startStream(client, "session-a", "turn-b");
    const socket = MockWebSocket.instances[0];
    const message = emitMessage(socket, a);
    expect(a.onEvent).toHaveBeenCalledExactlyOnceWith(message);
    expect(b.onEvent).not.toHaveBeenCalled();
    emitCommandReceipt(socket, a.command);
    await a.promise;
    emitCommandReceipt(socket, b.command);
    await b.promise;
    client.dispose();
  });

  it.each([MockWebSocket.OPEN, MockWebSocket.CONNECTING])(
    "cancels only the requested Session, including before binding (socket state %s)",
    async (readyState) => {
      MockWebSocket.initialReadyState = readyState;
      const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
      const a = startStream(client, "session-a");
      const b = startStream(client, "session-b");
      const socket = MockWebSocket.instances[0];
      if (readyState === MockWebSocket.CONNECTING) {
        emitMessage(socket, a);
        emitMessage(socket, b);
        expect(a.onEvent).not.toHaveBeenCalled();
        expect(b.onEvent).not.toHaveBeenCalled();
      }
      expect(client.cancelStreamForTurn(a.command.identity)).toBe(true);
      await a.promise;
      expect(client.cancelStreamForTurn(a.command.identity)).toBe(false);
      expect(b.settled).not.toHaveBeenCalled();
      socket.readyState = MockWebSocket.OPEN;
      socket.onopen?.();
      const message = emitMessage(socket, b);
      expect(b.onEvent).toHaveBeenLastCalledWith(message);
      emitMessage(socket, a);
      expect(a.onEvent).not.toHaveBeenCalled();
      emitCommandReceipt(socket, b.command);
      await b.promise;
      client.dispose();
    },
  );

  it.each(["dispose", "close"])("settles every stream on %s", async (action) => {
    const client = createChatWebSocketClient({ resolveWebSocketUrl: () => "ws://test" });
    const commands = ["session-a", "session-b"].map((sessionId) =>
      streamCommand({ sessionId, turnScopeId: `turn-${sessionId}` }),
    );
    const promises = commands.map((command) => client.stream(command, vi.fn()));
    const results = Promise.allSettled(promises);
    if (action === "dispose") client.dispose();
    else MockWebSocket.instances[0].closeFromServer(1006);
    expect((await results).map((result) => result.status)).toEqual(["rejected", "rejected"]);
    for (const command of commands)
      expect(client.cancelStreamForTurn(command.identity)).toBe(false);
    client.dispose();
  });
});
