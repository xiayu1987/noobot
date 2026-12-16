/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createInflate } from "node:zlib";
export class Zrle {
  #stream = createInflate();
  close() {
    this.#stream.destroy();
  }
  async decode(read, w, h) {
    const n = (await read(4)).readUInt32BE();
    const limit = w * h * 5 + Math.ceil(w / 64) * Math.ceil(h / 64) * 382;
    if (!n || n > Math.min(limit + 65536, 96 * 1024 * 1024)) throw RangeError("ZRLE input limit");
    const data = await read(n);
    return decodeTiles(await inflateBlock(this.#stream, data, limit, "ZRLE"), w, h);
  }
}
export function inflateBlock(z, data, limit, codec) {
  return new Promise((resolve, reject) => {
    let length = 0;
    const chunks = [];
    const fail = (e) => {
      cleanup();
      reject(e instanceof Error ? e : Error(`${codec} stream closed`));
    };
    const collect = (b) => {
      length += b.length;
      if (length > limit) {
        z.destroy();
        fail(RangeError(`${codec} output limit`));
        return;
      }
      chunks.push(b);
    };
    function cleanup() {
      z.off("data", collect);
      z.off("error", fail);
      z.off("close", fail);
    }
    if (z.destroyed) return fail();
    z.on("data", collect);
    z.once("error", fail);
    z.once("close", fail);
    z.write(data, (e) => {
      if (e || z.destroyed) return;
      cleanup();
      resolve(Buffer.concat(chunks, length));
    });
  });
}
export function decodeTiles(data, width, height) {
  let offset = 0;
  const rgb = Buffer.alloc(width * height * 3);
  const byte = () => data.readUInt8(offset++);
  function color() {
    const c = data.readUIntBE(offset, 3);
    offset += 3;
    return c;
  }
  function runLength(remaining) {
    let count = 1;
    let more;
    do {
      more = byte();
      count += more;
      if (count > remaining) throw RangeError("Invalid ZRLE run");
    } while (more === 255);
    return count;
  }
  function tile(x, y) {
    const w = Math.min(64, width - x),
      h = Math.min(64, height - y),
      mode = byte(),
      size = mode & 127;
    if (mode === 129 || (mode > 16 && mode < 128)) throw RangeError("Reserved ZRLE mode");
    const palette = Array.from({ length: size }, color);
    let i = 0;
    function paint(c, n = 1) {
      if (c === undefined || i + n > w * h) throw RangeError("Invalid ZRLE run");
      for (let j = 0; j < n; j++, i++)
        rgb.writeUIntBE(c, ((y + Math.floor(i / w)) * width + x + (i % w)) * 3, 3);
    }
    if (mode === 1) return paint(palette[0], w * h);
    function paintPackedPalette() {
      const bits = size <= 4 ? Math.ceil(Math.log2(size)) : 4;
      let packed;
      while (i < w * h) {
        const shift = 8 - bits - (((i % w) * bits) % 8);
        if (shift === 8 - bits) packed = byte();
        paint(palette[(packed >> shift) & ((1 << bits) - 1)]);
      }
    }
    if (mode > 1 && mode <= 16) return paintPackedPalette();
    while (i < w * h) {
      if (!mode) {
        paint(color());
        continue;
      }
      const index = size ? byte() : 128,
        c = size ? palette[index & 127] : color();
      paint(c, index & 128 ? runLength(w * h - i) : 1);
    }
  }
  for (let y = 0; y < height; y += 64) for (let x = 0; x < width; x += 64) tile(x, y);
  if (offset !== data.length) throw RangeError("Trailing ZRLE data");
  return rgb;
}
