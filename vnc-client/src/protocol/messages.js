/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { decoder } from "../encodings/registry.js";
import { checkDimensions } from "@noobot/desktop-core";
export async function update(read, frame, codecs) {
  const message = (await read(1))[0];
  if (message === 2) return null;
  if (message === 3) {
    const n = (await read(7)).readUInt32BE(3);
    if (n > 1048576) throw new RangeError("Clipboard too large");
    await read(n);
    return null;
  }
  if (message !== 0) throw new Error("Unexpected RFB message");
  const count = (await read(3)).readUInt16BE(1);
  if (count > 4096) throw new RangeError("Too many rectangles");
  const batch = [];
  let remaining = frame.width * frame.height * 2;
  for (let i = 0; i < count; i++) {
    const h = await read(12),
      x = h.readUInt16BE(),
      y = h.readUInt16BE(2),
      width = h.readUInt16BE(4),
      height = h.readUInt16BE(6),
      encoding = h.readInt32BE(8);
    checkDimensions(width, height);
    const decode = decoder(encoding);
    if (!decode && i !== count - 1) throw Error("DesktopSize must be last");
    if (!decode) return { resize: [width, height] };
    remaining -= width * height;
    if (x + width > frame.width || y + height > frame.height || remaining < 0)
      throw new RangeError("Invalid VNC update");
    batch.push({ x, y, width, height, ...(await decode(read, width, height, codecs)) });
  }
  if (batch.length) frame.applyPixels(batch);
  return {};
}
