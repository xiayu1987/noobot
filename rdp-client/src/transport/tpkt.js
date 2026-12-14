/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

const HEADER_LENGTH = 4;
const MIN_PAYLOAD_LENGTH = 3;
const MAX_PAYLOAD_LENGTH = 0xffff - HEADER_LENGTH;

function validateLength(length) {
  if (length < MIN_PAYLOAD_LENGTH || length > MAX_PAYLOAD_LENGTH) {
    throw new RangeError("Invalid TPKT payload length");
  }
}

export function encodeTpkt(payload) {
  if (!Buffer.isBuffer(payload)) throw new TypeError("Expected TPKT payload Buffer");
  validateLength(payload.length);
  const packet = Buffer.allocUnsafe(HEADER_LENGTH + payload.length);
  packet[0] = 3;
  packet[1] = 0;
  packet.writeUInt16BE(packet.length, 2);
  payload.copy(packet, HEADER_LENGTH);
  return packet;
}

export async function* decodeTpkt(chunks) {
  const header = Buffer.allocUnsafe(HEADER_LENGTH);
  let pending = header;
  let received = 0;
  function* consume(chunk) {
    if (!Buffer.isBuffer(chunk)) throw new TypeError("Expected TPKT stream Buffer");
    let offset = 0;
    while (offset < chunk.length) {
      const count = Math.min(pending.length - received, chunk.length - offset);
      chunk.copy(pending, received, offset, offset + count);
      received += count;
      offset += count;
      if (received !== pending.length) continue;
      received = 0;
      if (pending !== header) {
        const packet = pending;
        pending = header;
        yield packet;
        continue;
      }
      if (header[0] !== 3 || header[1] !== 0) throw new RangeError("Invalid TPKT header");
      const length = header.readUInt16BE(2) - HEADER_LENGTH;
      validateLength(length);
      pending = Buffer.allocUnsafe(length);
    }
  }
  for await (const chunk of chunks) yield* consume(chunk);
  if (pending !== header || received !== 0) throw new RangeError("Truncated TPKT packet");
}
