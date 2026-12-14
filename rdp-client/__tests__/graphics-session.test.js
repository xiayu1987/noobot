/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createGraphicsSession } from "@noobot/rdp-client";

const size = { width: 1, height: 1 };

test("100 releases detach parent listeners and settle pending captures", async () => {
  const { signal } = new AbortController();
  for (let i = 0; i < 100; i++) {
    const session = createGraphicsSession({ ...size, signal, idleMs: 60000 });
    const pending = session.desktop.captureAfter(0);
    session.close();
    session[Symbol.dispose]();
    await assert.rejects(pending, /closed/);
    assert.equal(getEventListeners(signal, "abort").length, 0);
  }
});

test("parent cancellation preserves reason and does not affect another session", async () => {
  const parent = new AbortController();
  const options = { ...size, signal: parent.signal };
  const session = createGraphicsSession(options);
  const other = createGraphicsSession(size);
  const waiting = session.desktop.waitForChange(0);
  parent.abort();
  await assert.rejects(waiting, /closed/);
  assert.equal(session.signal.reason, parent.signal.reason);
  assert.throws(() => createGraphicsSession(options), { name: "AbortError" });
  assert.equal(other.signal.aborted, false);
  other.close();
});

test("idle timeout releases waiting readers", async () => {
  assert.throws(() => createGraphicsSession({ ...size, idleMs: -1 }), RangeError);
  const session = createGraphicsSession({ ...size, idleMs: 5 });
  const stopped = assert.rejects(session.desktop.waitForChange(0), /closed/);
  await delay(40);
  assert.equal(session.signal.reason.name, "TimeoutError");
  await stopped;
});

test("invalid update invalidates previously cached desktop", async () => {
  const session = createGraphicsSession(size);

  const packet = Buffer.from("010001000000000000000000010001001800000004000000ff00", "hex");
  session.applyBitmapUpdate(packet);
  assert.equal((await session.desktop.capture()).revision, 1);
  assert.throws(() => session.applyBitmapUpdate(Buffer.alloc(0)));
  assert.equal(session.signal.aborted, true);
  await assert.rejects(session.desktop.capture(), /closed/);
});
