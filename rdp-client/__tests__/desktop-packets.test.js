/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { decodeDesktopPackets, bitmapUpdates } from "../src/transport/desktop-packets.js";

test("mixed TPKT, short and long fast-path packets survive byte splits", async () => {
  const bytes = Buffer.from("0300000702f080000503000000800a01040001000100", "hex");
  for (const chunks of [[bytes], Array.from(bytes, (b) => Buffer.from([b]))]) {
    const [slow, sync, bitmap] = await Array.fromAsync(decodeDesktopPackets(chunks));
    assert.equal(slow.toString("hex"), "02f080");
    assert.deepEqual([...bitmapUpdates(sync.fastPath)], []);
    assert.deepEqual([...bitmapUpdates(bitmap.fastPath)], [Buffer.from("01000100", "hex")]);
  }
});

test("incomplete frames and oversized update lengths fail closed", async () => {
  await assert.rejects(Array.fromAsync(decodeDesktopPackets([Buffer.from([0, 128])])), /Truncated/);
  assert.throws(() => [...bitmapUpdates(Buffer.from([1, 255, 255]))], /Truncated/);
});
