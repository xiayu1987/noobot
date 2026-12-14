/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const MD4_ROUNDS = [
  {
    order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    shifts: [3, 7, 11, 19],
    mix: (b, c, d) => (b & c) | (~b & d),
  },
  {
    order: [0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15],
    shifts: [3, 5, 9, 13],
    mix: (b, c, d) => ((b & c) | (b & d) | (c & d)) + 0x5a827999,
  },
  {
    order: [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15],
    shifts: [3, 9, 11, 15],
    mix: (b, c, d) => (b ^ c ^ d) + 0x6ed9eba1,
  },
];

function compressBlock(state, data, offset) {
  let [a, b, c, d] = state;
  for (const { order, shifts, mix } of MD4_ROUNDS) {
    for (let i = 0; i < order.length; i++) {
      const x = a + mix(b, c, d) + data.readUInt32LE(offset + 4 * order[i]);
      const s = shifts[i % 4];
      a = d;
      d = c;
      c = b;
      b = (x << s) | (x >>> (32 - s));
    }
  }
  state[0] = (state[0] + a) >>> 0;
  state[1] = (state[1] + b) >>> 0;
  state[2] = (state[2] + c) >>> 0;
  state[3] = (state[3] + d) >>> 0;
}

export function md4(input) {
  const data = Buffer.alloc(Math.ceil((input.length + 9) / 64) * 64);
  input.copy(data);
  data[input.length] = 128;
  data.writeBigUInt64LE(BigInt(input.length) * 8n, data.length - 8);
  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let offset = 0; offset < data.length; offset += 64) {
    compressBlock(state, data, offset);
  }
  data.fill(0);
  const result = Buffer.alloc(16);
  state.forEach((word, i) => result.writeUInt32LE(word, i * 4));
  state.fill(0);
  return result;
}

export function mac(key, ...parts) {
  const h = createHmac("md5", key);
  for (const part of parts) h.update(part);
  return h.digest();
}

export function rc4(key) {
  const box = new Uint8Array(256);
  for (let index = 0; index < box.length; index++) box[index] = index;
  let i = 0,
    j = 0;
  function reset() {
    for (let k = 0; k < 256; k++) box[k] = k;
    j = 0;
    for (let k = 0; k < 256; k++) {
      j = (j + box[k] + key[k % key.length]) & 255;
      [box[k], box[j]] = [box[j], box[k]];
    }
    i = j = 0;
  }
  reset();
  return {
    reset,
    dispose: () => box.fill(0),
    apply(bytes) {
      const output = Buffer.alloc(bytes.length);
      for (let k = 0; k < bytes.length; k++) {
        i = (i + 1) & 255;
        j = (j + box[i]) & 255;
        [box[i], box[j]] = [box[j], box[i]];
        output[k] = bytes[k] ^ box[(box[i] + box[j]) & 255];
      }
      return output;
    },
  };
}

export function requireSecurity(ok) {
  if (!ok)
    throw Object.assign(new Error("NTLMv2 security validation failed"), {
      code: "ERR_RDP_SECURITY_CONTEXT",
    });
}

export function channel(session, direction) {
  const derive = (kind) =>
    createHash("md5")
      .update(session)
      .update(`session key to ${direction} ${kind} key magic constant\0`)
      .digest();
  const sign = derive("signing");
  const seal = derive("sealing");
  const stream = rc4(seal);
  let sequence = 0;
  function signature(message) {
    const result = Buffer.alloc(16);
    result.writeUInt32LE(1);
    result.writeUInt32LE(sequence++, 12);
    const hash = mac(sign, result.subarray(12), message);
    stream.apply(hash.subarray(0, 8)).copy(result, 4);
    hash.fill(0);
    return result;
  }
  function verify(message, proof) {
    requireSecurity(proof.length === 16 && timingSafeEqual(signature(message), proof));
  }
  return {
    mic(message, proof) {
      try {
        return proof === undefined ? signature(message) : verify(message, proof);
      } finally {
        stream.reset();
      }
    },
    wrap(message) {
      const body = stream.apply(message);
      return Buffer.concat([signature(message), body]);
    },
    unwrap(packet) {
      requireSecurity(packet.length > 16);
      const plain = stream.apply(packet.subarray(16));
      try {
        verify(plain, packet.subarray(0, 16));
        return plain;
      } catch (error) {
        plain.fill(0);
        throw error;
      }
    },
    dispose() {
      sign.fill(0);
      seal.fill(0);
      stream.dispose();
    },
  };
}
