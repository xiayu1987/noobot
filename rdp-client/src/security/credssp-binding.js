/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createHash, timingSafeEqual, X509Certificate } from "node:crypto";
import { DerReader, unwrapDer } from "../protocol/der.js";

export function extractCertificatePublicKey(certificate) {
  const parsed = new X509Certificate(certificate);

  const certificateReader = new DerReader(unwrapDer(parsed.raw, 48));
  const tbs = new DerReader(certificateReader.read(48).bytes);
  const first = tbs.read();
  if (first.tag === 160) tbs.read(2);
  else if (first.tag !== 2) throw new RangeError("Invalid certificate serial");
  tbs.read(48);
  tbs.read(48);
  tbs.read(48);
  tbs.read(48);
  const reader = new DerReader(tbs.read(48).bytes);
  reader.read(48);
  const bits = reader.read(3).bytes;
  reader.end();
  if (bits.length < 2 || bits[0] !== 0) {
    throw new RangeError("Expected a byte-aligned certificate public key");
  }
  return Buffer.from(bits.subarray(1));
}

const labels = Object.freeze({
  client: Buffer.from("CredSSP Client-To-Server Binding Hash\0", "ascii"),
  server: Buffer.from("CredSSP Server-To-Client Binding Hash\0", "ascii"),
});

export function createBindingHash(direction, clientNonce, serverPublicKey) {
  if (direction !== "client" && direction !== "server")
    throw new TypeError("Invalid CredSSP binding direction");
  if (!Buffer.isBuffer(clientNonce) || clientNonce.length !== 32)
    throw new RangeError("Invalid CredSSP binding nonce");
  if (!Buffer.isBuffer(serverPublicKey) || !serverPublicKey.length)
    throw new TypeError("Server public key required");
  return createHash("sha256")
    .update(labels[direction])
    .update(clientNonce)
    .update(serverPublicKey)
    .digest();
}

export function verifyServerBinding(unwrapped, clientNonce, serverPublicKey) {
  const expected = createBindingHash("server", clientNonce, serverPublicKey);
  if (
    !Buffer.isBuffer(unwrapped) ||
    unwrapped.length !== expected.length ||
    !timingSafeEqual(unwrapped, expected)
  ) {
    throw Object.assign(new Error("CredSSP server binding mismatch"), {
      code: "ERR_CREDSSP_BINDING",
    });
  }
}
