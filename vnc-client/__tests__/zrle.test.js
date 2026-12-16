/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createDeflate, constants } from "node:zlib";
import { Zrle, decodeTiles } from "../src/encodings/zrle.js";
test("ZRLE palette rows, plain and palette runs", () => {
  for (const encoded of [
    "020102030405064080",
    "80010203000405060101020300",
    "8201020304050600810100",
    "00010203040506040506010203",
  ])
    assert.equal(
      decodeTiles(Buffer.from(encoded, "hex"), 2, 2).toString("hex"),
      "010203040506040506010203",
    );
  for (const bad of ["81", "8000000008", "03010203040506070809ff", "0100000000"])
    assert.throws(() => decodeTiles(Buffer.from(bad, "hex"), 2, 2), RangeError);
});
test("ZRLE preserves dictionary between rectangles and limits inflation", async (t) => {
  const z = createDeflate(),
    decoder = new Zrle();
  t.after(() => {
    z.destroy();
    decoder.close();
  });
  let chunks = [];
  z.on("data", (c) => chunks.push(c));
  async function run(bytes) {
    chunks = [];
    z.write(bytes);
    await new Promise((resolve) => z.flush(constants.Z_SYNC_FLUSH, resolve));
    const data = Buffer.concat(chunks),
      header = Buffer.alloc(4);
    header.writeUInt32BE(data.length);
    const queue = [header, data];
    return decoder.decode(() => queue.shift(), 1, 1);
  }
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await run(Buffer.from([1, 1, 2, 3])), Buffer.from([1, 2, 3]));
  await assert.rejects(run(Buffer.alloc(1000)), /output limit/);
});
