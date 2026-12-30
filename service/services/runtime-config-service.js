/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createSessionPluginRuntimeBundle } from "#agent/plugin";
import { assertConnectorAccessPort } from "@noobot/connector-protocol";
import {
  AgentConfigProtocolError,
  applyConfigParamsUpdate,
  requireSystemConfigParamsRevision,
  SYSTEM_CONFIG_PARAMS_ACTIVATION,
  SYSTEM_CONFIG_PARAMS_REVISION_CONFLICT,
} from "@noobot/agent-config-protocol";
import {
  RUNTIME_EVENT_CATEGORIES,
  RUNTIME_EVENT_CHANNELS,
  writeRuntimeEvent,
} from "@noobot/runtime-events";
import { requireFunctionDependencies } from "@noobot/shared/value";
import { createConfigRegistry } from "./config-registry.js";
import { createConfigWriteQueue } from "./config-write-queue.js";

async function discardCandidate(bot, cause) {
  try {
    await bot.close();
  } catch (cleanup) {
    throw new AggregateError([cause, cleanup], "Runtime replacement and candidate cleanup failed");
  }
}

function reportActivationFailure(error, revision) {
  void writeRuntimeEvent({
    scope: "system",
    source: "service",
    channel: RUNTIME_EVENT_CHANNELS.DIRECT,
    category: RUNTIME_EVENT_CATEGORIES.CONFIG,
    level: "error",
    event: "service.configParams.activation.failed",
    data: { revision, errorName: error?.name, errorCode: error?.code },
  });
}

function createRuntimePublisher({
  BotManager,
  botDependencies,
  setGlobalConfigRaw,
  setGlobalConfig,
  getBot,
  setBot,
  withBotRetirement,
  setRegistry,
  setRetiring,
}) {
  return async function publish(config, configParams, revision, idleSignal) {
    const { persistedConfig, resolvedConfig } = config;
    const registry = createConfigRegistry(config, configParams, revision);
    const pluginRuntimeBundle = await createSessionPluginRuntimeBundle({
      pluginRootDir: botDependencies.startupContext.paths.pluginRootDir,
    });
    idleSignal?.throwIfAborted();
    const bot = new BotManager(resolvedConfig, {
      ...botDependencies,
      globalConfigRaw: persistedConfig,
      systemConfigParams: configParams,
      readActiveConfig: registry.current,
      pluginRuntimeBundle,
    });
    try {
      await withBotRetirement(
        async () => {
          setRetiring(true);
          const previous = getBot();
          if (previous !== null) await previous.close();
          setGlobalConfigRaw(persistedConfig);
          setGlobalConfig(resolvedConfig);
          setRegistry(registry);
          setBot(bot);
        },
        { idleSignal },
      );
    } catch (cause) {
      await discardCandidate(bot, cause);
      throw cause;
    } finally {
      setRetiring(false);
    }
    return {
      bot,
      globalConfigRaw: persistedConfig,
      globalConfig: resolvedConfig,
      configParams,
    };
  };
}

function requireCurrentRevision(revision, currentRevision) {
  try {
    requireSystemConfigParamsRevision(revision);
  } catch (error) {
    error.statusCode = 400;
    throw error;
  }
  if (revision !== currentRevision) {
    throw Object.assign(new Error("System parameters changed; reload before saving"), {
      statusCode: 409,
      code: SYSTEM_CONFIG_PARAMS_REVISION_CONFLICT,
    });
  }
}

function createActivationQueue({ enqueue, publish, isBotRetirementFailed }) {
  let requested;
  let applying = false;

  function cancel() {
    requested?.controller.abort();
    requested = undefined;
  }

  async function apply(job) {
    const { config, snapshot, controller } = job;
    const { signal } = controller;
    try {
      await publish(config, snapshot.payload.values, snapshot.revision, signal);
      snapshot.state = SYSTEM_CONFIG_PARAMS_ACTIVATION.APPLIED;
    } catch (error) {
      if (signal.aborted && error === signal.reason) return;
      snapshot.state = isBotRetirementFailed()
        ? SYSTEM_CONFIG_PARAMS_ACTIVATION.RETIREMENT_FAILED
        : SYSTEM_CONFIG_PARAMS_ACTIVATION.FAILED;
      reportActivationFailure(error, snapshot.revision);
    } finally {
      if (requested === job) requested = undefined;
    }
  }

  function request(config, snapshot) {
    cancel();
    requested = { config, snapshot, controller: new AbortController() };
    if (applying) return;
    applying = true;
    enqueue(async () => {
      try {
        while (requested) await apply(requested);
      } finally {
        applying = false;
      }
    });
  }
  return { request, cancel };
}

async function prepareParams({
  current,
  update,
  build,
  document,
  globalConfigBuilder,
  getRegistry,
}) {
  requireCurrentRevision(update.revision, current.revision);
  const savedDocument = await globalConfigBuilder.loadRawConfig();
  try {
    const payload = applyConfigParamsUpdate(current.payload, update);
    const config = await build(payload.values, document);
    if (!isDeepStrictEqual(savedDocument, document)) await build(payload.values, savedDocument);
    const revision = randomUUID();
    const owner = getRegistry();
    const prepared = owner.plan(config, payload.values, revision);
    return { config, payload, revision, owner, prepared };
  } catch (error) {
    if (error instanceof AgentConfigProtocolError) error.statusCode = 400;
    throw error;
  }
}

export function createRuntimeConfigService({
  startupContext,
  readWorkspaceConfigParams,
  writeWorkspaceConfigParams,
  runConfigWrite,
  globalConfigBuilder,
  BotManager,
  createSessionRuntime,
  now,
  setGlobalConfigRaw,
  setGlobalConfig,
  getBot,
  setBot,
  retainBackgroundTask,
  withBotRetirement,
  isBotRetirementFailed,
  connectorAccessPort,
} = {}) {
  const connectorPort = assertConnectorAccessPort(connectorAccessPort);
  requireFunctionDependencies("createRuntimeConfigService", {
    createSessionRuntime,
    now,
    getBot,
    runConfigWrite,
    withBotRetirement,
    isBotRetirementFailed,
    retainBackgroundTask,
  });
  const enqueue = createConfigWriteQueue();
  let registry;
  let retiring = false;
  const publish = createRuntimePublisher({
    setRetiring: (state) => {
      retiring = state;
    },
    setRegistry: (next) => {
      registry = next;
    },
    BotManager,
    botDependencies: {
      startupContext,
      connectorAccessPort: connectorPort,
      createSessionRuntime,
      now,
      taskOwner: Object.freeze({ retainBackgroundTask }),
    },
    setGlobalConfigRaw,
    setGlobalConfig,
    getBot,
    setBot,
    withBotRetirement,
  });
  let paramsCommit;
  let runtimeConfigDocument;
  let closing = false;
  let latest;
  const activation = createActivationQueue({ enqueue, publish, isBotRetirementFailed });
  const build = (configParams, document) =>
    globalConfigBuilder.build({ document, configParams, requirePartitionStorage: true });

  function rebuildRuntimeConfig() {
    if (closing) return Promise.reject(new Error("Runtime config service is closing"));
    return enqueue(() => runConfigWrite(rebuild));
  }

  async function rebuild() {
    const payload = latest ? latest.payload : await readWorkspaceConfigParams();
    const document = await globalConfigBuilder.loadRawConfig();
    const { values } = payload;
    const revision = latest?.revision ?? randomUUID();
    const result = await publish(await build(values, document), values, revision);
    runtimeConfigDocument = document;
    latest ??= { payload, revision };
    latest.state = SYSTEM_CONFIG_PARAMS_ACTIVATION.APPLIED;
    activation.cancel();
    return result;
  }

  function activate(config, snapshot, prepared, owner) {
    if (closing) return;
    if (owner !== registry)
      prepared = registry.plan(config, snapshot.payload.values, snapshot.revision);
    if (prepared && !retiring && !isBotRetirementFailed()) {
      registry.publish(prepared);
      setGlobalConfig(prepared.globalConfig);
      if (prepared.revision === snapshot.revision) {
        activation.cancel();
        snapshot.state = SYSTEM_CONFIG_PARAMS_ACTIVATION.APPLIED;
        return;
      }
    }
    activation.request(config, snapshot);
  }

  function saveSystemConfigParams(update) {
    if (closing) return Promise.reject(new Error("Runtime config service is closing"));
    return runConfigWrite(() => saveParams(update));
  }

  async function saveParams(update) {
    if (closing) throw new Error("Runtime config service is closing");
    const { config, payload, revision, owner, prepared } = await prepareParams({
      current: latest,
      update,
      build,
      document: runtimeConfigDocument,
      globalConfigBuilder,
      getRegistry: () => registry,
    });
    if (closing) throw new Error("Runtime config service is closing");
    paramsCommit = writeWorkspaceConfigParams(payload);
    try {
      const saved = await paramsCommit;
      latest = { payload: saved, revision, state: SYSTEM_CONFIG_PARAMS_ACTIVATION.PENDING };
      activate(config, latest, prepared, owner);
      return { payload: saved, revision };
    } finally {
      paramsCommit = undefined;
    }
  }

  function readSystemConfigParams() {
    const { payload, revision } = latest;
    return { payload, revision };
  }

  function closeRuntime() {
    closing = true;
    activation.cancel();
    return enqueue(() =>
      withBotRetirement(async () => {
        if (paramsCommit) await Promise.allSettled([paramsCommit]);
        const current = getBot();
        if (current !== null) {
          await current.drainBackgroundTasks?.();
          await current.close();
        }
        setBot(null);
      }),
    );
  }

  return {
    rebuildRuntimeConfig,
    readSystemConfigParams,
    saveSystemConfigParams,
    readSystemConfigParamsActivation() {
      const active = registry.current();
      return {
        revision: latest.revision,
        state: latest.state,
        modelRevision: active.modelRevision,
        activeRevision: active.revision,
      };
    },
    closeRuntime,
  };
}
