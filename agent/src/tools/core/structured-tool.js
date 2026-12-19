/* Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { tool } from "@langchain/core/tools";
import {
  assertToolExecution,
  createToolNameBinding,
  TOOL_DEFINITION_TEMPLATE,
  TOOL_MANUAL_PROVIDER,
} from "@noobot/model-protocol";
import { tToolManual } from "./tool-schema-i18n.js";
import {
  getToolNameBinding,
  runWithToolNameBinding,
} from "@noobot/model-protocol/tool-binding-scope-node";
import { resolveToolBindings } from "@noobot/agent-config-protocol";

const DIRECT_TOOL_CONTEXT = Symbol("directToolContext");

export function resolveDirectToolNameBinding(runtime, tool, agentContext) {
  const context = agentContext ?? tool?.[DIRECT_TOOL_CONTEXT];
  if (!context) throw new TypeError("direct tool execution requires its tool context");
  return createDirectToolNameBinding(
    runtime,
    resolveToolBindings({
      sourceTools: context.bindings.tools,
      runConfig: runtime.runConfig,
    }),
  );
}

export function createDirectToolNameBinding(runtime, tools) {
  const config = runtime.configSnapshot.config;
  return createToolNameBinding({
    tools,
    bindings: config.tools?.bindings,
  });
}

export function boundTool(run, fields, resolveBinding) {
  const result = tool((input, config) => {
    const binding = resolveBinding();
    assertToolExecution(binding, fields.name, result);
    return runWithToolNameBinding(binding, () => run(input, config));
  }, fields);
  return result;
}

export function structuredTool(runtime, run, { manualSchemaParams, ...fields }, agentContext) {
  const result = boundTool(
    run,
    fields,
    () => getToolNameBinding() ?? resolveDirectToolNameBinding(runtime, result),
  );
  result[DIRECT_TOOL_CONTEXT] = agentContext;
  result[TOOL_DEFINITION_TEMPLATE] = true;
  result[TOOL_MANUAL_PROVIDER] = () => {
    const manual = tToolManual(runtime, fields.name);
    if (!manualSchemaParams) return manual;
    const params = { ...manual.params };
    for (const key of manualSchemaParams) params[key] = fields.schema.shape[key].description;
    return { ...manual, params };
  };
  return result;
}
