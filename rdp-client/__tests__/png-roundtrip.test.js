/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync, crc32 } from "node:zlib";
import { Framebuffer } from "@noobot/rdp-client";

test("multi-block PNG preserves every pixel and chunk boundary for full and cropped frames", async () => {
  const frame = new Framebuffer(257, 129);
  const { width, height } = frame;
  const data = Buffer.alloc(width * height * 4);
  let state = 123;
  for (let i = 0; i < data.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    data[i] = state >>> 24;
  }
  frame.applyBitmaps([{ x: 0, y: 0, width, height, encoding: "raw", bitsPerPixel: 32, data }]);
  for (const area of [
    { x: 0, y: 0, width, height },
    { x: 7, y: 5, width: 249, height: 123 },
  ]) {
    const { png } = await frame.captureRegion(area);
    assert.equal(png.readUInt32BE(16), area.width);
    assert.equal(png.readUInt32BE(20), area.height);
    const length = png.readUInt32BE(33);
    assert.ok(length > 65535);
    assert.equal(png.length, length + 57);
    assert.equal(png.readUInt32BE(41 + length), crc32(png.subarray(37, 41 + length)));
    assert.equal(png.subarray(-12).toString("hex"), "0000000049454e44ae426082");
    const rows = Buffer.alloc((area.width * 3 + 1) * area.height);
    let out = 0;
    for (let y = area.y; y < area.y + area.height; y++) {
      out++;
      for (let x = area.x; x < area.x + area.width; x++) {
        const i = ((height - y - 1) * width + x) * 4;
        rows[out++] = data[i + 2];
        rows[out++] = data[i + 1];
        rows[out++] = data[i];
      }
    }
    assert.deepEqual(inflateSync(png.subarray(41, 41 + length)), rows);
  }
  frame.close();
});
