/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { structuredTool } from "../core/structured-tool.js";
import { z } from "zod";
import { getRuntimeFromAgentContext } from "../../context/agent-context-accessor.js";
import { toToolJsonResult } from "../core/tool-json-result.js";
import { tTool, tToolTemplate } from "../core/tool-i18n.js";
import { tToolManual } from "../core/tool-schema-i18n.js";
import { TOOL_NAME } from "../constants/index.js";
import { nativeFeatures } from "../execution/runtime/native-features.js";
import { ERROR_CODE } from "../../shared/errors/constants.js";
import { HELP_COMMAND, HELP_COMMAND_NAMES, HELP_COMMAND_OPTIONS } from "./help-command-contract.js";
import { parseHelpCommand } from "./help-command-parser.js";
import { queryTasks } from "../../runtime/tool-tasks/task-query.js";
import {
  ATTACHMENT_SOURCES,
  EXPERIENCE_PATH_FIELDS,
  MEMORY_PATH_FIELDS,
  buildContextSection,
  buildIsolationSection,
  buildModelsSection,
  buildRuntimeSection,
  projectAttachmentRecord,
  projectPathFields,
  resolveAvailableTools,
} from "./help-sections.js";
import { text, isPlainObject } from "@noobot/shared/value";

export const HELP_TOOL_NAME = TOOL_NAME.HELP;

function normalizeName(value = "") {
  return text(value);
}

function completed(command, payload) {
  return { ok: true, command, ...payload };
}

function failed(command, { code, error, ...payload }) {
  return { ok: false, command, code, error, ...payload };
}

function projectManualCapabilities(toolName, manual) {
  const declared = manual?.capabilities;
  if (!isPlainObject(declared)) return [];
  return Object.entries(declared).map(([name, detail]) => {
    if (!isPlainObject(detail)) {
      throw new TypeError(`tool manual capability must be an object: ${toolName}.${name}`);
    }
    const bindings = Array.isArray(detail.bindings)
      ? [...new Set(detail.bindings.map(normalizeName).filter(Boolean))]
      : [];
    if (!normalizeName(name) || !bindings.length || !normalizeName(detail.summary)) {
      throw new TypeError(`tool manual capability is incomplete: ${toolName}.${name}`);
    }
    return {
      name,
      bindings,
      summary: detail.summary,
      command: `--tools --name ${toolName} --capability ${name}`,
      detail,
    };
  });
}

function buildToolManualResult({ runtime, toolName, manual, capabilityName }) {
  const capabilities = projectManualCapabilities(toolName, manual);
  if (capabilityName) {
    const selected = capabilities.find((item) => item.name === capabilityName);
    if (!selected) {
      return failed(HELP_COMMAND.TOOLS, {
        code: ERROR_CODE.RECOVERABLE_INVALID_INPUT,
        error: tTool(runtime, "tools.help.unknownCapability"),
        queriedTool: toolName,
        queriedCapability: capabilityName,
        capabilities: capabilities.map(({ detail: _detail, ...item }) => item),
      });
    }
    const { bindings: _bindings, ...capabilityManual } = selected.detail;
    return completed(HELP_COMMAND.TOOLS, {
      queriedTool: toolName,
      queriedCapability: capabilityName,
      capability: { name: selected.name, bindings: selected.bindings },
      manual: capabilityManual,
    });
  }
  const { capabilities: _capabilities, ...sharedManual } = manual;
  return completed(HELP_COMMAND.TOOLS, {
    queriedTool: toolName,
    manual: sharedManual,
    ...(capabilities.length
      ? { capabilities: capabilities.map(({ detail: _detail, ...item }) => item) }
      : {}),
  });
}

function buildCommandIndex(runtime) {
  return completed("", {
    hint: tTool(runtime, "tools.help.commandIndexHint"),
    commands: HELP_COMMAND_NAMES.map((name) => ({
      command: `--${name}`,
      options: (HELP_COMMAND_OPTIONS[name] || []).map((option) => `--${option}`),
      description: tTool(runtime, `tools.help.command.${name}`),
    })),
    usage: tToolManual(runtime, HELP_TOOL_NAME).usage,
  });
}

async function buildToolsResult({ runtime, availableTools, options }) {
  const { toolNames, source } = availableTools;
  const toolName = normalizeName(options.name);
  const capabilityName = normalizeName(options.capability);
  if (!toolName) {
    if (capabilityName) {
      return failed(HELP_COMMAND.TOOLS, {
        code: ERROR_CODE.RECOVERABLE_MISSING_REQUIRED_FIELD,
        error: tTool(runtime, "tools.help.capabilityRequiresToolName"),
      });
    }
    return completed(HELP_COMMAND.TOOLS, { toolNames, toolSource: source });
  }
  const isAvailable = toolNames.includes(toolName);
  if (isAvailable) {
    const toolId = availableTools.binding.toToolId(toolName);
    const help = availableTools.binding.getToolManual(toolId);
    if (help.status === "unsupported")
      return completed(HELP_COMMAND.TOOLS, {
        queriedTool: toolName,
        manual: null,
        manualStatus: help.status,
      });
    let manual = help.manual;
    if (toolId === TOOL_NAME.EXECUTE_NATIVE_SCRIPT) {
      const features = await nativeFeatures();
      manual = {
        ...manual,
        summary: tTool(runtime, "tools.nativeScript.description"),
        capabilities: Object.fromEntries(
          Object.entries(manual.capabilities).filter(([key]) => features[key] === true),
        ),
      };
    }
    return buildToolManualResult({
      runtime,
      toolName,
      manual,
      capabilityName,
    });
  }
  return completed(HELP_COMMAND.TOOLS, {
    queriedTool: toolName,
    manual: null,
    reason: tTool(runtime, "tools.help.toolNotAvailable"),
    toolNames,
    toolSource: source,
  });
}

async function buildAttachsResult({ runtime, agentContext, options }) {
  const { attachmentService } = runtime;
  const { userId, sessionId } = buildContextSection(agentContext).identity;

  const requestedSource = normalizeName(options.source);
  if (requestedSource && !ATTACHMENT_SOURCES.includes(requestedSource)) {
    return failed(HELP_COMMAND.ATTACHS, {
      code: ERROR_CODE.RECOVERABLE_INVALID_INPUT,
      error: tTool(runtime, "tools.help.unknownAttachmentSource"),
      attachmentSources: [...ATTACHMENT_SOURCES],
    });
  }
  const sources = requestedSource ? [requestedSource] : ATTACHMENT_SOURCES;

  const attachmentId = normalizeName(options.id);
  if (attachmentId) {
    for (const attachmentSource of sources) {
      const record = await attachmentService.getAttachmentById({
        userId,
        sessionId,
        attachmentSource,
        attachmentId,
      });
      if (record) {
        return completed(HELP_COMMAND.ATTACHS, { attachment: projectAttachmentRecord(record) });
      }
    }
    return failed(HELP_COMMAND.ATTACHS, {
      code: ERROR_CODE.RECOVERABLE_ATTACHMENT_NOT_FOUND,
      error: tTool(runtime, "tools.help.attachmentNotFound"),
      requestedAttachmentId: attachmentId,
    });
  }

  const grouped = await Promise.all(
    sources.map(async (attachmentSource) => {
      const records = await attachmentService.readAttachmentMetas({
        userId,
        sessionId,
        attachmentSource,
      });
      return {
        source: attachmentSource,
        attachments: records.map(projectAttachmentRecord),
      };
    }),
  );
  const bySource = grouped.filter((item) => item.attachments.length);
  return completed(HELP_COMMAND.ATTACHS, {
    sessionId,
    attachmentSources: [...ATTACHMENT_SOURCES],
    totalCount: bySource.reduce((sum, item) => sum + item.attachments.length, 0),
    bySource,
  });
}

function buildParseFailure(runtime, parsed) {
  const { reason, ok: _ok, ...rest } = parsed;
  return {
    ok: false,
    ...rest,
    code: ERROR_CODE.RECOVERABLE_INVALID_INPUT,
    error: tTool(runtime, `tools.help.parseError.${reason}`),
    commands: HELP_COMMAND_NAMES.map((name) => `--${name}`),
    usage: tToolManual(runtime, HELP_TOOL_NAME).usage,
  };
}

async function dispatchHelpCommand({ runtime, agentContext, command, options, signal }) {
  switch (command) {
    case HELP_COMMAND.TASKS:
      return completed(command, await queryTasks(runtime.systemRuntime, options, signal));
    case HELP_COMMAND.TOOLS:
      return buildToolsResult({
        runtime,
        availableTools: resolveAvailableTools(agentContext),
        options,
      });
    case HELP_COMMAND.MODELS:
      return completed(HELP_COMMAND.MODELS, buildModelsSection(agentContext));
    case HELP_COMMAND.EXPERIENCE:
      return completed(HELP_COMMAND.EXPERIENCE, {
        hint: tTool(runtime, "tools.help.experienceHint"),
        paths: projectPathFields(EXPERIENCE_PATH_FIELDS),
      });
    case HELP_COMMAND.MEMORY:
      return completed(HELP_COMMAND.MEMORY, {
        hint: tTool(runtime, "tools.help.memoryHint"),
        paths: projectPathFields(MEMORY_PATH_FIELDS),
      });
    case HELP_COMMAND.RUNTIME:
      return completed(HELP_COMMAND.RUNTIME, { runtime: buildRuntimeSection(agentContext) });
    case HELP_COMMAND.CONTEXT:
      return completed(HELP_COMMAND.CONTEXT, { context: buildContextSection(agentContext) });
    case HELP_COMMAND.ISOLATION: {
      const { toolIds, binding, source } = resolveAvailableTools(agentContext);
      const isolation = buildIsolationSection(toolIds);
      isolation.toolsByExecutionClass = Object.fromEntries(
        Object.entries(isolation.toolsByExecutionClass).map(([key, ids]) => [
          key,
          ids.map((id) => binding.toBindingName(id)),
        ]),
      );
      return completed(HELP_COMMAND.ISOLATION, {
        isolation,
        toolSource: source,
      });
    }
    case HELP_COMMAND.ATTACHS:
      return buildAttachsResult({ runtime, agentContext, options });
    default:
      return buildCommandIndex(runtime);
  }
}

export function createHelpTool({ agentContext } = {}) {
  const runtime = getRuntimeFromAgentContext(agentContext);
  const helpTool = structuredTool(
    runtime,
    async ({ command }, toolConfig = {}) => {
      const parsed = parseHelpCommand(command);
      const payload = parsed.ok
        ? await dispatchHelpCommand({
            runtime,
            agentContext,
            command: parsed.command,
            options: parsed.options,
            signal: toolConfig.signal,
          })
        : buildParseFailure(runtime, parsed);
      return toToolJsonResult(HELP_TOOL_NAME, payload);
    },
    {
      name: HELP_TOOL_NAME,
      description: tToolTemplate(runtime, "tools.help.description"),
      schema: z.strictObject({
        command: z.string().optional().describe(tToolTemplate(runtime, "tools.help.fieldCommand")),
      }),
    },
    agentContext,
  );
  return [helpTool];
}
