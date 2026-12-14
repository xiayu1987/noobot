/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { Framebuffer } from "@noobot/rdp-client";

function packet(hex) {
  const bytes = Buffer.from(hex, "hex");
  const header = Buffer.from("01000100000000000000010001000200200001040000", "hex");
  header.writeUInt16LE(bytes.length, 20);
  return Buffer.concat([header, bytes]);
}

test("RGB planes with signed deltas and raw ARGB produce identical rows", async () => {
  for (const hex of ["3010ff10021000100110081000", "00ffffff0000ff080800"]) {
    const frame = new Framebuffer(1, 2);
    frame.applyBitmapUpdate(packet(hex));
    const { png } = await frame.capture();
    assert.equal(
      inflateSync(png.subarray(41, 41 + png.readUInt32BE(33))).toString("hex"),
      "0000ff0800ff0008",
    );
  }
});

test("extended runs preserve per-column predictors", async () => {
  const frame = new Framebuffer(17, 2);
  const packetBytes = packet("3010ff01100201100301100101100801011000");
  packetBytes.writeUInt16LE(16, 8);
  packetBytes.writeUInt16LE(17, 12);

  frame.applyBitmapUpdate(packetBytes);
  const { png } = await frame.capture();
  assert.equal(
    inflateSync(png.subarray(41, 41 + png.readUInt32BE(33))).toString("hex"),
    "00" + "000208".repeat(17) + "00" + "ff0308".repeat(17),
  );
});

test("invalid planar runs cannot publish a partial revision", () => {
  const frame = new Framebuffer(1, 2);
  for (const hex of [
    "30",
    "3000",
    "3001",
    "30200102",
    "3100",
    "20ff0000ff0808",
    "20ff0000ff08080000",
  ]) {
    assert.throws(() => frame.applyBitmapUpdate(packet(hex)), RangeError);
    assert.equal(frame.revision, 0);
  }
});
