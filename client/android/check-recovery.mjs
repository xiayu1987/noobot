/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { ANDROID_VERIFICATION_TIME as timing } from "@noobot/shared/time-thresholds";
import { appId as pkg, invoke as adb } from "./device-tools.mjs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const pid = adb("shell", "pidof", pkg);
assert.match(pid, /^\d+$/);
const port = adb("forward", "tcp:0", `localabstract:webview_devtools_remote_${pid}`);
let socket;
try {
  const pages = await (
    await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(timing.bridgeMs) })
  ).json();
  const page = pages.find((p) => /^http:\/\/127\.0\.0\.1:\d+\/(?:[?#]|$)/.test(p.url));
  assert.ok(page, "Open the local chat page");
  const endpoint = new URL(page.webSocketDebuggerUrl);
  socket = new WebSocket(`ws://127.0.0.1:${port}${endpoint.pathname}`);
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("WebView timed out")), timing.bridgeMs);
    timer.unref();
    socket.onerror = () => reject(new Error("WebView connection failed"));
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: {
            expression: `!!document.querySelector('.sidebar-settings-btn.connected') &&
        document.body.innerText.includes('NB_CHECK_901e') && document.body.innerText.includes('nb901e.txt')`,
            returnByValue: true,
          },
        }),
      );
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id === 1) resolve(message.result?.result?.value);
    };
  });
  assert.equal(result, true, "Test message or attachment missing");
  const digest = createHash("sha256").update("probe-901e").digest("hex");
  const match = adb(
    "shell",
    `run-as ${pkg} sh -c 'find files/workspace/admin/runtime/attach -type f -size 10c -print0 | xargs -0 -r sha256sum | grep -c ^${digest}'`,
  );
  assert.ok(Number(match) > 0, "Attachment bytes not found");
  console.log("PASS: connected, test message and attachment visible, attachment digest matched");
} finally {
  socket?.close();
  adb("forward", "--remove", `tcp:${port}`);
}
