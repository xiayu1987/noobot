/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { Framebuffer, createDesktopReader } from "@noobot/rdp-client";

test("desktop reader has no mutation or ownership rights", () => {
  assert.throws(() => createDesktopReader({}), TypeError);
  const frame = new Framebuffer(3, 2);
  const reader = createDesktopReader(frame);
  assert.ok(Object.isFrozen(reader));
  assert.deepEqual([reader.width, reader.height, reader.revision], [3, 2, 0]);
  for (const key of ["applyBitmapUpdate", "applyBitmaps", "close"]) {
    assert.equal(key in reader, false);
  }
  frame.close();
});

test("cancelling a reader does not cancel other readers; producer shutdown releases both", async () => {
  const frame = new Framebuffer(2, 1);
  const a = createDesktopReader(frame);
  const b = createDesktopReader(frame);
  const controller = new AbortController();
  const cancelled = a.captureAfter(0, { signal: controller.signal });
  const pending = b.waitForChange(0);
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  await assert.rejects(b.capture(), /No complete frame/);
  frame.close();
  await assert.rejects(pending, /Framebuffer closed/);
  await assert.rejects(a.capture(), /Framebuffer closed/);
  await assert.rejects(b.captureRegion({ x: 0, y: 0, width: 1, height: 1 }), /Framebuffer closed/);
});
