/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { normalizeKnownConfigKeys } from "@noobot/agent-config-protocol";
import { resolveConfiguredWorkspaceRoot } from "@noobot/runtime-topology-protocol/workspace-root";
import {
  DOCKER_TEST_SERVICE_ORIGIN,
  MCP_TEST_SERVICE,
  WEATHER_FIXTURE_PATH,
} from "../mcp-test-service/config.mjs";
import { MOCK_MODEL } from "../mock-model-service/scenario.mjs";
import { BUILTIN_TOOL_IDS } from "../../agent/src/tools/constants/index.js";
import { createWorkspacePathService } from "../../service/services/workspace-path-service.js";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import { pluginRuntimeParamKey } from "@noobot/plugin-protocol";
import {
  createDefaultRuntimeParamsDocument,
  RUNTIME_PARAMS_SCHEMA_VERSION,
} from "@noobot/shared/runtime-params";
import { HARNESS_RUNTIME_PROFILE } from "../../client/noobot-chat/tests/e2e/protocol/fixtures/harness-runtime-profile.js";

const execFileAsync = promisify(execFile);

test("Docker workspace refresh isolates MCP configuration and preserves runtime evidence", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "noobot-e2e-workspace-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = path.join(directory, "source");
  const target = path.join(directory, "target");
  const globalPath = path.join(directory, "global.config.json");
  await mkdir(path.join(source, "admin"), { recursive: true });
  await mkdir(path.join(target, "admin", "runtime"), { recursive: true });
  const sourceConfig = JSON.stringify({
    mcp_servers: { remote: { baseUrl: "https://example.com" } },
    tools: {
      bindings: { read_file: { bindingName: "nb_read_file" } },
      do_search_web: { mode: "model_web_search", model_web_search: { model: "source-user" } },
    },
  });
  const sourceGlobal = {
    super_admin: { user_id: "admin" },
    workspace_root: path.join(directory, "outside-container", "workspace"),
    workspace_template_path: path.join(directory, "outside-container", "template"),
    partitionSessionStorage: { journalLimits: { batchWaitMs: 2 } },
    tools: {
      do_search_web: { mode: "model_web_search", model_web_search: { model: "source-global" } },
    },
  };
  const example = JSON.parse(
    await readFile(
      new URL("../../service/config/global.config.example.json", import.meta.url),
      "utf8",
    ),
  );
  await writeFile(globalPath, JSON.stringify(sourceGlobal));
  await writeFile(path.join(source, "user.json"), JSON.stringify({ users: [{ userId: "admin" }] }));
  await writeFile(path.join(source, "admin", "config.json"), sourceConfig);
  const evidencePath = path.join(target, "admin", "runtime", "evidence.json");
  await writeFile(evidencePath, "preserve-session-and-audit");
  const prepareScript = path.join(import.meta.dirname, "prepare-workspace.mjs");
  const runtimeFile = WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE;
  const originalRuntime = JSON.stringify({
    ...createDefaultRuntimeParamsDocument(),
    schemaVersion: 3,
  });
  await writeFile(path.join(source, runtimeFile), originalRuntime);
  for (let pass = 0; pass < 2; pass += 1) {
    await execFileAsync(
      process.execPath,
      [prepareScript, source, target, globalPath, pass === 0 ? "full" : "perf"],
      {
        env: {
          ...process.env,
          NOOBOT_E2E_PERF: String(pass),
          NOOBOT_E2E_MODEL_ALIAS: "selected-e2e-model",
        },
      },
    );
    assert.equal(await readFile(path.join(source, runtimeFile), "utf8"), originalRuntime);
    const runtime = JSON.parse(await readFile(path.join(target, runtimeFile), "utf8"));
    assert.equal(runtime.schemaVersion, RUNTIME_PARAMS_SCHEMA_VERSION);
    assert.deepEqual(
      runtime.overrides,
      pass === 0
        ? {
            "time.tools.foregroundWaitMs": 40000,
            "time.tools.backgroundOverdueMs": 60000,
            "time.tools.managedExecutionDeadlineMs": 600000,
            ...Object.fromEntries(
              Object.entries(HARNESS_RUNTIME_PROFILE).map(([id, value]) => [
                pluginRuntimeParamKey("harness", id),
                value,
              ]),
            ),
          }
        : {},
    );
    for (const file of ["global.config.json", "admin/config.json"]) {
      const configPath = path.join(target, file);
      const config = JSON.parse(await readFile(configPath, "utf8"));
      assert.deepEqual(Object.keys(config.mcp_servers), [MCP_TEST_SERVICE.name]);
      assert.equal(
        config.mcp_servers[MCP_TEST_SERVICE.name].baseUrl,
        `${DOCKER_TEST_SERVICE_ORIGIN}${MCP_TEST_SERVICE.path}`,
      );
      const weather = example.services.weather_service;
      assert.deepEqual(config.services.weather_service, {
        ...weather,
        endpoints: {
          get_weather: {
            ...weather.endpoints.get_weather,
            url: `${DOCKER_TEST_SERVICE_ORIGIN}${WEATHER_FIXTURE_PATH}`,
          },
        },
      });
      if (file === "global.config.json") {
        const serviceDir = path.resolve(import.meta.dirname, "../../service");
        const paths = createWorkspacePathService({
          serviceDir,
          getGlobalConfigRaw: () => normalizeKnownConfigKeys(config),
        });
        assert.equal(
          resolveConfiguredWorkspaceRoot({ globalConfigPath: configPath, serviceDir }),
          source,
        );
        assert.equal(paths.workspaceRootPath(), source);
        assert.equal(
          paths.templateRootPath(),
          path.resolve(serviceDir, example.workspace_template_path),
        );
        assert.deepEqual(
          config.partitionSessionStorage,
          pass === 1 ? example.partitionSessionStorage : sourceGlobal.partitionSessionStorage,
        );
      }
      if (pass === 1) {
        assert.equal(config.providers[MOCK_MODEL.alias].use_responses_api, false);
        assert.deepEqual(Object.keys(config.tools.bindings).sort(), [...BUILTIN_TOOL_IDS].sort());
        assert.equal(config.tools.bindings.read_file.bindingName, "read_file");
      } else {
        assert.equal(config.providers?.[MOCK_MODEL.alias], undefined);
        assert.equal(config.tools.do_search_web.model_web_search.model, "selected-e2e-model");
      }
    }
    assert.equal(await readFile(evidencePath, "utf8"), "preserve-session-and-audit");
    assert.equal(
      await readFile(path.join(target, "admin", "services", "weather-service-handler.js"), "utf8"),
      await readFile(
        new URL(
          "../../user-template/default-user/services/weather-service-handler.js",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    assert.equal(await readFile(path.join(source, "admin", "config.json"), "utf8"), sourceConfig);
    assert.deepEqual(JSON.parse(await readFile(globalPath, "utf8")), sourceGlobal);
  }
});

test("Docker workspace refresh rejects a user without source config.json", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "noobot-e2e-workspace-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = path.join(directory, "source");
  const target = path.join(directory, "target");
  const globalPath = path.join(directory, "global.config.json");
  await mkdir(path.join(source, "admin"), { recursive: true });
  await writeFile(globalPath, JSON.stringify({ super_admin: { user_id: "admin" } }));
  await writeFile(path.join(source, "user.json"), JSON.stringify({ users: [{ userId: "admin" }] }));
  const prepareScript = path.join(import.meta.dirname, "prepare-workspace.mjs");
  await assert.rejects(
    execFileAsync(process.execPath, [prepareScript, source, target, globalPath]),
    (error) => {
      assert.match(error.stderr, /e2e workspace user admin requires admin\/config\.json in source/);
      return true;
    },
  );
});
