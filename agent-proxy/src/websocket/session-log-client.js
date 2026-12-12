/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { config } from "../shared/config.js";
import { createSessionChannelWebSocketClient } from "@noobot/runtime-events/session-channel";
import { SESSION_CHANNELS } from "@noobot/runtime-events/session-log-protocol";

function buildLogWebSocketUrl() {
  const base = config.upstreamHttpBase;
  if (!URL.canParse(base)) throw new TypeError("Invalid AGENT_PROXY_UPSTREAM_HTTP_BASE");
  const target = new URL("/logs/ws", base);
  if (!["http:", "https:"].includes(target.protocol)) {
    throw new TypeError("AGENT_PROXY_UPSTREAM_HTTP_BASE requires HTTP or HTTPS");
  }
  target.protocol = target.protocol === "https:" ? "wss:" : "ws:";
  return target;
}

export function createSessionLogClient({ WebSocketImpl }) {
  const url = buildLogWebSocketUrl();
  return createSessionChannelWebSocketClient({
    WebSocketImpl,
    resolveWebSocketUrl: () => url,
    source: "agent-proxy",
    channel: SESSION_CHANNELS.AGENT_PROXY_WEB_SOCKET,
  });
}
