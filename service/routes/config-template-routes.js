/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { registerFileCrudRoutes } from "./file-crud-routes.js";
import { withJsonError } from "./route-wrapper.js";
import { HTTP_STATUS } from "#agent/constants";
import { isSuperAdminRole } from "#agent/utils";
import {
  CONFIG_PARAMS_API,
  CONFIG_PARAMS_CATALOG_API,
  createConfigParamsSnapshot,
  GLOBAL_CONFIG_DOCUMENT_API,
  SYSTEM_CONFIG_PARAMS_ACTIVATION_API,
} from "@noobot/agent-config-protocol";

export function registerConfigAndTemplateRoutes(
  app,
  {
    requireApiKey,
    requireSuperAdmin,
    globalConfigDocumentService,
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
    translateText,
  } = {},
) {
  app.get(
    GLOBAL_CONFIG_DOCUMENT_API,
    requireApiKey,
    requireSuperAdmin,
    withJsonError(async (_req, res) => {
      res.json({ ok: true, ...(await globalConfigDocumentService.read()) });
    }),
  );
  app.put(
    GLOBAL_CONFIG_DOCUMENT_API,
    requireApiKey,
    requireSuperAdmin,
    withJsonError(async (req, res) => {
      res.json({ ok: true, ...(await globalConfigDocumentService.save(req.body)) });
    }),
  );

  function authorizeConfigParamScope(req, res, scope) {
    if (scope !== "system" || isSuperAdminRole(req?.auth?.role)) return true;
    res.status(HTTP_STATUS.FORBIDDEN).json({
      ok: false,
      error: translateText("common.superAdminRequiredForSystemParams", req.locale),
    });
    return false;
  }

  function respondWithScopedParams(res, result) {
    if (result.scope === "system") res.set("Cache-Control", "no-store");
    res.json({ ok: true, ...result });
  }

  app.get(
    CONFIG_PARAMS_API,
    withJsonError(
      async (req, res) => {
        const scope = resolveConfigParamScope(req);
        if (!authorizeConfigParamScope(req, res, scope)) return;
        const selection = await readScopedConfigParams({ req });
        respondWithScopedParams(res, await buildScopedConfigParamsResponse(selection));
      },
      { fallbackErrorKey: "common.readConfigParamsFailed", translateText },
    ),
  );

  app.put(
    CONFIG_PARAMS_API,
    withJsonError(
      async (req, res) => {
        const scope = resolveConfigParamScope(req);
        if (!authorizeConfigParamScope(req, res, scope)) return;
        const saved = await writeScopedConfigParams({
          req,
          values: req.body?.values,
          descriptions: req.body?.descriptions,
          revision: req.body?.revision,
        });
        respondWithScopedParams(res, createConfigParamsSnapshot(saved));
      },
      { fallbackErrorKey: "common.saveConfigParamsFailed", translateText },
    ),
  );

  app.get(
    CONFIG_PARAMS_CATALOG_API,
    withJsonError(
      async (req, res) => {
        const scope = resolveConfigParamScope(req);
        if (!authorizeConfigParamScope(req, res, scope)) return;
        const { payload, userId } = await readScopedConfigParams({ req, createIfMissing: true });
        const keys =
          scope === "system"
            ? await collectConfigTemplateKeys()
            : await collectUserConfigTemplateKeys(userId);
        const catalog = buildConfigParamCatalog({
          keys,
          descriptions: payload?.descriptions || {},
          values: payload?.values || {},
        });
        res.json({ ok: true, scope, catalog });
      },
      {
        fallbackErrorKey: "common.loadConfigParamsCatalogFailed",
        translateText,
      },
    ),
  );

  app.get(SYSTEM_CONFIG_PARAMS_ACTIVATION_API, requireApiKey, requireSuperAdmin, (...[, res]) => {
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, activation: readSystemConfigParamsActivation() });
  });

  registerFileCrudRoutes(app, {
    routePrefix: "/internal/admin/template",
    resolveRootPath: templateRootPath,
    trackMutations: false,
    middleware: [requireApiKey, requireSuperAdmin],
    buildWorkspaceTree,
    translateText,
    i18nKeys: {
      treeFailed: "common.loadTemplateTreeFailed",
      readFailed: "common.readTemplateFileFailed",
      saveFailed: "common.saveTemplateFileFailed",
    },
  });
}
