/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { getEventListeners, once } from "node:events";
import { createServer } from "node:net";
import test from "node:test";
import { connectRdpTransport } from "../src/transport/connect.js";

const host = "127.0.0.1";

test("pre-cancelled negotiation preserves the caller reason", async () => {
  const signal = AbortSignal.abort(new Error("disposed"));
  await assert.rejects(
    connectRdpTransport({ host, port: 1, timeoutMs: 1000, signal }),
    (error) => error === signal.reason,
  );
});

for (const stage of ["X.224", "TLS"]) {
  test(`cancel during ${stage} releases peer and listener`, { timeout: 5000 }, async (t) => {
    const controller = new AbortController();
    const { signal } = controller;
    const closed = Promise.withResolvers();
    let peer;
    const server = createServer((socket) => {
      peer = socket;
      socket.once("close", closed.resolve);
      socket.once("data", () => {
        if (stage === "X.224") return controller.abort();
        socket.once("data", () => controller.abort());
        socket.write(Buffer.from("030000130ed000000000000200080002000000", "hex"));
      });
    });
    t.after(() => {
      controller.abort();
      peer?.destroy();
      return new Promise((resolve) => server.close(resolve));
    });
    server.listen(0, host);
    await once(server, "listening");
    await assert.rejects(
      connectRdpTransport({ host, port: server.address().port, timeoutMs: 30000, signal }),
      (error) => signal.aborted && error === signal.reason,
    );
    await closed.promise;
    assert.equal(getEventListeners(signal, "abort").length, 0);
  });
}
