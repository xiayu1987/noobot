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

test("HTTP test servers retry occupied ports without masking other bind failures", async () => {
  const server = new EventEmitter();
  let attempts = 0;
  let failure = Object.assign(new Error("occupied"), { code: "EADDRINUSE" });
  server.listen = (port, host) => {
    assert.equal(port, 49152);
    assert.equal(host, "127.0.0.1");
    attempts++;
    queueMicrotask(() => (failure ? server.emit("error", failure) : server.emit("listening")));
    if (attempts === 1)
      queueMicrotask(() => {
        failure = null;
      });
  };
  assert.equal(await listenHttpTestServer(server, () => 49152), server);
  assert.equal(attempts, 2);
  failure = Object.assign(new Error("denied"), { code: "EACCES" });
  await assert.rejects(
    listenHttpTestServer(server, () => 49152),
    (error) => error === failure,
  );
  assert.equal(attempts, 3);
  assert.equal(server.listenerCount("listening"), 0);
  assert.equal(server.listenerCount("error"), 0);
});

test("HTTP test servers report exhausted port allocation", async () => {
  const server = new EventEmitter();
  const failure = Object.assign(new Error("occupied"), { code: "EADDRINUSE" });
  let attempts = 0;
  server.listen = () => {
    attempts++;
    queueMicrotask(() => server.emit("error", failure));
  };
  await assert.rejects(listenHttpTestServer(server), (error) => error === failure);
  assert.equal(attempts, DEVELOPMENT_THRESHOLDS.testing.httpServerBindAttempts);
});
