/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import {
  desktopProxyRoutes,
  proxyRouteId,
  desktopProxyMismatch,
} from "@noobot/runtime-topology-protocol/desktop-proxy";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { withoutRuntimeInstancePaths } from "@noobot/runtime-topology-protocol/instance-paths";
import { DEFAULT_QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import {
  assertUpgradeEcho,
  installUpgradeEcho,
  listenHttpTestServer,
} from "@noobot/shared/testing/http-test-server";

async function availablePort() {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function exchange(port, headers) {
  const socket = net.connect(port, "127.0.0.1");
  socket.setTimeout(2000, () => socket.destroy(new Error("request timed out")));
  const chunks = [];
  socket.on("data", (chunk) => chunks.push(chunk));
  await once(socket, "connect");
  socket.write(`${headers}\r\n\r\n`);
  await once(socket, "close");
  return Buffer.concat(chunks).toString("utf8");
}

async function waitForServer(child, port, errors) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    assert.equal(child.exitCode, null, errors());
    try {
      const response = await exchange(
        port,
        "GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close",
      );
      if (response.startsWith("HTTP/1.1 200")) return;
    } catch (error) {
      if (error.code !== "ECONNREFUSED") throw error;
    }
    await delay(25);
  }
  assert.fail(`proxy did not start: ${errors()}`);
}

async function startProxy(t, upstreamHttpBase, overrides = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "proxy-url-contract-"));
  let child = null;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const closed = once(child, "close");
      child.kill();
      await closed;
    }
    await fs.rm(root, { recursive: true, force: true });
  });
  await fs.writeFile(path.join(root, "index.html"), "url-contract-home");
  await fs.mkdir(path.join(root, "assets"));
  await fs.writeFile(path.join(root, "assets/app.js"), "window.appLoaded = true;");
  await fs.writeFile(path.join(root, "assets/app.css"), "body { margin: 0; }");
  const port = await availablePort();
  child = spawn(
    process.execPath,
    [fileURLToPath(new URL("../../agent-proxy.js", import.meta.url))],
    {
      env: {
        ...withoutRuntimeInstancePaths(process.env),
        NOOBOT_WORKSPACE_ROOT: path.join(root, "workspace"),
        AGENT_PROXY_HOST: "127.0.0.1",
        AGENT_PROXY_PORT: String(port),
        AGENT_PROXY_FRONTEND_ROOT: root,
        AGENT_PROXY_HTTP_RATE_LIMIT_ENABLED: "true",
        ...(upstreamHttpBase ? { AGENT_PROXY_UPSTREAM_HTTP_BASE: upstreamHttpBase } : {}),
        ...overrides,
      },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  let stderr = "";
  child.stderr.on("data", (data) => {
    stderr += data;
  });
  await waitForServer(child, port, () => stderr);
  return { port, child, root };
}

test("proxy reports the effective desktop routes without exposing upstream URLs", async (t) => {
  const servicePort = await availablePort();
  const origin = `http://127.0.0.1:${servicePort}`;
  const upstream = `ws://127.0.0.1:${servicePort}/chat/ws`;
  const expected = proxyRouteId(desktopProxyRoutes(origin));
  for (const overrides of [
    {},
    { AGENT_PROXY_FRONTEND_ROOT: "" },
    { AGENT_PROXY_UPSTREAM_WS_URL: `${upstream}/other` },
    { AGENT_PROXY_UPSTREAM_HTTP_BASE: `${origin}/private` },
    { AGENT_PROXY_UPSTREAM_HTTP_STRIP_PREFIX: "/other" },
  ]) {
    const { port } = await startProxy(t, origin, {
      AGENT_PROXY_UPSTREAM_WS_URL: upstream,
      AGENT_PROXY_UPSTREAM_HTTP_STRIP_PREFIX: "/api",
      ...overrides,
    });
    const response = await fetch(`http://127.0.0.1:${port}/health`);
    const health = await response.json();
    assert.equal(health.ok, true);
    assert.equal(health.service, "agentProxy");
    assert.equal(
      desktopProxyMismatch(health, expected) === null,
      Object.keys(overrides).length === 0,
    );
    if (overrides.AGENT_PROXY_FRONTEND_ROOT === "") assert.equal(health.desktopRouteId, null);
    assert.ok(!JSON.stringify(health).includes(origin));
  }
});

test("proxy entrypoints reject invalid URLs before frontend serving or WebSocket upgrade", async (t) => {
  const { port, child } = await startProxy(t);
  const home = await exchange(port, "GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close");
  assert.match(home, /^HTTP\/1\.1 200/);
  assert.match(home, /url-contract-home/);
  const invalid = await exchange(
    port,
    "GET http://[ HTTP/1.1\r\nHost: localhost\r\nConnection: close",
  );
  assert.match(invalid, /^HTTP\/1\.1 400/);
  assert.match(invalid, /"ok":false/);
  assert.match(invalid, /invalid request url/);
  assert.doesNotMatch(invalid, /url-contract-home/);
  const upgrade = await exchange(
    port,
    "GET http://[ HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
  );
  assert.equal(upgrade, "");
  assert.equal(child.exitCode, null);
});

test("the IDE upgrade entrypoint preserves the response and forwards tunnel bytes", async (t) => {
  const upstream = http.createServer();
  installUpgradeEcho(upstream);
  await listenHttpTestServer(upstream);
  t.after(() => new Promise((resolve) => upstream.close(resolve)));
  const { port } = await startProxy(t, `http://127.0.0.1:${upstream.address().port}`);
  await assertUpgradeEcho(`http://127.0.0.1:${port}/ide/example/ws`);
});

test("proxy logs its first HTTP admission rejection without saving request secrets", async (t) => {
  const { port, root } = await startProxy(t);
  const base = `http://127.0.0.1:${port}`;
  const remainingAfterHealthProbe =
    DEFAULT_QUANTITY_THRESHOLDS.agentProxy.httpRateLimitMaxRequests - 1;
  for (let i = 0; i < remainingAfterHealthProbe; i += 1) {
    const response = await fetch(`${base}/health`);
    assert.equal(response.status, 200);
    await response.json();
  }
  let retryAfterSec;
  for (let i = 0; i < 3; i += 1) {
    const response = await fetch(`${base}/api/example?key=secret-query`, {
      headers: { authorization: "Bearer secret-token" },
    });
    assert.equal(response.status, 429);
    assert.deepEqual(await response.json(), { ok: false, error: "Too Many Requests" });
    const retry = Number(response.headers.get("retry-after"));
    assert.ok(Number.isSafeInteger(retry) && retry > 0);
    retryAfterSec ??= retry;
  }
  const file = path.join(
    root,
    "workspace/system/runtime/events/system/agent-proxy/agent-proxy-http.jsonl",
  );
  let raw = "";
  const deadline = Date.now() + 3000;
  while (!raw.includes("agentProxy.http.admission.rejected") && Date.now() < deadline) {
    try {
      raw = await fs.readFile(file, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (!raw.includes("agentProxy.http.admission.rejected")) await delay(25);
  }
  const rejections = raw
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter(({ event }) => event === "agentProxy.http.admission.rejected");
  assert.deepEqual(
    rejections.map(({ data }) => data),
    [{ method: "GET", pathname: "/api/example", status: 429, policy: "http", retryAfterSec }],
  );
  assert.doesNotMatch(raw, /secret-query|secret-token/);
});

test("frontend navigation and assets remain available when the API budget is exhausted", async (t) => {
  const { port } = await startProxy(t);
  const base = `http://127.0.0.1:${port}`;
  const frontendRequests = [
    ["GET", "/", "text/html", "url-contract-home"],
    ["GET", "/index.html", "text/html", "url-contract-home"],
    ["GET", "/chat/session?view=chat", "text/html", "url-contract-home"],
    ["GET", "/assets/app.js", "text/javascript", "window.appLoaded = true;"],
    ["GET", "/assets/app.css", "text/css", "body { margin: 0; }"],
    ["HEAD", "/", "text/html", ""],
    ["HEAD", "/assets/app.js", "text/javascript", ""],
  ];
  async function assertFrontendAvailable() {
    for (const [method, pathname, contentType, body] of frontendRequests) {
      const response = await fetch(`${base}${pathname}`, { method });
      assert.equal(response.status, 200, `${method} ${pathname}`);
      assert.ok(response.headers.get("content-type").startsWith(contentType));
      assert.equal(await response.text(), body);
    }
  }
  await assertFrontendAvailable();
  for (let i = 1; i < DEFAULT_QUANTITY_THRESHOLDS.agentProxy.httpRateLimitMaxRequests; i += 1) {
    const response = await fetch(`${base}/health`);
    assert.equal(response.status, 200);
    await response.json();
  }
  for (let i = 0; i < 2; i += 1) {
    const rejected = await fetch(`${base}/api/example`, { headers: { accept: "text/html" } });
    assert.equal(rejected.status, 429);
    assert.ok(Number(rejected.headers.get("retry-after")) > 0);
    assert.deepEqual(await rejected.json(), { ok: false, error: "Too Many Requests" });
    await assertFrontendAvailable();
  }
});
