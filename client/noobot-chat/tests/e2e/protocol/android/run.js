/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { parseArgs } from "node:util";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import path from "@noobot/path-resolver";

const { values } = parseArgs({
  options: {
    serial: { type: "string" },
    list: { type: "boolean" },
    grep: { type: "string" },
    pair: { type: "boolean" },
  },
});
if (values.serial) process.env.ANDROID_SERIAL = values.serial;
const nativeMetadata = path.resolve(
  import.meta.dirname,
  "../../../../../android/build/native-apk/output-metadata.json",
);
if (process.env.NOOBOT_ANDROID_APK_METADATA) {
  process.env.NOOBOT_ANDROID_APK_METADATA = path.resolve(process.env.NOOBOT_ANDROID_APK_METADATA);
} else if (existsSync(nativeMetadata)) {
  process.env.NOOBOT_ANDROID_APK_METADATA = nativeMetadata;
}
if (values.pair) {
  if (values.grep && values.grep !== "AND-010") throw Error("--pair requires AND-010");
  values.grep = "AND-010";
}
process.env.NOOBOT_ANDROID_REUSE_PROCESS = values.grep === "AND-010" ? "1" : "0";
const args = [
  fileURLToPath(import.meta.resolve("@playwright/test/cli")),
  "test",
  "-c",
  "playwright.config.js",
];
if (values.list) args.push("--list");
if (values.grep) args.push("--grep", values.grep);
let restoreDevice;
try {
  if (!values.list) {
    const { appId, invoke, verifyInstalledArtifact } =
      await import("../../../../../android/device-tools.mjs");
    if (appId !== "dev.noobot.mobile.nativecheck")
      throw Error("Expected isolated Android test application");
    await verifyInstalledArtifact();
    const screenTimeout = invoke("shell", "settings", "get", "system", "screen_off_timeout");
    if (!/^\d+$/.test(screenTimeout)) throw Error("Invalid Android screen timeout");
    restoreDevice = () => {
      invoke("shell", "settings", "put", "system", "screen_off_timeout", screenTimeout);
      if (invoke("shell", "settings", "get", "system", "screen_off_timeout") !== screenTimeout)
        throw Error("Android screen timeout restoration failed");
    };
    invoke("shell", "settings", "put", "system", "screen_off_timeout", "1800000");
    if (invoke("shell", "settings", "get", "system", "screen_off_timeout") !== "1800000")
      throw Error("Android screen timeout setup failed");
    invoke("shell", "input", "keyevent", "KEYCODE_WAKEUP");
    invoke("shell", "wm", "dismiss-keyguard");
    invoke("shell", "pm", "grant", appId, "android.permission.POST_NOTIFICATIONS");
  }
  const result = spawnSync(process.execPath, args, { cwd: import.meta.dirname, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(result.signal);
  process.exitCode = result.status;
} finally {
  restoreDevice?.();
}
