/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import {
  ChatDotRound,
  CircleCheck,
  CircleClose,
  Collection,
  Connection,
  Document,
  EditPen,
  Finished,
  Headset,
  Link,
  MagicStick,
  Monitor,
  Picture,
  Refresh,
  Search,
  Share,
  Switch,
  Tools,
  VideoCamera,
} from "@element-plus/icons-vue";
import { text } from "@noobot/shared/value";

const TOOL_CALL_ICONS = Object.freeze({
  read_file: Document,
  write_file: EditPen,
  patch_file: EditPen,
  search: Search,
  execute_script: Monitor,
  execute_native_script: Tools,
  list_skills: Collection,
  call_service: Connection,
  call_mcp_task: Share,
  switch_model: Switch,
  user_interaction: ChatDotRound,
  access_connector: Link,
  do_search_web: Search,
  multimodal_gen_img: MagicStick,
  multimodal_gen_vid: VideoCamera,
  multimodal_parse: Picture,
  task_summary: Document,
  task_check: Finished,
  help: Headset,
});

function normalize(value = "") {
  return text(value).toLowerCase();
}

export function resolveToolEventVisual({ event = "", toolName = "", tone = "" } = {}) {
  const eventName = normalize(event);
  if (eventName === "tool_result") {
    return normalize(tone) === "error"
      ? { icon: CircleClose, key: "result-error" }
      : { icon: CircleCheck, key: "result-success" };
  }
  if (eventName === "tool_call") {
    const normalizedToolName = normalize(toolName);
    return {
      icon: TOOL_CALL_ICONS[normalizedToolName] || Tools,
      key: normalizedToolName || "tool",
    };
  }
  return { icon: Refresh, key: "event" };
}
