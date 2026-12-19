/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { isPlainObject } from "@noobot/shared/value";
import { configuredPluginOptionIssues } from "@noobot/plugin-protocol";
import { readPluginRuntimeParamMigrationSources } from "@noobot/plugin-runtime";
import { RUNTIME_PARAMS_SCHEMA_VERSION } from "@noobot/shared/runtime-params";
import {
  migrateRuntimeParamsFile,
  readRuntimeParamsSchemaVersion,
} from "@noobot/shared/runtime-params-node";
import { WORKSPACE_LAYOUT, WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import { transformLegacyRuntimeParams } from "./bootstrap/legacy-runtime-params.js";

function scopedConflicts(plugins, manifests) {
  if (plugins == null) return [];
  return manifests.flatMap((manifest) =>
    Array.from(configuredPluginOptionIssues(manifest, plugins[manifest.id]), ({ paths, message }) =>
      paths.map((key) => `${manifest.id}.${key}${message ? `: ${message}` : ""}`),
    ).flat(),
  );
}

async function readConfig(file, optional, commitBlockers) {
  try {
    const source = JSON.parse(await readFile(file, "utf8"));
    if (!isPlainObject(source)) throw new SyntaxError(`Expected a configuration object: ${file}`);
    return source;
  } catch (error) {
    if (!optional) throw error;
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    const code = error instanceof SyntaxError ? "INVALID_USER_CONFIG" : error.code;
    if (!commitBlockers || !code) throw error;
    commitBlockers.push({ filePath: file, code });
    return null;
  }
}

export async function migrateServiceRuntimeParams({
  workspaceRoot,
  globalConfigPath,
  pluginRootDir,
  externalConfigs = [],
  write = false,
  startup = false,
  onDeferred,
}) {
  const filePath = path.join(workspaceRoot, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
  if (startup && readRuntimeParamsSchemaVersion(filePath) === RUNTIME_PARAMS_SCHEMA_VERSION) {
    return;
  }

  const { catalog, manifests } = await readPluginRuntimeParamMigrationSources(pluginRootDir);
  const entries = await readdir(workspaceRoot, { withFileTypes: true });
  const userConfigs = entries
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => path.join(workspaceRoot, entry.name, WORKSPACE_LAYOUT.CONFIG_FILE));
  const requiredConfigs = new Set([globalConfigPath, ...externalConfigs]);
  const configPaths = new Set([...requiredConfigs, ...userConfigs]);
  const checkedSources = [];
  const conflicts = [];
  const deferCommit = startup ? onDeferred : undefined;
  const commitBlockers = deferCommit ? [] : undefined;
  for (const configPath of configPaths) {
    const source = await readConfig(configPath, !requiredConfigs.has(configPath), commitBlockers);
    if (source === null) continue;
    checkedSources.push(configPath);
    conflicts.push(
      ...["plugins", "pluginModelConfig"].flatMap((scope) =>
        scopedConflicts(source[scope], manifests).map((key) => `${configPath}: ${scope}.${key}`),
      ),
    );
  }
  if (conflicts.length) {
    throw new Error(
      `Resolve scoped plugin runtime options before migration:\n${conflicts.join("\n")}`,
    );
  }

  const report = migrateRuntimeParamsFile(filePath, {
    catalog,
    transform: transformLegacyRuntimeParams,
    commitBlockers,
    write: write || startup,
    onDeferred: deferCommit,
  });
  return { checkedSources: checkedSources.sort(), ...report };
}
