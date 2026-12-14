/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomBytes } from "node:crypto";
import { channel, mac, rc4, requireSecurity } from "./ntlm-crypto.js";

const magic = Buffer.from("NTLMSSP\0");

const required = 0x60880231;
const offered = 0x62888235;
function header(type, size, flagsOffset, flags) {
  const bytes = Buffer.alloc(size);
  magic.copy(bytes);
  bytes.writeUInt32LE(type, 8);
  bytes.writeUInt32LE(flags, flagsOffset);
  if (flags & 0x02000000) Buffer.from("0a0000000000000f", "hex").copy(bytes, type === 1 ? 32 : 64);
  return bytes;
}

export function negotiate() {
  return header(1, 40, 12, offered);
}

function targetInfo(packet, serverName) {
  const length = packet.readUInt16LE(40);
  const start = packet.readUInt32LE(44);
  const end = start + length;
  requireSecurity(
    start >= (packet.readUInt32LE(20) & 0x02000000 ? 56 : 48) && end <= packet.length,
  );
  const pairs = new Map();
  let pos = start;
  while (pos + 4 <= end) {
    const id = packet.readUInt16LE(pos);
    const size = packet.readUInt16LE(pos + 2);
    pos += 4;
    requireSecurity(!pairs.has(id) && pos + size <= end);
    if (!id) {
      requireSecurity(size === 0 && pos === end);
      break;
    }
    pairs.set(id, packet.subarray(pos, pos + size));
    pos += size;
  }
  requireSecurity(pos === end && length >= 4 && packet.readUInt32LE(end - 4) === 0);
  const time = pairs.get(7);
  requireSecurity(time?.length === 8);
  const flags = pairs.get(6) ?? Buffer.alloc(4);
  requireSecurity(flags.length === 4);
  const mic = Buffer.from(flags);
  mic[0] |= 2;
  pairs.set(6, mic);
  pairs.set(9, Buffer.from(`TERMSRV/${serverName}`, "utf16le"));
  const fields = [];
  for (const [id, bytes] of pairs) {
    const h = Buffer.alloc(4);
    h.writeUInt16LE(id);
    h.writeUInt16LE(bytes.length, 2);
    fields.push(h, bytes);
  }
  return Buffer.concat([
    Buffer.from("0101000000000000", "hex"),
    time,
    randomBytes(8),
    Buffer.alloc(4),
    ...fields,
    Buffer.alloc(8),
  ]);
}

export function authenticate(packet, { serverName, domain, username, key }) {
  requireSecurity(
    Buffer.isBuffer(packet) &&
      packet.length >= 48 &&
      packet.length <= 1048576 &&
      packet.subarray(0, 8).equals(magic) &&
      packet.readUInt32LE(8) === 2,
  );
  const flags = packet.readUInt32LE(20) & offered;
  requireSecurity((flags & required) === required);
  const blob = targetInfo(packet, serverName);
  const proof = mac(key, packet.subarray(24, 32), blob);
  const exchange = mac(key, proof);
  const session = randomBytes(16);
  const cipher = rc4(exchange);
  try {
    const parts = [
      Buffer.alloc(24),
      Buffer.concat([proof, blob]),
      domain,
      username,
      Buffer.alloc(0),
      cipher.apply(session),
    ];
    const micOffset = flags & 0x02000000 ? 72 : 64;
    const head = header(3, micOffset + 16, 60, flags);
    let offset = head.length;
    parts.forEach((field, i) => {
      requireSecurity(field.length <= 65535);
      head.writeUInt16LE(field.length, 12 + 8 * i);
      head.writeUInt16LE(field.length, 14 + 8 * i);
      head.writeUInt32LE(offset, 16 + 8 * i);
      offset += field.length;
    });
    const token = Buffer.concat([head, ...parts]);
    mac(session, negotiate(), packet, token).copy(token, micOffset);
    return {
      token,
      send: channel(session, "client-to-server"),
      receive: channel(session, "server-to-client"),
    };
  } finally {
    cipher.dispose();
    exchange.fill(0);
    session.fill(0);
    proof.fill(0);
  }
}
