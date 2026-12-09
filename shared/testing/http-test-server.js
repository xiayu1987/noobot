/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import { DEVELOPMENT_THRESHOLDS } from "../../scripts/lib/development-thresholds.mjs";

const FIRST_FETCH_SAFE_DYNAMIC_PORT = 49152;
const LAST_FETCH_SAFE_DYNAMIC_PORT = 65535;

export async function listenHttpTestServer(server, selectPort = randomInt) {
  const { httpServerBindAttempts } = DEVELOPMENT_THRESHOLDS.testing;
  for (let attempt = 1; attempt <= httpServerBindAttempts; attempt++) {
    const listening = once(server, "listening");
    const port = selectPort(FIRST_FETCH_SAFE_DYNAMIC_PORT, LAST_FETCH_SAFE_DYNAMIC_PORT + 1);
    server.listen(port, "127.0.0.1");
    try {
      await listening;
      return server;
    } catch (error) {
      const candidatePortUnavailable = error.code === "EADDRINUSE" || error.code === "EACCES";
      if (!candidatePortUnavailable || attempt === httpServerBindAttempts) throw error;
    }
  }
}

const upgradeCookies = ["first=1", "second=2"];
const upstreamGreeting = Buffer.from([0x81, 0x01, 0xff]);
const { httpUpgradeTimeoutMs } = DEVELOPMENT_THRESHOLDS.testing;

export function installUpgradeEcho(server) {
  server.on("upgrade", (request, socket) => {
    assert.equal(request.headers.upgrade, "websocket");
    const header = [
      "HTTP/1.1 101 Switching Protocols",
      "Connection: Upgrade",
      "Upgrade: websocket",
      ...upgradeCookies.map((cookie) => `Set-Cookie: ${cookie}`),
      "",
      "",
    ].join("\r\n");
    socket.setTimeout(httpUpgradeTimeoutMs, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.on("data", (chunk) => socket.write(chunk));
    socket.on("end", () => socket.end());
    socket.write(Buffer.concat([Buffer.from(header), upstreamGreeting]));
  });
}

async function readUpgradeReply(socket, head, expectedLength) {
  const chunks = [head];
  let receivedLength = head.length;
  if (receivedLength >= expectedLength) return head;
  for await (const chunk of socket) {
    chunks.push(chunk);
    receivedLength += chunk.length;
    if (receivedLength >= expectedLength) break;
  }
  return Buffer.concat(chunks);
}

export async function assertUpgradeEcho(url, headers = {}) {
  const [response, socket, head] = await new Promise((resolve, reject) => {
    const request = http.get(url, {
      headers: { ...headers, connection: "Upgrade", upgrade: "websocket" },
    });
    request.setTimeout(httpUpgradeTimeoutMs, () => request.destroy(new Error("upgrade timed out")));
    request.on("error", reject);
    request.on("upgrade", (...args) => resolve(args));
    request.on("response", (response) => {
      response.resume();
      reject(new Error(`expected HTTP 101, received HTTP ${response.statusCode}`));
    });
  });
  try {
    socket.setTimeout(httpUpgradeTimeoutMs, () => socket.destroy(new Error("tunnel timed out")));
    assert.equal(response.statusCode, 101);
    assert.deepEqual(response.headers["set-cookie"], upgradeCookies);
    const downstreamPayload = Buffer.from([0x82, 0x02, 0x00, 0xfe]);
    const expected = Buffer.concat([upstreamGreeting, downstreamPayload]);
    socket.write(downstreamPayload);
    assert.deepEqual(await readUpgradeReply(socket, head, expected.length), expected);
  } finally {
    socket.destroy();
  }
}
