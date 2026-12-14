/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { Framebuffer } from "@noobot/rdp-client";

test("offset crop preserves source stride and pre-update pixels", async () => {
  const frame = new Framebuffer(3, 3);
  const tile = {
    encoding: "raw",
    bitsPerPixel: 32,
    x: 0,
    y: 0,
    width: 3,
    height: 3,
    data: Buffer.from("00000000ff000000ffffff00000000000000ff0000ff0000" + "00".repeat(12), "hex"),
  };
  frame.applyBitmaps([tile]);
  const pending = frame.captureRegion({ x: 1, y: 1, width: 2, height: 2 });
  frame.applyBitmaps([{ ...tile, data: Buffer.alloc(36) }]);
  const { revision, png } = await pending;
  assert.equal(revision, 1);
  assert.equal(png.toString("ascii", 37, 41), "IDAT");
  const rows = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  assert.equal(rows.toString("hex"), "00ff000000ff00" + "000000ffffffff");
  frame.close();
});
