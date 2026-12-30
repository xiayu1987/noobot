/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import os from "node:os";
import path from "node:path";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { registerConfigAndTemplateRoutes } from "../../routes/config-template-routes.js";
import { createConfigParamsService } from "../../services/config-params-service.js";
import { createConfigScopeService } from "../../services/config-scope-service.js";
import { createConfigWriteQueue } from "../../services/config-write-queue.js";
import { createRuntimeConfigService } from "../../services/runtime-config-service.js";
import { createServiceBotAccess } from "../../services/service-bot-access.js";
import { withTestServer } from "./session-routes.helpers.js";
import { CONFIG_PARAMS_API } from "@noobot/agent-config-protocol";

for (const scope of ["user", "system"]) {
  const endpoint = `${CONFIG_PARAMS_API}?scope=${scope}`;
  test(`config params HTTP save rejects invalid input without writing and recovers: ${endpoint}`, async (t) => {
    const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "params-route-"));
    t.after(() => rm(workspaceRoot, { recursive: true, force: true }));
    await mkdir(path.join(workspaceRoot, "admin"));
    await writeFile(path.join(workspaceRoot, "admin/config.json"), "{}");
    const params = createConfigParamsService({
      workspaceRootPath: () => workspaceRoot,
      getGlobalConfigRaw: () => ({}),
    });
    const runtime = createParamsRuntime(workspaceRoot, params);
    await runtime.rebuildRuntimeConfig();
    t.after(() => runtime.closeRuntime());
    const translateText = (key) => key;
    let catalogUnavailable = false;
    const scoped = createConfigScopeService({
      runBotOperation: (operation) => operation(),
      runConfigWrite: createConfigWriteQueue(),
      ...params,
      buildConfigParamCatalog(input) {
        if (catalogUnavailable) throw new Error("catalog unavailable");
        return params.buildConfigParamCatalog(input);
      },
      readSystemConfigParams: runtime.readSystemConfigParams,
      saveSystemConfigParams: runtime.saveSystemConfigParams,
      translateText,
    });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.auth = { userId: "admin", role: "super_admin" };
      next();
    });
    registerConfigAndTemplateRoutes(app, {
      ...params,
      ...scoped,
      translateText,
      requireApiKey: (_req, _res, next) => next(),
      requireSuperAdmin: (_req, _res, next) => next(),
    });
    const filePath = path.join(
      workspaceRoot,
      scope === "user" ? "admin" : "",
      "config-params.json",
    );
    await withTestServer(app, async (baseUrl) => {
      const read = async () => (await fetch(`${baseUrl}${endpoint}`)).json();
      const save = (body, revision) =>
        fetch(`${baseUrl}${endpoint}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, revision }),
        });
      let revision;
      if (scope === "system") {
        ({ revision } = await read());
        const missing = await save({ values: { API_KEY: "missing-revision" } });
        assert.equal(missing.status, 400);
        await missing.json();
      }
      for (const field of ["values", "descriptions"]) {
        for (const value of [null, false, 0, "", [], { API_KEY: {} }, { API_KEY: null }]) {
          const response = await save({ [field]: value }, revision);
          assert.equal(response.status, 400);
          assert.equal((await response.json()).errorCode, "INVALID_CONFIG_PARAM_DOCUMENT");
          await assert.rejects(access(filePath), { code: "ENOENT" });
        }
      }
      const first = await save({ values: { API_KEY: "original" } }, revision);
      assert.equal(first.status, 200);
      const originalRevision = (await first.json()).revision;
      const original = await readFile(filePath, "utf8");
      assert.equal((await save({ values: false }, originalRevision)).status, 400);
      assert.equal(await readFile(filePath, "utf8"), original);
      catalogUnavailable = true;
      const response = await save({ values: { API_KEY: "corrected" } }, originalRevision);
      assert.equal(response.status, 200);
      const receipt = await response.json();
      assert.equal(receipt.values.API_KEY, "corrected");
      assert.equal(Object.hasOwn(receipt, "catalog"), false);
      assert.equal(JSON.parse(await readFile(filePath, "utf8")).values.API_KEY, "corrected");
      const unavailable = await fetch(`${baseUrl}${endpoint}`);
      assert.equal(unavailable.status, 500);
      await unavailable.json();
      catalogUnavailable = false;
      const readResponse = await fetch(`${baseUrl}${endpoint}`);
      assert.equal(readResponse.status, 200);
      const readPayload = await readResponse.json();
      assert.equal(readPayload.scope, scope);
      assert.equal(readPayload.revision, receipt.revision);
      assert.equal(readPayload.values.API_KEY, "corrected");
    });
  });
}

function createParamsRuntime(pluginRootDir, params) {
  let bot = null;
  const getBot = () => bot;
  const access = createServiceBotAccess({ getBot });
  return createRuntimeConfigService({
    ...params,
    startupContext: { paths: { pluginRootDir } },
    runConfigWrite: createConfigWriteQueue(),
    globalConfigBuilder: {
      loadRawConfig: async () => ({}),
      build: async () => ({ rawConfig: {}, persistedConfig: {}, resolvedConfig: {} }),
    },
    BotManager: class {
      close() {}
    },
    createSessionRuntime: () => assert.fail("No storage assembly expected"),
    now: () => "2026-11-20T00:00:00.000Z",
    connectorAccessPort: { access() {}, listUserConnectors() {} },
    getBot,
    setBot: (next) => {
      bot = next;
    },
    setGlobalConfigRaw() {},
    setGlobalConfig() {},
    retainBackgroundTask: access.retainBackgroundTask,
    withBotRetirement: access.withRetirement,
    isBotRetirementFailed: access.isRetirementFailed,
  });
}
