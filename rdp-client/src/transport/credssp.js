/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readDerHeader } from "../protocol/der.js";
import { decodeTsRequest } from "../protocol/credssp.js";

export async function* decodeCredssp(chunks) {
  const header = Buffer.alloc(5);
  let headerBytes = 0;
  let pending;
  let received = 0;
  function startPacket(byte) {
    header[headerBytes++] = byte;
    if (header[0] !== 48) throw new RangeError("Expected CredSSP sequence");
    const info = readDerHeader(header.subarray(0, headerBytes));
    if (!info) return;
    pending = Buffer.allocUnsafe(info.totalLength);
    header.copy(pending, 0, 0, headerBytes);
    received = headerBytes;
    headerBytes = 0;
  }
  function* consume(chunk) {
    if (!Buffer.isBuffer(chunk)) throw new TypeError("CredSSP stream Buffer required");
    let offset = 0;
    while (offset < chunk.length) {
      if (!pending) startPacket(chunk[offset++]);
      if (!pending) continue;
      const count = Math.min(pending.length - received, chunk.length - offset);
      chunk.copy(pending, received, offset, offset + count);
      received += count;
      offset += count;
      if (received === pending.length) {
        const packet = pending;
        pending = undefined;
        received = 0;
        yield decodeTsRequest(packet);
      }
    }
  }
  for await (const chunk of chunks) yield* consume(chunk);
  if (pending || headerBytes) throw new RangeError("Truncated CredSSP message");
}
