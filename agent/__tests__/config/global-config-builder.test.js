/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { createGlobalConfigBuilder } from "../../src/config/core/global-config-builder.js";

function memorySource(loadRawConfig) {
  return { name: "memory-source", loadRawConfig };
}

test("global config applies the same structural validation to disk and edited documents", async () => {
  for (const document of [
    { workspace_root: 123 },
    { attachments: { max_file_count: 1.5 } },
    { preferences: { language: "invalid" } },
    { providers: { custom: { model: 123 } } },
    { providers: { custom: { model: "custom", temparature: 0.5 } } },
    { providers: { custom: { model: "custom", adapterId: "override" } } },
  ]) {
    const builder = createGlobalConfigBuilder({ source: memorySource(async () => document) });
    for (const options of [{}, { document }]) {
      await assert.rejects(builder.build(options), /Invalid configuration value/);
    }
  }
});

test("global config validates after migrations and preserves templates and number precision", async () => {
  const document = {
    preferences: { language: "old" },
    providers: {
      custom: {
        model: "custom-model",
        reasoning_effort_parameter: "reasoning_effort",
        reasoning_effort_options: [],
        sampling_fields: ["temperature"],
        temperature: 0.123456,
      },
    },
  };
  const builder = createGlobalConfigBuilder({
    source: memorySource(async () => document),
    migrations: [
      {
        name: "language-template",
        migrate: ({ config }) => ({
          ...config,
          preferences: { language: "${LANGUAGE}" },
        }),
      },
    ],
  });
  const disk = await builder.build({ configParams: { LANGUAGE: "en-US" }, env: {} });
  const edited = await builder.build({ document, configParams: { LANGUAGE: "en-US" }, env: {} });
  assert.deepEqual(edited, disk);
  assert.equal(edited.persistedConfig.preferences.language, "${LANGUAGE}");
  assert.equal(edited.resolvedConfig.preferences.language, "en-US");
  assert.equal(edited.resolvedConfig.providers.custom.temperature, 0.123456);
});

test("global config builds with missing optional credentials and preserves editable templates", async () => {
  const reasoning = {
    reasoning_effort_parameter: "reasoning_effort",
    reasoning_effort_options: ["none", "low", "medium", "high"],
  };
  const builder = createGlobalConfigBuilder({
    source: memorySource(async () => ({
      providers: {
        gemini: { ...reasoning, model: "gemini-3-flash", api_key: "${GEMINI_API_KEY}" },
        configured: { ...reasoning, model: "gpt-5.5", api_key: "${CONFIGURED_API_KEY}" },
      },
      services: { search: { handler: "search", endpoints: {}, api_key: "${SEARCH_API_KEY}" } },
    })),
  });
  const built = await builder.build({
    configParams: { CONFIGURED_API_KEY: "configured-key" },
    env: {},
  });
  assert.equal(built.resolvedConfig.providers.gemini.api_key, "");
  assert.equal(built.resolvedConfig.providers.configured.api_key, "configured-key");
  assert.equal(built.resolvedConfig.services.search.api_key, "");
  assert.equal(built.persistedConfig.providers.gemini.api_key, "${GEMINI_API_KEY}");
});

test("createGlobalConfigBuilder: 支持 source + migrations + validators", async () => {
  let sourceCalled = 0;
  const builder = createGlobalConfigBuilder({
    source: memorySource(async () => {
      sourceCalled += 1;
      return {
        workspaceRoot: "/tmp/workspace",
        provider: {
          apiKey: "${API_KEY}",
        },
      };
    }),
    migrations: [
      {
        name: "set-default-provider",
        migrate: ({ config }) => ({
          ...config,
          defaultProvider: config.defaultProvider || "openai",
        }),
      },
    ],
    validators: [
      {
        name: "workspace-root-required",
        validate: ({ resolvedConfig }) => ({
          ok: Boolean(String(resolvedConfig?.workspaceRoot || "").trim()),
        }),
      },
    ],
  });

  const built = await builder.build({
    configParams: { API_KEY: "k1" },
    env: {},
  });
  assert.equal(sourceCalled, 1);
  assert.equal(built.rawConfig.defaultProvider, "openai");
  assert.equal(built.resolvedConfig.provider.apiKey, "k1");
  assert.equal(built.metadata.source, "memory-source");
  assert.deepEqual(built.metadata.migrations, ["set-default-provider"]);
  assert.deepEqual(built.metadata.warnings, []);
});

test("createGlobalConfigBuilder: configParams 应优先于环境变量，环境变量仅作回退", async () => {
  const builder = createGlobalConfigBuilder({
    source: memorySource(async () => ({
      provider: {
        apiKey: "${API_KEY}",
        baseUrl: "${BASE_URL}",
      },
    })),
  });

  const built = await builder.build({
    configParams: { API_KEY: "configured-key" },
    env: {
      API_KEY: "environment-key",
      BASE_URL: "https://environment.example.com",
    },
  });

  assert.equal(built.resolvedConfig.provider.apiKey, "configured-key");
  assert.equal(built.resolvedConfig.provider.baseUrl, "https://environment.example.com");
});

test("createGlobalConfigBuilder: loadRawConfig(reload=false) 使用缓存副本", async () => {
  let sourceCalled = 0;
  const builder = createGlobalConfigBuilder({
    source: memorySource(async () => {
      sourceCalled += 1;
      return { workspaceRoot: "/tmp/workspace" };
    }),
  });

  const first = await builder.loadRawConfig({ reload: true });
  const second = await builder.loadRawConfig({ reload: false });
  first.workspaceRoot = "/changed";

  assert.equal(sourceCalled, 1);
  assert.equal(second.workspaceRoot, "/tmp/workspace");
});

test("createGlobalConfigBuilder: validator 返回 warning 与失败场景", async () => {
  const builderWithWarning = createGlobalConfigBuilder({
    source: memorySource(async () => ({ workspaceRoot: "/tmp/workspace" })),
    validators: [
      {
        name: "warning-only",
        validate: () => ({ ok: true, warnings: ["config uses fallback defaults"] }),
      },
    ],
  });
  const warningBuilt = await builderWithWarning.build();
  assert.deepEqual(warningBuilt.metadata.warnings, ["config uses fallback defaults"]);

  const builderWithFailure = createGlobalConfigBuilder({
    source: memorySource(async () => ({ workspaceRoot: "" })),
    validators: [
      {
        name: "must-have-workspace-root",
        validate: ({ resolvedConfig }) => ({
          ok: Boolean(String(resolvedConfig?.workspaceRoot || "").trim()),
          error: "workspaceRoot is required",
        }),
      },
    ],
  });

  await assert.rejects(
    () => builderWithFailure.build(),
    (error) =>
      error &&
      String(error.message || "").includes("must-have-workspace-root") &&
      String(error.message || "").includes("workspaceRoot is required"),
  );
});

test("createGlobalConfigBuilder: source 原始 snake_case 配置应由 builder 统一规范化", async () => {
  const builder = createGlobalConfigBuilder({
    source: memorySource(async () => ({
      workspace_root: "/tmp/workspace",
      default_provider: "openai",
    })),
    validators: [
      {
        name: "workspace-root-normalized",
        validate: ({ resolvedConfig }) => ({
          ok: resolvedConfig.workspaceRoot === "/tmp/workspace",
        }),
      },
    ],
  });

  const built = await builder.build();
  assert.equal(built.rawConfig.workspaceRoot, "/tmp/workspace");
  assert.equal(built.rawConfig.defaultProvider, "openai");
});

test("createGlobalConfigBuilder: 可信目录只由配置协议规范化并由路径协议校验", async () => {
  const valid = createGlobalConfigBuilder({
    source: memorySource(async () => ({
      security: {
        trusted_directories: ["/srv/project"],
        path_policy: { roles: { super_admin: { host: { denied_roots: ["/private"] } } } },
      },
    })),
  });
  const built = await valid.build();
  assert.deepEqual(built.resolvedConfig.security.trustedDirectories, ["/srv/project"]);
  assert.deepEqual(built.resolvedConfig.security.pathPolicy.roles.superAdmin.host.deniedRoots, [
    "/private",
  ]);

  const relative = createGlobalConfigBuilder({
    source: memorySource(async () => ({ security: { trusted_directories: ["relative/path"] } })),
  });
  await assert.rejects(() => relative.build(), /must be absolute/);

  const ambiguous = createGlobalConfigBuilder({
    source: memorySource(async () => ({
      security: { trusted_directories: ["*", "/srv/project"] },
    })),
  });
  await assert.rejects(() => ambiguous.build(), /cannot be combined/);
});

test("createGlobalConfigBuilder: 错误安全配置��得被静默替换", async () => {
  const invalidSecurity = createGlobalConfigBuilder({
    source: memorySource(async () => ({ security: "disabled" })),
  });
  await assert.rejects(() => invalidSecurity.build(), /security config must be an object/);

  const invalidPathPolicy = createGlobalConfigBuilder({
    source: memorySource(async () => ({
      security: { path_policy: { capabilities: { "file.read": { host_requires_role: "any" } } } },
    })),
  });
  await assert.rejects(() => invalidPathPolicy.build(), /hostRequiresRole must be one of/);
});

test("createGlobalConfigBuilder: providers 只通过唯一 ModelSpec 规范化入口", async () => {
  const builder = createGlobalConfigBuilder({
    source: memorySource(async () => ({
      providers: {
        main: {
          model: "gpt-5.5",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
          sampling_fields: ["temperature"],
        },
        unselected: {
          model: "gpt-5.5",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
          temperature: 0.3,
        },
      },
    })),
  });

  const built = await builder.build();
  assert.equal(built.rawConfig.providers.main.alias, "main");
  assert.equal(built.rawConfig.providers.main.temperature, 0.7);
  assert.equal(built.rawConfig.providers.main.top_p, undefined);
  assert.deepEqual(built.rawConfig.providers.unselected.sampling_fields, []);
  assert.equal("temperature" in built.rawConfig.providers.unselected, false);
});

test("createGlobalConfigBuilder: provider 无需 format 也通过唯一 ModelSpec 入口规范化", async () => {
  const legacyAlias = ["GLM", "5", "1"].join("_");
  const builder = createGlobalConfigBuilder({
    source: memorySource(async () => ({
      defaultProvider: "current",
      providers: {
        current: {
          model: "gpt-5.4",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
        },
        [legacyAlias]: {
          enabled: true,
          used_for_conversation: true,
          api_key: "${DASHSCOPE_API_KEY}",
          base_url: "${DASHSCOPE_API_ADDRESS}",
          model: "ZHIPU/GLM-5.1",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
        },
      },
    })),
  });

  const built = await builder.build({
    configParams: {
      DASHSCOPE_API_KEY: "configured-key",
      DASHSCOPE_API_ADDRESS: "https://dashscope.example.com/compatible-mode/v1",
    },
  });

  assert.equal(built.resolvedConfig.providers.current.model, "gpt-5.4");
  assert.equal(built.resolvedConfig.providers[legacyAlias].model, "ZHIPU/GLM-5.1");
  assert.equal(built.resolvedConfig.providers[legacyAlias].modelFamily, "glm");
  assert.equal(built.resolvedConfig.providers[legacyAlias].adapterId, "openai-compatible");
});

test("createGlobalConfigBuilder: custom provider facts do not resolve from the library by model", async () => {
  const builder = createGlobalConfigBuilder({
    source: memorySource(async () => ({
      providers: {
        custom_gpt: {
          model: "gpt-5.5",
          api_key: "key",
          base_url: "https://api.example.com/v1",
          description: "custom provider",
          reasoning_effort_options: ["low", "high"],
          reasoning_effort: "high",
          tool_reasoning_effort: "low",
          reasoning_effort_parameter: "reasoning_effort",
        },
      },
    })),
  });

  const built = await builder.build();
  const provider = built.rawConfig.providers.custom_gpt;
  assert.deepEqual(provider.reasoning_effort_options, ["low", "high"]);
  assert.equal(provider.reasoning_effort, "high");
  assert.equal(provider.tool_reasoning_effort, "low");
  assert.equal(provider.reasoning_effort_parameter, "reasoning_effort");
  assert.equal(provider.description, "custom provider");
});

test("createGlobalConfigBuilder: derives runtime identities from declared model configuration", async () => {
  const builder = createGlobalConfigBuilder({
    source: memorySource(async () => ({
      providers: {
        configured: {
          model: "gpt-4",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
        },
      },
    })),
  });

  const built = await builder.build();
  assert.equal(built.rawConfig.providers.configured.providerId, undefined);
  assert.equal(built.rawConfig.providers.configured.operatorId, "generic");
  assert.equal(built.rawConfig.providers.configured.adapterId, "openai-compatible");
});
