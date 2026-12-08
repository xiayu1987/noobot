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
import { isFunction } from "@noobot/shared/value";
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
}) {
  return async function publish({ persistedConfig, resolvedConfig }, configParams, idleSignal) {
    const pluginRuntimeBundle = await createSessionPluginRuntimeBundle({
      pluginRootDir: botDependencies.startupContext.paths.pluginRootDir,
    });
    idleSignal?.throwIfAborted();
    const bot = new BotManager(resolvedConfig, {
      ...botDependencies,
      globalConfigRaw: persistedConfig,
      systemConfigParams: configParams,
      pluginRuntimeBundle,
    });
    try {
      await withBotRetirement(
        async () => {
          const previous = getBot();
          if (previous !== null) await previous.close();
          setGlobalConfigRaw(persistedConfig);
          setGlobalConfig(resolvedConfig);
          setBot(bot);
        },
        { idleSignal },
      );
    } catch (cause) {
      await discardCandidate(bot, cause);
      throw cause;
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
  withBotRetirement,
  isBotRetirementFailed,
  connectorAccessPort,
} = {}) {
  const connectorPort = assertConnectorAccessPort(connectorAccessPort);
  if (!isFunction(createSessionRuntime))
    throw new TypeError("createRuntimeConfigService requires createSessionRuntime");
  if (!isFunction(now)) throw new TypeError("createRuntimeConfigService requires now function");
  if (!isFunction(getBot)) throw new TypeError("createRuntimeConfigService requires getBot");
  if (!isFunction(runConfigWrite))
    throw new TypeError("createRuntimeConfigService requires runConfigWrite");
  if (!isFunction(withBotRetirement) || !isFunction(isBotRetirementFailed))
    throw new TypeError("createRuntimeConfigService requires runtime retirement access");
  const enqueue = createConfigWriteQueue();
  const publish = createRuntimePublisher({
    BotManager,
    botDependencies: {
      startupContext,
      connectorAccessPort: connectorPort,
      createSessionRuntime,
      now,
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
  let requested;
  let applying = false;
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
    const result = await publish(await build(values, document), values);
    runtimeConfigDocument = document;
    latest ??= { payload, revision: randomUUID() };
    latest.state = SYSTEM_CONFIG_PARAMS_ACTIVATION.APPLIED;
    requested = undefined;
    return result;
  }

  async function applySavedParams(job) {
    const { signal } = job.controller;
    try {
      await publish(job.config, job.snapshot.payload.values, signal);
      job.snapshot.state = SYSTEM_CONFIG_PARAMS_ACTIVATION.APPLIED;
    } catch (error) {
      if (signal.aborted && error === signal.reason) return;
      job.snapshot.state = isBotRetirementFailed()
        ? SYSTEM_CONFIG_PARAMS_ACTIVATION.RETIREMENT_FAILED
        : SYSTEM_CONFIG_PARAMS_ACTIVATION.FAILED;
      reportActivationFailure(error, job.snapshot.revision);
    } finally {
      if (requested === job) requested = undefined;
    }
  }

  function requestActivation(config, snapshot) {
    requested?.controller.abort();
    requested = closing ? undefined : { config, snapshot, controller: new AbortController() };
    if (closing || applying) return;
    applying = true;
    enqueue(async () => {
      while (requested && !closing) await applySavedParams(requested);
      requested = undefined;
      applying = false;
    });
  }

  function saveSystemConfigParams(update) {
    if (closing) return Promise.reject(new Error("Runtime config service is closing"));
    return runConfigWrite(() => saveParams(update));
  }

  async function saveParams(update) {
    if (closing) throw new Error("Runtime config service is closing");
    requireCurrentRevision(update.revision, latest.revision);
    const savedGlobalDocument = await globalConfigBuilder.loadRawConfig();
    let payload;
    let config;
    try {
      payload = applyConfigParamsUpdate(latest.payload, update);
      config = await build(payload.values, runtimeConfigDocument);
      if (!isDeepStrictEqual(savedGlobalDocument, runtimeConfigDocument)) {
        await build(payload.values, savedGlobalDocument);
      }
    } catch (error) {
      if (error instanceof AgentConfigProtocolError) error.statusCode = 400;
      throw error;
    }
    if (closing) throw new Error("Runtime config service is closing");
    const revision = randomUUID();
    paramsCommit = writeWorkspaceConfigParams(payload);
    try {
      const saved = await paramsCommit;
      latest = { payload: saved, revision, state: SYSTEM_CONFIG_PARAMS_ACTIVATION.PENDING };
      requestActivation(config, latest);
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
    requested?.controller.abort();
    return enqueue(() =>
      withBotRetirement(async () => {
        if (paramsCommit) await Promise.allSettled([paramsCommit]);
        const current = getBot();
        if (current !== null) await current.close();
        setBot(null);
      }),
    );
  }

  return {
    rebuildRuntimeConfig,
    readSystemConfigParams,
    saveSystemConfigParams,
    readSystemConfigParamsActivation: () => ({ revision: latest.revision, state: latest.state }),
    closeRuntime,
  };
}
