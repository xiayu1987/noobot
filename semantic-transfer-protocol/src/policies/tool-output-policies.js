/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

const TEXT_TOOLS = [
  "write_file",
  "search",
  "patch_file",
  "execute_script",
  "list_skills",
  "call_service",
  "call_mcp_task",
  "switch_model",
  "user_interaction",
  "access_connector",
  "do_search_web",
  "task_check",
  "help",
];

export function registerToolOutputPolicies(register) {
  for (const toolName of TEXT_TOOLS) register({ toolName, type: "text" });
  register({ toolName: "read_file", type: "source_reference" });
  register({ toolName: "multimodal_gen_img", type: "attachment_bytes" });
  register({ toolName: "multimodal_gen_vid", type: "attachment_bytes" });
}
