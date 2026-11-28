/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  applyPrimaryModelReferencesToConfigFile,
  ensureModelProviderInConfigFile,
  createConfigSnapshot,
  localizeBuiltinScenarios,
  localizeScenarioProfile,
  mergeToolPolicyPatch,
  migrateConfigFileToCurrentProtocol,
  resolveBuiltinScenarios,
  resolveToolBindings,
  validateConfigSnapshot,
  normalizeKnownConfigKeys,
  resolveMultimodalDefaultModelSelection,
  CONFIG_DOCUMENT_SCOPE,
  CONFIG_ITEM_TYPE,
  CONFIG_NODE_ACCESS,
  CONFIG_NODE_POLICY,
  CONFIG_REPAIR_ACTION,
  repairConfigDocument,
  CONFIG_STRUCTURE,
  MODEL_PROVIDER_AGENT_CONFIG_CONTRACT,
  projectUserVisibleConfigDeclarations,
  resolveConfigNodeSemantics,
  sanitizeUserConfig,
} from "../src/index.js";
import { MODEL_PROVIDER_CONFIG_CONTRACT } from "@noobot/model-protocol";

test("config source and edit access form four independent quadrants", () => {
  const quadrants = [
    [CONFIG_STRUCTURE.fields.providers.entry, CONFIG_ITEM_TYPE.EXPLICIT, CONFIG_NODE_ACCESS.USER],
    [
      CONFIG_STRUCTURE.fields.preferences.fields.language,
      CONFIG_ITEM_TYPE.BUILTIN,
      CONFIG_NODE_ACCESS.USER,
    ],
    [CONFIG_STRUCTURE.fields.context, CONFIG_ITEM_TYPE.BUILTIN, CONFIG_NODE_ACCESS.SYSTEM],
    [CONFIG_STRUCTURE.fields.workspace_root, CONFIG_ITEM_TYPE.EXPLICIT, CONFIG_NODE_ACCESS.SYSTEM],
  ];
  for (const [node, itemType, access] of quadrants) {
    const semantics = resolveConfigNodeSemantics(node, CONFIG_DOCUMENT_SCOPE.GLOBAL);
    assert.equal(semantics.itemType, itemType);
    assert.equal(semantics.access, access);
  }
  assert.throws(
    () =>
      resolveConfigNodeSemantics(
        { itemType: CONFIG_ITEM_TYPE.BUILTIN },
        CONFIG_DOCUMENT_SCOPE.USER,
      ),
    /unsupported config node access/,
  );
});

test("config projection preserves scalar values and isolates mutable leaves", () => {
  for (const value of [null, "model", true, 0, -0, NaN, Infinity, 42n]) {
    const projected = sanitizeUserConfig({ defaultProvider: value });
    assert.ok(Object.is(projected.defaultProvider, structuredClone(value)));
  }
  const input = {
    tools: { bindings: { read_file: { bindingName: "read" } } },
    defaultProvider: { nested: ["model"] },
  };
  const projected = sanitizeUserConfig(input);
  projected.tools.bindings.read_file.bindingName = "changed";
  projected.defaultProvider.nested.push("changed");
  assert.equal(input.tools.bindings.read_file.bindingName, "read");
  assert.deepEqual(input.defaultProvider.nested, ["model"]);
  for (const value of [Symbol("model"), () => "model"]) {
    assert.throws(() => sanitizeUserConfig({ defaultProvider: value }), {
      name: "DataCloneError",
    });
  }
});

test("every config contract node explicitly declares source and access", () => {
  const visit = (node, path) => {
    assert.ok(
      Object.values(CONFIG_ITEM_TYPE).includes(node?.itemType),
      `${path} must declare a supported itemType`,
    );
    assert.ok(
      Object.values(CONFIG_NODE_ACCESS).includes(node?.access),
      `${path} must declare a supported access`,
    );
    if (node.delegatedContract) {
      for (const [key, child] of Object.entries(node.delegatedContract.properties || {})) {
        visit(child, `${path}.${key}`);
      }
    }
    if (node.kind === "object" && node.fields) {
      for (const [key, child] of Object.entries(node.fields)) visit(child, `${path}.${key}`);
    }
    if (node.kind === "collection" && node.entry) visit(node.entry, `${path}.<entry>`);
    if (node.kind === "array" && node.item && typeof node.item === "object") {
      visit(node.item, `${path}.<item>`);
    }
  };

  visit(CONFIG_STRUCTURE, "config");
});

test("user-visible declarations expose fixed choices without provider credentials", () => {
  const fixedChoices = resolveConfigNodeSemantics(
    MODEL_PROVIDER_AGENT_CONFIG_CONTRACT.properties.reasoning_effort_options,
    CONFIG_DOCUMENT_SCOPE.GLOBAL,
  );
  assert.equal(fixedChoices.itemType, CONFIG_ITEM_TYPE.EXPLICIT);
  assert.equal(fixedChoices.access, CONFIG_NODE_ACCESS.SYSTEM);
  const declarations = projectUserVisibleConfigDeclarations({
    providers: {
      primary: {
        api_key: "secret",
        reasoning_effort_options: ["none", "high"],
        reasoning_effort_parameter: "reasoning_effort",
        use_responses_api: true,
      },
    },
  });
  assert.deepEqual(declarations, {
    providers: { primary: { reasoning_effort_options: ["none", "high"] } },
  });
  assert.equal(Object.isFrozen(declarations.providers.primary), true);
});

test("agent provider access is projected from the model provider contract", () => {
  for (const [field, modelNode] of Object.entries(MODEL_PROVIDER_CONFIG_CONTRACT.properties)) {
    const agentNode = MODEL_PROVIDER_AGENT_CONFIG_CONTRACT.properties[field];
    assert.equal(
      agentNode.access,
      modelNode.configAccess === "user" ? CONFIG_NODE_ACCESS.USER : CONFIG_NODE_ACCESS.SYSTEM,
      field,
    );
  }
});

test("config snapshot is versioned and validated", () => {
  const snapshot = createConfigSnapshot({ config: { x: 1 } });
  assert.equal(snapshot.protocol, "noobot.agent-config");
  assert.equal(validateConfigSnapshot(snapshot), snapshot);
});
test("config snapshot owns immutable metadata arrays", () => {
  const metadata = { migrations: ["v0"], warnings: ["legacy"], source: "test" };
  const snapshot = createConfigSnapshot({ metadata });

  assert.notEqual(snapshot.metadata.migrations, metadata.migrations);
  assert.notEqual(snapshot.metadata.warnings, metadata.warnings);
  assert.equal(Object.isFrozen(snapshot.metadata), true);
  assert.equal(Object.isFrozen(snapshot.metadata.migrations), true);
  assert.equal(Object.isFrozen(snapshot.metadata.warnings), true);
  assert.throws(() => snapshot.metadata.migrations.push("v1"), TypeError);
  metadata.migrations.push("caller-mutation");
  assert.deepEqual(snapshot.metadata.migrations, ["v0"]);
});

test("config snapshot rejects protocol and version drift", () => {
  assert.throws(
    () => validateConfigSnapshot({ protocol: "other", version: 1 }),
    /invalid agent config protocol/,
  );
  assert.throws(
    () => validateConfigSnapshot({ protocol: "noobot.agent-config", version: 2 }),
    /unsupported agent config protocol version/,
  );
});

test("tool policy is monotonic and deny wins", () => {
  const policy = mergeToolPolicyPatch({
    baseToolPolicy: { allowToolNames: ["read_file", "execute_script"] },
    toolPolicyPatch: { denyToolNames: ["execute_script"] },
  });
  assert.deepEqual(policy.allowToolNames, ["read_file"]);
  assert.deepEqual(policy.denyToolNames, ["execute_script"]);
});
test("built-in scenarios are resolved by protocol", () => {
  assert.equal(resolveBuiltinScenarios({}, {}).default, "full");
});
test("scenario localization requires an explicit adapter", () => {
  assert.throws(() => localizeBuiltinScenarios(resolveBuiltinScenarios()), /explicit translate/);
  const localized = localizeBuiltinScenarios(resolveBuiltinScenarios(), {
    locale: "en-US",
    translate: (key, locale, fallback) => `${locale}:${key}:${fallback}`,
  });
  assert.match(localized.definitions.programming.name, /^en-US:scenarios\.programming\.name:/);
});
test("scenario profile localization translates builtin keys and passes other profiles through", () => {
  const translate = (key, locale, fallback) => `${locale}:${key}:${fallback}`;
  assert.throws(() => localizeScenarioProfile({ key: "programming" }), /explicit translate/);
  const localized = localizeScenarioProfile(
    { key: "programming", tools: ["read_file"] },
    { locale: "en-US", translate },
  );
  assert.equal(localized.name, "en-US:scenarios.programming.name:scenarios.programming.name");
  assert.equal(
    localized.description,
    "en-US:scenarios.programming.description:scenarios.programming.description",
  );
  assert.deepEqual(localized.tools, ["read_file"]);
  const custom = { key: "custom", name: "n", description: "d" };
  assert.deepEqual(localizeScenarioProfile(custom, { translate }), custom);
  assert.deepEqual(localizeScenarioProfile(undefined, { translate }), {});
});
test("programming required tools use the scenario protocol list and deny remains final", () => {
  const sourceTools = [
    "read_file",
    "write_file",
    "search",
    "patch_file",
    "execute_script",
    "execute_native_script",
    "multimodal_generate",
    "multimodal_parse",
    "other",
  ].map((name) => ({ name }));
  const tools = resolveToolBindings({
    sourceTools,
    runConfig: {
      scenario: "programming",
      toolPolicy: { allowToolNames: ["other"], denyToolNames: ["execute_script"] },
    },
  });
  assert.deepEqual(
    tools.map(({ name }) => name),
    [
      "read_file",
      "write_file",
      "search",
      "patch_file",
      "execute_native_script",
      "multimodal_generate",
      "multimodal_parse",
      "other",
    ],
  );
});
test("custom_only is not widened by programming scenario requirements", () => {
  const tools = resolveToolBindings({
    sourceTools: [{ name: "read_file" }],
    runConfig: {
      scenario: "programming",
      toolPolicy: {
        mode: "custom_only",
        customTools: [{ name: "custom" }],
        allowToolNames: ["custom"],
      },
    },
  });
  assert.deepEqual(
    tools.map(({ name }) => name),
    ["custom"],
  );
});

test("unrestricted full scenario keeps builtins when plugins are activated", () => {
  const sourceTools = [{ name: "write_file" }, { name: "character_animation_generate" }];
  assert.deepEqual(
    resolveToolBindings({
      sourceTools,
      runConfig: {
        scenario: "full",
        pluginTools: [{ name: "character_animation_generate" }],
        toolPolicy: { denyToolNames: [] },
      },
    }),
    sourceTools,
  );
});

test("scenario filtering preserves activated plugin tools and keeps deny authoritative", () => {
  const tools = resolveToolBindings({
    sourceTools: [{ name: "read_file" }, { name: "character_animation_generate" }],
    runConfig: {
      scenario: "programming",
      pluginTools: [{ name: "character_animation_generate" }],
      toolPolicy: { denyToolNames: [] },
    },
  });
  assert.deepEqual(
    tools.map(({ name }) => name),
    ["read_file", "character_animation_generate"],
  );

  const denied = resolveToolBindings({
    sourceTools: [{ name: "character_animation_generate" }],
    runConfig: {
      scenario: "programming",
      pluginTools: [{ name: "character_animation_generate" }],
      toolPolicy: { denyToolNames: ["character_animation_generate"] },
    },
  });
  assert.deepEqual(denied, []);
});

test("tool binding adds user interaction once and keeps deny authoritative", () => {
  const tools = resolveToolBindings({
    sourceTools: [
      { name: "read_file" },
      { name: "user_interaction" },
      { name: "user_interaction" },
      { name: "write_file" },
    ],
    runConfig: {
      toolPolicy: {
        allowToolNames: ["read_file", "user_interaction", "write_file"],
        denyToolNames: ["user_interaction"],
      },
    },
  });

  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["read_file", "write_file"],
  );
});

test("multimodal defaults resolve one explicit model across required modalities", () => {
  const config = normalizeKnownConfigKeys({
    multimodal: {
      parsing: {
        default_models: {
          image: "vision",
          document: "vision",
          audio: "omni",
        },
      },
    },
  });
  assert.deepEqual(
    resolveMultimodalDefaultModelSelection(config, {
      operation: "parsing",
      modalities: ["image", "document"],
    }),
    {
      operation: "parsing",
      modalities: ["image", "document"],
      alias: "vision",
      configuredAliases: ["vision"],
      missingModalities: [],
      conflicting: false,
    },
  );
  const conflict = resolveMultimodalDefaultModelSelection(config, {
    operation: "parsing",
    modalities: ["image", "audio"],
  });
  assert.equal(conflict.alias, "");
  assert.equal(conflict.conflicting, true);
});

test("primary model alignment updates only references supported by the selected model", () => {
  const config = {
    default_provider: "old",
    providers: {
      selected: {
        model: "selected-model",
        enabled: false,
        used_for_conversation: false,
        multimodal_parsing: { enabled: true, input_modalities: ["image", "document"] },
      },
    },
    multimodal: {
      parsing: { default_models: { audio: "old", image: "old", document: "old" } },
      generation: { default_models: { image: "old" } },
    },
    scenarios: { definitions: { programming: { model: "old" }, text: { model: "old" } } },
    tools: {
      do_search_web: { model_web_search: { model: "old" } },
    },
    plugins: {
      harness: { stepModels: { planning: "old" } },
      workflow: { semanticModel: "old" },
    },
  };
  applyPrimaryModelReferencesToConfigFile(config, "selected");
  assert.equal(config.default_provider, "selected");
  assert.equal(config.providers.selected.enabled, true);
  assert.equal(config.providers.selected.used_for_conversation, true);
  assert.deepEqual(config.multimodal.parsing.default_models, {
    audio: "old",
    image: "selected",
    document: "selected",
  });
  assert.equal(config.multimodal.generation.default_models.image, "old");
  assert.equal(config.scenarios.definitions.programming.model, "selected");
  assert.equal(config.tools.do_search_web.model_web_search.model, "selected");
  assert.equal(config.plugins.harness.stepModels.planning, "selected");
  assert.equal(config.plugins.workflow.semanticModel, "selected");
});

test("config repair preserves unsupported references and reports their operation impact", () => {
  const baseValues = {
    default_provider: "primary",
    providers: {
      primary: {
        enabled: true,
        used_for_conversation: true,
        model: "primary-model",
        multimodal_parsing: { enabled: true, input_modalities: ["image"] },
      },
      document: {
        enabled: true,
        used_for_conversation: true,
        model: "document-model",
        multimodal_parsing: { enabled: true, input_modalities: ["document"] },
      },
    },
    multimodal: { parsing: { default_models: { document: "document", image: "primary" } } },
  };
  const target = {
    multimodal: { parsing: { default_models: { document: "primary", image: "primary" } } },
  };
  const original = structuredClone(target);
  const result = repairConfigDocument({ scope: CONFIG_DOCUMENT_SCOPE.USER, baseValues, target });
  assert.equal(result.document.multimodal.parsing.default_models.document, "primary");
  assert.equal(result.document.multimodal.parsing.default_models.image, "primary");
  assert.deepEqual(result.report.issues, [
    {
      code: "MODEL_REFERENCE_CAPABILITY_MISMATCH",
      impact: "operation",
      autoRepair: false,
      path: "multimodal.parsing.default_models.document",
      alias: "primary",
      requirement: "parse:document",
    },
  ]);
  assert.deepEqual(target, original);
  const second = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.USER,
    baseValues,
    target: result.document,
  });
  assert.equal(second.report.changed, false);
});

test("config repair reports an invalid authoritative model reference instead of guessing a capable model", () => {
  const baseValues = {
    providers: { primary: { model: "primary-model", used_for_conversation: true } },
    multimodal: { generation: { default_models: { image: "primary" } } },
  };
  const target = structuredClone(baseValues);
  const result = repairConfigDocument({ scope: CONFIG_DOCUMENT_SCOPE.USER, baseValues, target });
  assert.equal(result.document.multimodal.generation.default_models.image, "primary");
  assert.ok(
    result.report.issues.some(
      (issue) => issue.requirement === "generate:image" && issue.impact === "operation",
    ),
  );
  assert.deepEqual(target, baseValues);
});

test("model provider insertion uses the model library only when the alias is missing", () => {
  const config = {
    providers: {
      gpt_5_6_sol: { model: "configured-model", api_key: "configured-key" },
    },
  };
  const existing = ensureModelProviderInConfigFile(config, "gpt_5_6_sol");
  assert.equal(existing.model, "configured-model");
  assert.equal(existing.api_key, "configured-key");

  const inserted = ensureModelProviderInConfigFile(config, "gemini_3_7_flash");
  assert.equal(inserted.model, "gemini-3.7-flash");
  assert.equal(inserted.api_key, "${GEMINI_API_KEY}");
  inserted.model = "locally-mutated";
  const otherConfig = {};
  assert.equal(
    ensureModelProviderInConfigFile(otherConfig, "gemini_3_7_flash").model,
    "gemini-3.7-flash",
  );
  assert.throws(
    () => ensureModelProviderInConfigFile({}, "not_in_library"),
    /selected model provider not found/,
  );
});

test("current config migration removes every retired config path and prunes empty parents", () => {
  const config = {
    configParams: { API_KEY: "legacy" },
    attachments: {
      attachment_models: { image: "legacy" },
      limits: { max_file_size_bytes: 1024 },
      storage: { root: "runtime/attachments" },
    },
    multimodal: {
      parsing: { default_models: { image: "vision" } },
    },
    streaming: true,
    session: {
      use_last_running_task_range: false,
      use_last_completed_task_range: false,
      executionBundleTimeoutMs: 5000,
    },
    security: {
      execution_isolation: { mode: "host" },
    },
    tools: {
      set_skill_task: { enabled: true },
      web_to_data: { enabled: true },
      doc_to_data: { enabled: true },
      media_to_data: { enabled: true },
      process_content_task: { enabled: true },
      access_connector: { enabled: true },
      execute_script: {
        enabled: true,
        sandbox_mode: true,
        sandbox_provider: { default: "docker" },
      },
      read_file: { enabled: true },
    },
  };

  const migrated = migrateConfigFileToCurrentProtocol(config);
  assert.notEqual(migrated, config);
  assert.equal(config.configParams.API_KEY, "legacy");
  assert.deepEqual(migrated, {
    multimodal: {
      parsing: { default_models: { image: "vision" } },
    },
    security: {
      execution_isolation: { mode: "host" },
    },
    tools: {
      access_connector: { enabled: true },
      execute_script: { enabled: true },
      read_file: { enabled: true },
    },
  });
  assert.deepEqual(migrateConfigFileToCurrentProtocol(migrated), migrated);
  assert.equal(Object.hasOwn(migrated, "attachments"), false);
  assert.equal(Object.hasOwn(migrated, "streaming"), false);
});

test("current config migration preserves active tool and runtime configuration", () => {
  const config = {
    runTimeoutMs: 120000,
    tools: {
      help: {
        enabled: true,
      },
    },
    plugins: {
      workflow: {
        enabled: false,
        timeoutMs: 18000000,
        maxAutoTransitions: 10,
        maxParallelNodeAgents: 3,
        miniRunnerMaxTurns: 3,
      },
      harness: {
        enabled: true,
        miniRunnerMaxTurns: 5,
      },
    },
  };

  assert.deepEqual(migrateConfigFileToCurrentProtocol(config), config);
});

test("config migration does not infer a replacement for an unsupported provider transport", () => {
  const source = {
    providers: {
      qwen: {
        model: "gemini-3.7-flash",
        format: "dashscope",
        api_key: "${DASHSCOPE_API_KEY}",
      },
    },
  };
  assert.deepEqual(migrateConfigFileToCurrentProtocol(source), source);
});

test("config migration preserves an explicit DashScope GLM provider", () => {
  const source = {
    providers: {
      glm_5_3: {
        enabled: true,
        used_for_conversation: true,
        api_key: "${DASHSCOPE_API_KEY}",
        base_url: "${DASHSCOPE_API_ADDRESS}",
        model: "ZHIPU/GLM-5.3",
      },
    },
  };
  assert.deepEqual(migrateConfigFileToCurrentProtocol(source), source);
});

test("config repair preserves an explicit DashScope GLM provider over the library default", () => {
  const explicitProvider = {
    enabled: true,
    used_for_conversation: true,
    api_key: "${DASHSCOPE_API_KEY}",
    base_url: "${DASHSCOPE_API_ADDRESS}",
    model: "ZHIPU/GLM-5.3",
    reasoning_effort: "low",
    tool_reasoning_effort: "low",
  };
  const repaired = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.USER,
    baseValues: {
      default_provider: "glm_5_3",
      providers: {
        ["glm_5_3"]: {
          ...explicitProvider,
          api_key: "${ZAI_API_KEY}",
          base_url: "${ZAI_API_ADDRESS}",
          model: "glm-5.3",
        },
      },
    },
    target: {
      default_provider: "glm_5_3",
      providers: { ["glm_5_3"]: explicitProvider },
    },
  });
  assert.deepEqual(repaired.document.providers["glm_5_3"], {
    is_custom: false,
    reasoning_effort: "low",
    tool_reasoning_effort: "low",
    enabled: true,
    used_for_conversation: true,
    api_key: "${DASHSCOPE_API_KEY}",
    base_url: "${DASHSCOPE_API_ADDRESS}",
    model: "ZHIPU/GLM-5.3",
    description: "Z.AI GLM-5.3 reasoning model (official OpenAI-compatible API)",
    supplier: "Zhipu",
    prompt_cache_fields: [],
  });
});

test("config repair uses generic provider structure without repairing custom constrained values", () => {
  const customProvider = {
    enabled: "invalid-type",
    model: "gpt-5.5",
    api_key: "custom-key",
    base_url: "https://custom.example.com/v1",
    description: "custom provider",
    reasoning_effort: "invalid",
    tool_reasoning_effort: "high",
    reasoning_effort_options: ["low", "high"],
    reasoning_effort_parameter: "reasoning_effort",
  };
  const repaired = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.GLOBAL,
    baseValues: {
      default_provider: "CustomGPT",
      providers: { CustomGPT: customProvider },
    },
    target: {
      default_provider: "CustomGPT",
      providers: { CustomGPT: customProvider },
    },
  });

  assert.deepEqual(repaired.document.providers.CustomGPT, {
    ...customProvider,
    is_custom: true,
    supplier: "",
    enabled: true,
    used_for_conversation: true,
    prompt_cache_fields: [],
    multimodal_parsing: { enabled: false, input_modalities: [] },
    multimodal_generation: {
      support_generation: { enabled: false, support_scope: [] },
    },
  });
  assert.equal(repaired.document.providers.CustomGPT.tool_reasoning_effort, "high");
  assert.equal(repaired.document.providers.CustomGPT.description, "custom provider");
  assert.equal(repaired.document.providers.CustomGPT.model, "gpt-5.5");
  assert.equal(repaired.document.providers.customgpt, undefined);
  assert.equal(repaired.document.providers.CustomGPT.reasoning_effort, "invalid");
  assert.deepEqual(
    repaired.report.changes.filter(({ reason }) => reason === "invalid_option_value"),
    [],
  );
  assert.ok(
    repaired.report.changes.some(
      ({ path, reason }) =>
        path === "providers.CustomGPT.enabled" && reason === "invalid_node_value",
    ),
  );
});

test("config repair preserves a valid custom value and restores an invalid value from its template", () => {
  const repaired = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.GLOBAL,
    baseValues: { workspace_root: "/template", workspace_template_path: "/template-default" },
    target: { workspace_root: { invalid: true }, workspace_template_path: "/custom-template" },
  });

  assert.equal(repaired.document.workspace_root, "/template");
  assert.equal(repaired.document.workspace_template_path, "/custom-template");
  assert.deepEqual(repaired.report.changes, [
    {
      path: "workspace_root",
      action: CONFIG_REPAIR_ACTION.RESET_TO_DEFAULT,
      reason: "invalid_node_type",
    },
  ]);
});

test("config repair enforces defaulted, optional, and system-owned node policies", () => {
  const template = {
    default_provider: "primary",
    providers: {
      primary: {
        enabled: true,
        used_for_conversation: true,
        model: "primary-model",
        reasoning_effort: "medium",
        tool_reasoning_effort: "medium",
        reasoning_effort_options: ["low", "medium", "high"],
        reasoning_effort_parameter: "reasoning_effort",
      },
    },
    tools: {
      read_file: { enabled: true },
      execute_native_script: { enabled: true },
    },
  };
  const first = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.USER,
    baseValues: template,
    target: {
      default_provider: "incomplete",
      providers: {
        primary: {
          enabled: false,
          used_for_conversation: true,
          model: "primary-model",
          temperature: 0.4,
        },
        custom: {
          enabled: true,
          model: "custom-model",
          format: "openai_compatible",
          top_p: 0.8,
          cache_control: false,
        },
        incomplete: { model: "missing-format" },
      },
      tools: {
        read_file: { enabled: "false" },
        execute_native_script: { enabled: false },
      },
      context: { customSection: { enabled: true } },
      unknown_root: true,
    },
  });

  assert.equal(CONFIG_NODE_POLICY.USER_CONFIGURABLE, "user_configurable");
  assert.equal(CONFIG_NODE_POLICY.USER_OPTIONAL, "user_optional");
  assert.equal(CONFIG_NODE_POLICY.GLOBAL_ONLY, "global_only");
  assert.equal(first.document.tools.read_file.enabled, true);
  assert.equal(first.document.tools.execute_native_script.enabled, false);
  assert.equal(first.document.providers.primary.temperature, 0.4);
  assert.equal(first.document.providers.primary.enabled, false);
  assert.equal(first.document.providers.custom.top_p, 0.8);
  assert.equal(first.document.providers.custom.cache_control, undefined);
  assert.equal(first.document.providers.incomplete.model, "missing-format");
  assert.equal("format" in first.document.providers.incomplete, false);
  assert.equal(first.document.default_provider, "incomplete");
  assert.equal(first.document.context, undefined);
  assert.equal(first.document.session, undefined);
  assert.equal(first.document.unknown_root, undefined);
  assert.equal(
    first.report.changes.some(({ path }) => path === "tools.execute_native_script"),
    false,
  );
  assert.equal(JSON.stringify(first.report).includes("custom-model"), false);

  const unsupportedFormat = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.USER,
    baseValues: template,
    target: {
      ...template,
      providers: {
        ...template.providers,
        removed: { model: "qwen", format: "dashscope" },
      },
    },
  });
  assert.equal(unsupportedFormat.document.providers.removed.model, "qwen");
  assert.equal("format" in unsupportedFormat.document.providers.removed, false);

  const repairedKnownLegacy = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.USER,
    baseValues: template,
    target: {
      ...template,
      providers: {
        ...template.providers,
        gpt_5_4: {
          enabled: true,
          model: "gpt-5.4",
          format: "unsupported_transport",
          api_key: "${CUSTOM_KEY}",
        },
      },
    },
  });
  assert.ok(repairedKnownLegacy.document.providers.gpt_5_4);
  assert.equal("format" in repairedKnownLegacy.document.providers.gpt_5_4, false);
  assert.equal(repairedKnownLegacy.document.providers.gpt_5_4.api_key, "${CUSTOM_KEY}");

  const second = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.USER,
    baseValues: template,
    target: first.document,
  });
  assert.equal(second.report.changed, false);
  assert.deepEqual(second.document, first.document);
});

test("global repair preserves supported optional runtime nodes without adding missing ones", () => {
  const template = { preferences: { language: "zh-CN" } };
  const missing = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.GLOBAL,
    baseValues: template,
    target: template,
  });
  assert.equal(missing.document.memory, undefined);
  assert.equal(missing.report.changed, false);

  const configured = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.GLOBAL,
    baseValues: template,
    target: {
      ...template,
      memory: { summarizeTimeoutMs: 5000, postprocess_async: false },
    },
  });
  assert.deepEqual(configured.document.memory, {
    summarizeTimeoutMs: 5000,
    postprocess_async: false,
  });
  assert.equal(configured.report.changed, false);
});
