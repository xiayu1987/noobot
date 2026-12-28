/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { convertToOpenAITool } from "@langchain/core/utils/function_calling";

import { buildTools } from "../../src/tools/index.js";
import { createTestRuntimeContext } from "../helpers/test-runtime-context.js";
import { createTestAgentExecutionScope } from "../helpers/agent-execution-scope.js";

function createContext({
  globalConfig = {
    providers: {
      parse_model: {
        enabled: true,
        model: "gpt-5.4",
        reasoning_effort_parameter: "reasoning_effort",
        reasoning_effort_options: ["none", "low", "medium", "high"],
        multimodal_parsing: { enabled: true, input_modalities: ["image"] },
      },
    },
  },
  userConfig = {},
  runtimePatch = {},
} = {}) {
  return {
    agentContext: createTestAgentExecutionScope(
      createTestRuntimeContext({
        basePath: "/tmp/noobot-test-workspace",
        globalConfig,
        userConfig,
        identity: { sessionId: "s-1" },
        systemRuntime: {
          persistenceScope: null,
          config: { allowUserInteraction: true },
        },
        ...runtimePatch,
      }),
    ),
  };
}

test("buildTools: multimodal_parse requires configured parsing capability", async () => {
  const tools = await buildTools(createContext({ globalConfig: { providers: {} } }));
  assert.equal(
    tools.some((tool) => tool?.name === "multimodal_parse"),
    false,
  );
});

test("buildTools: execute_native_script uses the effective global and user configuration", async () => {
  const disabled = await buildTools(createContext());
  assert.equal(
    disabled.some((tool) => tool?.name === "execute_native_script"),
    false,
  );
  const enabled = await buildTools(
    createContext({
      globalConfig: { tools: { execute_native_script: { enabled: true } } },
    }),
  );
  const tool = enabled.find((item) => item?.name === "execute_native_script");
  assert.ok(tool);
  assert.deepEqual(Object.keys(tool.schema.shape).sort(), [
    "arguments",
    "inputs",
    "purpose",
    "riskLevel",
    "script_body",
  ]);

  const purpose = tool.schema.shape.purpose;
  assert.equal(purpose.parse(undefined), undefined);
  assert.equal(purpose.parse("  Run checks  "), "Run checks");
  assert.equal(purpose.safeParse("   ").success, false);
  assert.equal(purpose.safeParse("x".repeat(240)).success, true);
  assert.equal(purpose.safeParse("x".repeat(241)).success, false);

  const userDisabled = await buildTools(
    createContext({
      globalConfig: { tools: { execute_native_script: { enabled: true } } },
      userConfig: { tools: { execute_native_script: { enabled: false } } },
    }),
  );
  assert.equal(
    userDisabled.some((item) => item?.name === "execute_native_script"),
    false,
  );
});

test("buildTools: 重组后应注册关键工具", async () => {
  const tools = await buildTools(createContext());
  const names = new Set(tools.map((tool) => tool?.name).filter(Boolean));

  const expected = [
    "read_file",
    "write_file",
    "call_service",
    "call_mcp_task",
    "access_connector",
    "switch_model",
    "task_check",
    "help",
    "user_interaction",
    "do_search_web",
    "multimodal_parse",
  ];

  for (const toolName of expected) {
    assert.ok(names.has(toolName), `应注册工具: ${toolName}`);
  }
  assert.equal(names.has("set_skill_task"), false);
  assert.equal(names.has("task_summary"), false);

  const toolByName = new Map(tools.map((tool) => [tool?.name, tool]));
  assert.deepEqual(Object.keys(toolByName.get("call_mcp_task")?.schema?.shape || {}).sort(), [
    "mcpName",
    "task",
  ]);
  assert.deepEqual(Object.keys(toolByName.get("do_search_web")?.schema?.shape || {}).sort(), [
    "query",
  ]);
  assert.deepEqual(Object.keys(toolByName.get("multimodal_parse")?.schema?.shape || {}).sort(), [
    "inputs",
    "model_name",
    "prompt",
  ]);
  const multimodalInputSchema =
    toolByName.get("multimodal_parse")?.schema?.shape?.inputs?._def?.element;
  assert.deepEqual(Object.keys(multimodalInputSchema?.shape || {}), ["source"]);
  const multimodalOpenAiSchema = convertToOpenAITool(toolByName.get("multimodal_parse"));
  const compiledInput = multimodalOpenAiSchema.function.parameters.properties.inputs.items;
  assert.deepEqual(Object.keys(compiledInput.properties), ["source"]);
  assert.deepEqual(compiledInput.required, ["source"]);
});

test("buildTools: every path-aware tool declares an authoritative path contract", async () => {
  const tools = await buildTools(
    createContext({
      globalConfig: {
        tools: { execute_native_script: { enabled: true } },
        providers: {
          parse_model: {
            enabled: true,
            model: "gpt-5.4",
            reasoning_effort_parameter: "reasoning_effort",
            reasoning_effort_options: ["none", "low", "medium", "high"],
            multimodal_parsing: { enabled: true, input_modalities: ["image"] },
          },
        },
      },
    }),
  );
  const expected = new Set([
    "read_file",
    "write_file",
    "search",
    "patch_file",
    "execute_script",
    "execute_native_script",
    "multimodal_parse",
  ]);
  for (const tool of tools.filter((item) => expected.has(item?.name))) {
    const contract = tool?.metadata?.pathContract;
    assert.ok(contract, `${tool.name} must declare pathContract`);
    assert.equal(contract.accepted.includes("sandbox"), false);
    if (contract.execution.includes("sandbox")) {
      assert.equal(
        ["read_file", "write_file", "search", "patch_file", "execute_script"].includes(tool.name),
        true,
      );
    }
  }
});

test("buildTools: enabled=false 应按配置过滤", async () => {
  const tools = await buildTools(
    createContext({
      globalConfig: {
        tools: {
          call_service: { enabled: false },
          switch_model: { enabled: false },
          access_connector: { enabled: false },
          help: { enabled: false },
          do_search_web: { enabled: false },
          user_interaction: { enabled: false },
        },
      },
    }),
  );
  const names = new Set(tools.map((tool) => tool?.name).filter(Boolean));

  const shouldBeDisabled = [
    "call_service",
    "switch_model",
    "access_connector",
    "help",
    "do_search_web",
    "user_interaction",
  ];

  for (const toolName of shouldBeDisabled) {
    assert.equal(names.has(toolName), false, `应被禁用: ${toolName}`);
  }

  assert.equal(names.has("read_file"), true);
  assert.equal(names.has("write_file"), true);
  assert.equal(names.has("call_mcp_task"), true);
});

test("buildTools: control tools ignore enabled=false in config", async () => {
  const tools = await buildTools(
    createContext({
      globalConfig: { tools: { task_summary: { enabled: false }, task_check: { enabled: false } } },
      userConfig: { tools: { task_summary: { enabled: false }, task_check: { enabled: false } } },
    }),
  );
  const names = new Set(tools.map((tool) => tool?.name).filter(Boolean));
  assert.equal(names.has("task_summary"), false);
  assert.equal(names.has("task_check"), true);
});

test("buildTools: coding 场景不能绕过 enabled=false 的工具配置", async () => {
  const tools = await buildTools(
    createContext({
      globalConfig: {
        tools: {
          read_file: { enabled: false },
          write_file: { enabled: false },
          search: { enabled: false },
          patch_file: { enabled: false },
          execute_script: { enabled: false },
        },
      },
      runtimePatch: {
        basePath: "/tmp",
        runConfig: {
          hookManager: null,
          scenario: "programming",
        },
      },
    }),
  );
  const names = new Set(tools.map((tool) => tool?.name).filter(Boolean));
  assert.equal(names.has("read_file"), false);
  assert.equal(names.has("write_file"), false);
  assert.equal(names.has("search"), false);
  assert.equal(names.has("patch_file"), false);
  assert.equal(names.has("execute_script"), false);
});
