/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import test from "node:test";
import { connectRdpTransport } from "../src/transport/connect.js";

const scenarios = [
  [
    "rejects TLS without NLA",
    "030000130ed000000000000200080001000000",
    /did not negotiate RDP NLA/,
  ],
  ["times out before X.224 confirmation", null, /negotiation timed out/],
  [
    "times out during the TLS handshake",
    "030000130ed000000000000200080002000000",
    /negotiation timed out/,
  ],
];

for (const [name, reply, error] of scenarios) {
  test(`RDP transport ${name} and closes the connection`, { timeout: 5000 }, async (t) => {
    let peer;
    const server = createServer((socket) => {
      peer = socket;
      socket.on("error", (failure) => assert.equal(failure.code, "ECONNRESET"));
      socket.once("data", () => {
        if (reply) socket.write(Buffer.from(reply, "hex"));
      });
      socket.resume();
    });
    t.after(() => {
      peer?.destroy();
      return new Promise((resolve) => server.close(resolve));
    });
    const closed = new Promise((resolve) => {
      server.once("connection", (socket) => socket.once("close", resolve));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    await assert.rejects(
      connectRdpTransport({
        host: "127.0.0.1",
        port: server.address().port,
        timeoutMs: 500,
      }),
      error,
    );
    await closed;
  });
}
