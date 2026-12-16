/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { connectTransport } from "./transport/connect.js";
import { negotiate } from "./protocol/handshake.js";
import { Zrle } from "./encodings/zrle.js";
import { Tight } from "./encodings/tight.js";
import { update } from "./protocol/messages.js";
import { request } from "./protocol/requests.js";
import { isFunction } from "@noobot/shared/value";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { Framebuffer } from "@noobot/desktop-core";
import * as input from "./input.js";

function captureFrame(frame, base, { afterRevision, region, signal }) {
  if (afterRevision !== undefined || !frame.complete) {
    const revision = afterRevision === undefined ? 0 : Math.max(0, afterRevision - base);
    return frame.captureAfter(revision, { region, signal });
  }
  if (region) return frame.captureRegion(region, { signal });
  return frame.capture({ signal });
}
async function captureDesktop(current, lifetime, options = {}) {
  const { afterRevision, signal } = options;
  const initial = current();
  if (
    afterRevision !== undefined &&
    (!Number.isSafeInteger(afterRevision) ||
      afterRevision < 0 ||
      afterRevision > initial.base + initial.frame.revision)
  )
    throw RangeError("Invalid revision");
  while (true) {
    lifetime.throwIfAborted();
    signal?.throwIfAborted();
    const { frame, base } = current();
    const image = await captureFrame(frame, base, options).catch((error) => {
      if (frame === current().frame) throw error;
      return null;
    });
    if (frame === current().frame) return { ...image, revision: base + image.revision };
  }
}
function validateVncEndpoint(host, password) {
  if (typeof host !== "string" || !host.trim()) throw new RangeError("VNC host is required");
  if (typeof password !== "string" || !password.length)
    throw new RangeError("VNC password is required; re-enter it in connector settings");
  if (/[^ -~]/.test(password))
    throw new RangeError("VNC password must contain only printable ASCII characters");
  if (password.length > 8)
    throw new RangeError("VNC password exceeds the 8-character limit for VNC Authentication");
}

export async function connectDesktop({
  host,
  port = 5900,
  password,
  serverName,
  transportMode = "auto",
  openTunnel,
  viewOnly = false,
  shared = true,
  timeoutMs = TIME_THRESHOLDS.desktop.vncFirstFrameTimeoutMs,
  idleMs = TIME_THRESHOLDS.desktop.vncIdleTimeoutMs,
  signal,
}) {
  validateVncEndpoint(host, password);
  signal?.throwIfAborted();
  for (const ms of [idleMs, timeoutMs])
    if (!Number.isInteger(ms) || ms < 1 || ms > 2147483647)
      throw RangeError("Invalid session timeout");
  let tunnel;
  if (transportMode === "ssh-tunnel") {
    if (serverName || !isFunction(openTunnel))
      throw RangeError("ssh-tunnel requires an SSH provider and no TLS serverName");
    tunnel = await openTunnel();
    if (signal?.aborted) {
      tunnel.destroy();
      signal.throwIfAborted();
    }
  }
  const transport = connectTransport({ host, port, serverName, transportMode, tunnel }, close),
    { read, send } = transport;
  const life = new AbortController(),
    ready = Promise.withResolvers();
  const codecs = { zrle: new Zrle(), tight: new Tight() };
  let frame,
    base = 0,
    idle,
    deadline;
  function abort() {
    close(signal.reason);
  }
  function close(error = new Error("VNC disconnected")) {
    if (life.signal.aborted) return;
    clearTimeout(deadline);
    clearTimeout(idle);
    signal?.removeEventListener("abort", abort);
    life.abort(error);
    transport.destroy();
    for (const codec of Object.values(codecs)) codec.close();
    frame?.close();
    ready.reject(error);
  }
  signal?.addEventListener("abort", abort, { once: true });
  function recordActivity() {
    life.signal.throwIfAborted();
    clearTimeout(idle);
    idle = setTimeout(() => close(new Error("VNC idle timeout")), idleMs);
    idle.unref();
  }
  function arm() {
    clearTimeout(deadline);
    deadline = setTimeout(() => close(new Error("VNC first frame timeout")), timeoutMs);
  }
  function control(data) {
    if (viewOnly || !frame.complete) throw new Error("Desktop input unavailable");
    recordActivity();
    return send(data);
  }
  const session = {
    viewOnly,
    signal: life.signal,
    recordActivity,
    disconnect: () => close(),
    capabilities: Object.freeze({
      capture: true,
      keyboard: !viewOnly,
      text: !viewOnly,
      pointer: !viewOnly,
      move: !viewOnly,
      scroll: !viewOnly,
      drag: !viewOnly,
      unicodeText: !viewOnly,
      clipboard: false,
      resize: false,
    }),
    get width() {
      return frame.width;
    },
    get height() {
      return frame.height;
    },
    get revision() {
      return base + frame.revision;
    },
    get state() {
      if (life.signal.aborted) return "closed";
      return frame.complete ? "ready" : "resizing";
    },
    capture(options) {
      recordActivity();
      return captureDesktop(() => ({ frame, base }), life.signal, options);
    },
    async key(value) {
      await control(input.key(value));
    },
    async type(value) {
      await control(input.type(value));
    },
    ...Object.fromEntries(
      ["move", "scroll", "drag"].map((name) => [
        name,
        async (value) => control(input.gesture(name, value, frame)),
      ]),
    ),
    async click(value) {
      await control(input.click(value, frame));
    },
  };
  function resize(dimensions) {
    base += frame.revision;
    frame.close();
    frame = new Framebuffer(...dimensions);
    if (!deadline) arm();
  }
  function frameReady() {
    clearTimeout(deadline);
    deadline = undefined;
    if (!idle) recordActivity();
    ready.resolve(session);
  }
  async function run() {
    arm();
    frame = new Framebuffer(...(await negotiate(transport, password, shared, transportMode)));
    await send(request(frame));
    while (!life.signal.aborted) {
      const result = await update(read, frame, codecs);
      if (!result) continue;
      if (result.resize) resize(result.resize);
      if (frame.complete && deadline) frameReady();
      await send(request(frame));
    }
  }
  run().catch(close);
  return ready.promise;
}
