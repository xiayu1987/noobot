/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { Framebuffer } from "@noobot/rdp-client";

for (const action of ["abort", "close"]) {
  test(`${action} settles captureAfter before asynchronous PNG delivery`, async () => {
    const frame = new Framebuffer(2, 1);
    frame.applyBitmaps([
      { x: 0, y: 0, width: 2, height: 1, bitsPerPixel: 24, encoding: "raw", data: Buffer.alloc(8) },
    ]);
    const controller = new AbortController();
    const region = action === "abort" ? { x: 1, y: 0, width: 1, height: 1 } : undefined;
    const pending = frame.captureAfter(0, { region, signal: controller.signal });
    await Promise.resolve();
    const other = action === "abort" ? frame.captureRegion(region) : undefined;
    if (other) controller.abort(new Error("cancelled"));
    else frame.close();
    const checked = assert.rejects(pending, other ? /cancelled/ : /closed/);
    const outcome = await Promise.race([
      checked.then(() => "settled"),
      new Promise((resolve) => setImmediate(resolve, "late")),
    ]);
    assert.equal(outcome, "settled");
    if (other) assert.equal((await other).revision, 1);
    frame.close();
  });
}
