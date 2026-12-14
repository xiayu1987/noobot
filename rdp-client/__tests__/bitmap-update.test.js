/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { Framebuffer } from "@noobot/rdp-client";

const raw = "00000000000000000100010010000000040000f80000";
const green = "0100000001000000010001001800";
const update = (tail) => Buffer.from("01000200" + raw + green + tail, "hex");

test("mixed rectangles commit once with and without compression header", async () => {
  for (const tail of ["010404006100ff00", "01000c0000000400030003006100ff00"]) {
    const frame = new Framebuffer(2, 1);
    const packet = update(tail);
    assert.equal(frame.applyBitmapUpdate(packet), 1);
    packet.fill(0);
    const { png } = await frame.capture();
    assert.equal(
      inflateSync(png.subarray(41, 41 + png.readUInt32BE(33))).toString("hex"),
      "00ff000000ff00",
    );
  }
});

test("reject partial, oversized and inconsistent updates before commit", async () => {
  const frame = new Framebuffer(2, 1);
  const packet = update("01000c0000000400030003006100ff00");
  frame.applyBitmapUpdate(packet);
  const before = await frame.capture();
  for (let n = 0; n < packet.length; n++) {
    assert.throws(() => frame.applyBitmapUpdate(packet.subarray(0, n)), RangeError);
  }
  for (const pos of [0, 2, 8, 40, 42, 44, 46, 48, 50]) {
    const invalid = Buffer.from(packet);
    invalid[pos] ^= 2;
    assert.throws(() => frame.applyBitmapUpdate(invalid), RangeError);
  }
  assert.throws(
    () => frame.applyBitmapUpdate(Buffer.concat([packet, Buffer.alloc(1)])),
    RangeError,
  );
  assert.deepEqual(await frame.capture(), before);
});
