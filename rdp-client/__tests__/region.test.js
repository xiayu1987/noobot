/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { Framebuffer } from "@noobot/rdp-client";

const right = { x: 1, y: 0, width: 1, height: 2 };
const frame = {
  x: 0,
  y: 0,
  width: 2,
  height: 2,
  bitsPerPixel: 24,
  encoding: "raw",
  data: Buffer.from([0, 0, 0, 255, 0, 0, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0]),
};

test("crop preserves row order and version across updates", async () => {
  const fb = new Framebuffer(2, 2);
  fb.applyBitmaps([frame]);
  const pending = fb.captureRegion(right);
  fb.applyBitmaps([{ ...frame, data: Buffer.alloc(16) }]);
  const { png, capturedAt, ...meta } = await pending;
  assert.ok(Number.isFinite(Date.parse(capturedAt)));
  assert.deepEqual(meta, { ...right, revision: 1 });
  assert.equal(png.readUInt32BE(16), 1);
  assert.equal(png.readUInt32BE(20), 2);
  assert.deepEqual(
    [...inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)))],
    [0, 255, 0, 0, 0, 0, 0, 255],
  );
  assert.deepEqual(await fb.captureRegion(frame), { x: 0, y: 0, ...(await fb.capture()) });
  fb.close();
});

test("crop rejects incomplete, invalid and closed frames", async () => {
  const fb = new Framebuffer(2, 2);
  await assert.rejects(fb.captureRegion(right), /No complete frame/);
  fb.applyBitmaps([frame]);
  for (const invalid of [{ x: -1 }, { y: 1 }, { x: 0.5 }, { width: 0 }]) {
    await assert.rejects(fb.captureRegion({ ...right, ...invalid }), RangeError);
  }
  const pending = fb.captureRegion(right);
  fb.close();
  await assert.rejects(pending, /closed/);
});
