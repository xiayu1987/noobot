/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { Framebuffer } from "@noobot/rdp-client";

test("overlapping tiles sharing bytes across scanlines cannot hide one missing pixel", async () => {
  for (let gap = 1; gap < 18; gap++) {
    const frame = new Framebuffer(19, 3);
    const tile = (x, y, width, height) => ({
      x,
      y,
      width,
      height,
      encoding: "raw",
      bitsPerPixel: 32,
      data: Buffer.alloc(width * height * 4, 255),
    });
    const left = tile(0, 0, gap, 3);
    frame.applyBitmaps([left, left, tile(gap + 1, 0, 18 - gap, 3)]);
    frame.applyBitmaps([tile(0, 0, 19, 1), tile(0, 2, 19, 1)]);
    await assert.rejects(frame.capture(), /No complete frame/);
    frame.applyBitmaps([tile(gap, 1, 1, 1)]);
    assert.equal((await frame.capture()).revision, 3);
    frame.close();
  }
});
