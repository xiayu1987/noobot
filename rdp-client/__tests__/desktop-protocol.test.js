/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createAttachUserRequest,
  createErectDomainRequest,
  decodeAttachUserConfirm,
  createChannelJoinRequest,
  decodeChannelJoinConfirm,
  createSendDataRequest,
  decodeSendDataIndication,
} from "../src/protocol/channels.js";
import { createClientInfo, decodeLicenseStatus } from "../src/protocol/client-info.js";
import {
  createShareData,
  decodeShareData,
  decodeShareControl,
  createFinalization,
  decodeDemandActive,
  createConfirmActive,
  createFullRefresh,
} from "../src/protocol/activation.js";
import { createKeyInput, createUnicodePackets, createClickInput } from "../src/protocol/input.js";

const hex = (value) => Buffer.from(value, "hex");

test("MCS channel connection matches independently assembled wire bytes", () => {
  assert.equal(createErectDomainRequest().toString("hex"), "0300000c02f0800401000100");
  assert.equal(createAttachUserRequest().toString("hex"), "0300000802f08028");
  assert.equal(decodeAttachUserConfirm(hex("02f0802e000003")), 1004);
  assert.equal(createChannelJoinRequest(1004, 1003).toString("hex"), "0300000c02f08038000303eb");
  decodeChannelJoinConfirm(hex("02f0803e00000303eb03eb"), 1004, 1003);
  for (const value of [hex("02f0802c00"), hex("02f0802e010003"), hex("02f0802e00ffff")])
    assert.throws(() => decodeAttachUserConfirm(value));
  assert.throws(() => decodeChannelJoinConfirm(hex("02f0803e00000403eb03eb"), 1004, 1003));
  assert.throws(() => decodeAttachUserConfirm(hex("02f0802080")), { code: "ERR_RDP_DISCONNECTED" });
});

test("MCS data framing handles both PER lengths and rejects foreign/segmented data", () => {
  assert.equal(
    createSendDataRequest(1004, 1003, hex("aabb")).toString("hex"),
    "0300001002f08064000303eb7002aabb",
  );
  assert.deepEqual(decodeSendDataIndication(hex("02f08068000103eb7002aabb"), 1003), hex("aabb"));
  const packet = createSendDataRequest(1004, 1003, Buffer.alloc(128, 9)).subarray(4);
  packet[3] = 0x68;
  assert.deepEqual(decodeSendDataIndication(packet, 1003), Buffer.alloc(128, 9));
  for (let size = 0; size < packet.length; size++)
    assert.throws(() => decodeSendDataIndication(packet.subarray(0, size), 1003));
  assert.throws(() => decodeSendDataIndication(packet, 1004));
  packet[8] = 0x40;
  assert.throws(() => decodeSendDataIndication(packet, 1003));
});

test("client info has Unicode byte counts, terminators and no redirect/reconnect cookie", () => {
  const packet = createClientInfo({ username: "用户", password: "密码" });
  assert.equal(
    packet.subarray(0, 22).toString("hex"),
    "40000000000000007b01090000000400040000000000",
  );
  assert.equal(packet.subarray(22, 40).toString("utf16le"), "\0用户\0密码\0\0\0");
  assert.equal(packet.subarray(-2).readUInt16LE(), 0);
  for (const username of [undefined, "bad\0user", "x".repeat(32768)])
    assert.throws(() => createClientInfo({ username, password: "secret" }));
});

test("licensing success is explicit and cannot be inferred from transport success", () => {
  const status = hex("80000000ff031000070000000200000004000000");
  decodeLicenseStatus(status);
  for (let i = 0; i < status.length; i++)
    assert.throws(() => decodeLicenseStatus(status.subarray(0, i)));
  status[8] = 6;
  assert.throws(() => decodeLicenseStatus(status), { code: "ERR_RDP_LICENSE" });
});

test("share data keeps independent client and Windows server length conventions", () => {
  const packet = hex("16001700ea03ea030100000216001f0000000100ec03");
  const [control] = [...decodeShareControl(packet)];
  const result = decodeShareData(control.body, 0x103ea);
  assert.equal(result.type, 31);
  assert.equal(result.data.toString("hex"), "0100ec03");
  assert.equal(
    createShareData(1004, 0x103ea, 31, hex("0100ea03")).toString("hex"),
    "16001700ec03ea030100000104001f0000000100ea03",
  );
  const bad = Buffer.from(control.body);
  bad.writeUInt16LE(16, 6);
  assert.throws(() => decodeShareData(bad, 0x103ea));
  bad.writeUInt16LE(22, 6);
  bad[9] = 0x20;
  assert.throws(() => decodeShareData(bad, 0x103ea));
  assert.throws(() => [...decodeShareControl(packet.subarray(0, -1))]);
  assert.throws(() => decodeShareData(control.body, 1));
});

function demand() {
  const general = hex("010018000100030000020000000000000000000000000100");
  const bitmap = hex("02001c00180001000100010004000200000001000100000001000000");
  const input = hex("0d005800110000000904000004000000000000000c000000" + "00".repeat(64));
  const header = hex("ea030100040090005244500003000000");
  return Buffer.concat([header, general, bitmap, input, Buffer.alloc(4)]);
}

test("Demand Active is bounded, actual dimensions and Unicode support are negotiated", () => {
  const body = demand();
  const negotiated = decodeDemandActive(body);
  assert.deepEqual(negotiated, {
    shareId: 0x103ea,
    width: 4,
    height: 2,
    bitsPerPixel: 24,
    unicodeInput: true,
    refreshRect: true,
  });
  for (let size = 0; size < body.length; size++)
    assert.throws(() => decodeDemandActive(body.subarray(0, size)));
  const confirm = createConfirmActive(1004, negotiated);
  const [pdu] = [...decodeShareControl(confirm)];
  assert.equal(pdu.type, 3);
  assert.equal(pdu.body.readUInt16LE(4), 1002);
  assert.equal(pdu.body.readUInt16LE(8), pdu.body.length - 10 - pdu.body.readUInt16LE(6));
  const order = confirm.indexOf(hex("03005800"));
  assert.equal(confirm.subarray(order + 36, order + 68).equals(Buffer.alloc(32)), true);
  const final = createFinalization(1004, negotiated.shareId, 1002);
  assert.deepEqual(
    final.map((p) => p.toString("hex")),
    [
      "16001700ec03ea030100000104001f0000000100ea03",
      "1a001700ec03ea03010000010800140000000400000000000000",
      "1a001700ec03ea03010000010800140000000100000000000000",
      "1a001700ec03ea03010000010800270000000000000003003200",
    ],
  );
});

test("activation accepts only color depths implemented by the bitmap decoder", () => {
  for (const depth of [15, 16, 24, 32]) {
    const body = demand();
    body.writeUInt16LE(depth, 16 + 24 + 4);
    if (depth === 15) assert.throws(() => decodeDemandActive(body), /color depth/);
    else assert.equal(decodeDemandActive(body).bitsPerPixel, depth);
  }
});

test("refresh support is negotiated and refresh coordinates use actual inclusive bounds", () => {
  const body = demand();
  body[16 + 22] = 0;
  assert.equal(decodeDemandActive(body).refreshRect, false);
  assert.equal(
    createFullRefresh(1004, { shareId: 0x103ea, width: 4, height: 2 }).toString("hex"),
    "1e001700ec03ea03010000010c0021000000010000000000000003000100",
  );
  assert.throws(() => createFullRefresh(1004, { shareId: 1, width: 0, height: 2 }));
});

test("slow-path input encodes scancode modifiers, Unicode units and bounded pointer clicks", () => {
  const get = (packet) => {
    assert.equal(packet.readUInt16LE(), packet.length);
    assert.equal(packet.readUInt16LE(12), packet.length - 18);
    assert.equal(packet.subarray(2, 12).toString("hex"), "1700ec03010000000001");
    assert.equal(packet.subarray(14, 18).toString("hex"), "1c000000");
    return packet.subarray(18);
  };
  const key = get(createKeyInput(1004, 1, "CTRL+A"));
  assert.equal(key.readUInt16LE(), 4);
  assert.equal(
    key.subarray(4).toString("hex"),
    "00000000040000001d00000000000000040000001e00000000000000040000801e00000000000000040000801d000000",
  );
  const unicode = get(createUnicodePackets(1004, 1, "中😀")[0]);
  assert.equal(unicode.readUInt16LE(), 6);
  assert.equal(unicode.readUInt16LE(12), 0x4e2d);
  assert.equal(unicode.readUInt16LE(36), 0xd83d);
  assert.equal(unicode.readUInt16LE(60), 0xde00);
  const bounds = { width: 4, height: 2 };
  assert.equal(get(createClickInput(1004, 1, { x: 3, y: 1 }, bounds)).readUInt16LE(), 3);
  assert.throws(() => createClickInput(1004, 1, { x: 4, y: 1 }, bounds));
  for (const button of ["other", "constructor", null, ["left"]])
    assert.throws(() => createClickInput(1004, 1, { x: 1, y: 1, button }, bounds), RangeError);
  for (const keys of ["unknown", "CTRL+CTRL", ""])
    assert.throws(() => createKeyInput(1004, 1, keys));
  for (const text of ["", "\ud800", "\0", "x".repeat(65)])
    assert.throws(() => createUnicodePackets(1004, 1, text));
});

test("Unicode batches preserve complete characters and press/release pairs", () => {
  for (const length of [49, 50, 51, 55, 56, 59, 60, 64]) {
    const text = "甲".repeat(49) + (length > 50 ? "😀" : "");
    const sample = text.padEnd(length, "x");
    const packets = createUnicodePackets(1004, 1, sample);
    assert.equal(packets.length, length > 50 ? 2 : 1);
    let actual = "";
    for (const packet of packets) {
      const count = packet.readUInt16LE(18);
      assert.ok(count > 0 && count <= 100 && count % 2 === 0);
      assert.equal(packet.length, 22 + count * 12);
      let part = "";
      for (let i = 22; i < packet.length; i += 24) {
        const unit = packet.readUInt16LE(i + 8);
        assert.equal(packet.readUInt32LE(i + 4), 5);
        assert.equal(packet.readUInt32LE(i + 16), 0x80000005);
        assert.equal(packet.readUInt16LE(i + 20), unit);
        part += String.fromCharCode(unit);
      }
      assert.ok(part.isWellFormed());
      actual += part;
    }
    assert.equal(actual, sample);
  }
});
