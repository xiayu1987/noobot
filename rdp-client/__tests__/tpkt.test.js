/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { decodeTpkt, encodeTpkt } from "../src/transport/tpkt.js";

const wire = Buffer.from("0300000b06e00000000000", "hex");
const payload = Buffer.from("06e00000000000", "hex");
async function collect(chunks) {
  const packets = [];
  for await (const packet of decodeTpkt(chunks)) packets.push(packet);
  return packets;
}

test("encode a TPKT header with the total length in network byte order", () => {
  assert.deepEqual(encodeTpkt(payload), wire);
  assert.equal(encodeTpkt(Buffer.alloc(65531)).readUInt16BE(2), 65535);
  for (const size of [2, 65532]) assert.throws(() => encodeTpkt(Buffer.alloc(size)), RangeError);
});

test("decode every split point and preserve packet ownership", async () => {
  for (let boundary = 1; boundary < wire.length; boundary++) {
    assert.deepEqual(await collect([wire.subarray(0, boundary), wire.subarray(boundary)]), [
      payload,
    ]);
  }
  const input = Buffer.concat([wire, wire]);
  const [first, second] = await collect([input]);
  input.fill(0);
  first.fill(0);
  assert.deepEqual(second, payload);
});

test("reject malformed headers and every truncated prefix", async () => {
  for (const header of ["02000007", "03010007", "03000006", "03000000"]) {
    await assert.rejects(collect([Buffer.from(header, "hex")]), RangeError);
  }
  for (let length = 1; length < wire.length; length++) {
    await assert.rejects(collect([wire.subarray(0, length)]), /Truncated TPKT/);
  }
});
