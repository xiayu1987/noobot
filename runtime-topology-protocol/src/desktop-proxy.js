/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createHash } from "node:crypto";
import { AGENT_PROXY_API_PREFIX, CHAT_WEBSOCKET_PATH } from "./ports.js";

export const PROXY_HEALTH_PATH = "/health";
export const DESKTOP_INDEX_FILE = "index.html";
const SERVICE = "agentProxy";

export function httpOrigin(value) {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href !== url.origin + "/"
  )
    throw new TypeError("Expected an HTTP(S) origin without credentials, path, query or fragment");
  return url.origin;
}

export function desktopProxyRoutes(serviceOrigin) {
  const upstreamHttpBase = httpOrigin(serviceOrigin);
  const socket = new URL(CHAT_WEBSOCKET_PATH, upstreamHttpBase);
  socket.protocol = socket.protocol === "https:" ? "wss:" : "ws:";
  return Object.freeze({
    upstreamHttpBase,
    upstreamWsUrl: socket.href,
    upstreamHttpStripPrefix: AGENT_PROXY_API_PREFIX,
  });
}

export function proxyRouteId({ upstreamHttpBase, upstreamWsUrl, upstreamHttpStripPrefix }) {
  const fields = [upstreamHttpBase, upstreamWsUrl, upstreamHttpStripPrefix];
  if (fields.some((field) => typeof field !== "string"))
    throw new TypeError("Missing proxy route configuration");
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

export function agentProxyHealth({ desktopRouteId, channelCount, activeConnections }) {
  return { ok: true, service: SERVICE, desktopRouteId, channelCount, activeConnections };
}

export function desktopProxyMismatch(health, expectedRouteId) {
  if (health?.service !== SERVICE) return "unexpected proxy service";
  if (health.ok !== true) return "proxy is not ready";
  if (health.desktopRouteId === null) return "proxy does not serve a desktop frontend";
  if (typeof health.desktopRouteId !== "string") return "missing desktop route identifier";
  if (health.desktopRouteId !== expectedRouteId) return "proxy upstream routes differ";
  return null;
}

export function desktopHomeMismatch(response, actual, expected) {
  if (response.status !== 200) return `homepage HTTP ${response.status}`;
  if (!/^text\/html(?:;|$)/i.test(response.headers.get("content-type")))
    return "homepage is not HTML";
  if (!expected.equals(actual)) return "homepage differs from the packaged frontend";
  return null;
}
