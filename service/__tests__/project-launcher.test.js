/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { resolveModelLibraryProvider } from "@noobot/model-protocol";
import { execFile } from "node:child_process";
import fs, { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { promisify } from "node:util";
import {
  ensureWorkspaceConfigParamsCatalog,
  syncUserConfigs,
} from "../scripts/project-launcher/config-sync.js";
import {
  listConversationModelOptions,
  parseTemplateVariableName,
  resolveLibraryModelKey,
} from "../scripts/project-launcher/provider.js";

const execFileAsync = promisify(execFile);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const launcherPath = path.resolve(testDir, "../scripts/project-launcher.js");

test("config synchronization propagates a workspace scan failure and can retry after repair", async (t) => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "noobot-config-scan-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const failure = Object.assign(new Error("workspace scan blocked"), { code: "ENOTDIR" });
  const readDirectory = fs.readdir.bind(fs);
  const fault = t.mock.method(fs, "readdir", async (directory, options) => {
    if (directory === workspace) throw failure;
    return readDirectory(directory, options);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(
      syncUserConfigs({ workspaceRootAbsolutePath: workspace }),
      (error) => error === failure,
    );
  } finally {
    fault.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(await fs.readdir(workspace), []);
  await syncUserConfigs({ workspaceRootAbsolutePath: workspace });
});

test("project launcher offers only conversation models from the model library", () => {
  const keys = listConversationModelOptions().map((option) => option.key);
  assert.ok(keys.includes("gpt_6_1_sol"));
  assert.ok(keys.includes("qwen3_7_max"));
  assert.equal(keys.includes("gpt_image_2_5_flare"), false);
  assert.equal(resolveLibraryModelKey("qwen3_7_max"), "qwen3_7_max");
  assert.equal(resolveLibraryModelKey("Kimi-K3"), "kimi_k3");
  assert.equal(resolveLibraryModelKey("gpt-image-2.5-flare"), "");
  assert.equal(resolveLibraryModelKey("not-a-library-model"), "");
  assert.equal(parseTemplateVariableName("${DASHSCOPE_API_KEY}"), "DASHSCOPE_API_KEY");
  assert.equal(parseTemplateVariableName("plain-value"), "");
});

const minimalGlobalExample = {
  workspace_root: "../workspace",
  workspace_template_path: "../user-template/default-user",
  preferences: {
    language: "zh-CN",
  },
  tools: {
    do_search_web: {
      search_engine: {
        endpoints: {
          search: {
            url: "${WEB_SEARCH_ENGINE_SEARCH_ADDRESS}",
          },
        },
      },
    },
  },
  providers: {
    gpt_6_2_sol: {
      enabled: true,
      used_for_conversation: true,
      api_key: "${OPENAI_API_KEY}",
      base_url: "${OPENAI_API_ADDRESS}",
      model: "gpt-6.2-sol",
      reasoning_effort: "medium",
      tool_reasoning_effort: "medium",
      reasoning_effort_options: ["low", "medium", "high"],
      reasoning_effort_parameter: "reasoning_effort",
      multimodal_parsing: {
        enabled: true,
        input_modalities: ["audio", "document", "image", "video"],
      },
      multimodal_generation: {
        support_generation: {
          enabled: true,
          support_scope: ["image"],
          api_type: "openai_images",
        },
      },
    },
  },
};

async function writeJson(filePath, payload) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function makeServiceRoot() {
  const serviceRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-project-launcher-"));
  await writeJson(
    path.join(serviceRoot, "config", "global.config.example.json"),
    minimalGlobalExample,
  );
  return serviceRoot;
}

async function runLauncher(serviceRoot, { env = {}, args = [] } = {}) {
  return execFileAsync(process.execPath, [launcherPath, ...args], {
    cwd: serviceRoot,
    env: {
      ...process.env,
      NOOBOT_GLOBAL_CONFIG_PATH: "",
      NOOBOT_SETUP_LANG: "en",
      ...env,
    },
  });
}

test("project launcher preserves invalid workspace params and recovers after correction", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  await writeJson(path.join(serviceRoot, "config/global.config.json"), {
    ...minimalGlobalExample,
    workspace_root: "./workspace",
  });
  const paramsPath = path.join(serviceRoot, "workspace/config-params.json");
  await writeJson(paramsPath, {});
  for (const source of [
    '{"values":{"API_KEY":"never-log-secret"} trailing',
    "null",
    "[]",
    '{"values":false}',
    '{"descriptions":null}',
    '{"values":{"API_KEY":{"nested":"never-log-secret"}}}',
    '{"values":{"API_KEY":["never-log-secret"]}}',
    '{"values":{"API_KEY":null}}',
    '{"values":{"API_KEY":false}}',
    '{"descriptions":{"API_KEY":42}}',
  ]) {
    await writeFile(paramsPath, source);
    await assert.rejects(runLauncher(serviceRoot), (error) => {
      assert.match(error.stderr, /INVALID_CONFIG_(PARAM_)?DOCUMENT/);
      assert.equal(error.stderr.includes("never-log-secret"), false);
      return true;
    });
    assert.equal(await readFile(paramsPath, "utf8"), source);
  }
  await writeJson(paramsPath, {
    values: { API_KEY: "kept" },
    descriptions: { API_KEY: "Credential" },
  });
  await runLauncher(serviceRoot);
  const corrected = await readFile(paramsPath, "utf8");
  assert.equal(JSON.parse(corrected).values.API_KEY, "kept");
  assert.equal(JSON.parse(corrected).descriptions.API_KEY, "Credential");
  await runLauncher(serviceRoot);
  assert.equal(await readFile(paramsPath, "utf8"), corrected);
});

test("project launcher isolates invalid user params, continues other users, and resumes after correction", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  await writeJson(path.join(serviceRoot, "config/global.config.json"), {
    ...minimalGlobalExample,
    workspace_root: "./workspace",
  });
  for (const userId of ["aaa", "zzz"]) {
    await writeJson(path.join(serviceRoot, "workspace", userId, "config.json"), {});
  }
  const paramsPath = path.join(serviceRoot, "workspace/aaa/config-params.json");
  await writeJson(paramsPath, {});
  for (const source of [
    '{"values":{"API_KEY":"never-log-secret"} trailing',
    "null",
    "[]",
    '{"values":false}',
    '{"descriptions":null}',
    '{"values":{"API_KEY":{"nested":"never-log-secret"}}}',
    '{"values":{"API_KEY":["never-log-secret"]}}',
    '{"values":{"API_KEY":null}}',
    '{"values":{"API_KEY":false}}',
    '{"descriptions":{"API_KEY":42}}',
  ]) {
    await writeFile(paramsPath, source);
    const result = await runLauncher(serviceRoot);
    assert.match(result.stderr, /config-diagnostic/);
    assert.match(result.stderr, /aaa.*config-params.json/);
    assert.equal(result.stderr.includes("never-log-secret"), false);
    assert.equal(await readFile(paramsPath, "utf8"), source);
    assert.equal(await exists(path.join(serviceRoot, "workspace/zzz/config-params.json")), true);
  }
  await writeJson(paramsPath, { values: { API_KEY: "kept" } });
  assert.doesNotMatch((await runLauncher(serviceRoot)).stderr, /INVALID_CONFIG_(PARAM_)?DOCUMENT/);
  assert.equal((await readJson(paramsPath)).values.API_KEY, "kept");
});

test("project launcher explicit params use protocol validation before any write", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  const workspaceRootAbsolutePath = path.join(serviceRoot, "workspace");
  const globalConfigPath = path.join(serviceRoot, "config/global.config.json");
  const paramsPath = path.join(workspaceRootAbsolutePath, "config-params.json");
  await writeJson(globalConfigPath, minimalGlobalExample);
  await writeJson(paramsPath, { values: { API_KEY: "original" } });
  const original = await readFile(paramsPath, "utf8");
  for (const explicitEntries of [
    null,
    false,
    [],
    { API_KEY: {} },
    { API_KEY: null },
    { API_KEY: false },
    { "bad key": "x" },
  ]) {
    await assert.rejects(
      ensureWorkspaceConfigParamsCatalog({
        workspaceRootAbsolutePath,
        globalConfigPath,
        explicitEntries,
      }),
      { code: "INVALID_CONFIG_PARAM_DOCUMENT" },
    );
    assert.equal(await readFile(paramsPath, "utf8"), original);
  }
  await ensureWorkspaceConfigParamsCatalog({
    workspaceRootAbsolutePath,
    globalConfigPath,
    explicitEntries: { api_key: "corrected" },
  });
  assert.equal((await readJson(paramsPath)).values.API_KEY, "corrected");
});

test("project launcher uses NOOBOT_GLOBAL_CONFIG_PATH when resolving global config", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  const customConfigPath = path.join(serviceRoot, "custom-config", "global.config.json");
  await writeJson(customConfigPath, {
    workspace_root: "./custom-workspace",
    workspace_template_path: "./custom-template",
    preferences: {
      language: "en-US",
    },
  });

  await runLauncher(serviceRoot, {
    env: {
      NOOBOT_GLOBAL_CONFIG_PATH: customConfigPath,
    },
  });

  const customConfig = await readJson(customConfigPath);
  assert.equal(customConfig.workspace_root, "./custom-workspace");
  assert.equal(customConfig.workspace_template_path, "./custom-template");
  assert.ok(customConfig.providers?.gpt_6_2_sol);
  assert.equal(await exists(path.join(serviceRoot, "config", "global.config.json")), false);
  assert.equal(
    await exists(path.join(serviceRoot, "custom-workspace", "config-params.json")),
    true,
  );
});

test("project launcher initializes a known provider from the model library", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));

  await runLauncher(serviceRoot, {
    env: {
      NOOBOT_MODEL_FORMAT: "openai_compatible",
      NOOBOT_MODEL_NAME: "gpt-6.1-sol",
      NOOBOT_MODEL_API_KEY: "test-key",
      NOOBOT_MODEL_BASE_URL: "https://example.invalid/v1",
      NOOBOT_SETUP_WORKSPACE_ROOT: "./workspace",
    },
  });

  const globalConfig = await readJson(path.join(serviceRoot, "config", "global.config.json"));
  assert.equal(globalConfig.providers?.["gpt_6_1_sol"]?.reasoning_effort, "medium");
  assert.equal(globalConfig.providers?.["gpt_6_1_sol"]?.tool_reasoning_effort, "medium");
  assert.equal(globalConfig.providers.gpt_6_1_sol.api_key, "${OPENAI_API_KEY}");
  assert.equal(globalConfig.providers.gpt_6_1_sol.base_url, "${OPENAI_API_ADDRESS}");
  assert.equal(globalConfig.default_provider, "gpt_6_1_sol");
  assert.equal(globalConfig.security.execution_isolation.mode, "sandbox");
  const params = await readJson(path.join(serviceRoot, "workspace", "config-params.json"));
  assert.equal(params.values.OPENAI_API_KEY, "test-key");
  assert.equal(params.values.OPENAI_API_ADDRESS, "https://example.invalid/v1");
});

test("project launcher falls back to model library config when key and url are empty", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));

  await runLauncher(serviceRoot, {
    env: {
      NOOBOT_MODEL_NAME: "qwen3_7_max",
      NOOBOT_MODEL_API_KEY: "",
      NOOBOT_MODEL_BASE_URL: "",
      NOOBOT_EXECUTION_ISOLATION_MODE: "host",
      NOOBOT_SETUP_WORKSPACE_ROOT: "./workspace",
    },
  });

  const globalConfig = await readJson(path.join(serviceRoot, "config", "global.config.json"));
  const provider = globalConfig.providers.qwen3_7_max;
  assert.equal(provider.model, "qwen3.7-max");
  assert.equal(provider.api_key, "${DASHSCOPE_API_KEY}");
  assert.equal(provider.base_url, "${DASHSCOPE_API_ADDRESS}");
  assert.equal(globalConfig.default_provider, "qwen3_7_max");
  assert.equal(globalConfig.security.execution_isolation.mode, "host");
});

test("project launcher rejects models outside the model library", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));

  await assert.rejects(
    runLauncher(serviceRoot, { env: { NOOBOT_MODEL_NAME: "not-a-library-model" } }),
    (error) => /not in the model library/.test(String(error.stderr || error.message)),
  );
  await assert.rejects(
    runLauncher(serviceRoot, {
      env: { NOOBOT_MODEL_NAME: "gpt_6_1_sol", NOOBOT_EXECUTION_ISOLATION_MODE: "vm" },
    }),
    (error) => /only sandbox or host/.test(String(error.stderr || error.message)),
  );
  assert.equal(await exists(path.join(serviceRoot, "config", "global.config.json")), false);
});

test("project launcher preserves explicit provider reasoning settings during incremental sync", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  const globalConfigPath = path.join(serviceRoot, "config", "global.config.json");
  await writeJson(globalConfigPath, {
    workspace_root: "./workspace",
    workspace_template_path: "./workspace-template",
    super_admin: { user_id: "owner" },
    preferences: { language: "zh-CN" },
    providers: {
      selected_model: {
        enabled: true,
        used_for_conversation: true,
        format: "openai_compatible",
        model: "gpt-5.5",
        reasoning_effort: "medium",
        tool_reasoning_effort: "medium",
      },
    },
  });

  await runLauncher(serviceRoot);

  const globalConfig = await readJson(globalConfigPath);
  assert.equal(globalConfig.providers.selected_model.reasoning_effort, "medium");
  assert.equal(globalConfig.providers.selected_model.tool_reasoning_effort, "medium");
});

test("project launcher resolves canonical snake_case workspace config keys for existing configs", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  await writeJson(path.join(serviceRoot, "config", "global.config.json"), {
    workspace_root: "./canonical-workspace",
    workspace_template_path: "./canonical-template",
    super_admin: {
      user_id: "root-admin",
    },
    preferences: {
      language: "zh-CN",
    },
  });

  await runLauncher(serviceRoot);

  assert.equal(
    await exists(path.join(serviceRoot, "canonical-workspace", "config-params.json")),
    true,
  );
  assert.equal(await exists(path.join(serviceRoot, "workspace", "config-params.json")), false);
});

test("project launcher recursively adds new global nodes without replacing configured values", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  const examplePath = path.join(serviceRoot, "config", "global.config.example.json");
  const example = await readJson(examplePath);
  example.security = {
    execution_isolation: {
      mode: "sandbox",
      sandbox: {
        provider: "docker",
        scope: "user",
        image: "example/default-image",
        mounts: [],
      },
    },
  };
  example.super_admin = {
    user_id: "admin",
    connect_code: "change-your-connect-code",
  };
  example.streaming = { enabled: true, transport: "sse" };
  example.tools.execute_script = { enabled: true };
  example.multimodal = {
    parsing: {
      default_models: {
        audio: "gemini_3_7_flash",
        video: "gemini_3_7_flash",
        image: "gpt_6_2_sol",
        document: "gemini_3_7_flash",
      },
    },
    generation: { default_models: { image: "gpt_image_2_5_flare" } },
  };
  await writeJson(examplePath, example);
  await writeJson(path.join(serviceRoot, "config", "global.config.json"), {
    workspace_root: "./workspace",
    workspace_template_path: "./default-template",
    preferences: { language: "en-US" },
    security: {
      execution_isolation: {
        mode: "host",
        sandbox: {
          scope: "global",
          mounts: [{ source: "/srv/custom", target: "/custom" }],
        },
      },
    },
    super_admin: {
      user_id: "owner",
      connect_code: "configured-secret",
    },
    attachments: {
      attachment_models: { image: "legacy" },
      limits: { max_file_size_bytes: 4096 },
    },
    session: {
      use_last_running_task_range: false,
      use_last_completed_task_range: false,
    },
    tools: {
      set_skill_task: { enabled: true },
      execute_script: {
        enabled: true,
        sandbox_mode: true,
        sandbox_provider: { default: "docker" },
      },
    },
    streaming: { enabled: false },
  });

  await runLauncher(serviceRoot);

  const config = await readJson(path.join(serviceRoot, "config", "global.config.json"));
  assert.equal(config.security.execution_isolation.mode, "host");
  assert.equal(config.security.execution_isolation.sandbox.scope, "global");
  assert.deepEqual(config.security.execution_isolation.sandbox.mounts, [
    { source: "/srv/custom", target: "/custom" },
  ]);
  assert.equal(config.security.execution_isolation.sandbox.provider, "docker");
  assert.equal(config.security.execution_isolation.sandbox.image, "example/default-image");
  assert.equal(config.super_admin.user_id, "owner");
  assert.equal(config.super_admin.connect_code, "configured-secret");
  assert.equal(config.streaming, undefined);
  assert.equal(config.attachments, undefined);
  assert.equal(config.session, undefined);
  assert.equal(Object.hasOwn(config.tools, "set_skill_task"), false);
  assert.deepEqual(config.tools.execute_script, { enabled: true });
  assert.equal(config.multimodal.parsing.default_models.document, "gemini_3_7_flash");
  assert.equal(config.multimodal.generation.default_models.image, "gpt_image_2_5_flare");
});

test("project launcher rejects malformed global JSON without replacing it or logging secrets", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  const examplePath = path.join(serviceRoot, "config", "global.config.example.json");
  const example = await readJson(examplePath);
  example.workspace_root = "./workspace";
  example.workspace_template_path = "./default-template";
  await writeJson(examplePath, example);
  const globalConfigPath = path.join(serviceRoot, "config", "global.config.json");
  await writeFile(globalConfigPath, '{"api_key":"must-not-appear-in-log" trailing', "utf8");

  await assert.rejects(runLauncher(serviceRoot), (error) => {
    assert.match(error.stderr, /INVALID_CONFIG_DOCUMENT/);
    assert.equal(error.stderr.includes("must-not-appear-in-log"), false);
    return true;
  });
  assert.equal(
    await readFile(globalConfigPath, "utf8"),
    '{"api_key":"must-not-appear-in-log" trailing',
  );
});

test("project launcher repairs user configs from the global config without template files", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  await writeJson(path.join(serviceRoot, "config", "global.config.json"), {
    ...minimalGlobalExample,
    workspace_root: "./workspace",
    preferences: { language: "en-US" },
  });
  const userRoot = path.join(serviceRoot, "workspace", "alice");
  await writeJson(path.join(userRoot, "config.json"), {
    preferences: { language: "zh-CN" },
    unknown_legacy_node: { value: true },
  });

  await runLauncher(serviceRoot);

  const userConfig = await readJson(path.join(userRoot, "config.json"));
  assert.equal(userConfig.preferences.language, "en-US");
  assert.equal(Object.hasOwn(userConfig, "unknown_legacy_node"), false);
  assert.equal(Object.hasOwn(userConfig, "workspace_root"), false);
  assert.equal(await exists(path.join(userRoot, "config.example.json")), false);
  assert.equal(await exists(path.join(userRoot, "config-params.json")), true);

  await runLauncher(serviceRoot);
  assert.deepEqual(await readJson(path.join(userRoot, "config.json")), userConfig);
});

test("project launcher isolates malformed user JSON and resumes after correction", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  await writeJson(path.join(serviceRoot, "config/global.config.json"), {
    ...minimalGlobalExample,
    workspace_root: "./workspace",
  });
  const brokenPath = path.join(serviceRoot, "workspace/aaa/config.json");
  const otherPath = path.join(serviceRoot, "workspace/zzz/config.json");
  await writeJson(brokenPath, {});
  await writeFile(brokenPath, '{"api_key":"user-secret" trailing');
  await writeJson(otherPath, {});
  const result = await runLauncher(serviceRoot);
  assert.match(result.stderr, /INVALID_CONFIG_DOCUMENT/);
  assert.equal(result.stderr.includes("user-secret"), false);
  assert.equal(await readFile(brokenPath, "utf8"), '{"api_key":"user-secret" trailing');
  assert.equal((await readJson(otherPath)).preferences.language, "zh-CN");
  await writeJson(brokenPath, {});
  assert.doesNotMatch((await runLauncher(serviceRoot)).stderr, /INVALID_CONFIG_DOCUMENT/);
});

test("project launcher blocks invalid security configuration without rewriting the file", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  const configPath = path.join(serviceRoot, "config/global.config.json");
  for (const security of [
    false,
    { execution_isolation: { mode: "invalid" } },
    { trusted_directories: 5 },
  ]) {
    await writeJson(configPath, { ...minimalGlobalExample, security });
    const original = await readFile(configPath, "utf8");
    await assert.rejects(runLauncher(serviceRoot), (error) => {
      assert.match(error.stderr, /INVALID_SECURITY_CONFIG/);
      return true;
    });
    assert.equal(await readFile(configPath, "utf8"), original);
  }
});

test("project launcher isolates a failed user migration, preserves the file and recovers after correction", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  const globalConfig = { ...minimalGlobalExample, workspace_root: "./workspace" };
  await writeJson(path.join(serviceRoot, "config/global.config.example.json"), globalConfig);
  await writeJson(path.join(serviceRoot, "config/global.config.json"), globalConfig);
  const brokenPath = path.join(serviceRoot, "workspace/aaa/config.json");
  const otherPath = path.join(serviceRoot, "workspace/zzz/config.json");
  await writeJson(brokenPath, { model_library_version: "invalid", default_provider: "retained" });
  await writeJson(otherPath, {});
  const original = await readFile(brokenPath, "utf8");
  const first = await runLauncher(serviceRoot);
  assert.match(first.stderr, /INVALID_MODEL_LIBRARY_CONFIG/);
  assert.equal(await readFile(brokenPath, "utf8"), original);
  assert.equal((await readJson(otherPath)).preferences.language, "zh-CN");
  assert.match((await runLauncher(serviceRoot)).stderr, /INVALID_MODEL_LIBRARY_CONFIG/);
  await writeJson(brokenPath, {});
  assert.doesNotMatch((await runLauncher(serviceRoot)).stderr, /INVALID_MODEL_LIBRARY_CONFIG/);
});

test("project launcher preserves invalid tool identities and continues until the user corrects them", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  const globalConfig = {
    ...minimalGlobalExample,
    workspace_root: "./workspace",
    tools: { bindings: { read_file: { bindingName: "bad.name" } } },
  };
  await writeJson(
    path.join(serviceRoot, "config/global.config.example.json"),
    minimalGlobalExample,
  );
  await writeJson(path.join(serviceRoot, "config/global.config.json"), globalConfig);
  const userPath = path.join(serviceRoot, "workspace/admin/config.json");
  await writeJson(userPath, {});
  const first = await runLauncher(serviceRoot);
  assert.match(first.stderr, /INVALID_TOOL_BINDING_CONFIG/);
  const configPath = path.join(serviceRoot, "config/global.config.json");
  const stored = await readJson(configPath);
  assert.equal(stored.tools.bindings.read_file.bindingName, "bad.name");
  stored.tools.bindings.read_file.bindingName = "corrected_read";
  await writeJson(configPath, stored);
  const user = await readJson(userPath);
  assert.equal(user.tools.bindings.read_file.bindingName, "bad.name");
  user.tools.bindings.read_file.bindingName = "corrected_read";
  await writeJson(userPath, user);
  assert.doesNotMatch((await runLauncher(serviceRoot)).stderr, /INVALID_TOOL_BINDING_CONFIG/);
});

test("project launcher preserves invalid model choices, continues other users and reports until corrected", async (t) => {
  const serviceRoot = await makeServiceRoot();
  t.after(() => rm(serviceRoot, { recursive: true, force: true }));
  const globalConfig = {
    ...minimalGlobalExample,
    workspace_root: "./workspace",
    multimodal: {
      parsing: { default_models: { document: "gemini_3_7_flash", image: "gpt_6_1_sol" } },
    },
    providers: {
      gpt_6_2_sol: resolveModelLibraryProvider("gpt_6_2_sol"),
      gemini_3_7_flash: resolveModelLibraryProvider("gemini_3_7_flash"),
      gpt_6_1_sol: resolveModelLibraryProvider("gpt_6_1_sol"),
    },
  };
  await writeJson(path.join(serviceRoot, "config/global.config.example.json"), globalConfig);
  await writeJson(path.join(serviceRoot, "config/global.config.json"), globalConfig);
  const userPath = path.join(serviceRoot, "workspace/admin/config.json");
  const otherUserPath = path.join(serviceRoot, "workspace/other/config.json");
  await writeJson(otherUserPath, { preferences: { language: "invalid-enum" } });
  await writeJson(userPath, {
    model_library_version: 1,
    default_provider: "gpt_6_1_sol",
    multimodal: { parsing: { default_models: { document: "gpt_6_1_sol", image: "gpt_6_1_sol" } } },
  });
  const { stderr } = await runLauncher(serviceRoot);
  const user = await readJson(userPath);
  assert.equal(user.default_provider, "gpt_6_1_sol");
  assert.equal(user.multimodal.parsing.default_models.document, "gpt_6_1_sol");
  assert.equal(user.multimodal.parsing.default_models.image, "gpt_6_1_sol");
  assert.match(stderr, /MODEL_REFERENCE_CAPABILITY_MISMATCH/);
  assert.equal((await readJson(otherUserPath)).preferences.language, "zh-CN");
  const before = await readFile(userPath, "utf8");
  const repeated = await runLauncher(serviceRoot);
  assert.match(repeated.stderr, /MODEL_REFERENCE_CAPABILITY_MISMATCH/);
  assert.equal(await readFile(userPath, "utf8"), before);
  user.multimodal.parsing.default_models.document = "gemini_3_7_flash";
  await writeJson(userPath, user);
  const corrected = await runLauncher(serviceRoot);
  assert.doesNotMatch(corrected.stderr, /MODEL_REFERENCE_CAPABILITY_MISMATCH/);
});
