/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { filePath as path } from "@noobot/path-resolver";
import { text } from "@noobot/shared/value";
import { spawn } from "node:child_process";

export function resolveNativeScriptProcess({
  env,
  runtimeEnv = process.env,
  executablePath = process.execPath,
}) {
  const androidNodePath = text(runtimeEnv.NOOBOT_ANDROID_NODE_PATH);
  if (!androidNodePath) return { executable: executablePath, env };
  return {
    executable: androidNodePath,
    env: { ...env, LD_LIBRARY_PATH: path.dirname(androidNodePath) },
  };
}

export async function probeNativeScriptProcess({ runtimeEnv = process.env } = {}) {
  if (!runtimeEnv.NOOBOT_ANDROID_NODE_PATH) return false;
  const { executable, env } = resolveNativeScriptProcess({ env: {}, runtimeEnv });
  return new Promise((resolve) => {
    const child = spawn(executable, ["-e", "process.send({ready:true});process.disconnect()"], {
      env,
      timeout: TIME_THRESHOLDS.androidExecution.probeMs,
      killSignal: process.platform === "win32" ? "SIGTERM" : "SIGKILL",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    let received = false;
    child.on("message", (message) => {
      received = message?.ready === true;
    });
    child.once("error", () => {
      resolve(false);
    });
    child.once("close", (code) => {
      resolve(code === 0 && received);
    });
  });
}
