/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { decodeTpkt } from "../src/transport/tpkt.js";
import { confirmConnection, createConnectionRequest } from "../src/transport/x224.js";

test("X.224 request advertises only HYBRID", () => {
  assert.equal(createConnectionRequest().toString("hex"), "030000130ee000000000000100080002000000");
});

test("accept a fragmented HYBRID confirmation with an assigned source reference", async () => {
  const response = Buffer.from("030000130ed000001234000200080002000000", "hex");
  let count = 0;
  for await (const payload of decodeTpkt([response.subarray(0, 9), response.subarray(9)])) {
    confirmConnection(payload);
    count++;
  }
  assert.equal(count, 1);
});

test("reject negotiation failure, downgrade, and malformed confirmations", () => {
  const parse = (hex) => confirmConnection(Buffer.from(hex, "hex"));
  assert.throws(() => parse("0ed000000000000300080005000000"), { cause: 5 });
  assert.throws(() => parse("0ed000000000000200080001000000"), /did not negotiate RDP NLA/);
  for (const value of ["06d00000000000", "0ed000000000000200070002000000"]) {
    assert.throws(() => parse(value), RangeError);
  }
});
