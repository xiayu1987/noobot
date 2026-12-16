/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export async function hextile(read, width, height) {
  const rgb = Buffer.alloc(width * height * 3);
  let background, foreground;
  async function decodeTile(x, y) {
    const w = Math.min(16, width - x);
    const h = Math.min(16, height - y);
    const flags = (await read(1))[0];
    if (flags & 1) {
      const raw = await read(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        const dest = ((y + Math.floor(i / w)) * width + x + (i % w)) * 3;
        raw.copy(rgb, dest, i * 4, i * 4 + 3);
      }
      background = foreground = undefined;
      return;
    }
    if (flags & 2) background = (await read(4)).subarray(0, 3);
    if (flags & 4) foreground = (await read(4)).subarray(0, 3);
    const paint = (color, { dx, dy, rw, rh }) => {
      if (!color || dx + rw > w || dy + rh > h) throw new RangeError("Invalid Hextile tile");
      for (let row = 0; row < rh; row++) {
        const start = ((y + dy + row) * width + x + dx) * 3;
        rgb.fill(color, start, start + rw * 3);
      }
    };
    paint(background, { dx: 0, dy: 0, rw: w, rh: h });
    if (!(flags & 8)) return;
    const colored = flags & 16;
    if (colored) foreground = undefined;
    const count = (await read(1))[0];
    const data = await read(count * (colored ? 6 : 2));
    for (let p = 0; p < data.length;) {
      const color = colored ? data.subarray(p, p + 3) : foreground;
      if (colored) p += 4;
      const xy = data[p++];
      const size = data[p++];
      paint(color, { dx: xy >> 4, dy: xy & 15, rw: (size >> 4) + 1, rh: (size & 15) + 1 });
    }
  }
  for (let y = 0; y < height; y += 16) {
    for (let x = 0; x < width; x += 16) await decodeTile(x, y);
  }
  return rgb;
}
