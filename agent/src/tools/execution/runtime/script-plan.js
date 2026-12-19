/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { resolveScriptExecutionPlan, WORKSPACE_ACCESS } from "@noobot/execution-isolation-protocol";
import { termuxAdapter } from "./termux-provider.js";
import { ubuntuAdapter } from "./ubuntu-provider.js";

const transferProviders = new Map();
for (const adapter of [ubuntuAdapter, termuxAdapter]) {
  if (transferProviders.has(adapter.provider)) throw new Error("execution_provider_duplicate");
  transferProviders.set(adapter.provider, adapter);
}

export function bindScriptPlan(policy, capabilities) {
  const plan = resolveScriptExecutionPlan({ policy, capabilities });
  if (plan.workspaceAccess !== WORKSPACE_ACCESS.TRANSFER) return plan;
  const adapter = transferProviders.get(plan.provider);
  if (!adapter) throw new Error("execution_transfer_provider_required");
  return Object.freeze({ ...plan, run: adapter.run, description: adapter.description });
}
