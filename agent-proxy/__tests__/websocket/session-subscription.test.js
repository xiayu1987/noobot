/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { parseAgentTransportFrame, SESSION_EVENT } from "@noobot/agent-transport-protocol";
import { ChannelManager } from "../../src/channel/channel-manager.js";
import { replaceSessionSubscription } from "../../src/websocket/session-subscription.js";
import { FakeUpstreamWebSocket } from "../channel/channel-manager.state-consistency.test-helpers.js";

test(
  "session feed binds the socket owner, forwards snapshot and delta and detaches without a run",
  { timeout: 5000 },
  async (t) => {
    const socket = Object.assign(new EventEmitter(), {
      __agentProxyUserId: "owner",
      __agentProxyApiKey: "fixture",
      readyState: FakeUpstreamWebSocket.OPEN,
      send(text) {
        this.emit("frame", parseAgentTransportFrame(JSON.parse(text)));
      },
    });
    const manager = new ChannelManager(FakeUpstreamWebSocket);
    const server = createServer();
    t.after(() => {
      socket.emit("close");
      server.closeAllConnections();
      server.close();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = once(server, "request");
    replaceSessionSubscription(
      socket,
      { userId: "ignored", sessionId: "s", subscriptionId: 1 },
      manager,
      base,
    );
    const [req, res] = await request;
    assert.equal(req.url, "/internal/session/owner/s/events");
    assert.equal(req.headers["x-api-key"], "fixture");
    async function forward(type, sequence, payload) {
      const frame = once(socket, "frame");
      const event = { type, sequence, payload, sessionId: "s" };
      res.write(`${JSON.stringify(event)}\n`);
      const [result] = await frame;
      assert.equal(result.event, "session.event");
      assert.deepEqual(result.data, { ...event, subscriptionId: 1 });
    }
    await forward(SESSION_EVENT.SNAPSHOT, 10, { tasks: [] });
    await forward(SESSION_EVENT.UPSERT, 11, {
      userId: "owner",
      sessionId: "s",
      turnScopeId: "turn",
      taskId: "task",
      revision: 1,
      status: "running",
      settledAt: null,
      toolCallId: "call",
      toolName: "execute_script",
      dialogProcessId: "d",
    });
    const closed = once(res, "close");
    replaceSessionSubscription(socket, { sessionId: "", subscriptionId: 2 }, manager, base);
    await closed;
    assert.equal(socket.listenerCount("close"), 0);
  },
);
