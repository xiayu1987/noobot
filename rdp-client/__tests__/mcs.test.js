/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMcsConnectInitial, decodeMcsConnectResponse } from "../src/protocol/mcs.js";

const response = Buffer.from(
  "02f0807f665a0a0100020100301a020122020102020100020101020100020101020300fff8020102" +
    "0436000500147c00012a14760a01010001c0004d63446e20" +
    "010c0c001100080002000000020c0c000000000000000000030c0800eb030000",
  "hex",
);

test("MCS accepts a standard RDP 10.12 response without inventing desktop dimensions", () => {
  assert.deepEqual(decodeMcsConnectResponse(response), { version: 0x80011, globalChannelId: 1003 });
});

for (const version of [0x80001, 0x80004, 0x80005, 0x80006, 0x80010, 0x80011]) {
  test(`MCS accepts advertised standard version ${version.toString(16)}`, () => {
    const packet = Buffer.from(response);
    packet.writeUInt32LE(version, packet.indexOf(Buffer.from("010c0c00", "hex")) + 4);
    assert.equal(decodeMcsConnectResponse(packet).version, version);
  });
}

for (const version of [0, 0x80002, 0x80003, 0x80012, 0xffffffff]) {
  test(`MCS rejects unsupported version ${version.toString(16)}`, () => {
    const packet = Buffer.from(response);
    packet.writeUInt32LE(version, packet.indexOf(Buffer.from("010c0c00", "hex")) + 4);
    assert.throws(() => decodeMcsConnectResponse(packet), /version/);
  });
}

test("MCS rejects every truncation and trailing data", () => {
  for (let size = 0; size < response.length; size++) {
    assert.throws(() => decodeMcsConnectResponse(response.subarray(0, size)));
  }
  assert.throws(() => decodeMcsConnectResponse(Buffer.concat([response, Buffer.from([0])])));
});

test("MCS rejects failed result, changed security, unrequested channels and invalid blocks", () => {
  const cases = [
    [8, 1, /rejected/],
    [response.indexOf(Buffer.from("010c0c00", "hex")) + 8, 1, /protocol/],
    [response.indexOf(Buffer.from("020c0c00", "hex")) + 4, 1, /security/],
    [response.length - 2, 1, /channels/],
    [response.length - 8, 1, /duplicate/],
    [response.length - 6, 3, /block/],
  ];
  for (const [offset, value, expected] of cases) {
    const packet = Buffer.from(response);
    packet[offset] = value;
    assert.throws(() => decodeMcsConnectResponse(packet), expected);
  }
});

test("MCS initial packet has bounded requested dimensions and no static redirection", () => {
  const packet = createMcsConnectInitial({ requestedWidth: 1920, requestedHeight: 1080 });
  assert.equal(packet.readUInt16BE(2), packet.length);
  const core = packet.indexOf(Buffer.from("01c0d800", "hex"));
  assert.ok(core > 0);
  assert.equal(packet.readUInt16LE(core + 8), 1920);
  assert.equal(packet.readUInt16LE(core + 10), 1080);
  assert.equal(packet.readUInt16LE(core + 142), 0x000b);
  assert.equal(packet.readUInt32LE(core + 212), 2);
  assert.equal(packet.subarray(-8).toString("hex"), "03c0080000000000");
  for (const value of [0, -1, 65536, 1.5, NaN]) {
    assert.throws(() => createMcsConnectInitial({ requestedWidth: value }), RangeError);
    assert.throws(() => createMcsConnectInitial({ requestedHeight: value }), RangeError);
  }
});
