/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createInflate } from "node:zlib";
import { inflateBlock } from "./zrle.js";

async function block(read, limit) {
  const first = (await read(1))[0];
  let size = first & 127;
  if (first & 128) {
    const second = (await read(1))[0];
    size |= (second & 127) << 7;
    if (second & 128) size |= (await read(1))[0] << 14;
  }
  if (!size || size > limit) throw RangeError("Tight input limit");
  return read(size);
}

async function jpeg(read, w, h) {
  const data = await block(read, w * h * 4 + 65536);
  if (data.readUInt16BE() !== 0xffd8) throw Error("Expected Tight JPEG");
  const { default: sharp } = await import("sharp");
  const image = sharp(data, { limitInputPixels: w * h, failOn: "warning" });
  const meta = await image.metadata();
  if (meta.format !== "jpeg" || meta.width !== w || meta.height !== h)
    throw RangeError("Invalid Tight JPEG dimensions");
  return image.toColourspace("srgb").removeAlpha().raw().toBuffer();
}

function gradient(data, stride) {
  for (let i = 0; i < data.length; i++) {
    const left = i % stride >= 3;
    const estimate =
      (left ? data[i - 3] : 0) +
      (i >= stride ? data[i - stride] : 0) -
      (left && i >= stride ? data[i - stride - 3] : 0);
    data[i] += Math.min(255, Math.max(0, estimate));
  }
  return data;
}

function expand(data, palette, { stride, w, h }) {
  const rgb = Buffer.allocUnsafe(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const index =
        palette.length === 6
          ? (data[y * stride + (x >> 3)] >> (7 - (x & 7))) & 1
          : data[y * stride + x];
      rgb.writeUIntBE(palette.readUIntBE(index * 3, 3), (y * w + x) * 3, 3);
    }
  return rgb;
}

export class Tight {
  #streams = [];
  #closed = false;
  close() {
    this.#closed = true;
    for (const stream of this.#streams) stream?.destroy();
  }
  async decode(read, w, h) {
    if (w > 2048) throw RangeError("Tight width limit");
    const control = (await read(1))[0];
    for (let i = 0; i < 4; i++)
      if (control & (1 << i)) {
        this.#streams[i]?.destroy();
        this.#streams[i] = undefined;
      }
    const mode = control >> 4;
    if (mode === 8) return Buffer.alloc(w * h * 3, await read(3));
    if (mode === 9) return jpeg(read, w, h);
    if (mode > 9) throw RangeError("Unsupported Tight mode");
    const filter = mode & 4 ? (await read(1))[0] : 0;
    if (filter > 2) throw RangeError("Unsupported Tight filter");
    let palette,
      stride = w * 3;
    if (filter === 1) {
      const count = (await read(1))[0] + 1;
      if (count < 2) throw RangeError("Invalid Tight palette");
      palette = await read(count * 3);
      stride = count === 2 ? Math.ceil(w / 8) : w;
    }
    const length = stride * h;
    let data;
    if (length < 12) data = await read(length);
    else {
      const compressed = await block(read, length + 65536);
      if (this.#closed) throw Error("Tight closed");
      const stream = (this.#streams[mode & 3] ??= createInflate());
      data = await inflateBlock(stream, compressed, length, "Tight");
      if (data.length !== length) throw RangeError("Truncated Tight data");
    }
    if (palette) return expand(data, palette, { stride, w, h });
    return filter === 2 ? gradient(data, stride) : data;
  }
}
