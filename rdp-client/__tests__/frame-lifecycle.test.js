/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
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

test("only complete committed frames wake readers", async () => {
  const frame = new Framebuffer(2, 1);
  const first = frame.waitForChange(0);
  frame.applyBitmaps([tile]);
  const partial = frame.waitForChange(0);
  assert.throws(() => frame.applyBitmaps([{ ...tile, x: 2 }]), RangeError);
  assert.equal(await Promise.race([first, partial, setImmediate("pending")]), "pending");
  frame.applyBitmaps([{ ...tile, x: 1 }]);
  assert.deepEqual(await Promise.all([first, partial, frame.waitForChange(1)]), [2, 2, 2]);
  await assert.rejects(frame.waitForChange(3), RangeError);
});

test("cancelling a reader leaves other listeners active", async () => {
  const frame = new Framebuffer(1, 1);
  const controller = new AbortController();
  const cancelled = frame.waitForChange(0, { signal: controller.signal });
  const active = frame.waitForChange(0);
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  frame.applyBitmaps([tile]);
  assert.equal(await active, 1);
});

test("close invalidates pending waits, encoding, queued and cached reads", async () => {
  const frame = new Framebuffer(1, 1);
  frame.applyBitmaps([tile]);
  await frame.capture();
  const cached = frame.capture();
  frame.applyBitmaps([tile]);
  const encoding = frame.capture();
  frame.applyBitmaps([tile]);
  const queued = frame.capture();
  const waiting = frame.waitForChange(frame.revision);
  frame.close();
  frame.close();
  assert.throws(() => frame.applyBitmaps([tile]), /closed/);
  await Promise.all(
    [cached, encoding, queued, waiting, frame.capture(), frame.waitForChange(0)].map((task) =>
      assert.rejects(task, /closed/),
    ),
  );
});
