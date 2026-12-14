/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  decodeDerInteger,
  DerReader,
  encodeDer,
  encodeDerInteger,
  MAX_DER_MESSAGE,
  unwrapDer,
} from "./der.js";

const MAX_NEGO_TOKENS = 64;
const fields = Object.freeze([
  "version",
  "negoTokens",
  "authInfo",
  "pubKeyAuth",
  "errorCode",
  "clientNonce",
]);

function checkVersion(version) {
  if (!Number.isInteger(version) || version < 2 || version > 6) {
    throw new RangeError("Unsupported CredSSP version");
  }
}

function octets(bytes) {
  if (!Buffer.isBuffer(bytes)) throw new TypeError("CredSSP octet Buffer required");
  return encodeDer(4, bytes);
}

function checkNonce(nonce) {
  if (!Buffer.isBuffer(nonce) || nonce.length !== 32) {
    throw new RangeError("CredSSP client nonce must contain 32 bytes");
  }
}

function encodeTokens(tokens) {
  if (!Array.isArray(tokens) || !tokens.length || tokens.length > MAX_NEGO_TOKENS) {
    throw new RangeError("Invalid CredSSP token count");
  }
  let bytes = 0;
  for (const token of tokens) {
    if (!Buffer.isBuffer(token)) throw new TypeError("CredSSP octet Buffer required");
    bytes += token.length;
    if (bytes > MAX_DER_MESSAGE) throw new RangeError("CredSSP tokens exceed message limit");
  }
  return encodeDer(48, ...tokens.map((token) => encodeDer(48, encodeDer(160, octets(token)))));
}

export function encodeTsRequest(request) {
  for (const key of Object.keys(request)) {
    if (!fields.includes(key)) throw new TypeError("Unknown TSRequest field");
  }
  checkVersion(request.version);
  const parts = [encodeDer(160, encodeDerInteger(request.version))];
  if (request.negoTokens !== undefined)
    parts.push(encodeDer(161, encodeTokens(request.negoTokens)));
  if (request.authInfo !== undefined) parts.push(encodeDer(162, octets(request.authInfo)));
  if (request.pubKeyAuth !== undefined) parts.push(encodeDer(163, octets(request.pubKeyAuth)));
  if (request.errorCode !== undefined)
    parts.push(encodeDer(164, encodeDerInteger(request.errorCode)));
  if (request.clientNonce !== undefined) {
    checkNonce(request.clientNonce);
    if (request.version < 5) throw new RangeError("CredSSP nonce requires version 5 or later");
    parts.push(encodeDer(165, octets(request.clientNonce)));
  }
  return encodeDer(48, ...parts);
}

function decodeTokens(bytes) {
  const items = new DerReader(unwrapDer(bytes, 48));
  const tokens = [];
  while (!items.done) {
    if (tokens.length === MAX_NEGO_TOKENS) throw new RangeError("Invalid CredSSP token count");
    const item = unwrapDer(items.read(48).bytes, 160);
    tokens.push(Buffer.from(unwrapDer(item, 4)));
  }
  if (!tokens.length) throw new RangeError("Invalid CredSSP token count");
  return tokens;
}

function decodeRequestOctets(request, tag, bytes) {
  const value = unwrapDer(bytes, 4);
  if (tag === 162) request.authInfo = Buffer.from(value);
  else if (tag === 163) request.pubKeyAuth = Buffer.from(value);
  else {
    checkNonce(value);
    if (request.version < 5) throw new RangeError("CredSSP nonce requires version 5 or later");
    request.clientNonce = Buffer.from(value);
  }
}

export function decodeTsRequest(packet) {
  const reader = new DerReader(unwrapDer(packet, 48));
  const version = decodeDerInteger(unwrapDer(reader.read(160).bytes, 2));
  checkVersion(version);
  const request = { version };
  let previous = 160;
  while (!reader.done) {
    const { tag, bytes } = reader.read();
    if (tag <= previous || tag > 165) throw new RangeError("Invalid TSRequest field order");
    previous = tag;
    if (tag === 161) request.negoTokens = decodeTokens(bytes);
    else if (tag === 164) request.errorCode = decodeDerInteger(unwrapDer(bytes, 2));
    else decodeRequestOctets(request, tag, bytes);
  }
  return request;
}
