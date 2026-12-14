/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test from "node:test";
import { createGraphicsSession } from "@noobot/rdp-client";

test("100 graphics lifetimes release parent listeners and pending readers", async () => {
  const { signal } = new AbortController();
  for (let cycle = 0; cycle < 100; cycle++) {
    const session = createGraphicsSession({ width: 1, height: 1, signal, idleMs: 60000 });
    const { desktop } = session;
    assert.equal(desktop.revision, 0);
    const waiting = assert.rejects(desktop.captureAfter(0), /closed/i);

    const packet = Buffer.from("0100010000000000000000000100010020000000040000000000", "hex");
    packet[22] = cycle;
    session.applyBitmapUpdate(packet);
    assert.equal(desktop.revision, 1);
    session.close();
    session.close();
    await waiting;
    await assert.rejects(desktop.capture(), /closed/i);
    assert.equal(session.signal.aborted, true);
    assert.equal(getEventListeners(signal, "abort").length, 0);
  }
});
