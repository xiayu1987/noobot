/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { Framebuffer } from "@noobot/rdp-client";

const tile = {
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  bitsPerPixel: 24,
  encoding: "raw",
  data: Buffer.from([1, 2, 3, 0]),
};

test("captureAfter reads a complete frame and freezes the requested area", async () => {
  const frame = new Framebuffer(2, 1);
  const region = { x: 1, y: 0, width: 1, height: 1 };
  const pending = frame.captureAfter(0, { region });
  region.x = 0;
  frame.applyBitmaps([tile]);
  frame.applyBitmaps([{ ...tile, x: 1 }]);
  const image = await pending;
  assert.equal(image.x, 1);
  assert.equal(image.revision, 2);
  assert.deepEqual(await frame.captureAfter(1), await frame.capture());
  await assert.rejects(frame.captureAfter(2, { region: { ...region, x: 2 } }), RangeError);
});

test("abort between notification and delivery only cancels that reader", async () => {
  const frame = new Framebuffer(1, 1);
  const control = new AbortController();
  const pending = frame.captureAfter(0, { signal: control.signal });
  const other = frame.captureAfter(0);
  frame.applyBitmaps([tile]);
  control.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal((await other).revision, 1);
  const waiting = frame.captureAfter(1);
  frame.close();
  await assert.rejects(waiting, /closed/);
});
