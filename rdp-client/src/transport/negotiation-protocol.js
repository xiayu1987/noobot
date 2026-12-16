/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
const KEY_USAGE = "ERR_SSL_KEY_USAGE_BIT_INCORRECT";
const transportCodes = new Set([
  KEY_USAGE,
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "ERR_RDP_CERTIFICATE_PIN",
  "ERR_RDP_CERTIFICATE_VALIDITY",
  "ERR_RDP_SERVER_NAME",
  "ERR_RDP_FINGERPRINT_FORMAT",
]);

export function isTransportCode(code) {
  return transportCodes.has(code);
}

const minimum = "TLSv1.2";
const standard = Object.freeze({ name: "standard", minVersion: minimum });
const restricted = Object.freeze({ name: "tls12", minVersion: minimum, maxVersion: minimum });

export function startNegotiation() {
  return { status: "negotiating", profile: standard };
}

export function advanceNegotiation(state, event) {
  if (state.status === "negotiating" && event.type === "connected") {
    return { status: event.inspection ? "inspected" : "verified" };
  }
  if (state.status === "negotiating" && event.type === "rejected") {
    return { status: "releasing", profile: state.profile, attempt: event.attempt };
  }
  if (state.status !== "releasing") throw new Error("Invalid RDP negotiation transition");
  if (event.type === "release_failed") return { status: "release_failed" };
  if (event.type !== "released") throw new Error("RDP transport release not confirmed");
  if (event.interruption) return { status: event.interruption };
  const { phase, outcome } = state.attempt;
  if (state.profile === standard && phase === "tls" && outcome.reason === KEY_USAGE) {
    return { status: "negotiating", profile: restricted };
  }
  return { status: outcome.status };
}

export function interruptionStatus(signal) {
  if (signal?.aborted) return signal.reason?.name === "TimeoutError" ? "timed_out" : "cancelled";
}

export function failureOutcome(phase, error, interruption) {
  if (interruption) return Object.freeze({ status: interruption });
  const reason = isTransportCode(error?.code) ? error.code : `${phase}-failed`;
  return Object.freeze({ status: "failed", reason });
}
