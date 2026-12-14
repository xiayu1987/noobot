/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { DerReader, encodeDer, unwrapDer } from "./der.js";

const NTLM = Buffer.from("2b06010401823702020a", "hex");
const SPNEGO = Buffer.from("2b0601050502", "hex");

export function ntlmMechanismList() {
  return encodeDer(48, encodeDer(6, NTLM));
}

export function encodeSpnegoInitial(token) {
  return encodeDer(
    96,
    encodeDer(6, SPNEGO),
    encodeDer(
      160,
      encodeDer(48, encodeDer(160, ntlmMechanismList()), encodeDer(162, encodeDer(4, token))),
    ),
  );
}

export function encodeSpnegoResponse(token, mic) {
  return encodeDer(
    161,
    encodeDer(
      48,
      ...(token === undefined ? [] : [encodeDer(162, encodeDer(4, token))]),
      ...(mic === undefined ? [] : [encodeDer(163, encodeDer(4, mic))]),
    ),
  );
}

function decodeResponseField(result, tag, bytes) {
  if (tag === 160) {
    const state = unwrapDer(bytes, 10);
    if (state.length !== 1 || state[0] > 3)
      throw new RangeError("Invalid SPNEGO negotiation state");
    result.state = state[0];
    return;
  }
  if (tag === 161) {
    if (!unwrapDer(bytes, 6).equals(NTLM)) throw new RangeError("Unrequested SPNEGO mechanism");
    result.selectedNtlm = true;
    return;
  }
  const octets = unwrapDer(bytes, 4);
  if (tag === 162) result.token = Buffer.from(octets);
  else {
    if (octets.length !== 16) throw new RangeError("Invalid SPNEGO MIC length");
    result.mic = Buffer.from(octets);
  }
}

export function decodeSpnegoResponse(packet) {
  const fields = new DerReader(unwrapDer(unwrapDer(packet, 161), 48));
  const result = {};
  let previous = 159;
  while (!fields.done) {
    const { tag, bytes } = fields.read();
    if (tag <= previous || tag > 163 || tag < 160)
      throw new RangeError("Invalid SPNEGO field order");
    previous = tag;
    decodeResponseField(result, tag, bytes);
  }
  return result;
}
