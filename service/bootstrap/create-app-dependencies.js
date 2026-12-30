/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { BotManager } from "#agent/bot";
import { PLUGIN_RUNTIME_PARAM_CONSUMER_STATE } from "@noobot/plugin-protocol";
import { createPartitionSessionServices } from "noobot-agent/session";
import { assertWorkspaceStorageReady } from "noobot-agent/workspace-session-storage";
import { resolveConfiguredSuperUserId } from "../deps/agent-utils.js";
import {
  normalizeLocale,
  resolveLocaleFromAcceptLanguage,
  pickLocaleText,
  DEFAULT_LOCALE,
} from "noobot-i18n/service";
import { BACKEND_I18N } from "noobot-i18n/service/backend-messages";
import { createAuthService, USER_SCOPE_POLICY } from "../services/auth-service.js";
import { createChatRunService } from "../services/chat-run-service.js";
import { createConfigParamsService } from "../services/config-params-service.js";
import { createConfigScopeService } from "../services/config-scope-service.js";
import { createConfigWriteQueue } from "../services/config-write-queue.js";
import { createGlobalConfigDocumentService } from "../services/global-config-document-service.js";
import { createRequestContextService } from "../services/request-context-service.js";
import { createRuntimeConfigService } from "../services/runtime-config-service.js";
import { createServiceBotAccess } from "../services/service-bot-access.js";
import { createWorkspacePathService } from "../services/workspace-path-service.js";
import { createWorkspaceUsersService } from "../services/workspace-users-service.js";
import { createOpenVSCodeService } from "../services/openvscode-service.js";
import { resolveWorkspaceRootPath } from "@noobot/runtime-topology-protocol/workspace-root";
import { text, isFunction } from "@noobot/shared/value";

export function createConfiguredSessionRuntime(config, dependencies) {
  const { journalLimits, maxJournals } = config.partitionSessionStorage;
  return createPartitionSessionServices(config, {
    ...dependencies,
    journalLimits,
    maxJournals,
  });
}

export async function createAppDependencies({
  serviceDir,
  startupContext,
  globalConfigSource,
  globalConfigBuilder,
  buildWorkspaceTree,
  connectorAccessPort,
} = {}) {
  if (!isFunction(globalConfigBuilder?.build)) {
    throw new TypeError("createAppDependencies requires globalConfigBuilder");
  }
  const configBuilder = globalConfigBuilder;

  const now = () => new Date().toISOString();
  const initialRawConfig = await configBuilder.loadRawConfig({ reload: false });
  let globalConfigRaw = initialRawConfig;
  let globalConfig = globalConfigRaw;
  let bot = null;

  const requestContextService = createRequestContextService({
    normalizeLocale,
    resolveLocaleFromAcceptLanguage,
    pickLocaleText,
    defaultLocale: DEFAULT_LOCALE,
    i18nDict: BACKEND_I18N,
  });
  const { resolveRequestLocale, translateText } = requestContextService;

  const workspacePathService = createWorkspacePathService({
    serviceDir,
    getGlobalConfigRaw: () => globalConfigRaw,
  });
  const { templateRootPath } = workspacePathService;
  const workspaceRoot = workspacePathService.assertWorkspaceRootMatchesEnv();
  const workspaceRootPath = () => workspaceRoot;

  const configParamsService = createConfigParamsService({
    workspaceRootPath,
    getGlobalConfigRaw: () => globalConfigRaw,
  });
  const {
    readWorkspaceConfigParams,
    writeWorkspaceConfigParams,
    readUserConfigParams,
    writeUserConfigParams,
    collectConfigTemplateKeys,
    collectUserConfigTemplateKeys,
    buildConfigParamCatalog,
  } = configParamsService;

  const runConfigWrite = createConfigWriteQueue();

  const workspaceUsersService = createWorkspaceUsersService({
    workspaceRootPath,
  });
  const {
    normalizeWorkspaceUsersConfig,
    readWorkspaceUsersConfig,
    writeWorkspaceUsersConfig,
    readWorkspaceUsers,
  } = workspaceUsersService;

  const authService = createAuthService({
    translateText,
  });
  const {
    issueApiKey,
    issueResourceAccess,
    resolveAuthByApiKey,
    requireApiKey,
    createUserScopeParam,
    requireSuperAdmin,
  } = authService;
  const administrableUserScopeParam = createUserScopeParam(USER_SCOPE_POLICY.ADMINISTRABLE);
  const ownerOnlyUserScopeParam = createUserScopeParam(USER_SCOPE_POLICY.OWNER_ONLY);

  const { mapAgentRunCommand } = createChatRunService({
    normalizeLocale,
    defaultLocale: DEFAULT_LOCALE,
  });

  const serviceBotAccess = createServiceBotAccess({ getBot: () => bot });
  const openVSCodeService = createOpenVSCodeService({
    getGlobalConfig: () => globalConfig,
    workspaceRootPath,
    ensureUserWorkspace: (userId) =>
      serviceBotAccess.runOperation(() => serviceBotAccess.ensureUserWorkspace(userId)),
  });

  const runtimeConfigService = createRuntimeConfigService({
    startupContext,
    readWorkspaceConfigParams,
    writeWorkspaceConfigParams,
    runConfigWrite,
    globalConfigBuilder: configBuilder,
    BotManager,
    createSessionRuntime(config, dependencies) {
      const configuredRoot = resolveWorkspaceRootPath({
        configuredRoot: config.workspaceRoot,
        serviceDir,
      });
      if (configuredRoot !== workspaceRoot) {
        throw new Error(
          "Configured workspace root differs from the service workspace storage lease",
        );
      }
      return createConfiguredSessionRuntime(
        { ...config, workspaceRoot },
        { ...dependencies, assertWorkspaceStorageReady },
      );
    },
    now,
    setGlobalConfigRaw: (nextGlobalConfigRaw) => {
      globalConfigRaw = nextGlobalConfigRaw;
    },
    setGlobalConfig: (nextGlobalConfig) => {
      globalConfig = nextGlobalConfig;
    },
    getBot: () => bot,
    retainBackgroundTask: serviceBotAccess.retainBackgroundTask,
    withBotRetirement: serviceBotAccess.withRetirement,
    isBotRetirementFailed: serviceBotAccess.isRetirementFailed,
    setBot: (nextBot) => {
      bot = nextBot;
    },
    connectorAccessPort,
  });
  const {
    rebuildRuntimeConfig,
    closeRuntime,
    readSystemConfigParams,
    saveSystemConfigParams,
    readSystemConfigParamsActivation,
  } = runtimeConfigService;

  await rebuildRuntimeConfig();

  const globalConfigDocumentService = createGlobalConfigDocumentService({
    source: globalConfigSource,
    builder: configBuilder,
    readSystemConfigParams,
    runConfigWrite,
  });

  const {
    resolveConfigParamScope,
    readScopedConfigParams,
    writeScopedConfigParams,
    buildScopedConfigParamsResponse,
  } = createConfigScopeService({
    runBotOperation: serviceBotAccess.runOperation,
    runConfigWrite,
    readSystemConfigParams,
    readUserConfigParams,
    saveSystemConfigParams,
    async writeUserConfigParams(input) {
      const owner = serviceBotAccess.getRetainedBot();
      const basePath = owner.getWorkspacePath(input.userId);
      const saved = await writeUserConfigParams(input);
      owner.configService.publishUserParams(basePath, saved.values, randomUUID());
      return saved;
    },
    collectConfigTemplateKeys,
    collectUserConfigTemplateKeys,
    buildConfigParamCatalog,
    translateText,
  });

  async function readSessionUserIds() {
    const workspaceUsers = await readWorkspaceUsers();
    const superAdminUserId = resolveConfiguredSuperUserId(globalConfig);
    return [
      ...new Set(
        [...workspaceUsers.map((user) => text(user?.userId)), superAdminUserId].filter(Boolean),
      ),
    ];
  }

  return {
    normalizeLocale,
    defaultLocale: DEFAULT_LOCALE,
    resolveRequestLocale,
    translateText,
    mapAgentRunCommand,
    resolveAuthByApiKey,
    workspaceRootPath,
    getBot: () => bot,
    closeRuntime,
    serviceBotAccess,
    getGlobalConfig: () => globalConfig,
    readSessionUserIds,
    openVSCodeService,
    buildHttpModuleDependencies: () => ({
      pluginRootDir: startupContext.paths.pluginRootDir,
      readAgentRuntimeParamReceipt: (pluginId, paramId) =>
        bot
          ? bot.readPluginRuntimeParamReceipt(pluginId, paramId)
          : { state: PLUGIN_RUNTIME_PARAM_CONSUMER_STATE.UNCONFIRMED },
      bot: serviceBotAccess,
      runBotOperation: serviceBotAccess.runOperation,
      openVSCodeService,
      globalConfigProvider: () => globalConfig,
      globalConfigDocumentService,
      issueApiKey,
      issueResourceAccess,
      readWorkspaceUsers,
      readWorkspaceUsersConfig,
      writeWorkspaceUsersConfig,
      normalizeWorkspaceUsersConfig,
      requireSuperAdmin,
      requireApiKey,
      administrableUserScopeParam,
      ownerOnlyUserScopeParam,
      resolveAuthByApiKey,
      resolveConfigParamScope,
      readScopedConfigParams,
      writeScopedConfigParams,
      buildScopedConfigParamsResponse,
      collectConfigTemplateKeys,
      collectUserConfigTemplateKeys,
      buildConfigParamCatalog,
      readSystemConfigParamsActivation,
      templateRootPath,
      buildWorkspaceTree,
      workspaceRootPath,
      translateText,
    }),
  };
}
