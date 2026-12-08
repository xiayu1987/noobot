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
import {
  RUNTIME_EVENT_CATEGORIES,
  RUNTIME_EVENT_CHANNELS,
  writeRuntimeEvent,
} from "@noobot/runtime-events";
import { isPlainObject, text } from "@noobot/shared/value";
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

function buildClientPermissions(role = "user", { canUseIDE = false } = {}) {
  const normalizedRole = text(role) || "user";
  const isSuperAdmin = isSuperAdminRole(normalizedRole);
  return {
    role: normalizedRole,
    canChat: true,
    canUseAgentProxy: true,
    canAccessWorkspace: true,
    canAccessAdmin: isSuperAdmin,
    canManageUsers: isSuperAdmin,
    canManageTemplate: isSuperAdmin,
    canManageSystemConfigParams: isSuperAdmin,
    canUseIDE: isSuperAdmin || canUseIDE === true,
  };
}

export function registerAuthRoutes(
  app,
  {
    workspaceService,
    runBotOperation,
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
    pluginQuickSettingsCatalog = [],
  } = {},
) {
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

        const globalConfig =
          typeof globalConfigProvider === "function" ? globalConfigProvider() : {};
        const loadUserConfigSafe = async (targetUserId = "") => {
          try {
            return typeof loadUserConfigForUser === "function"
              ? (await loadUserConfigForUser(targetUserId)) || {}
              : {};
          } catch (error) {
            void writeRuntimeEvent({
              scope: "system",
              source: "service",
              channel: RUNTIME_EVENT_CHANNELS.DIRECT,
              category: RUNTIME_EVENT_CATEGORIES.CONFIG,
              level: "warn",
              event: "service.authRoutes.userConfig.load.failed",
              data: { userIdLength: text(targetUserId).length },
              error,
            });
            return {};
          }
        };
        const superAdmin = globalConfig?.superAdmin || {};
        const superAdminUserId = resolveConfiguredSuperUserId(globalConfig);
        const superAdminCode = text(superAdmin?.connectCode);
        if (
          superAdminUserId &&
          superAdminCode &&
          userId === superAdminUserId &&
          connectCode === superAdminCode
        ) {
          await workspaceService.ensureUserWorkspace(userId);
          await connectorRuntime.unlockUser({ userId, connectCode });
          const loadedSuperAdminConfig = await loadUserConfigSafe(userId);
          const superAdminScenarios = resolveLocalizedBuiltinScenarios(
            globalConfig?.scenarios,
            loadedSuperAdminConfig?.scenarios || {},
            { locale: req.locale },
          );
          const superAdminPlugins = resolveMergedPlugins(
            globalConfig?.plugins,
            loadedSuperAdminConfig?.plugins,
          );
          const superAdminModelCatalog = buildClientModelCatalog(
            globalConfig,
            loadedSuperAdminConfig,
          );
          const apiKey = issueApiKey({ userId, role: "super_admin" });
          res.json({
            ok: true,
            role: "super_admin",
            userId,
            apiKey,
            permissions: buildClientPermissions("super_admin", { canUseIDE: true }),
            scenarios: superAdminScenarios,
            plugins: superAdminPlugins,
            pluginQuickSettingsCatalog,
            toolNameBindings: projectToolBindingSettings(
              { bindings: globalConfig?.tools?.bindings },
              loadedSuperAdminConfig?.tools?.bindings,
            ),
            ...superAdminModelCatalog,
          });
          return;
        }
        if (superAdminUserId && userId === superAdminUserId) {
          throw createBadRequestError(translateText("connect.codeVerifyFailed", req.locale));
        }

        const users = await readWorkspaceUsers();
        const matchedUser = users.find(
          (userItem) => userItem.userId === userId && userItem.connectCode === connectCode,
        );
        if (!matchedUser)
          throw createBadRequestError(translateText("connect.codeVerifyFailed", req.locale));

        await workspaceService.ensureUserWorkspace(userId);
        await connectorRuntime.unlockUser({ userId, connectCode });
        const loadedUserConfig = await loadUserConfigSafe(userId);
        const userScenarios =
          loadedUserConfig && typeof loadedUserConfig === "object"
            ? loadedUserConfig.scenarios || {}
            : {};
        const mergedScenarios = resolveLocalizedBuiltinScenarios(
          globalConfig?.scenarios,
          userScenarios,
          { locale: req.locale },
        );
        const mergedPlugins = resolveMergedPlugins(
          globalConfig?.plugins,
          loadedUserConfig?.plugins,
        );
        const modelCatalog = buildClientModelCatalog(globalConfig, loadedUserConfig);
        const apiKey = issueApiKey({ userId, role: "user" });
        res.json({
          ok: true,
          role: "user",
          userId,
          apiKey,
          permissions: buildClientPermissions("user", {
            canUseIDE: matchedUser?.allowIDE === true,
          }),
          scenarios: mergedScenarios,
          plugins: mergedPlugins,
          pluginQuickSettingsCatalog,
          toolNameBindings: projectToolBindingSettings(
            { bindings: globalConfig?.tools?.bindings },
            loadedUserConfig?.tools?.bindings,
          ),
          ...modelCatalog,
        });
      }),
      { fallbackErrorKey: "connect.failed", translateText },
    ),
  );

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
        const duplicateUserId = normalized.users.find(
          (userItem, index) =>
            normalized.users.findIndex(
              (otherUserItem) => otherUserItem.userId === userItem.userId,
            ) !== index,
        );
        if (duplicateUserId) {
          throw createBadRequestError(
            translateText("common.duplicateUserId", req.locale, {
              userId: duplicateUserId.userId,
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
