/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isPlainObject, setConfigOwnProperty } from "../utils.js";

export const SNAKE_TO_CANONICAL_KEY_MAP = {
  workspace_root: "workspaceRoot",
  workspace_template_path: "workspaceTemplatePath",
  memory_max_items: "memoryMaxItems",
  max_tool_loop_turns: "maxToolLoopTurns",
  switch_web_mode: "switchWebMode",
  execution_isolation: "executionIsolation",
  trusted_directories: "trustedDirectories",
  path_policy: "pathPolicy",
  regular_user: "regularUser",
  accepted_views: "acceptedViews",
  host_requires_role: "hostRequiresRole",
  allowed_roots: "allowedRoots",
  denied_roots: "deniedRoots",
  follow_symbolic_links: "followSymbolicLinks",
  file_tools: "fileTools",
  script_tools: "scriptTools",
  native_script: "nativeScript",
  task_local: "taskLocal",
  container_name: "containerName",
  read_only: "readOnly",
  lock_wait_timeout_ms: "lockWaitTimeoutMs",
  image: "image",
  mounts: "mounts",
  wait_timeout_ms: "waitTimeoutMs",
  poll_interval_ms: "pollIntervalMs",
  max_sub_agent_depth: "maxSubAgentDepth",
  script_timeout_ms: "scriptTimeoutMs",
  run_timeout_ms: "runTimeoutMs",
  super_admin: "superAdmin",
  user_id: "userId",
  connect_code: "connectCode",
  default_provider: "defaultProvider",
  default_models: "defaultModels",
  max_file_count: "maxFileCount",
  max_file_size_bytes: "maxFileSizeBytes",
  max_total_size_bytes: "maxTotalSizeBytes",
  allowed_extensions: "allowedExtensions",
  mcp_servers: "mcpServers",
};

export function normalizeKnownConfigKeys(input, path = []) {
  return normalizeConfigKeys(input, Array.isArray(path) ? [...path] : []);
}

function normalizeConfigKeys(input, path) {
  if (Array.isArray(input)) {
    return input.map((item) => normalizeConfigKeys(item, path));
  }
  if (!isPlainObject(input)) return input;

  const inMcpServersSubtree = path[0] === "mcpServers";
  const isToolIdentityMap = path.length === 2 && path[0] === "tools" && path[1] === "bindings";

  const out = {};
  for (const rawKey of Object.keys(input)) {
    let normalizedKey = rawKey;
    if (
      !inMcpServersSubtree &&
      !isToolIdentityMap &&
      Object.hasOwn(SNAKE_TO_CANONICAL_KEY_MAP, rawKey)
    ) {
      normalizedKey = SNAKE_TO_CANONICAL_KEY_MAP[rawKey];
    }
    path.push(normalizedKey);
    const value = normalizeConfigKeys(input[rawKey], path);
    path.pop();
    setConfigOwnProperty(out, normalizedKey, value);
  }
  return out;
}
