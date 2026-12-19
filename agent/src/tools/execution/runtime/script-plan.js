/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { resolveWorkspaceAccess, WORKSPACE_ACCESS } from "@noobot/execution-isolation-protocol";
import { EXECUTE_SCRIPT_TOOL_NAME } from "../script-tool/constants.js";
import { runTermuxCommand } from "./termux-provider.js";
import { runUbuntuCommand } from "./ubuntu-provider.js";

const transferProviders = new Map([
  ["ubuntu", { run: runUbuntuCommand, description: "tools.script.ubuntuDescription" }],
  ["termux", { run: runTermuxCommand, description: "tools.script.termuxDescription" }],
]);

export function resolveScriptPlan(policy, capabilities) {
  const workspaceAccess = resolveWorkspaceAccess({
    toolName: EXECUTE_SCRIPT_TOOL_NAME,
    policy,
    capabilities,
  });
  const provider =
    workspaceAccess === WORKSPACE_ACCESS.MOUNTED
      ? policy.isolation.sandbox.provider
      : capabilities.provider;
  if (workspaceAccess !== WORKSPACE_ACCESS.TRANSFER)
    return Object.freeze({ provider, workspaceAccess });
  const adapter = transferProviders.get(provider);
  if (!adapter) throw new Error("execution_transfer_provider_required");
  return Object.freeze({ provider, workspaceAccess, ...adapter });
}
