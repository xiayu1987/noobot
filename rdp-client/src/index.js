/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { addAbortListener } from "node:events";
import { Framebuffer } from "./framebuffer.js";

export { Framebuffer };
export { connectDesktop } from "./client.js";
export { DEFAULT_RDP_PORT, inspectRdpCertificate } from "./transport/connect.js";

export function createDesktopReader(frame) {
  if (!(frame instanceof Framebuffer)) throw new TypeError("Framebuffer required");
  return desktopReader(frame, (method) => method);
}

function desktopReader(frame, observe) {
  return Object.freeze({
    get width() {
      return frame.width;
    },
    get height() {
      return frame.height;
    },
    get revision() {
      return frame.revision;
    },
    waitForChange: observe(frame.waitForChange.bind(frame)),
    capture: observe(frame.capture.bind(frame)),
    captureRegion: observe(frame.captureRegion.bind(frame)),
    captureAfter: observe(frame.captureAfter.bind(frame)),
  });
}

export function createGraphicsSession({ width, height, idleMs = 0, signal }) {
  if (!Number.isInteger(idleMs) || idleMs < 0 || idleMs > 0x7fffffff) {
    throw new RangeError("Invalid graphics idle timeout");
  }
  signal?.throwIfAborted();
  const frame = new Framebuffer(width, height);
  const lifetime = new AbortController();
  let timer;
  let subscription;

  function close(reason) {
    if (lifetime.signal.aborted) return;
    clearTimeout(timer);
    subscription?.[Symbol.dispose]();
    frame.close();
    lifetime.abort(reason);
  }

  function touch() {
    if (!idleMs || lifetime.signal.aborted) return;
    if (timer) timer.refresh();
    else
      timer = setTimeout(
        () => close(new DOMException("Graphics session idle", "TimeoutError")),
        idleMs,
      ).unref();
  }

  function observe(method) {
    return (...args) => {
      touch();
      return method(...args);
    };
  }

  if (signal) subscription = addAbortListener(signal, () => close(signal.reason));
  touch();
  return Object.freeze({
    signal: lifetime.signal,
    close,
    [Symbol.dispose]: close,
    applyBitmapUpdate(packet) {
      try {
        return frame.applyBitmapUpdate(packet);
      } catch (error) {
        close(error);
        throw error;
      }
    },
    desktop: desktopReader(frame, observe),
  });
}
