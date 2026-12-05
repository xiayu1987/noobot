/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { listenHttpTestServer } from "@noobot/shared/testing/http-test-server";
import { DEVELOPMENT_THRESHOLDS } from "../../scripts/lib/development-thresholds.mjs";

test("HTTP test servers bind a Fetch-accessible dynamic port", async (t) => {
  const server = await listenHttpTestServer(
    createServer((_request, response) => response.end("ok")),
  );
  t.after(
    () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  );
  const { port } = server.address();
  assert.ok(port >= 49152 && port < 65536);
  assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), "ok");
});

test("HTTP test servers try a new candidate when a port is occupied or access-denied", async () => {
  const server = new EventEmitter();
  const ports = [49152, 49153, 49154];
  const failureCodes = ["EADDRINUSE", "EACCES"];
  server.listen = (port, host) => {
    assert.equal(port, ports.shift());
    assert.equal(host, "127.0.0.1");
    const code = failureCodes.shift();
    queueMicrotask(() => {
      if (code) server.emit("error", Object.assign(new Error("unavailable"), { code }));
      else server.emit("listening");
    });
  };
  const candidates = [...ports];
  assert.equal(await listenHttpTestServer(server, () => candidates.shift()), server);
  assert.equal(ports.length, 0);
  assert.equal(server.listenerCount("listening"), 0);
  assert.equal(server.listenerCount("error"), 0);
});

for (const [code, expectedAttempts] of [
  ["EADDRINUSE", DEVELOPMENT_THRESHOLDS.testing.httpServerBindAttempts],
  ["EACCES", DEVELOPMENT_THRESHOLDS.testing.httpServerBindAttempts],
  ["EADDRNOTAVAIL", 1],
]) {
  test(`HTTP test servers surface ${code} after ${expectedAttempts} bind attempts`, async () => {
    const server = new EventEmitter();
    const failure = Object.assign(new Error("bind failed"), { code });
    let attempts = 0;
    server.listen = () => {
      attempts++;
      queueMicrotask(() => server.emit("error", failure));
    };
    await assert.rejects(listenHttpTestServer(server), (error) => error === failure);
    assert.equal(attempts, expectedAttempts);
    assert.equal(server.listenerCount("listening"), 0);
    assert.equal(server.listenerCount("error"), 0);
  });
}
