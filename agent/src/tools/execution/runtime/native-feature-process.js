/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { execFile } from "node:child_process";
import {
  createProcessTreeTerminator,
  usesDetachedProcessGroup,
} from "@noobot/platform-compatibility/process";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";

export function runNativeFeatureProcess(executable, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    let termination;
    const child = execFile(
      executable,
      args,
      {
        detached: usesDetachedProcessGroup(),
        windowsHide: true,
      },
      (error, stdout) => {
        clearTimeout(timer);
        void finish(error, stdout);
      },
    );
    const terminator = createProcessTreeTerminator(child, {
      graceMs: 0,
      settleMs: TIME_THRESHOLDS.tools.processSettleGraceMs,
      controlTimeoutMs: TIME_THRESHOLDS.tools.processControlTimeoutMs,
    });
    const timer = setTimeout(() => {
      termination = terminator.terminate();
      void termination.catch(reject);
    }, timeoutMs);
    async function finish(error, stdout) {
      try {
        await termination;
        if (termination) throw new Error("native_feature_probe_timeout");
        if (error) throw error;
        resolve(stdout);
      } catch (failure) {
        reject(failure);
      }
    }
  });
}
