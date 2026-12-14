/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { checkDimensions } from "../bitmap.js";
import { supportsColorDepth } from "./color-depth.js";

function capability(type, length) {
  const bytes = Buffer.alloc(length);
  bytes.writeUInt16LE(type);
  bytes.writeUInt16LE(length, 2);
  return bytes;
}

function shareControl(type, userId, body) {
  const bytes = Buffer.alloc(6);
  bytes.writeUInt16LE(6 + body.length);
  bytes.writeUInt16LE(0x10 | type, 2);
  bytes.writeUInt16LE(userId, 4);
  return Buffer.concat([bytes, body]);
}

export function* decodeShareControl(bytes) {
  let offset = 0;
  while (offset < bytes.length) {
    if (bytes.length - offset < 6) throw new RangeError("Truncated share control header");
    const size = bytes.readUInt16LE(offset);
    const type = bytes.readUInt16LE(offset + 2);
    if (size < 6 || size > bytes.length - offset || (type & 0xfff0) !== 0x10) {
      throw new RangeError("Invalid share control header");
    }
    yield {
      type: type & 15,
      source: bytes.readUInt16LE(offset + 4),
      body: bytes.subarray(offset + 6, offset + size),
    };
    offset += size;
  }
}

export function decodeDemandActive(body) {
  if (body.length < 16) throw new RangeError("Truncated Demand Active");
  const shareId = body.readUInt32LE();
  const sourceLength = body.readUInt16LE(4);
  const combinedLength = body.readUInt16LE(6);
  let offset = 8 + sourceLength;
  const end = offset + combinedLength;
  if (combinedLength < 4 || end + 4 !== body.length)
    throw new RangeError("Invalid Demand Active capabilities length");
  const count = body.readUInt16LE(offset);
  offset += 4;
  const capabilities = new Map();
  for (let i = 0; i < count; i++) {
    if (offset + 4 > end) throw new RangeError("Truncated capability header");
    const type = body.readUInt16LE(offset);
    const length = body.readUInt16LE(offset + 2);
    if (length < 4 || offset + length > end || capabilities.has(type))
      throw new RangeError("Invalid or duplicate capability");
    capabilities.set(type, body.subarray(offset, offset + length));
    offset += length;
  }
  if (offset !== end) throw new RangeError("Trailing capability data");
  const bitmap = capabilities.get(2);
  const general = capabilities.get(1);
  const input = capabilities.get(13);
  if (
    !bitmap ||
    bitmap.length !== 28 ||
    !general ||
    general.length !== 24 ||
    !input ||
    input.length !== 88
  ) {
    throw new RangeError("Missing or malformed desktop capabilities");
  }
  const width = bitmap.readUInt16LE(12),
    height = bitmap.readUInt16LE(14);
  checkDimensions(width, height);
  const bitsPerPixel = bitmap.readUInt16LE(4);
  if (!supportsColorDepth(bitsPerPixel)) throw new RangeError("Unsupported negotiated color depth");
  if (!(input.readUInt16LE(4) & 1)) throw new RangeError("Server lacks scancode input");
  return Object.freeze({
    shareId,
    width,
    height,
    bitsPerPixel,
    unicodeInput: Boolean(input.readUInt16LE(4) & 16),
    refreshRect: general[22] === 1,
  });
}

export function createConfirmActive(
  userId,
  { shareId, width, height, bitsPerPixel, unicodeInput },
) {
  checkDimensions(width, height);
  const general = capability(1, 24);
  general.writeUInt16LE(4, 4);
  general.writeUInt16LE(7, 6);
  general.writeUInt16LE(0x200, 8);
  general.writeUInt16LE(0x405, 14);
  const bitmap = capability(2, 28);
  [bitsPerPixel, 1, 1, 1, width, height, 0, 0, 1].forEach((v, i) =>
    bitmap.writeUInt16LE(v, 4 + i * 2),
  );
  bitmap.writeUInt16LE(1, 24);
  const order = capability(3, 88);
  order.writeUInt16LE(1, 24);
  order.writeUInt16LE(20, 26);
  order.writeUInt16LE(1, 30);
  order.writeUInt16LE(0x0a, 34);
  order.writeUInt16LE(1252, 84);
  const pointer = capability(8, 8);
  const input = capability(13, 88);
  input.writeUInt16LE(1 | (unicodeInput ? 16 : 0), 4);
  input.writeUInt32LE(0x409, 8);
  input.writeUInt32LE(4, 12);
  input.writeUInt32LE(12, 20);
  const control = capability(5, 12);
  control.writeUInt16LE(2, 8);
  control.writeUInt16LE(2, 10);
  const activation = capability(7, 12);
  const share = capability(9, 8);
  const color = capability(10, 8);
  color.writeUInt16LE(6, 4);
  const font = capability(14, 8);
  font.writeUInt16LE(1, 4);
  const cache = capability(4, 40);
  const caps = [
    general,
    bitmap,
    order,
    cache,
    control,
    activation,
    pointer,
    share,
    color,
    input,
    font,
  ];
  const descriptor = Buffer.from("HEADLESS\0");
  const header = Buffer.alloc(10);
  header.writeUInt32LE(shareId);
  header.writeUInt16LE(1002, 4);
  header.writeUInt16LE(descriptor.length, 6);
  header.writeUInt16LE(4 + caps.reduce((sum, b) => sum + b.length, 0), 8);
  const count = Buffer.alloc(4);
  count.writeUInt16LE(caps.length);
  return shareControl(3, userId, Buffer.concat([header, descriptor, count, ...caps]));
}

export function createShareData(userId, shareId, type, data) {
  const header = Buffer.alloc(12);
  header.writeUInt32LE(shareId);
  header[5] = 1;

  header.writeUInt16LE(data.length, 6);
  header[8] = type;
  return shareControl(7, userId, Buffer.concat([header, data]));
}

export function decodeShareData(body, shareId) {
  if (
    body.length < 12 ||
    body.readUInt32LE() !== shareId ||
    body[4] !== 0 ||
    ![1, 2, 4].includes(body[5]) ||
    body.readUInt16LE(6) !== body.length + 6 ||
    body[9] !== 0 ||
    body.readUInt16LE(10) !== 0
  ) {
    throw new RangeError("Invalid or compressed share data PDU");
  }
  return { type: body[8], data: body.subarray(12) };
}

export function createFinalization(userId, shareId, serverId) {
  const sync = Buffer.alloc(4);
  sync.writeUInt16LE(1);
  sync.writeUInt16LE(serverId, 2);
  const cooperate = Buffer.alloc(8);
  cooperate.writeUInt16LE(4);
  const request = Buffer.alloc(8);
  request.writeUInt16LE(1);
  const fonts = Buffer.from("0000000003003200", "hex");
  return [
    createShareData(userId, shareId, 31, sync),
    createShareData(userId, shareId, 20, cooperate),
    createShareData(userId, shareId, 20, request),
    createShareData(userId, shareId, 39, fonts),
  ];
}

export function createFullRefresh(userId, { shareId, width, height }) {
  checkDimensions(width, height);
  const areas = Buffer.alloc(12);
  areas[0] = 1;
  areas.writeUInt16LE(width - 1, 8);
  areas.writeUInt16LE(height - 1, 10);
  return createShareData(userId, shareId, 33, areas);
}
