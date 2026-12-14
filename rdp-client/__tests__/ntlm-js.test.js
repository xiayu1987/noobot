/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { md4, rc4, channel } from "../src/security/ntlm-crypto.js";
import { authenticate, negotiate } from "../src/security/ntlm-handshake.js";

test("RFC 1320 and RFC 6229 known answers", () => {
  assert.equal(md4(Buffer.from("abc")).toString("hex"), "a448017aaf21d8525fc10ae87aa6729d");
  const cipher = rc4(Buffer.from([1, 2, 3, 4, 5]));
  assert.equal(cipher.apply(Buffer.alloc(16)).toString("hex"), "b2396305f03dc027ccc3524a0a1118a8");
  cipher.dispose();
});

test("NTLMv2 rejects missing sealing and malformed target info", () => {
  const packet = Buffer.alloc(72);
  negotiate().copy(packet, 0, 0, 8);
  packet.writeUInt32LE(2, 8);
  packet.writeUInt16LE(16, 40);
  packet.writeUInt32LE(56, 44);
  packet.writeUInt16LE(7, 56);
  packet.writeUInt16LE(8, 58);
  const run = () =>
    authenticate(packet, {
      serverName: "localhost",
      domain: Buffer.alloc(0),
      username: Buffer.from("test", "utf16le"),
      key: Buffer.alloc(16),
    });
  packet.writeUInt32LE(negotiate().readUInt32LE(12) & ~32, 20);
  assert.throws(run, { code: "ERR_RDP_SECURITY_CONTEXT" });
  packet.writeUInt32LE(negotiate().readUInt32LE(12), 20);
  const result = run();
  assert.equal(result.token.readUInt32LE(8), 3);
  result.send.dispose();
  result.receive.dispose();
  packet.writeUInt16LE(65535, 58);
  assert.throws(run, { code: "ERR_RDP_SECURITY_CONTEXT" });
});

test("protected messages cannot be replayed", () => {
  const [a, b] = [0, 1].map(() => channel(Buffer.alloc(16), "client-to-server"));
  const plain = Buffer.from("fixture");
  const packet = a.wrap(plain);
  assert.deepEqual(b.unwrap(packet), plain);
  assert.throws(() => b.unwrap(packet), { code: "ERR_RDP_SECURITY_CONTEXT" });
  a.dispose();
  b.dispose();
});
