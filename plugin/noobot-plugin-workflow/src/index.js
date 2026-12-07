/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { fileURLToPath } from "node:url";
import { loadPluginManifest } from "@noobot/plugin-protocol/manifest-node";

export const { name: PLUGIN_NAME, version: PLUGIN_VERSION } = await loadPluginManifest(
  fileURLToPath(new URL("../", import.meta.url)),
);
export { registerWorkflowAgentHooks, registerWorkflowServiceHooks } from "./core/orchestrator.js";
export { normalizeOptions, resolveWorkflowDenyToolNames } from "./core/options.js";
export { buildWorkflowOrchestrationPayload } from "./core/orchestration-payload.js";
export { parseWorkflowDslText } from "./protocol/text-protocol.js";

export { createWorkflowServiceRouteHandlers } from "./service/routes.js";
