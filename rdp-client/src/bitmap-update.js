/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { checkRectangleCount } from "./bitmap.js";

export function parseBitmapUpdate(packet) {
  if (!Buffer.isBuffer(packet)) throw new TypeError("Expected bitmap update Buffer");
  let offset = 0;
  function word() {
    const value = packet.readUInt16LE(offset);
    offset += 2;
    return value;
  }
  if (word() !== 1) throw new RangeError("Expected bitmap update");
  const count = word();
  checkRectangleCount(count);
  const rectangles = [];
  for (let i = 0; i < count; i++) rectangles.push(readRectangle());
  if (offset !== packet.length) throw new RangeError("Trailing bitmap bytes");
  return rectangles;
  function readRectangle() {
    const x = word(),
      y = word(),
      right = word(),
      bottom = word();
    const width = word(),
      height = word(),
      bitsPerPixel = word();
    const flags = word(),
      length = word();
    const end = offset + length;
    if (end > packet.length) throw new RangeError("Truncated bitmap payload");
    const visibleWidth = right - x + 1;
    if (visibleWidth < 1 || visibleWidth > width || bottom - y + 1 !== height) {
      throw new RangeError("Unsupported bitmap destination size");
    }
    if (![0, 1, 0x401].includes(flags)) throw new RangeError("Invalid bitmap flags");
    if (flags === 1) {
      if (length < 8) throw new RangeError("Missing bitmap compression header");
      const first = word(),
        body = word(),
        scan = word(),
        size = word();
      if (
        first !== 0 ||
        body !== end - offset ||
        scan !== (width * bitsPerPixel) / 8 ||
        size !== scan * height
      ) {
        throw new RangeError("Invalid bitmap compression header");
      }
    }
    const data = packet.subarray(offset, end);
    offset = end;
    let encoding = "raw";
    if (flags) encoding = bitsPerPixel === 32 ? "planar" : "interleaved";
    return {
      x,
      y,
      width,
      visibleWidth,
      height,
      bitsPerPixel,
      encoding,
      data,
    };
  }
}
