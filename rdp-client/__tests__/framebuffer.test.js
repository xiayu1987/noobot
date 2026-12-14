/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { crc32, inflateSync } from "node:zlib";
import { Framebuffer } from "@noobot/rdp-client";

const red = {
  encoding: "raw",
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  bitsPerPixel: 16,
  data: Buffer.from("00f80000", "hex"),
};
const blue = { ...red, bitsPerPixel: 32, data: Buffer.from("ff000011", "hex") };

function rows({ png }) {
  assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a");
  let offset = 8;
  let pixels;
  for (const name of ["IHDR", "IDAT", "IEND"]) {
    const end = offset + png.readUInt32BE(offset) + 8;
    assert.equal(png.toString("ascii", offset + 4, offset + 8), name);
    assert.equal(crc32(png.subarray(offset + 4, end)), png.readUInt32BE(end));
    if (name === "IDAT") pixels = inflateSync(png.subarray(offset + 8, end));
    offset = end + 4;
  }
  assert.equal(offset, png.length);
  return pixels.toString("hex");
}

test("bottom-up BGR with padding and local RGB565 update", async () => {
  const frame = new Framebuffer(1, 2);
  frame.applyBitmaps([
    { ...red, height: 2, bitsPerPixel: 24, data: Buffer.from("030201ff060504ff", "hex") },
  ]);
  assert.equal(rows(await frame.capture()), "0004050600010203");
  frame.applyBitmaps([red]);
  assert.equal(rows(await frame.capture()), "00ff000000010203");
});

test("failed batch leaves revision and pixels intact", async () => {
  const frame = new Framebuffer(1, 1);
  frame.applyBitmaps([red]);
  for (const invalid of [{ x: 1 }, { bitsPerPixel: 8 }, { data: Buffer.alloc(3) }]) {
    assert.throws(() => frame.applyBitmaps([blue, { ...red, ...invalid }]), RangeError);
  }
  assert.equal(frame.revision, 1);
  assert.equal(rows(await frame.capture()), "00ff0000");
});

test("snapshot isolation, concurrent reads and cache ownership", async () => {
  const frame = new Framebuffer(1, 1);
  frame.applyBitmaps([red]);
  const first = frame.capture();
  const second = frame.capture();
  frame.applyBitmaps([blue]);
  const next = frame.capture();
  (await first).png.fill(0);
  assert.equal(rows(await second), "00ff0000");
  const current = await next;
  assert.equal(current.revision, 2);
  assert.equal(rows(current), "000000ff");
  current.png.fill(0);
  assert.equal(rows(await frame.capture()), "000000ff");
});

test("queued captures share the latest revision with independent PNG bytes", async () => {
  const frame = new Framebuffer(2, 1);
  frame.applyBitmaps([red, { ...red, x: 1 }]);
  const old = frame.capture();
  frame.applyBitmaps([blue]);
  const a = frame.capture();
  frame.applyBitmaps([{ ...blue, x: 1 }]);
  const b = frame.capture();
  const [original, first, second] = await Promise.all([old, a, b]);
  assert.equal(original.revision, 1);
  assert.equal(rows(original), "00ff0000ff0000");
  for (const image of [first, second]) {
    assert.deepEqual([image.width, image.height, image.revision], [2, 1, 3]);
    assert.equal(rows(image), "000000ff0000ff");
    image.png.fill(0);
  }
  assert.equal(rows(await frame.capture()), "000000ff0000ff");
});

test("reject missing pixels and excessive sizes", async () => {
  assert.throws(() => new Framebuffer(8192, 8192), RangeError);
  const frame = new Framebuffer(2, 2);
  frame.applyBitmaps([red, red, red, red]);
  await assert.rejects(frame.capture(), /complete/);
});

const packed = (hex, width, height, bitsPerPixel) => ({
  ...red,
  width,
  height,
  bitsPerPixel,
  encoding: "interleaved",
  data: Buffer.from(hex, "hex"),
});
test("mixed tiled first frame requires exact coverage", async () => {
  const frame = new Framebuffer(2, 1);
  frame.applyBitmaps([red, red]);
  await assert.rejects(frame.capture(), /complete/);
  frame.applyBitmaps([{ ...packed("6100ff00", 1, 1, 24), x: 1 }]);
  assert.equal(rows(await frame.capture()), "00ff0000" + "00ff00");
});
test("interleaved literals and XOR of previous row", async () => {
  const frame = new Framebuffer(2, 2);
  frame.applyBitmaps([packed("8200f81f0022", 2, 2, 16)]);
  assert.equal(rows(await frame.capture()), "0000ffffffff00" + "00ff00000000ff");
});
test("invalid compressed orders do not mutate pixels", async () => {
  const frame = new Framebuffer(1, 1);
  frame.applyBitmaps([red]);
  for (const hex of ["", "ff", "61", "fdfe", "f00000", "8100", "f50100"]) {
    assert.throws(() => frame.applyBitmaps([blue, packed(hex, 1, 1, 16)]), RangeError);
  }
  assert.equal(frame.revision, 1);
  assert.equal(rows(await frame.capture()), "00ff0000");
});
