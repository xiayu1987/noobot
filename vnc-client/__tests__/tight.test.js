/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { Tight } from "../src/encodings/tight.js";

function fixture(t) {
  const codec = new Tight();
  t.after(() => codec.close());
  return (bytes, w = 2, h = 1) => {
    const data = Buffer.from(bytes);
    let offset = 0;
    return codec.decode(
      (n) => {
        assert.ok(offset + n <= data.length);
        return data.subarray(offset, (offset += n));
      },
      w,
      h,
    );
  };
}
test("Tight fill, gradient and padded palette rows", async (t) => {
  const decode = fixture(t);
  assert.deepEqual([...(await decode([128, 1, 2, 3]))], [1, 2, 3, 1, 2, 3]);
  assert.deepEqual([...(await decode([64, 2, 1, 2, 3, 4, 5, 6]))], [1, 2, 3, 5, 7, 9]);
  assert.deepEqual(
    [...(await decode([64, 1, 1, 1, 2, 3, 4, 5, 6, 128, 64], 2, 2))],
    [4, 5, 6, 1, 2, 3, 1, 2, 3, 4, 5, 6],
  );
  await assert.rejects(decode([64, 3]), /filter/);
  await assert.rejects(decode([144, 255, 255, 255]), /limit/);
});
test("Tight stream resets and bounded inflation", async (t) => {
  const decode = fixture(t);
  for (const mode of [1, 18, 36, 56, 1]) {
    const b = deflateSync(Buffer.alloc(12, mode));
    assert.deepEqual(await decode([mode, b.length, ...b], 2, 2), Buffer.alloc(12, mode));
  }
  const big = deflateSync(Buffer.alloc(13));
  await assert.rejects(decode([1, big.length, ...big], 2, 2), /output limit/);
});
test("Tight JPEG validates exact geometry and emits RGB", async (t) => {
  const { default: sharp } = await import("sharp");
  const b = await sharp({ create: { width: 2, height: 1, channels: 3, background: "red" } })
    .jpeg()
    .toBuffer();
  const packet = [144, 128 | (b.length & 127), b.length >> 7, ...b];
  const decode = fixture(t);
  const rgb = await decode(packet);
  assert.equal(rgb.length, 6);
  assert.ok(rgb[0] > 245 && rgb[1] < 10 && rgb[2] < 10);
  await assert.rejects(decode(packet, 1, 2), /dimensions/);
});
