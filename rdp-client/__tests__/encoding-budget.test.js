/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHook } from "node:async_hooks";
import { Framebuffer } from "@noobot/rdp-client";

test("idle updates do not compress; concurrent and cached full-frame readers share one encoder", async () => {
  const frame = new Framebuffer(2, 1);
  const area = { x: 0, y: 0, width: 2, height: 1 };
  const update = { ...area, encoding: "raw", bitsPerPixel: 32, data: Buffer.alloc(8) };
  let encoders = 0;
  const hook = createHook({
    init(_, type) {
      if (type === "ZLIB") encoders++;
    },
  });
  hook.enable();
  try {
    frame.applyBitmaps([update]);
    frame.applyBitmaps([update]);
    assert.equal(encoders, 0);
    const images = await Promise.all([
      frame.capture(),
      frame.captureRegion(area),
      frame.captureAfter(0),
    ]);
    assert.deepEqual(
      images.map((image) => image.revision),
      [2, 2, 2],
    );
    await frame.capture();
    assert.equal(encoders, 1);
    frame.applyBitmaps([update]);
    assert.equal((await frame.capture()).revision, 3);
    assert.equal(encoders, 2);
  } finally {
    hook.disable();
    frame.close();
  }
});
