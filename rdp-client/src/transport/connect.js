/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { addAbortListener, once } from "node:events";
import { timingSafeEqual, X509Certificate } from "node:crypto";
import { isIP, Socket } from "node:net";
import { checkServerIdentity, connect as tlsConnect } from "node:tls";
import { decodeTpkt } from "./tpkt.js";
import { confirmConnection, createConnectionRequest } from "./x224.js";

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
  const socket = await openTransport(options, true);
  try {
    const certificate = new X509Certificate(socket.getPeerCertificate().raw);
    return Object.freeze({
      trusted: false,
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

export function connectRdpTransport(options) {
  return openTransport(options, false);
}

async function negotiateConnection(raw) {
  const packets = decodeTpkt(raw.iterator({ destroyOnReturn: false }));
  try {
    const response = packets.next();
    raw.write(createConnectionRequest());
    const { value, done } = await response;
    if (done) throw new Error("RDP server closed before negotiation confirmation");
    confirmConnection(value);
  } finally {
    await packets.return();
  }
}

async function openTransport(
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

  const raw = new Socket();
  let secure;
  let transferred = false;
  const stop = (error) => (secure ?? raw).destroy(error);
  const subscription =
    signal && addAbortListener(signal, () => stop(new Error("RDP negotiation cancelled")));
  const timeout = setTimeout(
    () => stop(new DOMException("RDP transport negotiation timed out", "TimeoutError")),
    timeoutMs,
  );
  let phase = "tcp";
  try {
    const connected = once(raw, "connect");
    raw.connect({ host, port });
    await connected;
    signal?.throwIfAborted();

    phase = "x224";
    await negotiateConnection(raw);

    signal?.throwIfAborted();
    phase = "tls";
    secure = tlsConnect({
      socket: raw,
      servername: isIP(serverName) ? undefined : serverName,
      ca,
      rejectUnauthorized: !inspection && !pin,
      minVersion: "TLSv1.2",
      checkServerIdentity: (...identityArguments) =>
        checkServerIdentity(serverName, identityArguments[1]),
    });
    await once(secure, "secureConnect");
    signal?.throwIfAborted();
    phase = "certificate";
    if (pin && !inspection) verifyPinnedCertificate(secure, pin, serverName);
    transferred = true;
    return secure;
  } catch (error) {
    signal?.throwIfAborted();
    error.transportPhase = phase;
    throw error;
  } finally {
    subscription?.[Symbol.dispose]();
    clearTimeout(timeout);
    if (!transferred) (secure ?? raw).destroy();
  }
}
