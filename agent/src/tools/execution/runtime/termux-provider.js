/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { bridgeStatus, launchTermuxNode, TERMUX_BASH } from "./termux-bridge.js";
import { runTransferCommand } from "./transfer-runner.js";

export function runTermuxCommand(options) {
  return runTransferCommand({
    ...options,
    provider: "termux",
    shell: TERMUX_BASH,
    launch: launchTermuxNode,
    checkAvailable: bridgeStatus,
  });
}
