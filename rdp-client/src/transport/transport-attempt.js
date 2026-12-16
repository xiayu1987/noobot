/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { addAbortListener, once } from "node:events";
import { Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { decodeTpkt } from "./tpkt.js";
import { confirmConnection, createConnectionRequest } from "./x224.js";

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

function observeClose(socket) {
  return new Promise((resolve) => socket.once("close", resolve));
}

export function createTransportAttempt({ endpoint, tls, verify }, profile, signal) {
  const raw = new Socket();
  const closed = observeClose(raw);
  let socket = raw;
  let secureClosed;
  let phase = "tcp";
  async function run() {
    signal.throwIfAborted();
    const subscription = addAbortListener(signal, () => {
      socket.destroy(new Error("RDP negotiation interrupted", { cause: signal.reason }));
    });
    try {
      const connected = once(raw, "connect");
      raw.connect(endpoint);
      await connected;
      signal.throwIfAborted();
      phase = "x224";
      await negotiateConnection(raw);
      signal.throwIfAborted();
      phase = "tls";
      socket = tlsConnect({
        ...tls,
        socket: raw,
        minVersion: profile.minVersion,
        maxVersion: profile.maxVersion,
      });
      secureClosed = observeClose(socket);
      await once(socket, "secureConnect");
      signal.throwIfAborted();
      phase = "certificate";
      verify(socket);
      return socket;
    } finally {
      subscription[Symbol.dispose]();
    }
  }
  return {
    get phase() {
      return phase;
    },
    run,
    async release() {
      const errors = [];
      const collect = (error) => errors.push(error);
      socket.on("error", collect);
      socket.destroy();
      await Promise.all([closed, secureClosed]);
      socket.off("error", collect);
      if (errors.length) throw new AggregateError(errors, "RDP socket disposal failed");
    },
  };
}
