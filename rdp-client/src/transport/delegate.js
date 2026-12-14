/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { addAbortListener, once } from "node:events";
import { TLSSocket } from "node:tls";
import { readDerHeader } from "../protocol/der.js";
import { CredsspClient } from "../security/credssp-client.js";
import { extractCertificatePublicKey } from "../security/credssp-binding.js";
import { isTrustedRdpTransport } from "./connect.js";
import { isFunction } from "@noobot/shared/value";

const claimedTransports = new WeakSet();

async function readPacket(socket, signal) {
  async function read(length) {
    const result = Buffer.allocUnsafe(length);
    let offset = 0;
    while (offset < length) {
      signal.throwIfAborted();
      const available = Math.min(length - offset, socket.readableLength);
      if (available) {
        const bytes = socket.read(available);
        bytes.copy(result, offset);
        offset += bytes.length;
        continue;
      }
      if (socket.readableEnded || socket.destroyed) throw new Error("CredSSP transport closed");
      await once(socket, "readable", { signal });
    }
    return result;
  }
  const header = Buffer.alloc(5);
  for (let count = 1; count <= header.length; count++) {
    (await read(1)).copy(header, count - 1);
    if (header[0] !== 48) throw new RangeError("Expected CredSSP sequence");
    const info = readDerHeader(header.subarray(0, count));
    if (info) {
      const prefix = header.subarray(0, count);
      return info.length ? Buffer.concat([prefix, await read(info.length)]) : Buffer.from(prefix);
    }
  }
  throw new RangeError("Invalid CredSSP header");
}

function writePacket(socket, packet, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    socket.write(packet, (error) => {
      if (signal.aborted) reject(signal.reason);
      else if (error) reject(error);
      else resolve();
    });
  });
}

function claimTransport(socket, { createContext, getCredentials, timeoutMs }) {
  if (
    !(socket instanceof TLSSocket) ||
    !isTrustedRdpTransport(socket) ||
    socket.destroyed ||
    socket.isServer ||
    !socket.readable ||
    !socket.writable ||
    socket.readableEnded ||
    socket.writableEnded
  ) {
    throw new TypeError("Authorized client TLS transport required");
  }
  if (!isFunction(createContext) || !isFunction(getCredentials)) {
    throw new TypeError("Security context factory and credential source required");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 0x7fffffff) {
    throw new RangeError("Invalid CredSSP transport timeout");
  }
  if (claimedTransports.has(socket)) {
    throw Object.assign(new Error("CredSSP transport already claimed"), {
      code: "ERR_CREDSSP_REUSE",
    });
  }
  const key = extractCertificatePublicKey(socket.getPeerCertificate().raw);
  claimedTransports.add(socket);
  return key;
}

async function runExchange(socket, exchange, signal) {
  let packet = await exchange.start();
  for (;;) {
    await writePacket(socket, packet, signal);
    if (exchange.state === "credentials-ready") return;
    packet = await exchange.receive(await readPacket(socket, signal));
  }
}

async function disposeExchange(exchange, context) {
  if (exchange) await exchange.close();
  else await context?.dispose();
}

export async function delegateRdpCredentials(socket, options) {
  const { createContext, getCredentials, timeoutMs, signal } = options;
  signal?.throwIfAborted();
  const key = claimTransport(socket, { createContext, getCredentials, timeoutMs });
  const lifetime = new AbortController();
  let exchange;
  let context;
  let completed = false;
  function stop(reason) {
    if (!lifetime.signal.aborted) lifetime.abort(reason);
    socket.destroy();
  }
  const onError = (error) => stop(error);
  const onEnd = () => stop(new Error("CredSSP transport closed"));
  function releaseTransport() {
    if (!completed) socket.destroy();
    socket.off("error", onError);
    socket.off("end", onEnd);
    socket.off("close", onEnd);
  }
  socket.on("error", onError);
  socket.on("end", onEnd);
  socket.on("close", onEnd);
  const parent = signal && addAbortListener(signal, () => stop(signal.reason));
  const timeout = setTimeout(
    () => stop(new DOMException("CredSSP authentication timed out", "TimeoutError")),
    timeoutMs,
  );
  const cancellation = addAbortListener(lifetime.signal, () => {
    if (exchange) void exchange.close(lifetime.signal.reason).catch(onError);
  });
  try {
    context = await createContext({ signal: lifetime.signal });
    lifetime.signal.throwIfAborted();
    exchange = new CredsspClient({ context, serverPublicKey: key, getCredentials });
    context = undefined;
    await runExchange(socket, exchange, lifetime.signal);
    lifetime.signal.throwIfAborted();
    await exchange.close();
    lifetime.signal.throwIfAborted();
    completed = true;
  } catch (error) {
    stop(lifetime.signal.aborted ? lifetime.signal.reason : error);
    throw lifetime.signal.reason;
  } finally {
    clearTimeout(timeout);
    parent?.[Symbol.dispose]();
    cancellation[Symbol.dispose]();
    key.fill(0);
    try {
      await disposeExchange(exchange, context);
    } finally {
      releaseTransport();
    }
  }
}
