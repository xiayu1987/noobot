/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { once } from "node:events";
import { inflateSync } from "node:zlib";
import { connectDesktop } from "../src/index.js";
import { reader } from "../src/transport/reader.js";
test("VNC reports invalid fields separately before opening a connection", async () => {
  const host = "127.0.0.1";
  await assert.rejects(connectDesktop({ host: " ", password: "abc" }), /host is required/);
  await assert.rejects(connectDesktop({ host }), /password is required/);
  await assert.rejects(connectDesktop({ host, password: "" }), /password is required/);
  await assert.rejects(connectDesktop({ host, password: "中文" }), /printable ASCII/);
  await assert.rejects(connectDesktop({ host, password: "123456789" }), /8-character limit/);
});

async function setup(t, options = {}) {
  const host = "127.0.0.1",
    server = createServer();
  server.listen(0, host);
  await once(server, "listening");
  t.after(() => server.close());
  const connected = once(server, "connection");
  const pending = connectDesktop({
    host,
    port: server.address().port,
    password: "test",
    transportMode: "local-tunnel",
    ...options,
  });
  pending.catch(() => {});
  const [socket] = await connected;
  t.after(() => socket.destroy());
  const read = reader(socket);
  socket.write("RFB 003.");
  socket.write("008\n");
  assert.equal(String(await read(12)), "RFB 003.008\n");
  socket.write(Buffer.from([1, 2]));
  assert.equal((await read(1))[0], 2);
  socket.write(Buffer.alloc(16));
  await read(16);
  return { socket, pending, read };
}
test("authentication rejected before session creation", async (t) => {
  const { socket, pending } = await setup(t);
  socket.write(Buffer.from([0, 0, 0, 1]));
  await assert.rejects(pending, /authentication failed/);
});
test(
  "first frame, click, incremental copy, resize and disconnect",
  { timeout: 5000 },
  async (t) => {
    const { socket, pending, read } = await setup(t);
    socket.write(Buffer.alloc(4));
    assert.equal((await read(1))[0], 1);
    const init = Buffer.alloc(24);
    init.writeUInt16BE(2);
    init.writeUInt16BE(1, 2);
    socket.write(init);
    const formats = await read(48);
    assert.equal(formats.readInt32BE(24), 16);
    assert.equal(formats.readInt32BE(28), 7);
    assert.equal((await read(10))[1], 0);
    const write = (hex) => socket.write(Buffer.from(hex, "hex"));
    write("0000000100000000000200010000000700ff000000ff00");
    const session = await pending;
    assert.equal((await read(10))[1], 1);
    await session.click({ x: 1, y: 0 });
    assert.equal((await read(12)).toString("hex"), "050100010000050000010000");
    assert.equal(session.capabilities.unicodeText, true);
    await assert.rejects(session.type("\ud800"), RangeError);
    await assert.rejects(session.type("\0"), RangeError);
    await session.type("中文😀é");
    const text = await read(64);
    for (const [i, code] of [0x01004e2d, 0x01006587, 0x0101f600, 233].entries()) {
      assert.equal(text.readUInt32BE(i * 16 + 4), code);
      assert.equal(text.readUInt32BE(i * 16 + 12), code);
    }
    await session.key("CTRL+A");
    assert.equal((await read(32)).readUInt32BE(4), 0xffe3);
    write("0000000100010000000100010000000100000000");
    await read(10);
    const { png } = await session.capture();
    assert.deepEqual(
      [...inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)))],
      [0, 255, 0, 0, 255, 0, 0],
    );
    const next = session.capture({
      afterRevision: session.revision,
      region: { x: 0, y: 0, width: 1, height: 1 },
    });
    write("000000010000000000010001ffffff21");
    assert.equal((await read(10))[1], 0);
    assert.equal(session.state, "resizing");
    write("000000010000000000010001000000000000ff00");
    assert.equal((await next).revision, 3);
    await read(10);
    assert.equal(session.width, 1);
    assert.equal(session.revision, 3);
    await session.disconnect();
    assert.equal(session.state, "closed");
  },
);

import { negotiate } from "../src/protocol/handshake.js";
import { gesture } from "../src/input.js";
for (const version of ["003", "007", "008"])
  test("RFB " + version + " security negotiation", async () => {
    const init = Buffer.alloc(24);
    init.writeUInt16BE(2);
    init.writeUInt16BE(3, 2);
    let upgraded = false;
    const secure = version === "008";
    const bytes = Buffer.concat([
      Buffer.from("RFB 003." + version + "\n"),
      Buffer.from(
        secure ? "0113000200010000010501" : version === "003" ? "00000002" : "0102",
        "hex",
      ),
      Buffer.alloc(20),
      init,
    ]);
    let pos = 0;
    const sent = [];
    const dims = await negotiate(
      {
        read: (n) => {
          const b = bytes.subarray(pos, pos + n);
          pos += n;
          return b;
        },
        send: (b) => sent.push(b),
        upgrade: () => {
          upgraded = true;
        },
      },
      "test",
      true,
      secure ? "vencrypt" : "direct-tls",
    );
    assert.equal(upgraded, secure);
    assert.deepEqual(dims, [2, 3]);
    if (secure) assert.equal(sent[3].readUInt32BE(), 261);
  });
test("never downgrade or use a remote plaintext tunnel", async () => {
  await assert.rejects(
    connectDesktop({ host: "example.invalid", password: "test", transportMode: "local-tunnel" }),
    RangeError,
  );
  const data = [Buffer.from("RFB 003.008\n"), Buffer.from([1]), Buffer.from([2])];
  await assert.rejects(
    negotiate({ read: () => data.shift(), send: () => {} }, "test", true, "vencrypt"),
    /security type/,
  );
});
test("pointer gesture bounds and button release", () => {
  const bounds = { width: 10, height: 10 };
  assert.throws(() => gesture("scroll", { x: 0, y: 0, steps: 0 }, bounds), RangeError);
  assert.equal(
    gesture("drag", { x: 0, y: 0, toX: 3, toY: 4 }, bounds).subarray(-6).toString("hex"),
    "050000030004",
  );
});
