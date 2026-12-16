/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { hextile } from "./hextile.js";
async function raw(read, width, height) {
  const raw = await read(width * height * 4),
    rgb = Buffer.allocUnsafe(width * height * 3);
  for (let j = 0, k = 0; j < raw.length; j += 4) {
    rgb[k++] = raw[j];
    rgb[k++] = raw[j + 1];
    rgb[k++] = raw[j + 2];
  }
  return rgb;
}
async function copy(read) {
  const src = await read(4);
  return { srcX: src.readUInt16BE(), srcY: src.readUInt16BE(2) };
}
const pixels = (decode) => async (read, w, h) => ({ rgb: await decode(read, w, h) });
const registry = new Map([
  [16, async (read, w, h, { zrle }) => ({ rgb: await zrle.decode(read, w, h) })],
  [7, async (read, w, h, { tight }) => ({ rgb: await tight.decode(read, w, h) })],
  [5, pixels(hextile)],
  [1, copy],
  [0, pixels(raw)],
  [-223, null],
]);
export const encodings = Object.freeze([...registry.keys()]);
export function decoder(id) {
  if (!registry.has(id)) throw Error("Unsupported RFB encoding");
  return registry.get(id);
}
