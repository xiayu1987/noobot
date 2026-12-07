/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import path from "node:path";
import { PLUGIN_SURFACE } from "@noobot/plugin-protocol";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol";
import { createRuntimeParamsStore } from "@noobot/shared/runtime-params-node";
import {
  RUNTIME_PARAMS_API,
  RUNTIME_PARAMS_SNAPSHOT_API,
  activeRuntimeParams,
  coreRuntimeParamOverrides,
} from "@noobot/shared/runtime-params";

export function registerRuntimeParamsRoutes(
  app,
  {
    requireApiKey,
    requireSuperAdmin,
    workspaceRootPath,
    readAgentRuntimeParamReceipt,
    readServiceRuntimeParamReceipt,
  },
) {
  const store = createRuntimeParamsStore(
    path.join(workspaceRootPath(), WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE),
  );
  const receiptReaders = {
    [PLUGIN_SURFACE.AGENT]: readAgentRuntimeParamReceipt,
    [PLUGIN_SURFACE.SERVICE]: readServiceRuntimeParamReceipt,
  };
  function project(state) {
    return {
      ...state,
      catalog: state.catalog.map((row) => {
        if (!row.consumers) return row;
        return {
          ...row,
          consumerReceipts: row.consumers.map((surface) => ({
            surface,
            ...receiptReaders[surface](row.module, row.id),
          })),
        };
      }),
    };
  }
  const respond = (action) => (req, res, next) => {
    try {
      res.json(project(action(req)));
    } catch (error) {
      if (!error.statusCode) {
        next(error);
        return;
      }
      res.status(error.statusCode).json({ ok: false, code: error.code, error: error.message });
    }
  };
  app.get(RUNTIME_PARAMS_SNAPSHOT_API, (...[, res]) => {
    const { schemaVersion, revision, overrides } = activeRuntimeParams();
    res.setHeader("Cache-Control", "no-store");
    res.json({ schemaVersion, revision, overrides: coreRuntimeParamOverrides(overrides) });
  });
  app.get(
    RUNTIME_PARAMS_API,
    requireApiKey,
    requireSuperAdmin,
    respond(() => store.read()),
  );
  app.put(
    RUNTIME_PARAMS_API,
    requireApiKey,
    requireSuperAdmin,
    respond((req) => store.save(req.body, req.auth.userId)),
  );
}
