/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { EXECUTION_PROVIDER } from "@noobot/execution-isolation-protocol";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { supportsHostSubprocesses } from "@noobot/platform-compatibility/platform";
import { termuxReady } from "@noobot/execution-isolation-protocol/android-bridge";
import { probeTermux } from "./termux-bridge.js";
import { readBridgeStatus } from "./android-bridge.js";
import { ubuntuAvailable } from "./ubuntu-provider.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { probeNativeScriptProcess } from "../native-script-process.js";

async function probeSearch() {
  let search = false;
  const executable = process.env.NOOBOT_ANDROID_RIPGREP_PATH;
  if (!executable) return false;
  try {
    const result = await promisify(execFile)(executable, ["--version"], {
      timeout: TIME_THRESHOLDS.androidExecution.probeMs,
    });
    search = /^ripgrep /m.test(result.stdout);
  } catch (error) {
    if (!["ENOENT", "EACCES", "ENOEXEC", "ETIMEDOUT"].includes(error.code) && !error.killed)
      throw error;
  }
  return search;
}
export async function getExecutionCapabilities() {
  const shell = supportsHostSubprocesses();
  if (shell)
    return {
      provider: EXECUTION_PROVIDER.LOCAL,
      shell,
      adbShell: false,
      search: true,
      nativeScript: true,
    };

  const [search, nativeScript] = await Promise.all([probeSearch(), probeNativeScriptProcess()]);
  return { ...(await androidCapabilities()), search, nativeScript };
}

async function termuxCapabilities(status) {
  try {
    return await probeTermux(status);
  } catch (error) {
    if (["execution_termux_probe_failed", "execution_termux_probe_timeout"].includes(error.message))
      return { shell: false };
    throw error;
  }
}

export async function androidCapabilities() {
  let status = await readBridgeStatus();
  let termux = { shell: false };
  if (termuxReady(status)) {
    termux = await termuxCapabilities(status);
    status = await readBridgeStatus();
  }
  return {
    provider: status.provider,
    ...(status.accessibilityReady ? { accessibilitySession: status.accessibilitySession } : {}),
    adbShell: status.adbReady,
    ...(status.adbReady ? { adbSession: status.adbSession } : {}),
    shell: termuxReady(status) ? termux.shell : ubuntuAvailable(status),
  };
}
