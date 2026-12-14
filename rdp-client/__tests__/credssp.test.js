/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { decodeTsRequest, encodeTsRequest } from "../src/protocol/credssp.js";
import { decodeCredssp } from "../src/transport/credssp.js";
import {
  decodeDerInteger,
  encodeDerInteger,
  MAX_DER_MESSAGE,
  unwrapDer,
} from "../src/protocol/der.js";

const negotiation = Buffer.from("3012a003020106a10b30093007a0050403010203", "hex");
const failure = Buffer.from("300ea003020106a407020500c000006d", "hex");

test("TSRequest matches independent explicit-tag DER fixtures", () => {
  const request = { version: 6, negoTokens: [Buffer.from("010203", "hex")] };
  assert.deepEqual(encodeTsRequest(request), negotiation);
  assert.deepEqual(decodeTsRequest(negotiation), request);
  assert.deepEqual(decodeTsRequest(failure), { version: 6, errorCode: 0xc000006d });
  assert.deepEqual(encodeTsRequest({ version: 6, errorCode: 0xc000006d }), failure);
});

test("TSRequest maps protected octets, nonce and uint32 without sign loss", () => {
  const nonce = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
  const wire = Buffer.concat([
    Buffer.from("303fa003020106a2050403010203a30404020506a407020500c000006da5220420", "hex"),
    nonce,
  ]);
  const expected = {
    version: 6,
    authInfo: Buffer.from("010203", "hex"),
    pubKeyAuth: Buffer.from("0506", "hex"),
    errorCode: 0xc000006d,
    clientNonce: nonce,
  };
  assert.deepEqual(decodeTsRequest(wire), expected);
  assert.deepEqual(encodeTsRequest(expected), wire);
  const decoded = decodeTsRequest(wire);
  wire.fill(0);
  assert.deepEqual(decoded, expected);
});

test("DER integers reject negative, nonminimal and overflowing encodings", () => {
  for (const value of [0, 127, 128, 255, 256, 65535, 0x80000000, 0xffffffff]) {
    assert.equal(decodeDerInteger(unwrapDer(encodeDerInteger(value), 2)), value);
  }
  assert.deepEqual(encodeDerInteger(128), Buffer.from("02020080", "hex"));
  for (const hex of ["", "ff", "0001", "0100000000", "000000000000"]) {
    assert.throws(() => decodeDerInteger(Buffer.from(hex, "hex")), RangeError);
  }
  for (const value of [-1, 0x100000000, 0.5, NaN])
    assert.throws(() => encodeDerInteger(value), RangeError);
});

test("TSRequest rejects ambiguous, duplicate, unordered and truncated DER", () => {
  for (let end = 0; end < negotiation.length; end++) {
    assert.throws(() => decodeTsRequest(negotiation.subarray(0, end)), RangeError);
  }
  const invalid = [
    "3080",
    "30810100",
    "308200050000000000",
    "308400100000",
    "3000",
    "3005a003020107",
    "3005a0030201ff",
    "3006a00402020006",
    "300aa003020106a003020106",
    "3007a003020106a600",
    "3005a00302010600",
    "300da003020106a30404020000a100",
    "3009a003020106a1023000",
    "300ba003020106a50404020000",
    "300aa003020106a103040100",
    "300aa003020106a403040100",
  ];
  for (const hex of invalid)
    assert.throws(() => decodeTsRequest(Buffer.from(hex, "hex")), RangeError, hex);
  assert.throws(() => decodeTsRequest(Buffer.alloc(MAX_DER_MESSAGE + 1)), RangeError);
  assert.throws(() => decodeTsRequest("invalid"), TypeError);
});

test("TSRequest validates local version, nonce, fields and token admission", () => {
  for (const version of [2, 3, 4, 5, 6]) {
    const request = { version, negoTokens: [Buffer.alloc(128, 1), Buffer.alloc(256, 2)] };
    assert.deepEqual(decodeTsRequest(encodeTsRequest(request)), request);
  }
  for (const request of [
    { version: 1 },
    { version: 7 },
    { version: 6, typo: true },
    { version: 6, clientNonce: Buffer.alloc(31) },
    { version: 4, clientNonce: Buffer.alloc(32) },
    { version: 6, negoTokens: [] },
    { version: 6, negoTokens: Array(65).fill(Buffer.alloc(1)) },
    { version: 6, authInfo: "text" },
    { version: 6, errorCode: -1 },
    { version: 6, negoTokens: [Buffer.alloc(MAX_DER_MESSAGE)] },
    { version: 6, negoTokens: Array(64).fill(Buffer.alloc(32768)) },
  ])
    assert.throws(() => encodeTsRequest(request));
});

test("CredSSP stream preserves messages at every split and in coalesced TLS records", async () => {
  const joined = Buffer.concat([negotiation, failure, negotiation]);
  const expected = [
    { version: 6, negoTokens: [Buffer.from("010203", "hex")] },
    { version: 6, errorCode: 0xc000006d },
    { version: 6, negoTokens: [Buffer.from("010203", "hex")] },
  ];
  for (let split = 0; split <= joined.length; split++) {
    const result = await Array.fromAsync(
      decodeCredssp([joined.subarray(0, split), joined.subarray(split)]),
    );
    assert.deepEqual(result, expected);
  }
  const bytewise = Array.from(joined, (byte) => Buffer.from([byte]));
  assert.deepEqual(await Array.fromAsync(decodeCredssp(bytewise)), expected);
});

test("CredSSP stream supports long-form lengths with one-byte fragmentation", async () => {
  const request = { version: 6, negoTokens: [Buffer.alloc(300, 7)] };
  const wire = encodeTsRequest(request);
  const bytes = Array.from(wire, (byte) => Buffer.from([byte]));
  assert.deepEqual(await Array.fromAsync(decodeCredssp(bytes)), [request]);
});

test("CredSSP stream rejects oversized headers before requesting the body", async () => {
  let closed = false;
  async function* source() {
    try {
      yield Buffer.from("3083100000", "hex");
      assert.fail("An oversized body must never be requested");
    } finally {
      closed = true;
    }
  }
  await assert.rejects(Array.fromAsync(decodeCredssp(source())), /exceeds limit/);
  assert.equal(closed, true);
});

test("CredSSP stream rejects all partial messages, invalid tags and source failures", async () => {
  for (let end = 1; end < negotiation.length; end++) {
    await assert.rejects(
      Array.fromAsync(decodeCredssp([negotiation.subarray(0, end)])),
      /Truncated/,
    );
  }
  for (const hex of ["04", "3080", "308400000001", "3000"]) {
    await assert.rejects(Array.fromAsync(decodeCredssp([Buffer.from(hex, "hex")])));
  }
  await assert.rejects(Array.fromAsync(decodeCredssp(["invalid"])), TypeError);
  const reason = new Error("source closed");
  async function* broken() {
    yield negotiation;
    throw reason;
  }
  await assert.rejects(Array.fromAsync(decodeCredssp(broken())), (error) => error === reason);
});

test("leaving CredSSP decoding closes its source iterator", async () => {
  let closed = false;
  async function* source() {
    try {
      yield negotiation;
      yield failure;
    } finally {
      closed = true;
    }
  }
  const decoder = decodeCredssp(source());
  await decoder.next();
  await decoder.return();
  assert.equal(closed, true);
});

test("TSRequest admits exactly one MiB and rejects the next byte", async () => {
  const token = Buffer.alloc(MAX_DER_MESSAGE - 35, 7);
  const request = { version: 6, negoTokens: [token] };
  const wire = encodeTsRequest(request);
  assert.equal(wire.length, MAX_DER_MESSAGE);
  assert.equal(wire.subarray(0, 5).toString("hex"), "30830ffffb");
  const chunks = [wire.subarray(0, 4), wire.subarray(4, 16384), wire.subarray(16384)];
  assert.deepEqual(await Array.fromAsync(decodeCredssp(chunks)), [request]);
  assert.throws(() =>
    encodeTsRequest({ version: 6, negoTokens: [Buffer.alloc(token.length + 1)] }),
  );
});

test("independent token-list fixtures enforce the 64-item decoding budget", () => {
  const item = Buffer.from("3005a003040100", "hex");
  const accepted = Buffer.concat([
    Buffer.from("308201cda003020106a18201c4308201c0", "hex"),
    ...Array(64).fill(item),
  ]);
  const rejected = Buffer.concat([
    Buffer.from("308201d4a003020106a18201cb308201c7", "hex"),
    ...Array(65).fill(item),
  ]);
  assert.deepEqual(decodeTsRequest(accepted), {
    version: 6,
    negoTokens: Array(64).fill(Buffer.alloc(1)),
  });
  assert.throws(() => decodeTsRequest(rejected), /token count/);
});

test("CredSSP framing preserves all DER length transitions", async () => {
  for (const length of [127, 128, 255, 256, 65535, 65536]) {
    const request = { version: 6, negoTokens: [Buffer.alloc(length, 3)] };
    const wire = encodeTsRequest(request);
    for (let split = 1; split <= 6; split++) {
      const chunks = [wire.subarray(0, split), wire.subarray(split)];
      assert.deepEqual(await Array.fromAsync(decodeCredssp(chunks)), [request]);
    }
  }
});
