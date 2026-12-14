/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { encodeTpkt } from "../transport/tpkt.js";

const X224_DATA = Buffer.from([2, 0xf0, 0x80]);

function channel(value) {
  if (!Number.isInteger(value) || value < 1001 || value > 65535) {
    throw new RangeError("Invalid MCS channel identifier");
  }
}

function mcsPacket(bytes) {
  return encodeTpkt(Buffer.concat([X224_DATA, bytes]));
}

function mcsPayload(packet) {
  if (!Buffer.isBuffer(packet) || packet.length < 4 || !packet.subarray(0, 3).equals(X224_DATA)) {
    throw new RangeError("Expected X.224 Data TPDU");
  }
  if (packet[3] === 0x20) {
    throw Object.assign(new Error("RDP server disconnected"), { code: "ERR_RDP_DISCONNECTED" });
  }
  return packet.subarray(3);
}

export function createErectDomainRequest() {
  return mcsPacket(Buffer.from([4, 1, 0, 1, 0]));
}

export function createAttachUserRequest() {
  return mcsPacket(Buffer.from([0x28]));
}

export function decodeAttachUserConfirm(packet) {
  const bytes = mcsPayload(packet);
  if (bytes.length !== 4 || bytes[0] !== 0x2e || bytes[1] !== 0) {
    throw new RangeError("MCS attach user rejected or malformed");
  }
  const userId = bytes.readUInt16BE(2) + 1001;
  channel(userId);
  return userId;
}

export function createChannelJoinRequest(userId, channelId) {
  channel(userId);
  channel(channelId);
  const bytes = Buffer.alloc(5);
  bytes[0] = 0x38;
  bytes.writeUInt16BE(userId - 1001, 1);
  bytes.writeUInt16BE(channelId, 3);
  return mcsPacket(bytes);
}

export function decodeChannelJoinConfirm(packet, userId, channelId) {
  channel(userId);
  channel(channelId);
  const bytes = mcsPayload(packet);
  if (
    bytes.length !== 8 ||
    bytes[0] !== 0x3e ||
    bytes[1] !== 0 ||
    bytes.readUInt16BE(2) + 1001 !== userId ||
    bytes.readUInt16BE(4) !== channelId ||
    bytes.readUInt16BE(6) !== channelId
  )
    throw new RangeError("MCS channel join rejected or mismatched");
}

export function createSendDataRequest(userId, channelId, data) {
  channel(userId);
  channel(channelId);
  if (!Buffer.isBuffer(data) || !data.length || data.length > 0x7fff) {
    throw new RangeError("Invalid MCS user data length");
  }
  const header = Buffer.alloc(data.length < 128 ? 7 : 8);
  header[0] = 0x64;
  header.writeUInt16BE(userId - 1001, 1);
  header.writeUInt16BE(channelId, 3);
  header[5] = 0x70;
  if (data.length < 128) header[6] = data.length;
  else header.writeUInt16BE(0x8000 | data.length, 6);
  return mcsPacket(Buffer.concat([header, data]));
}

export function decodeSendDataIndication(packet, channelId) {
  channel(channelId);
  const bytes = mcsPayload(packet);
  if (bytes.length < 7 || bytes[0] !== 0x68 || bytes[5] !== 0x70) {
    throw new RangeError("Unsupported MCS data indication or segmentation");
  }
  if (bytes.readUInt16BE(3) !== channelId) throw new RangeError("Unexpected MCS data channel");
  let length = bytes[6];
  let offset = 7;
  if (length & 128) {
    if (bytes.length < 8) throw new RangeError("Truncated MCS data length");
    length = ((length & 127) << 8) | bytes[7];
    offset++;
  }
  if (!length || length !== bytes.length - offset) throw new RangeError("MCS data length mismatch");
  return bytes.subarray(offset);
}
