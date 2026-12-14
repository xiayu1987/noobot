/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export async function* decodeDesktopPackets(chunks) {
  let tail = Buffer.alloc(0);
  for await (const chunk of chunks) {
    tail = yield* unpack(tail.length ? Buffer.concat([tail, chunk]) : chunk);
  }
  if (tail.length) throw new RangeError("Truncated desktop packet");
}
function* unpack(bytes) {
  while (bytes.length >= 2) {
    const fast = bytes[0] === 0;
    if (!fast && bytes.readUInt16BE() !== 0x0300) throw new RangeError("Invalid TPKT header");
    let header = 4;
    if (fast) header = bytes[1] & 128 ? 3 : 2;
    if (bytes.length < header) break;
    let size;
    if (fast) size = header === 2 ? bytes[1] : bytes.readUInt16BE(1) & 0x7fff;
    else size = bytes.readUInt16BE(2);
    if (size < header + 3) throw new RangeError("Invalid desktop packet length");
    if (bytes.length < size) break;
    const payload = bytes.subarray(header, size);
    yield fast ? { fastPath: payload } : payload;
    bytes = bytes.subarray(size);
  }
  return bytes;
}

export function* bitmapUpdates(bytes) {
  while (bytes.length) {
    const code = bytes[0];
    const end = 3 + bytes.readUInt16LE(1);
    if (end > bytes.length) throw new RangeError("Truncated fast-path update");
    if (code === 1 && end >= 7 && bytes.readUInt16LE(3) === 1) yield bytes.subarray(3, end);
    else if (![3, 5, 6, 8, 9, 10, 11].includes(code)) {
      throw new RangeError(`Unsupported fast-path update ${code}`);
    }
    bytes = bytes.subarray(end);
  }
}
