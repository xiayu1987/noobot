/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { once } from "node:events";
import { timingSafeEqual, X509Certificate } from "node:crypto";
import { isIP } from "node:net";
import { checkServerIdentity } from "node:tls";
import {
  advanceNegotiation,
  failureOutcome,
  interruptionStatus,
  startNegotiation,
} from "./negotiation-protocol.js";
import { createTransportAttempt } from "./transport-attempt.js";

export const DEFAULT_RDP_PORT = 3389;
const pinnedTransports = new WeakSet();

export function isTrustedRdpTransport(socket) {
  return socket.authorized === true || pinnedTransports.has(socket);
}

function normalizeFingerprint(value) {
  if (
    typeof value !== "string" ||
    !/^(?:[a-f\d]{64}|(?:[a-f\d]{2}:){31}[a-f\d]{2})$/iu.test(value)
  ) {
    throw Object.assign(new TypeError("SHA-256 certificate fingerprint required"), {
      code: "ERR_RDP_FINGERPRINT_FORMAT",
    });
  }
  return Buffer.from(value.replaceAll(":", ""), "hex");
}

function validateEndpoint({ host, port, timeoutMs, serverName }) {
  if (typeof host !== "string" || !host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError("Invalid RDP endpoint");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 0x7fffffff) {
    throw new RangeError("Invalid RDP transport timeout");
  }
  if (typeof serverName !== "string" || !serverName || /[\s\0]/u.test(serverName)) {
    throw Object.assign(new TypeError("Invalid RDP server identity"), {
      code: "ERR_RDP_SERVER_NAME",
    });
  }
}

function verifyPinnedCertificate(secure, pin, serverName) {
  const certificate = new X509Certificate(secure.getPeerCertificate().raw);
  if (!timingSafeEqual(pin, normalizeFingerprint(certificate.fingerprint256))) {
    throw Object.assign(new Error("RDP server certificate changed"), {
      code: "ERR_RDP_CERTIFICATE_PIN",
    });
  }
  const now = Date.now();
  if (now < Date.parse(certificate.validFrom) || now > Date.parse(certificate.validTo)) {
    throw Object.assign(new Error("RDP certificate outside validity period"), {
      code: "ERR_RDP_CERTIFICATE_VALIDITY",
    });
  }
  const identityError = checkServerIdentity(serverName, secure.getPeerCertificate());
  if (identityError) throw identityError;
  pinnedTransports.add(secure);
}

export async function inspectRdpCertificate(options) {
  let transportNegotiation;
  const socket = await openTransport(options, true, (result) => {
    transportNegotiation = result;
  });
  try {
    const certificate = new X509Certificate(socket.getPeerCertificate().raw);
    return Object.freeze({
      trusted: false,
      transportNegotiation,
      subject: certificate.subject,
      issuer: certificate.issuer,
      validFrom: certificate.validFrom,
      validTo: certificate.validTo,
      fingerprint256: certificate.fingerprint256,
      pem: certificate.toString(),
    });
  } finally {
    const closed = once(socket, "close");
    socket.destroy();
    await closed;
  }
}

export function connectRdpTransport(options, onResult) {
  return openTransport(options, false, onResult);
}

function prepareTransport(
  {
    host,
    port = DEFAULT_RDP_PORT,
    timeoutMs,
    ca,
    certificateFingerprint256,
    serverName = host,
    signal,
  },
  inspection,
) {
  signal?.throwIfAborted();
  validateEndpoint({ host, port, timeoutMs, serverName });
  const pin =
    certificateFingerprint256 === undefined
      ? undefined
      : normalizeFingerprint(certificateFingerprint256);
  if (pin && ca !== undefined) throw new TypeError("Choose CA verification or certificate pinning");

  return {
    endpoint: { host, port },
    tls: {
      servername: isIP(serverName) ? undefined : serverName,
      ca,
      rejectUnauthorized: !inspection && !pin,
      checkServerIdentity: (...identityArguments) =>
        checkServerIdentity(serverName, identityArguments[1]),
    },
    verify(socket) {
      if (pin && !inspection) verifyPinnedCertificate(socket, pin, serverName);
    },
  };
}

function createBudget({ timeoutMs, signal: parent }, started) {
  const deadline = new AbortController();
  const signal = parent ? AbortSignal.any([parent, deadline.signal]) : deadline.signal;
  const expire = () =>
    deadline.abort(new DOMException("RDP transport negotiation timed out", "TimeoutError"));
  const timer = setTimeout(expire, Math.ceil(timeoutMs - (performance.now() - started)));
  return {
    signal,
    interruption() {
      if (!signal.aborted && performance.now() - started >= timeoutMs) expire();
      return interruptionStatus(signal);
    },
    dispose: () => clearTimeout(timer),
  };
}

async function releaseAttempt(state, attempt, budget, error) {
  try {
    await attempt.release();
  } catch (releaseError) {
    return {
      state: advanceNegotiation(state, { type: "release_failed" }),
      error: new AggregateError([error, releaseError], "RDP transport release failed"),
    };
  }
  const interruption = budget.interruption();
  return {
    state: advanceNegotiation(state, { type: "released", interruption }),
    error: interruption ? budget.signal.reason : error,
  };
}

async function runAttempt(state, context) {
  const { config, budget, inspection, attempts } = context;
  const begin = performance.now();
  const attempt = createTransportAttempt(config, state.profile, budget.signal);
  function record(outcome) {
    const entry = Object.freeze({
      profile: state.profile.name,
      phase: attempt.phase,
      elapsedMs: performance.now() - begin,
      outcome,
    });
    attempts.push(entry);
    return entry;
  }
  try {
    const socket = await attempt.run();
    if (budget.interruption()) throw budget.signal.reason;
    const next = advanceNegotiation(state, { type: "connected", inspection });
    record(Object.freeze({ status: next.status, negotiatedVersion: socket.getProtocol() }));
    return { state: next, socket, release: attempt.release };
  } catch (error) {
    const entry = record(failureOutcome(attempt.phase, error, budget.interruption()));
    const releasing = advanceNegotiation(state, { type: "rejected", attempt: entry });
    return releaseAttempt(releasing, attempt, budget, error);
  }
}

async function openTransport(options, inspection, onResult) {
  const started = performance.now();
  const attempts = [];
  function finish(status) {
    const result = Object.freeze({
      status,
      attempts: Object.freeze(attempts),
      elapsedMs: performance.now() - started,
    });
    onResult?.(result);
    return result;
  }
  let config;
  try {
    config = prepareTransport(options, inspection);
  } catch (error) {
    finish(options.signal?.aborted ? interruptionStatus(options.signal) : "failed");
    throw error;
  }
  const budget = createBudget(options, started);
  const context = { config, budget, inspection, attempts };
  let current = { state: startNegotiation() };
  try {
    while (current.state.status === "negotiating") {
      current = await runAttempt(current.state, context);
    }
  } finally {
    budget.dispose();
  }
  if ("error" in current) {
    const transportNegotiation = finish(current.state.status);
    if (options.signal?.aborted && current.error === options.signal.reason) throw current.error;
    if (Object.isExtensible(current.error))
      current.error.transportNegotiation = transportNegotiation;
    throw current.error;
  }
  try {
    finish(current.state.status);
    return current.socket;
  } catch (error) {
    await current.release();
    throw error;
  }
}
