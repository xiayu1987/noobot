/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { EXECUTION_PROVIDER } from "@noobot/execution-isolation-protocol";
import { TERMUX_BASH } from "@noobot/execution-isolation-protocol/android-bridge";
import { bridgeStatus, launchTermuxNode } from "./termux-bridge.js";
import { runTransferCommand } from "./transfer-runner.js";

export const termuxAdapter = Object.freeze({
  provider: EXECUTION_PROVIDER.TERMUX,
  description: "tools.script.termuxDescription",
  run: runTermuxCommand,
});

function runTermuxCommand(options) {
  return runTransferCommand({
    ...options,
    provider: termuxAdapter.provider,
    shell: TERMUX_BASH,
    launch: launchTermuxNode,
    checkAvailable: bridgeStatus,
  });
}
