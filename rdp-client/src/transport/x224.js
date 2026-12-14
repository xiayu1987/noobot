/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { encodeTpkt } from "./tpkt.js";

const negotiationOffset = 7;
const negotiationLength = 8;
const protocolHybrid = 2;

export function createConnectionRequest() {
  const payload = Buffer.alloc(negotiationOffset + negotiationLength);
  payload[0] = payload.length - 1;
  payload[1] = 0xe0;
  payload[negotiationOffset] = 1;
  payload.writeUInt16LE(negotiationLength, negotiationOffset + 2);
  payload.writeUInt32LE(protocolHybrid, negotiationOffset + 4);
  return encodeTpkt(payload);
}

export function confirmConnection(payload) {
  if (
    !Buffer.isBuffer(payload) ||
    payload.length !== negotiationOffset + negotiationLength ||
    payload[0] !== payload.length - 1 ||
    payload[1] !== 0xd0 ||
    payload.readUInt16BE(2) !== 0 ||
    payload[6] !== 0 ||
    payload.readUInt16LE(negotiationOffset + 2) !== negotiationLength
  ) {
    throw new RangeError("Invalid X.224 connection confirmation");
  }
  const type = payload[negotiationOffset];
  const value = payload.readUInt32LE(negotiationOffset + 4);
  if (type === 3) {
    throw new Error(`RDP negotiation rejected by server (0x${value.toString(16)})`, {
      cause: value,
    });
  }
  if (type !== 2 || value !== protocolHybrid) {
    throw new Error("Server did not negotiate RDP NLA");
  }
}
