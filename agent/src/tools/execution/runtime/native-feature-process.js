/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { spawn } from "node:child_process";
import {
  createProcessTreeTerminator,
  usesDetachedProcessGroup,
} from "@noobot/platform-compatibility/process";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";

export function runNativeFeatureProcess(executable, args, timeoutMs) {
  const settleMs = TIME_THRESHOLDS.tools.processSettleGraceMs;
  const controlTimeoutMs = TIME_THRESHOLDS.tools.processControlTimeoutMs;
  return new Promise((resolve, reject) => {
    let termination;
    let launchError;
    const stdout = [];
    const stderr = [];
    const child = spawn(executable, args, {
      detached: usesDetachedProcessGroup(),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.once("error", (error) => {
      launchError = error;
    });
    const terminator = createProcessTreeTerminator(child, {
      graceMs: 0,
      settleMs,
      controlTimeoutMs,
    });
    const timer = setTimeout(() => {
      termination = terminator.terminate();
      void termination.catch(reject);
    }, timeoutMs);
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      void finish(code, signal);
    });
    async function finish(code, signal) {
      try {
        await termination;
        if (termination) throw new Error("native_feature_probe_timeout");
        if (launchError) throw launchError;
        const output = Buffer.concat(stdout).toString();
        if (code !== 0) {
          const error = new Error(`Command failed with exit code ${code ?? signal}`);
          error.code = code;
          error.signal = signal;
          error.stdout = output;
          error.stderr = Buffer.concat(stderr).toString();
          throw error;
        }
        resolve(output);
      } catch (failure) {
        reject(failure);
      }
    }
  });
}
