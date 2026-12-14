/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { createHook } from "node:async_hooks";
import { getEventListeners } from "node:events";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { Framebuffer } from "@noobot/rdp-client";

const area = { x: 0, y: 0, width: 2, height: 1 };
const tile = { ...area, bitsPerPixel: 24, encoding: "raw", data: Buffer.alloc(8) };
const busy = { code: "ERR_DESKTOP_BUSY" };

test("64 waits share a bounded budget and cancellation makes room for another reader", async () => {
  const frame = new Framebuffer(2, 1);
  const controller = new AbortController();
  const cancelled = frame.waitForChange(0, { signal: controller.signal });
  const pending = Array.from({ length: 63 }, () => frame.waitForChange(0));
  try {
    await assert.rejects(frame.waitForChange(0), busy);
    await assert.rejects(frame.captureAfter(0), busy);
    const reason = new Error("reader stopped");
    controller.abort(reason);
    await assert.rejects(cancelled, (error) => error === reason);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    pending.push(frame.waitForChange(0));
    await assert.rejects(frame.waitForChange(0), busy);
    frame.applyBitmaps([tile]);
    assert.deepEqual(await Promise.all(pending), Array(64).fill(1));
    assert.equal((await frame.capture()).revision, 1);
  } finally {
    frame.close();
  }
});

for (const mode of ["capture", "region", "whole-region"]) {
  test(`${mode} admits 64 readers, rejects overflow and reuses capacity`, async () => {
    const frame = new Framebuffer(2, 1);
    frame.applyBitmaps([tile]);
    const read = () =>
      mode === "capture"
        ? frame.capture()
        : frame.captureRegion(mode === "region" ? { ...area, width: 1 } : area);
    try {
      const images = Array.from({ length: 64 }, read);
      await assert.rejects(read(), busy);
      const results = await Promise.all(images);
      assert.ok(results.every((result) => result.revision === 1));
      assert.notEqual(results[0].png, results[1].png);
      assert.equal((await read()).revision, 1);
    } finally {
      frame.close();
    }
  });
}

test("waits and captures share admission without starting rejected compression work", async () => {
  const frame = new Framebuffer(2, 1);
  frame.applyBitmaps([tile]);
  let encoders = 0;
  const hook = createHook({
    init(_, type) {
      if (type === "ZLIB") encoders++;
    },
  });
  hook.enable();
  try {
    const waits = Array.from({ length: 64 }, () =>
      assert.rejects(frame.waitForChange(1), /closed/),
    );
    await assert.rejects(frame.capture(), busy);
    await assert.rejects(frame.captureRegion(area), busy);
    await assert.rejects(frame.captureRegion({ ...area, width: 1 }), busy);
    assert.equal(encoders, 0);
    frame.close();
    await Promise.all(waits);
    await assert.rejects(frame.capture(), /closed/);
  } finally {
    hook.disable();
    frame.close();
  }
});

test("repeated wait cancellation cleans listeners and does not exhaust admission", async () => {
  const frame = new Framebuffer(2, 1);
  try {
    for (let cycle = 0; cycle < 100; cycle++) {
      const controller = new AbortController();
      const wait = frame.waitForChange(0, { signal: controller.signal });
      controller.abort();
      await assert.rejects(wait, { name: "AbortError" });
      assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    }
    const pending = Array.from({ length: 64 }, () => frame.waitForChange(0));
    frame.applyBitmaps([tile]);
    await Promise.all(pending);
  } finally {
    frame.close();
  }
});

test("bounded wait fanout produces no event-listener warnings and close settles all readers", async () => {
  const warnings = [];
  const onWarning = (warning) => warnings.push(warning);
  process.on("warning", onWarning);
  const frame = new Framebuffer(2, 1);
  try {
    const waits = Array.from({ length: 64 }, () =>
      assert.rejects(frame.waitForChange(0), /closed/),
    );
    frame.close();
    frame.close();
    await Promise.all(waits);
    await setImmediate();
    assert.deepEqual(
      warnings.filter((warning) => warning.name === "MaxListenersExceededWarning"),
      [],
    );
  } finally {
    frame.close();
    process.off("warning", onWarning);
  }
});
