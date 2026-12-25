/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  desktopProxyRoutes,
  proxyRouteId,
  agentProxyHealth,
  desktopProxyMismatch,
  httpOrigin,
} from "../src/desktop-proxy.js";

test("desktop HTTP and WebSocket routes share the configured service origin", () => {
  const routes = desktopProxyRoutes("https://example.test:1234/");
  assert.deepEqual(routes, {
    upstreamHttpBase: "https://example.test:1234",
    upstreamWsUrl: "wss://example.test:1234/chat/ws",
    upstreamHttpStripPrefix: "/api",
  });
  for (const value of [
    "file:///tmp",
    "https://example.test/path",
    "http://user@host",
    "http://host/?query",
  ])
    assert.throws(() => httpOrigin(value));
  assert.throws(() => proxyRouteId({}));
});

test("proxy identity requires the exact route tuple and a ready desktop frontend", () => {
  const routes = desktopProxyRoutes("http://127.0.0.1:1234");
  const desktopRouteId = proxyRouteId(routes);
  const health = agentProxyHealth({ desktopRouteId, channelCount: 0, activeConnections: 0 });
  assert.equal(desktopProxyMismatch(health, desktopRouteId), null);
  assert.ok(!JSON.stringify(health).includes("127.0.0.1"));
  for (const field of Object.keys(routes)) {
    const other = proxyRouteId({ ...routes, [field]: routes[field] + "-other" });
    assert.ok(desktopProxyMismatch(health, other));
  }
  for (const invalid of [
    { ok: true },
    { ...health, ok: false },
    { ...health, desktopRouteId: null },
    { ...health, service: "other" },
  ])
    assert.ok(desktopProxyMismatch(invalid, desktopRouteId));
});
