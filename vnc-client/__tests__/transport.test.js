/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createWriter } from "../src/transport/writer.js";
import { connectTransport } from "../src/transport/connect.js";
import { PassThrough } from "node:stream";

function fixture() {
  const socket = new EventEmitter();
  const writes = [];
  socket.write = (data, done) => {
    writes.push({ data, done });
    return writes.length > 1;
  };
  return { socket, writes, ...createWriter(() => socket) };
}

for (const drainFirst of [true, false]) {
  test(`VNC waits for both callback and drain, drainFirst=${drainFirst}`, async () => {
    const { send, socket, writes } = fixture();
    const all = Promise.all([send("click"), send("update")]);
    const drain = () => socket.emit("drain");
    const done = () => writes[0].done();
    (drainFirst ? drain : done)();
    assert.equal(writes.length, 1);
    (drainFirst ? done : drain)();
    assert.equal(writes[1].data, "update");
    writes[1].done();
    await all;
  });
}

test("closing a blocked writer rejects queued inputs without replay", async () => {
  const { send, close, socket, writes } = fixture();
  const pending = [send("drag"), send("key")];
  close();
  close();
  socket.emit("drain");
  writes[0].done();
  await Promise.all([...pending, send("more")].map((p) => assert.rejects(p, /closed/)));
  assert.equal(writes.length, 1);
});

test("closing before drain settles pending writes and releases listeners", async () => {
  const { send, socket, writes } = fixture();
  const pending = [send("drag"), send("key")];
  writes[0].done();
  socket.emit("close", false);
  assert.equal(socket.listenerCount("drain"), 0);
  await Promise.all(pending.map((p) => assert.rejects(p, /closed/)));
  assert.equal(writes.length, 1);
});

test("a write callback failure closes the transport even without a socket error", async () => {
  const tunnel = new PassThrough();
  const error = new Error("write rejected");
  const failures = [];
  tunnel.write = (_, done) => {
    done(error);
    return false;
  };
  const transport = connectTransport({ transportMode: "ssh-tunnel", tunnel }, (reason) => {
    failures.push(reason);
    transport.destroy();
  });
  await assert.rejects(transport.send("input"), error);
  assert.deepEqual(failures, [error]);
  assert.equal(tunnel.listenerCount("drain"), 0);
  assert.equal(tunnel.destroyed, true);
});

test("write error terminates the whole queue", async () => {
  const { send, writes } = fixture();
  const pending = [send("key"), send("click")];
  writes[0].done(new Error("disconnected"));
  await Promise.all(pending.map((p) => assert.rejects(p, /disconnected/)));
  assert.equal(writes.length, 1);
});
