/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import { projectTaskSummary } from "@noobot/session-protocol";
import { resolveToolBindingName } from "@noobot/model-protocol";
import { redactText, redactData } from "./task-activity.js";

import { TOOL_NAME } from "../../tools/constants/index.js";

export function taskQueryCommand(runtime, taskId) {
  const help = resolveToolBindingName(
    TOOL_NAME.HELP,
    runtime.configSnapshot?.config.tools?.bindings,
  );
  return `${help} --tasks --id ${taskId}`;
}

export function taskDescription(toolName, args) {
  const source = toolName === TOOL_NAME.EXECUTE_NATIVE_SCRIPT ? args?.script_body : args?.command;
  const purpose = redactText(args?.purpose).trim().slice(0, 240);
  const content = redactText(source);
  const title = (purpose || content).replace(/\s+/gu, " ").trim().slice(0, 96);
  return { purpose, title, content };
}

function readTimeline({ toolTimeline = [] }, wanted, calls) {
  for (const entry of toolTimeline) {
    const task = wanted.get(entry.toolCallId);
    if (!task || task.toolName !== entry.tool || !entry.call || !entry.args) continue;
    calls.set(task.taskId, entry.args);
    wanted.delete(task.toolCallId);
    if (!wanted.size) return true;
  }
  return false;
}

async function callsFor(repository, scope, tasks, { persistenceContext, detail }) {
  const selected = tasks.filter((task) => detail || !task.title);
  if (!selected.length) return new Map();
  await using reader = await repository.requireSessionReader(scope.userId, scope.sessionId, {
    persistenceContext,
  });
  const calls = await reader.readTaskCalls(selected);
  const unresolved = selected.filter((task) => !calls.has(task.taskId));
  for (const group of Map.groupBy(unresolved, (task) =>
    JSON.stringify([task.turnScopeId, task.dialogProcessId]),
  ).values()) {
    await readPublishedCalls(reader, group, calls);
  }
  return calls;
}

async function readPublishedCalls(reader, group, calls) {
  const { turnScopeId, dialogProcessId } = group[0];
  const wanted = new Map(group.map((task) => [task.toolCallId, task]));
  let cursor = null;
  do {
    const page = await reader.readThinkingDetailPage({
      lookupKey: { turnScopeId, dialogProcessId },
      cursor,
      limit: QUANTITY_THRESHOLDS.sessionStorage.messageReadPageSize,
      maxBytes: LENGTH_THRESHOLDS.sessionStorage.messageReadBytes,
    });
    if (!page) break;
    if (page.records.some(({ message }) => readTimeline(message, wanted, calls))) return;
    cursor = page.nextCursor;
  } while (cursor && wanted.size);
}

export async function presentTasks(repository, scope, tasks, options) {
  const calls = await callsFor(repository, scope, tasks, options);
  return tasks.map((task) => {
    const summary = projectTaskSummary(task);
    if (!options.detail && task.title) return summary;
    const { title, purpose, content } = taskDescription(task.toolName, calls.get(task.taskId));
    if (!task.title) Object.assign(summary, { title, purpose });
    if (!options.detail) return summary;
    return {
      ...summary,
      changes: task.changes,
      execution: task.execution,
      content,
      output: task.output,
      result: task.result == null ? null : redactData(task.result),
    };
  });
}
