/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export function decodePlanar(data, width, height) {
  let pos = 0;
  const read = () => data.readUInt8(pos++);
  const format = read();
  if (format & 0xcf) throw new RangeError("Unsupported planar format");
  const rle = Boolean(format & 16);
  const first = format & 32 ? 0 : -1;
  const stride = width * 3;
  const rgb = Buffer.allocUnsafe(stride * height);
  for (let channel = first; channel < 3; channel++) {
    for (let y = height - 1; y >= 0; y--) decodeRow(channel, y);
  }
  if (!rle) read();
  if (pos !== data.length) throw new RangeError("Trailing planar bytes");
  return rgb;
  function decodeRow(channel, y) {
    let dst = y * stride + channel;
    let left = width,
      value = 0;
    while (left) {
      let literals = left,
        repeat = 0;
      if (rle) {
        const control = read();
        literals = control >>> 4;
        repeat = control & 15;
      }
      if (repeat === 1 || repeat === 2) {
        repeat = repeat * 16 + literals;
        literals = 0;
      }
      const count = literals + repeat;
      if (!count || count > left) throw new RangeError("Invalid planar run");
      left -= count;
      if (channel < 0) {
        pos += literals;
        continue;
      }
      for (let i = 0; i < count; i++, dst += 3) {
        value = i < literals ? read() : value;
        const delta = (value >>> 1) ^ -(value & 1);
        rgb[dst] = rle && y < height - 1 ? rgb[dst + stride] + delta : value;
      }
    }
  }
}
