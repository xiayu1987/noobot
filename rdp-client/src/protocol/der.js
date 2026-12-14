/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export const MAX_DER_MESSAGE = 1024 * 1024;

export function readDerHeader(bytes, offset = 0) {
  if (!Buffer.isBuffer(bytes)) throw new TypeError("DER Buffer required");
  if (offset >= bytes.length) return;
  const tag = bytes[offset];
  if ((tag & 31) === 31) throw new RangeError("Unsupported DER tag");
  if (offset + 1 >= bytes.length) return;
  const first = bytes[offset + 1];
  let length = first;
  let headerLength = 2;
  if (first >= 128) {
    const count = first & 127;
    if (!count || count > 3) throw new RangeError("Invalid DER length");
    if (offset + 2 + count > bytes.length) return;
    if (bytes[offset + 2] === 0) throw new RangeError("Noncanonical DER length");
    length = bytes.readUIntBE(offset + 2, count);
    if (length < 128) throw new RangeError("Noncanonical DER length");
    headerLength += count;
  }
  const totalLength = headerLength + length;
  if (totalLength > MAX_DER_MESSAGE) throw new RangeError("DER message exceeds limit");
  return { tag, length, headerLength, totalLength };
}

function lengthOctets(length) {
  if (length < 128) return 0;
  if (length < 256) return 1;
  if (length < 65536) return 2;
  return 3;
}

export function encodeDer(tag, ...parts) {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  if (length > MAX_DER_MESSAGE) throw new RangeError("DER message exceeds limit");
  const count = lengthOctets(length);
  const header = Buffer.alloc(2 + count);
  header[0] = tag;
  if (count) {
    header[1] = 128 | count;
    header.writeUIntBE(length, 2, count);
  } else header[1] = length;
  if (header.length + length > MAX_DER_MESSAGE) throw new RangeError("DER message exceeds limit");
  return Buffer.concat([header, ...parts], header.length + length);
}

export function encodeDerInteger(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw new RangeError("DER unsigned 32-bit integer required");
  }
  const bytes = Buffer.alloc(5);
  bytes.writeUInt32BE(value, 1);
  let start = 0;
  while (start < 4 && bytes[start] === 0 && bytes[start + 1] < 128) start++;
  return encodeDer(2, bytes.subarray(start));
}

export function decodeDerInteger(bytes) {
  if (
    !bytes.length ||
    bytes.length > 5 ||
    bytes[0] >= 128 ||
    (bytes.length > 1 && bytes[0] === 0 && bytes[1] < 128)
  ) {
    throw new RangeError("Invalid DER unsigned integer");
  }
  const value = bytes.readUIntBE(0, bytes.length);
  if (value > 0xffffffff) throw new RangeError("DER integer exceeds uint32");
  return value;
}

export class DerReader {
  #bytes;
  #offset = 0;

  constructor(bytes) {
    if (!Buffer.isBuffer(bytes)) throw new TypeError("DER Buffer required");
    if (bytes.length > MAX_DER_MESSAGE) throw new RangeError("DER message exceeds limit");
    this.#bytes = bytes;
  }

  get done() {
    return this.#offset === this.#bytes.length;
  }

  read(expectedTag) {
    const header = readDerHeader(this.#bytes, this.#offset);
    if (!header || this.#offset + header.totalLength > this.#bytes.length) {
      throw new RangeError("Truncated DER value");
    }
    if (expectedTag !== undefined && header.tag !== expectedTag)
      throw new RangeError("Unexpected DER tag");
    const start = this.#offset + header.headerLength;
    this.#offset += header.totalLength;
    return { tag: header.tag, bytes: this.#bytes.subarray(start, this.#offset) };
  }

  end() {
    if (!this.done) throw new RangeError("Trailing DER data");
  }
}

export function unwrapDer(bytes, tag) {
  const reader = new DerReader(bytes);
  const value = reader.read(tag).bytes;
  reader.end();
  return value;
}
