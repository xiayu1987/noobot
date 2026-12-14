/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { Framebuffer } from "@noobot/rdp-client";

test("crop budget spans revisions and shares nonconsecutive requests", async () => {
  const frame = new Framebuffer(3, 1);
  const tile = {
    x: 0,
    y: 0,
    width: 3,
    height: 1,
    encoding: "raw",
    bitsPerPixel: 32,
    data: Buffer.alloc(12),
  };
  const crop = (x) => frame.captureRegion({ x, y: 0, width: 1, height: 1 });
  frame.applyBitmaps([tile]);
  const first = crop(0);
  const second = crop(1);
  const shared = crop(0);
  const full = frame.capture();
  frame.applyBitmaps([tile]);
  await assert.rejects(crop(0), { code: "ERR_CAPTURE_BUSY" });
  const [a, b, c, snapshot] = await Promise.all([first, second, shared, full]);
  assert.deepEqual(a, c);
  assert.notEqual(a.png, c.png);
  assert.equal(b.revision, 1);
  assert.equal(snapshot.revision, 1);
  assert.equal((await crop(0)).revision, 2);
  frame.close();
});
