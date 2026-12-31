/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isSuperAdminRole, resolveConfiguredSuperUserId } from "#agent/utils";
import path from "node:path";
import { access, mkdir, readdir } from "node:fs/promises";
import { registerFileCrudRoutes } from "./file-crud-routes.js";
import { resolveFileMutationRoot } from "noobot-agent/file-mutation-service";
import { buildWorkspaceTree } from "../services/workspace-tree-service.js";
import { buildDirectoryArchiveFile } from "../services/zip-service.js";
import {
  createBadRequestError,
  createJsonRouteWrapper,
  workspaceErrorMessage,
} from "./route-wrapper.js";
import {
  RUNTIME_EVENT_CATEGORIES,
  RUNTIME_EVENT_CHANNELS,
  writeRuntimeEvent,
} from "@noobot/runtime-events";
import {
  projectUserVisibleConfigDeclarations,
  projectToolBindingSettings,
  requireConfigSaveDocument,
  CONFIG_DOCUMENT_SCOPE,
} from "@noobot/agent-config-protocol";
import { BUILTIN_TOOL_IDS } from "noobot-agent/tools";
import {
  WORKSPACE_LAYOUT,
  WORKSPACE_ROOT_LAYOUT,
  isWorkspaceUserConfigRelativePath,
  normalizeWorkspaceSections,
  workspaceResetResult,
} from "@noobot/workspace-protocol";
import { isPlainObject, text } from "@noobot/shared/value";
import { assertRuntimeParamsFileWriteAllowed } from "@noobot/shared/runtime-params-node";

const RESERVED_WORKSPACE_ROOT_DIRS = new Set([
  WORKSPACE_LAYOUT.MEMORY_DIR,
  WORKSPACE_LAYOUT.RUNTIME_DIR,
  "service",
  WORKSPACE_LAYOUT.SERVICES_DIR,
  "skill",
  WORKSPACE_LAYOUT.SKILLS_DIR,
]);

async function listWorkspaceUserDirs(root = "", globalConfig = {}) {
  await mkdir(root, { recursive: true });
  const entries = await readdir(root, { withFileTypes: true });
  const userDirs = [];
  for (const entry of entries) {
    const userId = text(entry?.name);
    if (!entry.isDirectory() || !userId || userId.startsWith(".")) continue;
    if (userId.endsWith(".mutation-lock") || userId.endsWith(".mutation-locks")) continue;
    if (RESERVED_WORKSPACE_ROOT_DIRS.has(userId)) continue;
    try {
      await access(path.join(root, userId, "config.json"));
      userDirs.push(userId);
    } catch (error) {
      void writeRuntimeEvent({
        scope: "system",
        source: "service",
        channel: RUNTIME_EVENT_CHANNELS.DIRECT,
        category: RUNTIME_EVENT_CATEGORIES.CONFIG,
        level: "warn",
        event: "service.workspaceRoutes.userConfig.access.failed",
        data: { rootPathLength: String(root || "").length, userIdLength: userId.length },
        error,
      });
    }
  }
  const superAdminUserId = resolveConfiguredSuperUserId(globalConfig);
  if (superAdminUserId && !userDirs.includes(superAdminUserId)) {
    userDirs.push(superAdminUserId);
  }
  return userDirs;
}

function readResetSections(body) {
  if (body !== undefined && !isPlainObject(body)) {
    throw createBadRequestError("Expected a workspace reset object");
  }
  try {
    return normalizeWorkspaceSections(body?.sections);
  } catch (error) {
    if (error.code !== "WORKSPACE_SECTIONS_INVALID") throw error;
    throw createBadRequestError(error.message, { code: error.code });
  }
}

export function registerWorkspaceRoutes(
  app,
  {
    workspaceService,
    workspaceRootPath,
    requireApiKey,
    requireSuperAdmin,
    globalConfig,
    translateText,
  } = {},
) {
  const jsonRoute = createJsonRouteWrapper({ translateText });
  const toolBindingSettings = () => ({
    toolIds: BUILTIN_TOOL_IDS,
    bindings: projectToolBindingSettings({
      bindings: globalConfig?.tools?.bindings,
    }),
  });
  const authorizeWrite = ({ filePath, content }) => {
    const workspaceRoot = workspaceRootPath();
    assertRuntimeParamsFileWriteAllowed(
      filePath,
      path.join(workspaceRoot, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE),
    );
    const relativePath = path.relative(workspaceRoot, filePath).split(path.sep).join("/");
    if (!isWorkspaceUserConfigRelativePath(relativePath)) return;
    try {
      const document = JSON.parse(content);
      requireConfigSaveDocument(document, {
        scope: CONFIG_DOCUMENT_SCOPE.USER,
        toolBindings: toolBindingSettings(),
        declarations: projectUserVisibleConfigDeclarations(globalConfig),
      });
    } catch (error) {
      throw createBadRequestError(error.message, { code: error.code || "INVALID_CONFIG_DOCUMENT" });
    }
  };

  app.post(
    "/internal/workspace/reset/:userId",
    jsonRoute(
      async (req, res) => {
        const { userId } = req.params;
        const sections = readResetSections(req.body);
        const result = await workspaceService.resetUserWorkspace(userId, { sections });
        res.json(workspaceResetResult(userId, result));
      },
      { fallbackErrorKey: "common.resetWorkspaceFailed" },
    ),
  );

  app.post(
    "/internal/workspace/sync/:userId",
    jsonRoute(
      async (req, res) => {
        const { userId } = req.params;
        const basePath = await workspaceService.syncUserWorkspace(userId);
        res.json({ ok: true, userId, root: basePath });
      },
      { fallbackErrorKey: "common.syncWorkspaceFailed" },
    ),
  );

  app.get(
    "/internal/workspace/:userId/config-declarations",
    jsonRoute(
      async (_req, res) => {
        res.json({
          ok: true,
          declarations: {
            ...projectUserVisibleConfigDeclarations(globalConfig),
            toolBindings: toolBindingSettings(),
          },
        });
      },
      { fallbackErrorKey: "common.readWorkspaceFileFailed" },
    ),
  );

  registerFileCrudRoutes(app, {
    routePrefix: "/internal/workspace/:userId",
    authorizeWrite,
    resolveRootPath: (req) => workspaceService.ensureUserWorkspace(text(req?.params?.userId)),
    buildWorkspaceTree,
    buildDirectoryArchiveFile,
    translateText,
    trackMutations: false,
    readMutations: true,
    resolveMutationRoot: async (req) => {
      const userId = text(req.params.userId);
      const sessionId = text(req.query.sessionId);
      const parentSessionId = text(req.query.parentSessionId);
      const scopeId = text(req.query.scopeId);
      const relativeDir = text(req.query.relativeDir);
      const allowedRoot = text(req.query.allowedRoot);
      if (!userId || !sessionId) {
        throw createBadRequestError("session id is required for file mutations");
      }
      const scopeValues = [scopeId, relativeDir, allowedRoot];
      const hasPersistenceScope = scopeValues.some(Boolean);
      if (hasPersistenceScope && !scopeValues.every(Boolean)) {
        throw createBadRequestError(
          "complete session persistence scope is required for file mutations",
        );
      }
      const scope = await workspaceService.locateSessionScope({
        userId,
        sessionId,
        persistenceScope: hasPersistenceScope
          ? { scopeId, parentSessionId, relativeDir, allowedRoot }
          : null,
      });
      return resolveFileMutationRoot(scope?.sessionDir);
    },
    i18nKeys: {
      treeFailed: "",
      readFailed: "",
      saveFailed: "",
      downloadFailed: "",
    },
    responseBuilders: {
      tree: ({ req, root, tree }) => ({
        ok: true,
        userId: text(req?.params?.userId),
        root,
        tree,
      }),
    },
  });

  app.post(
    "/internal/admin/workspace-all/sync",
    requireApiKey,
    requireSuperAdmin,
    jsonRoute(
      async (_req, res) => {
        const root = workspaceRootPath();
        const userDirs = await listWorkspaceUserDirs(root, globalConfig);
        const syncedUsers = [];
        for (const userId of userDirs) {
          try {
            await workspaceService.syncUserWorkspace(userId);
            syncedUsers.push(userId);
          } catch (error) {
            void writeRuntimeEvent({
              scope: "system",
              source: "service",
              channel: RUNTIME_EVENT_CHANNELS.DIRECT,
              category: RUNTIME_EVENT_CATEGORIES.SYSTEM,
              level: "warn",
              event: "service.workspaceRoutes.syncUserWorkspace.failed",
              data: { userIdLength: String(userId || "").length },
              error,
            });
          }
        }
        res.json({
          ok: true,
          syncedUsers,
          total: userDirs.length,
          success: syncedUsers.length,
        });
      },
      { fallbackErrorKey: "common.syncAllWorkspaceFailed" },
    ),
  );

  app.post(
    "/internal/admin/workspace-all/reset",
    requireApiKey,
    requireSuperAdmin,
    jsonRoute(
      async (req, res) => {
        const sections = readResetSections(req.body);
        const root = workspaceRootPath();
        const userDirs = await listWorkspaceUserDirs(root, globalConfig);
        const results = [];
        for (const userId of userDirs) {
          try {
            const result = await workspaceService.resetUserWorkspace(userId, { sections });
            results.push(workspaceResetResult(userId, result));
          } catch (error) {
            results.push({
              userId,
              ok: false,
              errorCode: error.code,
              error: workspaceErrorMessage(error, translateText, req.locale) || error.message,
            });
            void writeRuntimeEvent({
              scope: "system",
              source: "service",
              channel: RUNTIME_EVENT_CHANNELS.DIRECT,
              category: RUNTIME_EVENT_CATEGORIES.SYSTEM,
              level: "warn",
              event: "service.workspaceRoutes.resetUserWorkspace.failed",
              data: {
                userIdLength: String(userId || "").length,
                sectionCount: sections.length,
              },
              error,
            });
          }
        }
        const resetUsers = results.filter((result) => result.ok).map(({ userId }) => userId);
        res.json({
          ok: resetUsers.length === userDirs.length,
          resetUsers,
          results,
          total: userDirs.length,
          success: resetUsers.length,
          sections,
        });
      },
      { fallbackErrorKey: "common.resetAllWorkspaceFailed" },
    ),
  );

  registerFileCrudRoutes(app, {
    routePrefix: "/internal/admin/workspace-all",
    authorizeWrite,
    resolveRootPath: workspaceRootPath,
    trackMutations: false,
    middleware: [requireApiKey, requireSuperAdmin],
    buildWorkspaceTree,
    buildDirectoryArchiveFile,
    translateText,
    allowAbsolutePath: (req) => isSuperAdminRole(req?.auth?.role),
  });
}
