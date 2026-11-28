/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createGlobalConfigBuilder } from "#agent/config";
import { ConnectorRuntime } from "@noobot/connector-runtime";
import { registerBuiltinConnectorInstances } from "@noobot/connector-instances";
import {
  RUNTIME_EVENT_CATEGORIES,
  RUNTIME_EVENT_CHANNELS,
  RUNTIME_EVENT_SCOPES,
  SERVICE_STARTUP_EVENTS,
  writeRuntimeEvent,
} from "@noobot/runtime-events";
import { createAppDependencies } from "./create-app-dependencies.js";
import { createServiceGlobalConfigSource } from "../services/global-config-source.js";
import { upgradeGlobalModelLibrary } from "./upgrade-global-model-library.js";
import { ConnectorSecretVault } from "../security/connector-secret-vault.js";
import {
  applyStartupRuntimeEnv,
  loadStartupContext,
  safeStartupContextForLog,
} from "../services/startup-context-service.js";
import { buildWorkspaceTree } from "../services/workspace-tree-service.js";

function createConnectorRuntime({ serviceBotAccess, workspaceRootPath, connectorSecretVault }) {
  const connectorRuntime = new ConnectorRuntime({
    repository: {
      list: (userId) => serviceBotAccess.session.listConnectorInstances({ userId }),
      get: (payload) => serviceBotAccess.session.getConnectorInstance(payload),
      create: (payload) => serviceBotAccess.session.createConnectorInstance(payload),
      update: (payload) => serviceBotAccess.session.updateConnectorInstance(payload),
      delete: (payload) => serviceBotAccess.session.deleteConnectorInstance(payload),
      readLegacy: (userId) => serviceBotAccess.session.readLegacyConnectorInstances({ userId }),
      migrateLegacy: (payload) => serviceBotAccess.session.migrateLegacyConnectorInstances(payload),
    },
    secretStore: connectorSecretVault,
    workspaceRoot: workspaceRootPath(),
    resolveUserWorkspacePath: serviceBotAccess.getWorkspacePath,
  });
  connectorSecretVault.setWorkspaceRoot(workspaceRootPath());
  registerBuiltinConnectorInstances(connectorRuntime);
  return connectorRuntime;
}

export async function createHeadlessRuntime({
  argv = process.argv,
  cwd = process.cwd(),
  startupSource = "service",
} = {}) {
  const startupContext = await loadStartupContext({ argv, cwd, env: process.env });
  applyStartupRuntimeEnv(startupContext, { env: process.env });
  void writeRuntimeEvent({
    scope: RUNTIME_EVENT_SCOPES.STARTUP,
    source: startupSource,
    channel: RUNTIME_EVENT_CHANNELS.STARTUP,
    category: RUNTIME_EVENT_CATEGORIES.CONFIG,
    level: "info",
    event: SERVICE_STARTUP_EVENTS.CONTEXT_LOADED,
    data: safeStartupContextForLog(startupContext),
  });

  const globalConfigSource = createServiceGlobalConfigSource({ cwd });
  const globalConfigPath = globalConfigSource.getResolvedPath();
  const upgradeReport = await upgradeGlobalModelLibrary(globalConfigPath);
  for (const issue of upgradeReport.issues) {
    await writeRuntimeEvent({
      scope: RUNTIME_EVENT_SCOPES.STARTUP,
      source: startupSource,
      channel: RUNTIME_EVENT_CHANNELS.STARTUP,
      category: RUNTIME_EVENT_CATEGORIES.CONFIG,
      level: "warn",
      event: SERVICE_STARTUP_EVENTS.CONFIG_DIAGNOSTIC,
      data: { filePath: globalConfigPath, issue },
    });
  }
  const globalConfigBuilder = createGlobalConfigBuilder({
    source: globalConfigSource,
  });
  let connectorRuntime = null;
  const connectorSecretVault = new ConnectorSecretVault();
  const connectorAccessPort = Object.freeze({
    access: (payload) => connectorRuntime.access(payload),
    listUserConnectors: (userId) => connectorRuntime.listUserConnectors(userId),
  });
  const appDependencies = await createAppDependencies({
    serviceDir: cwd,
    startupContext,
    globalConfigSource,
    globalConfigBuilder,
    buildWorkspaceTree,
    connectorAccessPort,
  });
  connectorRuntime = createConnectorRuntime({
    serviceBotAccess: appDependencies.serviceBotAccess,
    workspaceRootPath: appDependencies.workspaceRootPath,
    connectorSecretVault,
  });

  async function releaseConnectors() {
    for (const userId of await appDependencies.readSessionUserIds()) {
      await connectorRuntime.releaseUser(userId);
    }
  }

  return {
    startupContext,
    appDependencies,
    connectorRuntime,
    connectorAccessPort,
    releaseConnectors,
  };
}
