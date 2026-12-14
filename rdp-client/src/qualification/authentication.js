/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { addAbortListener } from "node:events";
import { connectRdpTransport } from "../transport/connect.js";
import { delegateRdpCredentials } from "../transport/delegate.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { isFunction } from "@noobot/shared/value";

const FAILURE_CODES = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ERR_CREDSSP_AUTHENTICATION",
  "ERR_CREDSSP_BINDING",
  "ERR_RDP_CERTIFICATE_PIN",
  "ERR_RDP_CERTIFICATE_VALIDITY",
  "ERR_RDP_SECURITY_CONTEXT",
  "ERR_RDP_SECURITY_UNAVAILABLE",
]);

function elapsed(started) {
  return Math.round((performance.now() - started) * 100) / 100;
}

function failureCode(cause) {
  if (FAILURE_CODES.has(cause?.code)) return cause.code;
  if (cause?.name === "TimeoutError") return "ERR_RDP_PROBE_TIMEOUT";
  if (cause?.name === "AbortError") return "ERR_RDP_PROBE_CANCELLED";
  return "ERR_RDP_PROBE_FAILED";
}

export class AuthenticationProbeError extends Error {
  constructor(stage, cause, started) {
    super("RDP authentication qualification failed", { cause });
    this.name = "AuthenticationProbeError";
    this.report = Object.freeze({
      ok: false,
      stage,
      code: failureCode(cause),
      authenticationAccepted: null,
      desktopReady: false,
      elapsedMs: elapsed(started),
    });
  }
}

function resolveContextFactory({ authentication, createContext, getCredentials, serverName }) {
  if (authentication === undefined) {
    if (createContext === undefined && getCredentials === undefined) return undefined;
    if (!isFunction(createContext) || !isFunction(getCredentials)) {
      throw new TypeError("Both security context and credential callbacks are required");
    }
    return createContext;
  }
  if (authentication !== "ntlm" || createContext !== undefined || !isFunction(getCredentials)) {
    throw new TypeError("Built-in NTLM requires a credential source and no custom provider");
  }
  return async ({ signal }) => {
    const { createNtlmContext } = await import("../security/ntlm-context.js");
    return createNtlmContext({ serverName, getCredentials, signal });
  };
}

export async function probeAuthentication({
  host,
  port,
  serverName = host,
  ca,
  certificateFingerprint256,
  authentication,
  timeoutMs = TIME_THRESHOLDS.desktop.rdpQualificationTimeoutMs,
  createContext,
  getCredentials,
  signal,
}) {
  const started = performance.now();
  const lifetime = new AbortController();
  let stage = "configuration";
  let socket;
  let closed;
  let timeout;
  let parent;
  let termination;
  const onError = (error) => lifetime.abort(error);
  try {
    signal?.throwIfAborted();
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 0x7fffffff) {
      throw new RangeError("Invalid qualification timeout");
    }
    const factory = resolveContextFactory({
      authentication,
      createContext,
      getCredentials,
      serverName,
    });
    parent = signal && addAbortListener(signal, () => lifetime.abort(signal.reason));
    termination = addAbortListener(lifetime.signal, () => socket?.destroy());

    timeout = setTimeout(
      () => lifetime.abort(new DOMException("RDP qualification timed out", "TimeoutError")),
      timeoutMs,
    );
    stage = "transport";
    socket = await connectRdpTransport({
      host,
      port,
      serverName,
      ca,
      certificateFingerprint256,
      timeoutMs,
      signal: lifetime.signal,
    });
    socket.on("error", onError);
    closed = new Promise((resolve) => socket.once("close", resolve));
    const tls = Object.freeze({
      version: socket.getProtocol(),
      cipher: socket.getCipher().standardName,
      certificateFingerprint256: socket.getPeerCertificate().fingerprint256,
    });
    if (factory) {
      stage = "delegation";
      await delegateRdpCredentials(socket, {
        createContext: factory,
        getCredentials,
        timeoutMs,
        signal: lifetime.signal,
      });
    }
    lifetime.signal.throwIfAborted();
    return Object.freeze({
      ok: true,
      stage: factory ? "delegation-written" : "transport-verified",
      tls,
      authenticationAccepted: null,
      desktopReady: false,
      elapsedMs: elapsed(started),
    });
  } catch (error) {
    throw new AuthenticationProbeError(stage, error, started);
  } finally {
    clearTimeout(timeout);
    parent?.[Symbol.dispose]();
    termination?.[Symbol.dispose]();
    if (socket) {
      socket.destroy();
      await closed;
      socket.off("error", onError);
    }
  }
}
