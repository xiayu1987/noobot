/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { resolveLocalizedBuiltinScenarios } from "#agent/config";
import { getEnabledProviders, pickAlias } from "#agent/model";
import { isSuperAdminRole, resolveConfiguredSuperUserId } from "#agent/utils";
import { createBadRequestError, withJsonError } from "./route-wrapper.js";
import {
  createClientModelCatalog,
  normalizePluginMode,
  projectToolBindingSettings,
} from "@noobot/agent-config-protocol";
import { isPlainObject, text } from "@noobot/shared/value";
import { CHAT_PREFERENCES_ROUTE } from "@noobot/shared/chat-preferences";
import { RESOURCE_ACCESS_ROUTE } from "@noobot/shared/resource-access";

function resolveMergedPlugins(globalPlugins = {}, userPlugins = {}) {
  const globalSource = isPlainObject(globalPlugins) ? globalPlugins : {};
  const userSource = isPlainObject(userPlugins) ? userPlugins : {};
  const keys = new Set([...Object.keys(globalSource), ...Object.keys(userSource)]);
  const mergedPlugins = {};
  for (const key of keys) {
    const normalizedKey = text(key);
    if (!normalizedKey) continue;
    const globalItem = isPlainObject(globalSource?.[normalizedKey])
      ? globalSource[normalizedKey]
      : {};
    const userItem = isPlainObject(userSource?.[normalizedKey]) ? userSource[normalizedKey] : {};
    const mergedItem = {
      ...globalItem,
      ...userItem,
    };
    mergedPlugins[normalizedKey] = {
      ...mergedItem,
      enabled: mergedItem?.enabled === true,
      mode: normalizePluginMode(mergedItem?.mode),
    };
  }
  return mergedPlugins;
}

function buildClientModelCatalog(globalConfig = {}, userConfig = {}) {
  return createClientModelCatalog({
    providers: getEnabledProviders(globalConfig, userConfig),
    defaultAlias: pickAlias({ globalConfig, userConfig, skillConfig: {} }),
  });
}

function buildClientPermissions({ role, allowIDE }) {
  const isSuperAdmin = isSuperAdminRole(role);
  return {
    role,
    canChat: true,
    canUseAgentProxy: true,
    canAccessWorkspace: true,
    canAccessAdmin: isSuperAdmin,
    canManageUsers: isSuperAdmin,
    canManageTemplate: isSuperAdmin,
    canManageSystemConfigParams: isSuperAdmin,
    canUseIDE: isSuperAdmin || allowIDE === true,
  };
}

async function resolveConnectionUser({ globalConfig, userId, connectCode, readWorkspaceUsers }) {
  if (userId === resolveConfiguredSuperUserId(globalConfig)) {
    if (connectCode !== text(globalConfig.superAdmin?.connectCode)) return null;
    return { role: "super_admin" };
  }
  const users = await readWorkspaceUsers();
  const user = users.find((item) => item.userId === userId && item.connectCode === connectCode);
  if (!user) return null;
  return { role: "user", allowIDE: user.allowIDE };
}

function findDuplicateUserId(users) {
  const seen = new Set();
  for (const { userId } of users) {
    if (seen.has(userId)) return userId;
    seen.add(userId);
  }
  return undefined;
}

export function registerAuthRoutes(app, dependencies = {}) {
  const {
    workspaceService,
    runBotOperation,
    loadUserConfigForUser,
    globalConfigProvider,
    issueApiKey,
    issueResourceAccess,
    readWorkspaceUsers,
    requireApiKey,
    translateText,
    connectorRuntime,
    userPreferences,
    pluginQuickSettingsCatalog = [],
  } = dependencies;
  app.post(
    RESOURCE_ACCESS_ROUTE,
    requireApiKey,
    withJsonError(async (req, res) => {
      const access = issueResourceAccess(req.auth, req.body?.target);
      res.setHeader("Cache-Control", "no-store");
      res.json({ ok: true, ...access });
    }),
  );
  const withConnectionLease = (handler) => (req, res) => runBotOperation(() => handler(req, res));
  app.patch(
    CHAT_PREFERENCES_ROUTE,
    requireApiKey,
    withJsonError(
      withConnectionLease(async (req, res) => {
        const result = await userPreferences.update(req.auth.userId, req.body);
        res.setHeader("Cache-Control", "no-store");
        res.status(result.ok ? 200 : 409).json(result);
      }),
    ),
  );
  app.post(
    "/internal/connect",
    withJsonError(
      withConnectionLease(async (req, res) => {
        const userId = text(req.body?.userId);
        const connectCode = text(req.body?.connectCode);
        if (!userId || !connectCode) {
          throw createBadRequestError(
            translateText("connect.userIdConnectCodeRequired", req.locale),
          );
        }

        const globalConfig = globalConfigProvider();
        const connectionUser = await resolveConnectionUser({
          globalConfig,
          userId,
          connectCode,
          readWorkspaceUsers,
        });
        if (!connectionUser) {
          throw createBadRequestError(translateText("connect.codeVerifyFailed", req.locale));
        }
        const { role } = connectionUser;
        await workspaceService.ensureUserWorkspace(userId);
        const preferences = await userPreferences.load(userId);
        const userConfig = await loadUserConfigForUser(userId);
        const scenarios = resolveLocalizedBuiltinScenarios(
          globalConfig.scenarios,
          userConfig.scenarios,
          { locale: req.locale },
        );
        const plugins = resolveMergedPlugins(globalConfig.plugins, userConfig.plugins);
        const modelCatalog = buildClientModelCatalog(globalConfig, userConfig);
        const toolNameBindings = projectToolBindingSettings(
          { bindings: globalConfig.tools?.bindings },
          userConfig.tools?.bindings,
        );
        await connectorRuntime.unlockUser({ userId, connectCode });
        const apiKey = issueApiKey({ userId, role });
        res.json({
          ok: true,
          role,
          userId,
          apiKey,
          preferences,
          permissions: buildClientPermissions(connectionUser),
          scenarios,
          plugins,
          pluginQuickSettingsCatalog,
          toolNameBindings,
          ...modelCatalog,
        });
      }),
      { fallbackErrorKey: "connect.failed", translateText },
    ),
  );

  registerUserAdminRoutes(app, dependencies);
}

function registerUserAdminRoutes(app, dependencies) {
  const {
    readWorkspaceUsersConfig,
    writeWorkspaceUsersConfig,
    normalizeWorkspaceUsersConfig,
    requireApiKey,
    requireSuperAdmin,
    translateText,
    connectorRuntime,
  } = dependencies;
  app.get(
    "/internal/admin/users",
    requireApiKey,
    requireSuperAdmin,
    withJsonError(
      async (_req, res) => {
        const payload = await readWorkspaceUsersConfig();
        res.json({ ok: true, ...payload });
      },
      { fallbackErrorKey: "common.readUsersFailed", translateText },
    ),
  );

  app.put(
    "/internal/admin/users",
    requireApiKey,
    requireSuperAdmin,
    withJsonError(
      async (req, res) => {
        const normalized = normalizeWorkspaceUsersConfig(req.body || {});
        if (!normalized.users.length) {
          throw createBadRequestError(translateText("common.atLeastOneUserRequired", req.locale));
        }
        const duplicateUserId = findDuplicateUserId(normalized.users);
        if (duplicateUserId) {
          throw createBadRequestError(
            translateText("common.duplicateUserId", req.locale, {
              userId: duplicateUserId,
            }),
          );
        }
        const current = await readWorkspaceUsersConfig();
        const currentByUserId = new Map(current.users.map((item) => [item.userId, item]));
        const rotations = normalized.users.filter((item) => {
          const previous = currentByUserId.get(item.userId);
          return previous && previous.connectCode !== item.connectCode;
        });
        const completedRotations = [];
        let payload;
        try {
          for (const item of rotations) {
            await connectorRuntime.rotateUserConnectCode({
              userId: item.userId,
              oldConnectCode: currentByUserId.get(item.userId).connectCode,
              newConnectCode: item.connectCode,
            });
            completedRotations.push(item);
          }
          payload = await writeWorkspaceUsersConfig(normalized);
        } catch (error) {
          for (const item of completedRotations.reverse()) {
            await connectorRuntime.rotateUserConnectCode({
              userId: item.userId,
              oldConnectCode: item.connectCode,
              newConnectCode: currentByUserId.get(item.userId).connectCode,
            });
          }
          throw error;
        }
        res.json({ ok: true, ...payload });
      },
      { fallbackErrorKey: "common.saveUsersFailed", translateText },
    ),
  );
}
