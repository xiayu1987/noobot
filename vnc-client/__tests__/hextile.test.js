/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { Framebuffer } from "@noobot/desktop-core";
import { inflateSync } from "node:zlib";
import { update } from "../src/protocol/messages.js";

async function decode(frame, hex) {
  const bytes = Buffer.from("00000001000000000011000100000005" + hex, "hex");
  let pos = 0;
  await update(async (n) => {
    assert.ok(pos + n <= bytes.length);
    return bytes.subarray(pos, (pos += n));
  }, frame);
  assert.equal(pos, bytes.length);
  const { png } = await frame.capture();
  return inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)))
    .subarray(1)
    .toString("hex");
}

test("Hextile carries background and foreground to a partial edge tile", async () => {
  const frame = new Framebuffer(17, 1);
  assert.equal(
    await decode(frame, "0eff00000000ff000001001008010000"),
    "00ff00".repeat(2) + "ff0000".repeat(14) + "00ff00",
  );
  frame.close();
});

test("Hextile colored subrect and raw edge tile discard padding", async () => {
  const frame = new Framebuffer(17, 1);
  assert.equal(
    await decode(frame, "1a000000ff01010203fff00001040506ff"),
    "000000".repeat(15) + "010203040506",
  );
  frame.close();
});

test("invalid Hextile edge does not publish a partial update", async () => {
  const frame = new Framebuffer(17, 1);
  await assert.rejects(decode(frame, "06ff00000000ff000008010010"), /Invalid Hextile/);
  assert.equal(frame.revision, 0);
  assert.equal(frame.complete, false);
  frame.close();
});
