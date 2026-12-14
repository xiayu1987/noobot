/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { Framebuffer } from "@noobot/rdp-client";

test("crop cache isolates readers and follows coordinates, updates and close", async () => {
  const fb = new Framebuffer(2, 1);
  const left = { x: 0, y: 0, width: 1, height: 1 };
  const right = { ...left, x: 1 };
  const red = { ...left, encoding: "raw", bitsPerPixel: 24, data: Buffer.from([0, 0, 255, 0]) };
  const black = { ...red, data: Buffer.alloc(4) };
  fb.applyBitmaps([red, { ...black, ...right }]);
  const [a, b] = await Promise.all([fb.captureRegion(left), fb.captureRegion(left)]);
  a.png.fill(0);
  assert.deepEqual(await fb.captureRegion(left), b);
  const other = await fb.captureRegion(right);
  assert.notDeepEqual(other.png, b.png);
  const pending = fb.captureRegion(right);
  fb.applyBitmaps([{ ...red, ...right }]);
  assert.deepEqual(await pending, other);
  const { capturedAt, ...updated } = await fb.captureRegion(right);
  assert.ok(Number.isFinite(Date.parse(capturedAt)));
  assert.deepEqual(updated, { ...right, revision: 2, png: b.png });
  const cached = fb.captureRegion(right);
  fb.close();
  await assert.rejects(cached, /closed/);
});
