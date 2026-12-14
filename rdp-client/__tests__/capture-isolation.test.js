/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { Framebuffer } from "@noobot/rdp-client";

test("PNG readers own exactly their bytes, even on cache hits", async (t) => {
  const frame = new Framebuffer(2, 1);
  t.after(() => frame.close());
  frame.applyBitmaps([
    { x: 0, y: 0, width: 2, height: 1, bitsPerPixel: 24, encoding: "raw", data: Buffer.alloc(8) },
  ]);
  const area = { x: 1, y: 0, width: 1, height: 1 };
  for (const read of [() => frame.capture(), () => frame.captureRegion(area)]) {
    const [a, b] = await Promise.all([read(), read()]);
    assert.equal(a.png.buffer.byteLength, a.png.length);
    assert.notEqual(a.png.buffer, b.png.buffer);
    const expected = b.png.toString("hex");
    new Uint8Array(a.png.buffer).fill(0);
    assert.equal(b.png.toString("hex"), expected);
    assert.equal((await read()).png.toString("hex"), expected);
  }
});
