/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import path from "node:path";
import {
  resolveConfiguredWorkspaceRoot,
  resolveGlobalConfigPath,
  WORKSPACE_ROOT_ENV,
} from "@noobot/runtime-topology-protocol/workspace-root";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import { initializePluginRuntimeParams } from "@noobot/plugin-runtime";
import { applyStartupRuntimeEnv, loadStartupContext } from "../services/startup-context-service.js";
import { migrateServiceRuntimeParams } from "../runtime-params-migration.js";
import { readServiceStartupEnv } from "./startup-environment.js";

let startupContext;

export async function resolveServiceRuntimeParamsTarget({ argv, cwd, env }) {
  const startupEnv = readServiceStartupEnv({ cwd, env });
  const context = await loadStartupContext({ argv, cwd, env: startupEnv });
  const globalConfigPath = resolveGlobalConfigPath({
    serviceDir: cwd,
    env: { ...startupEnv, ...context.runtime.env },
  });
  const workspaceRoot = resolveConfiguredWorkspaceRoot({
    serviceDir: cwd,
    globalConfigPath,
  });
  return {
    context,
    startupEnv,
    target: { workspaceRoot, globalConfigPath, pluginRootDir: context.paths.pluginRootDir },
  };
}

export async function initializeServiceRuntimeParams({ argv, cwd, env }) {
  const { context, startupEnv, target } = await resolveServiceRuntimeParamsTarget({
    argv,
    cwd,
    env,
  });
  const { workspaceRoot, pluginRootDir } = target;
  Object.assign(env, startupEnv);
  applyStartupRuntimeEnv(context, { env });
  await migrateServiceRuntimeParams({ ...target, startup: true });
  await initializePluginRuntimeParams({
    pluginRootDir,
    filePath: path.join(workspaceRoot, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE),
  });
  env[WORKSPACE_ROOT_ENV] = workspaceRoot;
  startupContext = context;
}

export function readInitializedStartupContext() {
  if (!startupContext) throw new Error("service runtime parameters have not been initialized");
  return startupContext;
}
