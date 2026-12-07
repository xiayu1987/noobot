/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { registerAuthRoutes } from "../routes/auth-routes.js";
import { registerConfigAndTemplateRoutes } from "../routes/config-template-routes.js";
import { registerConnectorRoutes } from "../routes/connectors-routes.js";
import { registerSessionRoutes } from "../routes/session-routes.js";
import { registerWorkspaceRoutes } from "../routes/workspace-routes.js";
import { registerIdeRoutes } from "../routes/ide-routes.js";
import { readRegisteredPluginQuickSettings } from "@noobot/plugin-runtime";
import { createPluginServicePorts } from "../services/plugin-service-ports.js";
import { rateLimit } from "express-rate-limit";
import { createHttpAdmissionOptions } from "../security/http-admission.js";
import { text } from "@noobot/shared/value";
import { registerRuntimeParamsRoutes } from "../routes/runtime-params-routes.js";
import { RUNTIME_PARAMS_SNAPSHOT_API } from "@noobot/shared/runtime-params";

export async function registerHttpModules(
  app,
  {
    bot,
    readAgentRuntimeParamReceipt,
    runBotOperation,
    openVSCodeService,
    globalConfigProvider,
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
    rebuildRuntimeConfig,
    templateRootPath,
    buildWorkspaceTree,
    connectorRuntime,
    servicePluginHost,
    workspaceRootPath,
    translateText,
    pluginRootDir,
  } = {},
) {
  app.use(rateLimit(createHttpAdmissionOptions({ resolveAuthByApiKey })));

  const workspaceService = {
    ensureUserWorkspace: (...args) => bot?.ensureUserWorkspace?.(...args),
    resetUserWorkspace: (...args) => bot?.resetUserWorkspace?.(...args),
    syncUserWorkspace: (...args) => bot?.syncUserWorkspace?.(...args),
    getWorkspacePath: (...args) => bot?.getWorkspacePath?.(...args),
    locateSessionScope: (...args) => bot.session.locateSessionScope(...args),
  };

  const loadUserConfigForUser = async (userId = "") => {
    const normalizedUserId = text(userId);
    if (!normalizedUserId) return {};
    if (typeof bot?.getWorkspacePath !== "function") return {};
    if (typeof bot?.loadUserConfig !== "function") return {};
    const workspacePath = bot.getWorkspacePath(normalizedUserId);
    return (await bot.loadUserConfig(workspacePath)) || {};
  };

  registerAuthRoutes(app, {
    pluginQuickSettingsCatalog: readRegisteredPluginQuickSettings(pluginRootDir),
    workspaceService,
    loadUserConfigForUser,
    globalConfigProvider,
    issueApiKey,
    issueResourceAccess,
    readWorkspaceUsers,
    readWorkspaceUsersConfig,
    writeWorkspaceUsersConfig,
    normalizeWorkspaceUsersConfig,
    requireApiKey,
    requireSuperAdmin,
    translateText,
    connectorRuntime,
  });

  app.use((req, res, next) => {
    if (
      req.path === "/health" ||
      req.path === RUNTIME_PARAMS_SNAPSHOT_API ||
      req.path === "/internal/connect" ||
      req.path === "/ide" ||
      req.path.startsWith("/ide/")
    ) {
      next();
      return;
    }
    requireApiKey(req, res, next);
  });

  app.param("userId", administrableUserScopeParam);

  registerRuntimeParamsRoutes(app, {
    requireApiKey,
    requireSuperAdmin,
    workspaceRootPath,
    readAgentRuntimeParamReceipt,
    readServiceRuntimeParamReceipt: servicePluginHost.readRuntimeParamReceipt,
  });

  registerConfigAndTemplateRoutes(app, {
    globalConfigDocumentService,
    requireApiKey,
    requireSuperAdmin,
    resolveConfigParamScope,
    readScopedConfigParams,
    writeScopedConfigParams,
    buildScopedConfigParamsResponse,
    collectConfigTemplateKeys,
    collectUserConfigTemplateKeys,
    buildConfigParamCatalog,
    rebuildRuntimeConfig,
    templateRootPath,
    buildWorkspaceTree,
    translateText,
  });

  registerConnectorRoutes(app, {
    bot,
    runBotOperation,
    connectorRuntime,
    translateText,
    ownerOnlyUserScopeParam,
  });

  registerIdeRoutes(app, {
    openVSCodeService,
    readWorkspaceUsers,
    translateText,
  });

  registerWorkspaceRoutes(app, {
    workspaceService,
    workspaceRootPath,
    requireApiKey,
    requireSuperAdmin,
    globalConfig: globalConfigProvider(),
    translateText,
  });

  await servicePluginHost.registerServiceRoutes(app, {
    translateText,
    runBotOperation,
    enforceUserScopeParam: administrableUserScopeParam,
    ports: createPluginServicePorts({ bot, translateText }),
  });

  registerSessionRoutes(app, {
    bot,
    runBotOperation,
    translateText,
    pluginHost: servicePluginHost,
  });
}
