/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";

export let androidDownloads;

export function connectAndroidDownloads() {
  if (location.hostname !== "127.0.0.1") return;
  window.addEventListener("message", function receive(event) {
    if (
      event.origin !== "" ||
      event.data !== "noobot.download" ||
      event.source !== null ||
      event.ports.length !== 1
    )
      return;
    window.removeEventListener("message", receive);
    const [port] = event.ports;
    let sequence = 0;
    const send = (message) => sendFrame(port, ++sequence, message);
    let queue = Promise.resolve();
    androidDownloads = (blob, name) => {
      const run = () => transfer(send, blob, name);
      queue = queue.then(run, run);
      return queue;
    };
  });
}

async function sendFrame(port, sequence, message) {
  const prefix = `${sequence}:`;
  let timeout;
  try {
    await new Promise((resolve, reject) => {
      timeout = setTimeout(
        () => reject(new Error("Android download timed out")),
        TIME_THRESHOLDS.client.androidDownloadFrameTimeoutMs,
      );
      port.onmessage = ({ data }) => {
        if (!data.startsWith(prefix)) return;
        if (data === `${prefix}ok`) resolve();
        else reject(new Error("Android download failed"));
      };
      port.postMessage(prefix + message);
    });
  } finally {
    clearTimeout(timeout);
    port.onmessage = null;
  }
}

async function transfer(send, blob, name) {
  await send(JSON.stringify({ name, size: blob.size, type: blob.type }));
  const chunkSize = 192 * 1024;
  for (let start = 0; start < blob.size; start += chunkSize) {
    const chunk = blob.slice(start, start + chunkSize);
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(chunk);
    });
    await send(data);
  }
  return { canceled: false };
}
