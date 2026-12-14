/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";
import { Framebuffer } from "@noobot/rdp-client";

for (const [format, payload] of [
  ["18000000", "ff0000" + "ffffff".repeat(3) + "0000ff" + "ffffff".repeat(3)],
  ["18000104", "64ff0000640000ff"],
  ["20000104", "2000000000ffffffff0000000000000000ffffffff0000000000"],
]) {
  test(`right-edge bitmap ${format} preserves visible rows`, async () => {
    const fb = new Framebuffer(1, 2);
    const packet = Buffer.from(
      "01000100000000000000010004000200" + format + "0000" + payload,
      "hex",
    );
    packet.writeUInt16LE(packet.length - 22, 20);
    fb.applyBitmapUpdate(packet);
    const snapshot = await fb.capture();
    const { png } = snapshot;
    assert.equal(
      inflateSync(png.subarray(41, 41 + png.readUInt32BE(33))).toString("hex"),
      "00ff0000000000ff",
    );
    packet.writeUInt16LE(4, 8);
    assert.throws(() => fb.applyBitmapUpdate(packet), /destination/);
    assert.deepEqual(await fb.capture(), snapshot);
    fb.close();
  });
}

test("reject excessive rectangle count before parsing entries", () => {
  const fb = new Framebuffer(1, 1);
  assert.throws(() => fb.applyBitmapUpdate(Buffer.from("01000110", "hex")), /rectangle count/);
  fb.close();
});
