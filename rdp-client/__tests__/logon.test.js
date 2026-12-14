/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeLogonNotification } from "../src/protocol/logon.js";

const hex = (value) => Buffer.from(value, "hex");

const selection = () =>
  Buffer.concat([hex("0300000012000200000008000000fbffffff78563412"), Buffer.alloc(570)]);

test("session-choice diagnostics never expose session identifiers", () => {
  for (let type = 0xfffffff8; type <= 0xfffffffe; type++) {
    const bytes = selection();
    bytes.writeUInt32LE(type, 14);
    assert.deepEqual(decodeLogonNotification(bytes), { infoType: 3, notificationType: type });
  }
});

test("extended logon notifications reject every truncation and trailing data", () => {
  const bytes = selection();
  for (let length = 0; length < bytes.length; length++) {
    assert.throws(() => decodeLogonNotification(bytes.subarray(0, length)), RangeError);
  }
  assert.throws(() => decodeLogonNotification(Buffer.concat([bytes, Buffer.alloc(1)])), RangeError);
});

test("logon notification validates lengths and unknown fields without echoing payloads", () => {
  for (const [offset, value, size] of [
    [0, 4, 4],
    [4, 5, 2],
    [4, 65535, 2],
    [6, 4, 4],
    [10, 7, 4],
    [10, 0xffffffff, 4],
  ]) {
    const bytes = selection();
    if (size === 2) bytes.writeUInt16LE(value, offset);
    else bytes.writeUInt32LE(value, offset);
    assert.throws(() => decodeLogonNotification(bytes), RangeError);
  }
  assert.throws(() => decodeLogonNotification("not a packet"), RangeError);
});

test("cookie and error fields coexist without retaining the reconnect secret", () => {
  const cookie = Buffer.from("00112233445566778899aabbccddeeff", "hex");
  const bytes = Buffer.concat([
    hex("030000003200030000001c0000001c0000000100000078563412"),
    cookie,
    hex("08000000ffffffff02000000"),
    Buffer.alloc(570),
  ]);
  assert.deepEqual(decodeLogonNotification(bytes), {
    infoType: 3,
    notificationType: 0xffffffff,
    notificationData: 2,
  });
  assert.equal(
    JSON.stringify(decodeLogonNotification(bytes)).includes(cookie.toString("hex")),
    false,
  );
});

test("basic logon notifications omit account and domain payloads from diagnostics", () => {
  for (const infoType of [0, 1, 2]) {
    const header = Buffer.alloc(4);
    header.writeUInt32LE(infoType);
    assert.deepEqual(
      decodeLogonNotification(Buffer.concat([header, Buffer.from("private-account")])),
      { infoType },
    );
  }
});
