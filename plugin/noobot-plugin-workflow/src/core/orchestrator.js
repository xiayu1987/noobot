/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { WORKFLOW_HOOKS, WORKFLOW_PLUGIN_DEFAULTS } from "./constants.js";
import { normalizeOptions, resolveWorkflowAgentHostCapabilities } from "./options.js";
import { HOOK_POINT } from "@noobot/hook-protocol";
import { handleBeforeAgentDispatch } from "./orchestrator/hook-handler.js";
import { registerWorkflowSessionCleanupHook } from "./orchestrator/session-cleanup.js";
import { createInMemoryWorkflowNodeStateRepository } from "./orchestrator/node-state-repository.js";

export function registerWorkflowAgentHooks({
  hookManager,
  policy,
  config,
  runtimeParams,
  workflowNodeStateRepository = createInMemoryWorkflowNodeStateRepository(),
}) {
  const options = normalizeOptions(config);
  if (!options.enabled || options.mode !== WORKFLOW_PLUGIN_DEFAULTS.MODE_ON) return [];
  if (options.denyToolNames.length) policy.patch({ denyToolNames: options.denyToolNames });
  const disposers = [];
  const hookPoint = HOOK_POINT.BOT.BEFORE_AGENT_DISPATCH;
  const runtimeOptions = {
    ...options,
    ...resolveWorkflowAgentHostCapabilities(config),
    nodeAgentTimeoutMs: runtimeParams.nodeAgentTimeoutMs,
    planningToolDescriptionChars: runtimeParams.planningToolDescriptionChars,
    semanticPreviewChars: runtimeParams.semanticPreviewChars,
    workflowNodeStateRepository,
  };

  disposers.push(
    hookManager.on(
      hookPoint,
      async (ctx, invocation) =>
        handleBeforeAgentDispatch({
          hookManager,
          options: runtimeOptions,
          ctx,
          signal: invocation.signal,
        }),
      {
        id: WORKFLOW_HOOKS.BEFORE_AGENT_DISPATCH_LISTENER_ID,
        priority: runtimeOptions.priority,
        timeoutMs: runtimeParams.timeoutMs,
      },
    ),
  );

  return disposers;
}

export function registerWorkflowServiceHooks({ hookManager, config, runtimeParams }) {
  return [
    registerWorkflowSessionCleanupHook({
      hookManager,
      options: { priority: normalizeOptions(config).priority, timeoutMs: runtimeParams.timeoutMs },
    }),
  ];
}
