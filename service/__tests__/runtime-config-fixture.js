/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConfigParamsService } from "../services/config-params-service.js";
import { createConfigWriteQueue } from "../services/config-write-queue.js";
import { createRuntimeConfigService } from "../services/runtime-config-service.js";
import { createServiceBotAccess } from "../services/service-bot-access.js";

export async function createRuntimeConfigFixture(
  t,
  previous = null,
  { beforeBuild, beforeWrite, builder } = {},
) {
  const pluginRootDir = await mkdtemp(join(tmpdir(), "runtime-rebuild-"));
  t.after(() => rm(pluginRootDir, { recursive: true, force: true }));
  const state = { bot: previous, raw: null, resolved: null };
  const getBot = () => state.bot;
  const access = createServiceBotAccess({ getBot });
  const candidates = [];
  const publications = [];
  let builds = 0;
  let failBuild = null;
  let failCandidate = null;
  const params = createConfigParamsService({
    workspaceRootPath: () => pluginRootDir,
    getGlobalConfigRaw: () => state.raw,
  });
  const createSessionRuntime = () => assert.fail("Candidate must not assemble storage");
  const runConfigWrite = createConfigWriteQueue();
  const now = () => "2026-11-20T00:00:00.000Z";
  class Candidate {
    constructor(config, options) {
      if (failCandidate) throw failCandidate;
      assert.equal(options.createSessionRuntime, createSessionRuntime);
      this.systemConfigParams = options.systemConfigParams;
      this.readActiveConfig = options.readActiveConfig;
      this.taskOwner = options.taskOwner;
      this.config = config;
      this.closes = 0;
      this.failure = null;
      this.session = {
        getAllSessionSummaries: async () => {
          assert.equal(this.closes, 0, "closed runtime was reused by HTTP");
          return { sessions: [], revision: config.revision };
        },
        readServerNow: now,
      };
      candidates.push(this);
    }
    async loadUserConfig() {
      assert.equal(this.closes, 0, "closed runtime was reused by HTTP");
      const model = this.systemConfigParams.MODEL;
      return { providers: { current: { enabled: true, used_for_conversation: true, model } } };
    }
    async close() {
      this.closes += 1;
      if (this.failure) throw this.failure;
    }
  }
  const service = createRuntimeConfigService({
    startupContext: { paths: { pluginRootDir } },
    now,
    readWorkspaceConfigParams: params.readWorkspaceConfigParams,
    async writeWorkspaceConfigParams(payload) {
      if (beforeWrite) await beforeWrite(payload);
      return params.writeWorkspaceConfigParams(payload);
    },
    runConfigWrite,
    globalConfigBuilder: builder ?? {
      loadRawConfig: async () => ({}),
      async build({ configParams }) {
        builds += 1;
        if (failBuild) throw failBuild;
        if (beforeBuild) await beforeBuild(configParams);
        const config = {
          revision: builds,
          superAdmin: { userId: "admin", connectCode: "test-code" },
          providers: {
            system: { enabled: true, used_for_conversation: true, model: configParams.MODEL },
          },
        };
        return { rawConfig: config, persistedConfig: config, resolvedConfig: config };
      },
    },
    BotManager: Candidate,
    createSessionRuntime,
    connectorAccessPort: { access() {}, listUserConnectors() {} },
    getBot,
    retainBackgroundTask: access.retainBackgroundTask,
    withBotRetirement: access.withRetirement,
    isBotRetirementFailed: access.isRetirementFailed,
    setBot: (bot) => {
      state.bot = bot;
      if (bot) publications.push(bot);
    },
    setGlobalConfigRaw: (raw) => {
      state.raw = raw;
    },
    setGlobalConfig: (resolved) => {
      state.resolved = resolved;
    },
  });
  return {
    service,
    saveParams: (values) =>
      service.saveSystemConfigParams({
        values,
        revision: service.readSystemConfigParams().revision,
      }),
    state,
    candidates,
    publications,
    params,
    runConfigWrite,
    paramsFile: join(pluginRootDir, "config-params.json"),
    access,
    get builds() {
      return builds;
    },
    failBuild(cause) {
      failBuild = cause;
    },
    failCandidate(cause) {
      failCandidate = cause;
    },
  };
}
