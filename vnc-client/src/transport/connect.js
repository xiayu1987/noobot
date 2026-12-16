/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import net from "node:net";
import tls from "node:tls";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { reader } from "./reader.js";
import { createWriter } from "./writer.js";
export function connectTransport({ host, port, serverName, transportMode, tunnel }, close) {
  const local = transportMode === "local-tunnel";
  const ssh = transportMode === "ssh-tunnel";
  if (
    (ssh ? !tunnel : !["auto", "direct-tls", "local-tunnel", "vencrypt"].includes(transportMode)) ||
    (local && (!["127.0.0.1", "::1"].includes(host) || serverName))
  )
    throw new RangeError("Invalid VNC transport mode or tunnel endpoint");
  const options = {
    host,
    port,
    servername: serverName || (net.isIP(host) ? undefined : host),
    rejectUnauthorized: true,
  };
  function openSocket() {
    if (ssh) return tunnel;
    if (transportMode === "direct-tls") return tls.connect(options);
    return net.connect({ host, port });
  }
  let socket = openSocket();
  socket.on("error", close);
  let read = ssh || local || transportMode === "direct-tls" ? reader(socket) : readPlain;
  async function readPlain(n) {
    if (n === 0) return Buffer.alloc(0);
    if (n > 1024) throw new RangeError("Invalid negotiation length");
    while (true) {
      const data = socket.read(n);
      if (data?.length === n) return data;
      if (data) throw Error("Truncated VNC negotiation");
      if (socket.destroyed || socket.readableEnded) throw Error("VNC disconnected");
      await new Promise((resolve, reject) => {
        const end = () => {
            clear();
            reject(Error("VNC disconnected"));
          },
          next = () => {
            clear();
            resolve();
          },
          clear = () => {
            socket.off("readable", next);
            socket.off("end", end);
            socket.off("close", end);
          };
        socket.once("readable", next);
        socket.once("end", end);
        socket.once("close", end);
      });
    }
  }
  const writer = createWriter(() => socket, close);
  return {
    async selectSecureMode() {
      const plain = socket;
      const rfb = await new Promise((resolve, reject) => {
        let timer;
        function clear() {
          clearTimeout(timer);
          plain.off("connect", start);
          plain.off("readable", banner);
          plain.off("close", closed);
          plain.off("end", closed);
        }
        function closed() {
          clear();
          reject(Error("VNC disconnected during transport selection"));
        }
        function banner() {
          clear();
          resolve(true);
        }
        function start() {
          timer = setTimeout(() => {
            clear();
            resolve(false);
          }, TIME_THRESHOLDS.desktop.vncBannerWaitMs);
        }
        if (plain.destroyed) return closed();
        plain.once("close", closed);
        plain.once("end", closed);
        plain.once("readable", banner);
        if (plain.connecting) plain.once("connect", start);
        else start();
      });
      if (rfb) return "vencrypt";
      await this.upgrade();
      return "direct-tls";
    },
    read: (n) => read(n),
    send: writer.send,
    destroy() {
      writer.close();
      socket.destroy();
    },
    async upgrade() {
      if (read !== readPlain) throw Error("Unexpected TLS upgrade");
      socket = tls.connect({ ...options, socket });
      socket.on("error", close);
      read = reader(socket);
      await new Promise((resolve, reject) => {
        socket.once("secureConnect", resolve);
        socket.once("close", () => reject(Error("TLS closed")));
      });
    },
  };
}
