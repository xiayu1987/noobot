/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { initializeRuntimeParams } from "@noobot/shared/runtime-params-node";
import { createDefaultRuntimeParamsDocument } from "@noobot/shared/runtime-params";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import { migrateServiceRuntimeParams } from "../../service/runtime-params-migration.js";

async function readRuntimeParamsSource(filePath) {
  try {
    return await readFile(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  }
}

export async function prepareNativeRuntimeParams({
  sourceRoot,
  workspaceRoot,
  globalConfigPath,
  pluginRootDir,
}) {
  const filename = WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE;
  const source = await readRuntimeParamsSource(path.join(sourceRoot, filename));
  const stagingRoot = await mkdtemp(path.join(path.dirname(workspaceRoot), "model-proxy-params-"));
  const stagingFile = path.join(stagingRoot, filename);
  try {
    if (source) await writeFile(stagingFile, source);
    const { sourceSchemaVersion } = await migrateServiceRuntimeParams({
      workspaceRoot: stagingRoot,
      globalConfigPath,
      pluginRootDir,
      write: true,
    });
    const expectedBytes = await readRuntimeParamsSource(stagingFile);
    const expected = expectedBytes
      ? JSON.parse(expectedBytes.toString())
      : createDefaultRuntimeParamsDocument();
    initializeRuntimeParams(stagingFile);
    if (source) await writeFile(path.join(workspaceRoot, filename), source, { flag: "wx" });
    return { sourceSchemaVersion, expected, fileExpected: expectedBytes !== undefined };
  } finally {
    await rm(stagingRoot, { recursive: true });
  }
}
