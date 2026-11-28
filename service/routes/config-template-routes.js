/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { registerFileCrudRoutes } from "./file-crud-routes.js";
import { withJsonError } from "./route-wrapper.js";
import { HTTP_STATUS } from "#agent/constants";
import { isSuperAdminRole } from "#agent/utils";
import { GLOBAL_CONFIG_DOCUMENT_API } from "@noobot/agent-config-protocol";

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
    rebuildRuntimeConfig,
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

  app.get(
    "/internal/config-params",
    withJsonError(
      async (req, res) => {
        const scope = resolveConfigParamScope(req);
        if (!authorizeConfigParamScope(req, res, scope)) return;
        const { payload, userId } = await readScopedConfigParams({
          req,
          createIfMissing: true,
        });
        res.json(await buildScopedConfigParamsResponse({ req, payload, userId }));
      },
      { fallbackErrorKey: "common.readConfigParamsFailed", translateText },
    ),
  );

  app.put(
    "/internal/config-params",
    withJsonError(
      async (req, res) => {
        const scope = resolveConfigParamScope(req);
        if (!authorizeConfigParamScope(req, res, scope)) return;
        const incomingBody = req.body || {};
        const { payload, userId } = await writeScopedConfigParams({
          req,
          values: incomingBody?.values,
          descriptions: incomingBody?.descriptions,
        });
        if (scope === "system") await rebuildRuntimeConfig();
        res.json(await buildScopedConfigParamsResponse({ req, payload, userId }));
      },
      { fallbackErrorKey: "common.saveConfigParamsFailed", translateText },
    ),
  );

  app.get(
    "/internal/config-params/catalog",
    withJsonError(
      async (req, res) => {
        const scope = resolveConfigParamScope(req);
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

  app.get(
    "/internal/admin/config-params",
    requireApiKey,
    requireSuperAdmin,
    withJsonError(
      async (req, res) => {
        const scopedReq = { ...req, query: { ...req.query, scope: "system" } };
        const { payload } = await readScopedConfigParams({ req: scopedReq, createIfMissing: true });
        res.json(await buildScopedConfigParamsResponse({ req: scopedReq, payload }));
      },
      { fallbackErrorKey: "common.readConfigParamsFailed", translateText },
    ),
  );

  app.put(
    "/internal/admin/config-params",
    requireApiKey,
    requireSuperAdmin,
    withJsonError(
      async (req, res) => {
        const scopedReq = { ...req, query: { ...req.query, scope: "system" } };
        const incomingBody = req.body || {};
        const { payload } = await writeScopedConfigParams({
          req: scopedReq,
          values: incomingBody?.values,
          descriptions: incomingBody?.descriptions,
        });
        await rebuildRuntimeConfig();
        res.json(await buildScopedConfigParamsResponse({ req: scopedReq, payload }));
      },
      { fallbackErrorKey: "common.saveConfigParamsFailed", translateText },
    ),
  );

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
