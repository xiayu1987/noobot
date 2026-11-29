/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  resolveCanonicalToolTimelineStatus,
  selectThinkingToolEventWindow,
} from "@noobot/event-protocol/tool-timeline";
import { compareCanonicalActivityOrder } from "@noobot/event-protocol/activity-timeline";

export function thinkingToolEvents(timeline) {
  return selectThinkingToolEventWindow(
    timeline.flatMap((entry) => {
      const identity = {
        tool: entry.tool,
        toolCallId: entry.toolCallId,
        riskLevel: entry.riskLevel,
      };
      return [
        ...(entry.call
          ? [{ ...identity, ...entry.call, eventType: "tool_call_start", args: entry.args }]
          : []),
        ...(entry.resultEvent
          ? [
              {
                ...identity,
                ...entry.resultEvent,
                eventType: "tool_call_end",
                result: entry.result,
                success: entry.success,
              },
            ]
          : []),
      ];
    }),
    compareCanonicalActivityOrder,
  );
}

export function completedToolTimelineItem({
  toolCallId,
  tool,
  args,
  result,
  success,
  call,
  resultEvent,
}) {
  const entry = {
    key: `call:${toolCallId}`,
    toolCallId,
    tool,
    args,
    ...(call === undefined ? {} : { call }),
    result,
    success,
    resultEvent,
    riskLevel: "",
  };
  return { ...entry, status: resolveCanonicalToolTimelineStatus(entry) };
}

export function toolResultText(value) {
  return JSON.stringify(value);
}
