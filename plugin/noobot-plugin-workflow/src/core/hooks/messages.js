/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { WORKFLOW_SEMANTIC } from "../constants.js";
import { tWorkflow, WORKFLOW_I18N_KEYSET } from "../i18n.js";
import { resolveWorkflowAgentContext } from "./runtime.js";
import { projectAuxiliaryHistoryMessages } from "@noobot/context-protocol/assembly/auxiliary-history";
import { text } from "@noobot/shared/value";

export function resolveWorkflowSourceText(ctx) {
  return text(ctx.userMessage);
}

function compactWorkflowText(input, limit) {
  const raw = String(input || "")
    .replace(/\s+/g, " ")
    .trim();
  if (raw.length <= limit) return raw;
  return `${raw.slice(0, limit).trim()}...`;
}

export function resolveWorkflowAvailableToolCatalog(ctx, locale, descriptionChars) {
  const agentContext = resolveWorkflowAgentContext(ctx);
  const registry = Array.isArray(agentContext?.bindings?.tools) ? agentContext.bindings.tools : [];
  const catalog = [];
  const seenNames = new Set();
  for (const item of registry) {
    const name = text(item?.name);
    if (!name || seenNames.has(name)) continue;
    catalog.push({
      name,
      description: compactWorkflowText(
        item?.description || tWorkflow(locale, WORKFLOW_I18N_KEYSET.MESSAGES.NO_DESCRIPTION),
        descriptionChars,
      ),
    });
    seenNames.add(name);
  }
  return catalog;
}

export function buildWorkflowAvailableToolsPlanningBlock(catalog, locale) {
  if (!catalog.length) return "";
  return [
    tWorkflow(locale, WORKFLOW_I18N_KEYSET.MESSAGES.AVAILABLE_TOOLS_HEADER),
    "```json",
    JSON.stringify(catalog, null, 2),
    "```",
    "",
    tWorkflow(locale, WORKFLOW_I18N_KEYSET.MESSAGES.AVAILABLE_TOOLS_TASK_HINT),
  ].join("\n");
}

export function resolveWorkflowSemanticContextMessages({ options, ctx }) {
  const resolved = options.resolveModelMessages({
    ctx,
    purpose: WORKFLOW_SEMANTIC.PURPOSE,
  });
  if (!Array.isArray(resolved)) {
    throw new TypeError("workflow semantic modelContext resolver must return a message array");
  }
  return projectAuxiliaryHistoryMessages(resolved);
}
