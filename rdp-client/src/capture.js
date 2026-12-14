/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { crc32, deflate } from "node:zlib";
import { promisify } from "node:util";

const compress = promisify(deflate);
const signature = Buffer.from("89504e470d0a1a0a", "hex");
const chunkOverhead = 12;
function writeChunk(output, offset, name, bytes) {
  const start = output.writeUInt32BE(bytes.length, offset);
  output.write(name, start, 4, "ascii");
  const end = start + 4 + bytes.copy(output, start + 4);
  return output.writeUInt32BE(crc32(output.subarray(start, end)), end);
}

export async function encodePng(rgb, sourceWidth, { x, y, width, height }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const stride = width * 3;

  const rows = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * sourceWidth + x) * 3;
    rgb.copy(rows, row * (stride + 1) + 1, start, start + stride);
  }
  const compressed = await compress(rows);
  const png = Buffer.allocUnsafe(
    signature.length + header.length + compressed.length + 3 * chunkOverhead,
  );
  let offset = signature.copy(png);
  offset = writeChunk(png, offset, "IHDR", header);
  offset = writeChunk(png, offset, "IDAT", compressed);
  writeChunk(png, offset, "IEND", Buffer.alloc(0));
  return png;
}
