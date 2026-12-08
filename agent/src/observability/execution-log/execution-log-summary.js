/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  TOOL_CALL_END_EVENT,
  TOOL_CALL_START_EVENT,
  isFailedToolResult,
  resolveData,
  resolveToolName,
} from "./execution-log-fields.js";
import { summarizeExecutionMetrics } from "./execution-report-metrics.js";
import { text } from "@noobot/shared/value";

const TOOL_PHASE_BY_EVENT = new Map([
  [TOOL_CALL_START_EVENT, "call"],
  [TOOL_CALL_END_EVENT, "result"],
]);

const VISIBLE_CATEGORIES = new Set(["error", "semantic_transfer"]);
const TOOL_ERROR_TYPE = "tool_error";

function isVisibleExecutionLog(log, phase) {
  if (phase) return Boolean(resolveToolName(log));
  return VISIBLE_CATEGORIES.has(log.category);
}

function countVisibleActivity(logs) {
  const seen = { call: new Set(), result: new Set() };
  const counts = { visibleTotal: 0, toolCallCount: 0, toolResultCount: 0, errorCount: 0 };
  for (const log of logs) {
    const phase = TOOL_PHASE_BY_EVENT.get(log.event);
    if (!isVisibleExecutionLog(log, phase)) continue;
    counts.visibleTotal += 1;
    const toolCallId = phase && text(resolveData(log).toolCallId);
    if (toolCallId && seen[phase].has(toolCallId)) continue;
    if (toolCallId) seen[phase].add(toolCallId);
    if (phase === "call") counts.toolCallCount += 1;
    if (phase === "result") counts.toolResultCount += 1;
    const isNonToolError = log.category === "error" && log.type !== TOOL_ERROR_TYPE;
    if (isNonToolError || isFailedToolResult(log)) counts.errorCount += 1;
  }
  return counts;
}

export function summarizeExecutionLogs(logs) {
  return {
    ...countVisibleActivity(logs),
    metrics: summarizeExecutionMetrics(logs),
  };
}
