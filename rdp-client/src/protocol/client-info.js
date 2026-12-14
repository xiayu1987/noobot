/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export function createClientInfo({ domain = "", username, password }) {
  const values = [domain, username, password, "", ""];
  if (
    values.some(
      (value) =>
        typeof value !== "string" ||
        value.includes("\0") ||
        Buffer.byteLength(value, "utf16le") > 65534,
    )
  ) {
    throw new TypeError("Invalid RDP client information");
  }
  const strings = values.map((value) => Buffer.from(value + "\0", "utf16le"));
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0x40, 0);
  header.writeUInt32LE(0x0009017b, 8);
  strings.forEach((value, index) => header.writeUInt16LE(value.length - 2, 12 + index * 2));

  const extended = Buffer.alloc(2 + 2 + 16 + 2 + 2 + 172 + 4 + 4 + 2);
  extended.writeUInt16LE(2, 0);
  extended.writeUInt16LE(16, 2);
  Buffer.from("0.0.0.0\0", "utf16le").copy(extended, 4);
  extended.writeUInt16LE(2, 20);
  extended.writeUInt32LE(0x6f, extended.length - 6);
  try {
    return Buffer.concat([header, ...strings, extended]);
  } finally {
    strings.forEach((value) => value.fill(0));
  }
}

export function decodeLicenseStatus(packet) {
  if (!Buffer.isBuffer(packet) || packet.length < 20 || packet.readUInt32LE() !== 0x80) {
    throw new RangeError("Expected licensing packet");
  }

  if (
    packet[4] !== 0xff ||
    (packet[5] & 15) !== 3 ||
    packet.readUInt16LE(6) !== packet.length - 4 ||
    packet.readUInt32LE(8) !== 7 ||
    packet.readUInt32LE(12) !== 2 ||
    packet.readUInt16LE(16) !== 4 ||
    packet.readUInt16LE(18) !== packet.length - 20
  ) {
    throw Object.assign(new Error("RDP licensing exchange unsupported or rejected"), {
      code: "ERR_RDP_LICENSE",
    });
  }
}
