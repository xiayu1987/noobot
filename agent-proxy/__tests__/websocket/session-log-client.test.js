/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { config } from "../../src/shared/config.js";
import { createSessionLogClient } from "../../src/websocket/session-log-client.js";

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = MockWebSocket.CONNECTING;
    this.sent = [];
    this.onopen = null;
    this.onmessage = null;
    this.onclose = null;
    this.onerror = null;
    MockWebSocket.instances.push(this);
  }

  send(payload) {
    this.sent.push(payload);
  }
}

test("session log client validates the upstream before opening a socket", () => {
  const original = config.upstreamHttpBase;
  try {
    for (const base of ["invalid", "ftp://example.org"]) {
      config.upstreamHttpBase = base;
      assert.throws(
        () => createSessionLogClient({ WebSocketImpl: MockWebSocket }),
        /AGENT_PROXY_UPSTREAM_HTTP_BASE/,
      );
    }
    config.upstreamHttpBase = "https://example.org:8443/api?query=1";
    const client = createSessionLogClient({ WebSocketImpl: MockWebSocket });
    client.log("key", {
      scope: "session",
      category: "state",
      event: "state.pending",
      sessionId: "s-1",
    });
    assert.equal(String(MockWebSocket.instances.at(-1).url), "wss://example.org:8443/logs/ws");
  } finally {
    config.upstreamHttpBase = original;
  }
});

test("session log client keeps sent logs in flight until ack", () => {
  MockWebSocket.instances = [];
  const client = createSessionLogClient({ WebSocketImpl: MockWebSocket });

  assert.equal(
    client.log("api-key-1", {
      scope: "session",
      category: "state",
      event: "state.pending",
      sessionId: "s-1",
    }),
    true,
  );
  const socket = MockWebSocket.instances[0];
  socket.readyState = MockWebSocket.OPEN;
  socket.onopen?.();

  assert.equal(socket.sent.length, 1);
  assert.deepEqual(client.status("api-key-1"), {
    queueLength: 0,
    inFlightLength: 1,
    readyState: MockWebSocket.OPEN,
    hasReconnectTimer: false,
  });

  socket.onmessage?.({ data: JSON.stringify({ event: "ack", count: 1 }) });
  assert.deepEqual(client.status("api-key-1"), {
    queueLength: 0,
    inFlightLength: 0,
    readyState: MockWebSocket.OPEN,
    hasReconnectTimer: false,
  });
});

test("session log client preserves child storage ownership fields on the wire", () => {
  MockWebSocket.instances = [];
  const client = createSessionLogClient({ WebSocketImpl: MockWebSocket });

  client.log("api-key-1", {
    scope: "session",
    category: "transport",
    event: "child.pending",
    sessionId: "child-session",
    parentSessionId: "root-session",
  });
  const socket = MockWebSocket.instances[0];
  socket.readyState = MockWebSocket.OPEN;
  socket.onopen?.();

  const sent = JSON.parse(socket.sent[0]);
  assert.equal(sent.sessionId, "child-session");
  assert.equal(sent.parentSessionId, "root-session");
  assert.equal(sent.channel, "agent-proxy-ws");
});

test("session log client restores unacked logs on close", () => {
  MockWebSocket.instances = [];
  const client = createSessionLogClient({ WebSocketImpl: MockWebSocket });

  client.log("api-key-1", {
    scope: "session",
    category: "message",
    event: "message.pending",
    sessionId: "s-1",
  });
  const socket = MockWebSocket.instances[0];
  socket.readyState = MockWebSocket.OPEN;
  socket.onopen?.();
  socket.readyState = MockWebSocket.CLOSED;
  socket.onclose?.();

  assert.deepEqual(client.status("api-key-1"), {
    queueLength: 1,
    inFlightLength: 0,
    readyState: MockWebSocket.CLOSED,
    hasReconnectTimer: true,
  });
});
