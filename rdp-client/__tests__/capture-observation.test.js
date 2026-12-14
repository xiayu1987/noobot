/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { Framebuffer, createDesktopReader } from "@noobot/rdp-client";

function desktop(t) {
  const frame = new Framebuffer(8, 8);
  const update = () =>
    frame.applyBitmaps([
      {
        x: 0,
        y: 0,
        width: 8,
        height: 8,
        encoding: "raw",
        bitsPerPixel: 32,
        data: Buffer.alloc(8 * 8 * 4, 127),
      },
    ]);
  update();
  t.after(() => frame.close());
  return { frame, reader: createDesktopReader(frame), update };
}

for (const kind of ["full", "region"]) {
  const capture = (reader, options) =>
    kind === "full"
      ? reader.capture(options)
      : reader.captureRegion({ x: 1, y: 2, width: 3, height: 4 }, options);

  test(`${kind} capture cancellation preserves other readers and detaches listeners`, async (t) => {
    const { reader } = desktop(t);
    const controller = new AbortController();
    const reason = new Error("reader cancelled");
    const pending = capture(reader, { signal: controller.signal });
    const other = capture(reader);
    controller.abort(reason);
    await assert.rejects(pending, (error) => error === reason);
    assert.equal((await other).revision, 1);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    assert.equal((await capture(reader)).revision, 1);
  });

  test(`${kind} capture rejects pre-cancellation and shutdown`, async (t) => {
    const { reader, frame } = desktop(t);
    const reason = new Error("already cancelled");
    await assert.rejects(
      capture(reader, { signal: AbortSignal.abort(reason) }),
      (error) => error === reason,
    );
    const pending = capture(reader);
    frame.close();
    await assert.rejects(pending, /closed/);
    await assert.rejects(capture(reader), /closed/);
  });

  test(`${kind} capture timestamps identify snapshots and survive cache hits`, async (t) => {
    const { reader, update } = desktop(t);
    const before = Date.now();
    const first = await capture(reader);
    assert.ok(Date.parse(first.capturedAt) >= before);
    assert.ok(Date.parse(first.capturedAt) <= Date.now());
    const cached = await capture(reader);
    assert.equal(cached.capturedAt, first.capturedAt);
    assert.notEqual(cached.png, first.png);
    update();
    const next = await capture(reader);
    assert.equal(next.revision, first.revision + 1);
    assert.ok(Date.parse(next.capturedAt) >= Date.parse(first.capturedAt));
  });
}

test("captureAfter retains the cached snapshot timestamp", async (t) => {
  const { reader } = desktop(t);
  const first = await reader.capture();
  const after = await reader.captureAfter(0);
  assert.equal(after.capturedAt, first.capturedAt);
  assert.equal(after.revision, first.revision);
});
