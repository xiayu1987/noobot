/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createBindingHash, verifyServerBinding } from "../src/security/credssp-binding.js";

const nonce = Buffer.from(Array.from({ length: 32 }, (_, i) => i));

const key = Buffer.from("3082010a0282010100c4f2a1090102030405060708090a0b0c0d", "hex");

const client = Buffer.from(
  "f87759c2245750018d3e288099a514406728c5316c3d0a6959e54db1f2bb6dbf",
  "hex",
);
const server = Buffer.from(
  "38839fcf11a31a125ce6ee32e3f4aade01c923fa9a98c255da52e1ee353c48e6",
  "hex",
);

test("CredSSP binding hashes match independent directional SHA-256 fixtures", () => {
  assert.deepEqual(createBindingHash("client", nonce, key), client);
  assert.deepEqual(createBindingHash("server", nonce, key), server);
  assert.equal(verifyServerBinding(server, nonce, key), undefined);
});

test("server binding rejects reflected, modified and differently bound values", () => {
  const modified = Buffer.from(server);
  modified[31] ^= 1;
  for (const bytes of [client, modified, Buffer.alloc(0), Buffer.alloc(33), "invalid"]) {
    assert.throws(() => verifyServerBinding(bytes, nonce, key), { code: "ERR_CREDSSP_BINDING" });
  }
  assert.throws(() => verifyServerBinding(server, Buffer.alloc(32), key), {
    code: "ERR_CREDSSP_BINDING",
  });
  assert.throws(() => verifyServerBinding(server, nonce, Buffer.from("another-key")), {
    code: "ERR_CREDSSP_BINDING",
  });
});

test("binding inputs require explicit direction, a 32-byte nonce and binary public key", () => {
  assert.throws(() => createBindingHash("both", nonce, key), TypeError);
  for (const bad of [Buffer.alloc(31), Buffer.alloc(33), "nonce"]) {
    assert.throws(() => createBindingHash("client", bad, key), RangeError);
  }
  for (const bad of [Buffer.alloc(0), "key"]) {
    assert.throws(() => createBindingHash("client", nonce, bad), TypeError);
  }
});
