/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { once } from "node:events";
import { connectDesktop } from "../src/index.js";
import { key } from "../src/input.js";
import { negotiate } from "../src/protocol/handshake.js";

function apple(types) {
  const sent = [];
  const bytes = [
    Buffer.from("RFB 003.889\n"),
    Buffer.from([types.length]),
    Buffer.from(types),
    Buffer.alloc(16),
    Buffer.alloc(4),
    Buffer.alloc(24),
    Buffer.alloc(0),
  ];
  return { sent, read: () => bytes.shift(), send: (b) => sent.push(b) };
}
test("Apple compatibility selects VNC auth, not None or ARD", async () => {
  const peer = apple([30, 1, 2]);
  await negotiate(peer, "test", true, "local-tunnel");
  assert.equal(String(peer.sent[0]), "RFB 003.008\n");
  assert.deepEqual([...peer.sent[1]], [2]);
  assert.equal(peer.sent[2].length, 16);
  const ard = apple([30]);
  await assert.rejects(negotiate(ard, "test", true, "local-tunnel"), /Screen Sharing/);
  assert.equal(ard.sent.length, 1);
});
test("Mac shortcuts release in reverse order and preserve Ctrl", () => {
  const b = key("Command+Option+C");
  assert.deepEqual(b, key("cmd+opt+c"));
  assert.deepEqual(
    Array.from({ length: 6 }, (_, i) => b.readUInt32BE(i * 8 + 4)),
    [0xffe7, 0xffe9, 99, 99, 0xffe9, 0xffe7],
  );
  assert.equal(key("Ctrl+C").readUInt32BE(4), 0xffe3);
});
for (const first of [true, false])
  test(`auto secure transport: server speaks first=${first}`, { timeout: 5000 }, async (t) => {
    const server = createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    const accepted = once(server, "connection");
    const result = assert.rejects(
      connectDesktop({
        host: "127.0.0.1",
        port: server.address().port,
        password: "test",
        signal: t.signal,
      }),
      first ? /local-tunnel/ : /closed|disconnect|reset|TLS/i,
    );
    const [peer] = await accepted;
    t.after(() => peer.destroy());
    if (first) peer.write("RFB 003.889\n\x01\x02");
    const [data] = await once(peer, "data");
    if (first) assert.equal(String(data), "RFB 003.008\n");
    else assert.equal(data[0], 22);
    peer.destroy();
    await result;
  });
