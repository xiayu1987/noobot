/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { DerReader, encodeDer, encodeDerInteger } from "./der.js";
import { encodeTpkt } from "../transport/tpkt.js";
import { supportedColorDepthMask } from "./color-depth.js";

const GCC_OID = Buffer.from("000500147c0001", "hex");

function perLength(length) {
  if (!Number.isInteger(length) || length < 0 || length > 0x7fff) {
    throw new RangeError("GCC length exceeds supported profile");
  }
  return length < 128 ? Buffer.from([length]) : Buffer.from([0x80 | (length >> 8), length & 255]);
}

function block(type, length) {
  const bytes = Buffer.alloc(length);
  bytes.writeUInt16LE(type, 0);
  bytes.writeUInt16LE(length, 2);
  return bytes;
}

export function createMcsConnectInitial({ requestedWidth = 1280, requestedHeight = 720 } = {}) {
  for (const value of [requestedWidth, requestedHeight]) {
    if (!Number.isInteger(value) || value < 1 || value > 0xffff) {
      throw new RangeError("RDP requested dimensions must fit uint16");
    }
  }
  const core = block(0xc001, 216);
  core.writeUInt32LE(0x00080004, 4);
  core.writeUInt16LE(requestedWidth, 8);
  core.writeUInt16LE(requestedHeight, 10);
  core.writeUInt16LE(0xca01, 12);
  core.writeUInt16LE(0xaa03, 14);
  core.writeUInt32LE(0x0409, 16);
  core.writeUInt32LE(2600, 20);
  Buffer.from("HEADLESS", "utf16le").copy(core, 24);
  core.writeUInt32LE(4, 56);
  core.writeUInt32LE(12, 64);
  core.writeUInt16LE(0xca01, 132);
  core.writeUInt16LE(1, 134);
  core.writeUInt16LE(24, 140);
  core.writeUInt16LE(supportedColorDepthMask, 142);
  core.writeUInt16LE(0x0001, 144);
  core[210] = 6;
  core.writeUInt32LE(2, 212);
  const security = block(0xc002, 12);
  const network = block(0xc003, 8);
  const settings = Buffer.concat([core, security, network]);
  const conference = Buffer.concat([
    Buffer.from("000800100001c00044756361", "hex"),
    perLength(settings.length),
    settings,
  ]);
  const gcc = Buffer.concat([GCC_OID, perLength(conference.length), conference]);
  const parameters = (values) => encodeDer(48, ...values.map(encodeDerInteger));
  const body = Buffer.concat([
    encodeDer(4, Buffer.from([1])),
    encodeDer(4, Buffer.from([1])),
    encodeDer(1, Buffer.from([255])),
    parameters([34, 2, 0, 1, 0, 1, 65535, 2]),
    parameters([1, 1, 1, 1, 0, 1, 1056, 2]),
    parameters([65535, 64535, 65535, 1, 0, 1, 65535, 2]),
    encodeDer(4, gcc),
  ]);

  const encoded = encodeDer(4, body);
  return encodeTpkt(Buffer.concat([Buffer.from("02f0807f65", "hex"), encoded.subarray(1)]));
}

export function decodeMcsConnectResponse(packet) {
  if (
    !Buffer.isBuffer(packet) ||
    packet.length < 6 ||
    !packet.subarray(0, 5).equals(Buffer.from("02f0807f66", "hex"))
  ) {
    throw new RangeError("Expected MCS Connect-Response");
  }
  const outer = new DerReader(Buffer.concat([Buffer.from([48]), packet.subarray(5)]));
  const fields = new DerReader(outer.read(48).bytes);
  outer.end();
  const result = fields.read(10).bytes;
  if (result.length !== 1 || result[0] !== 0) {
    throw Object.assign(new Error("MCS connection rejected"), { code: "ERR_RDP_MCS_REJECTED" });
  }
  const identifier = fields.read(2).bytes;
  if (!identifier.length || identifier.length > 4)
    throw new RangeError("Invalid MCS connect identifier");
  const domain = new DerReader(fields.read(48).bytes);
  for (let index = 0; index < 8; index++) {
    const value = domain.read(2).bytes;
    if (!value.length || value.length > 4) throw new RangeError("Invalid MCS domain parameter");
  }
  domain.end();
  const gcc = fields.read(4).bytes;
  fields.end();
  return decodeGcc(gcc);
}
function decodeGcc(gcc) {
  let offset = 0;
  function read(length) {
    if (offset + length > gcc.length) throw new RangeError("Truncated GCC response");
    const value = gcc.subarray(offset, offset + length);
    offset += length;
    return value;
  }
  function expect(hex) {
    const expected = Buffer.from(hex, "hex");
    if (!read(expected.length).equals(expected))
      throw new RangeError("Unexpected GCC response field");
  }
  function length() {
    const first = read(1)[0];
    return first & 128 ? ((first & 127) << 8) | read(1)[0] : first;
  }
  expect(GCC_OID.toString("hex"));

  length();
  expect("14");
  read(2);
  const tagLength = read(1)[0];
  if (tagLength !== 1) throw new RangeError("Unsupported GCC tag length");
  expect("010001c0004d63446e");
  const remaining = length();
  if (remaining !== gcc.length - offset) throw new RangeError("GCC user data length mismatch");
  const seen = new Set();
  let version;
  let globalChannelId;
  while (offset < gcc.length) {
    const header = read(4);
    const type = header.readUInt16LE();
    const size = header.readUInt16LE(2);
    if (size < 4 || seen.has(type))
      throw new RangeError("Invalid or duplicate server settings block");
    seen.add(type);
    const data = read(size - 4);
    acceptSettings(type, data);
  }
  if (![0x0c01, 0x0c02, 0x0c03].every((type) => seen.has(type))) {
    throw new RangeError("Missing required server settings");
  }
  return Object.freeze({ version, globalChannelId });
  function acceptSettings(type, data) {
    if (type === 0x0c01) {
      if (![4, 8, 12].includes(data.length)) throw new RangeError("Invalid server core settings");
      version = data.readUInt32LE();

      if (version !== 0x00080001 && (version < 0x00080004 || version > 0x00080011)) {
        throw new RangeError("Unsupported RDP server version");
      }
      if (data.length >= 8 && data.readUInt32LE(4) !== 2)
        throw new RangeError("Server selected protocol changed");
    } else if (type === 0x0c02) {
      if (data.length !== 8 || data.readUInt32LE() !== 0 || data.readUInt32LE(4) !== 0) {
        throw new RangeError("Unexpected Standard RDP security inside verified TLS");
      }
    } else if (type === 0x0c03) {
      if (data.length !== 4 || data.readUInt16LE(2) !== 0)
        throw new RangeError("Unrequested static channels");
      globalChannelId = data.readUInt16LE();
      if (globalChannelId < 1001) throw new RangeError("Invalid global channel identifier");
    } else {
      throw new RangeError("Unrequested server settings block");
    }
  }
}
