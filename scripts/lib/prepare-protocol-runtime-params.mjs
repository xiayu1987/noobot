/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import path from "node:path";
import { pluginRuntimeParamKey } from "@noobot/plugin-protocol";
import { readPluginRuntimeParamCatalog } from "@noobot/plugin-runtime";
import {
  createRuntimeParamsStore,
  initializeRuntimeParams,
  readRuntimeParamsDocument,
} from "@noobot/shared/runtime-params-node";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import { HARNESS_RUNTIME_PROFILE } from "../../client/noobot-chat/tests/e2e/protocol/fixtures/harness-runtime-profile.js";
import { TASK_RUNTIME_PROFILE } from "../../client/noobot-chat/tests/e2e/protocol/fixtures/task-runtime-profile.js";
import { migrateServiceRuntimeParams } from "../../service/runtime-params-migration.js";

export async function prepareProtocolRuntimeParams({
  workspaceRoot: isolatedWorkspaceRoot,
  globalConfigPath,
  pluginRootDir,
  suite,
}) {
  const { sourceSchemaVersion } = await migrateServiceRuntimeParams({
    workspaceRoot: isolatedWorkspaceRoot,
    globalConfigPath,
    pluginRootDir,
    write: true,
  });
  if (suite !== "full" && suite !== "all") return;
  const filePath = path.join(isolatedWorkspaceRoot, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
  const catalog = await readPluginRuntimeParamCatalog(pluginRootDir);
  initializeRuntimeParams(filePath, { catalog });
  const store = createRuntimeParamsStore(filePath, { catalog });
  const { revision, catalogRevision, overrides } = store.read();
  const profile = Object.fromEntries(
    Object.entries(HARNESS_RUNTIME_PROFILE).map(([id, value]) => [
      pluginRuntimeParamKey("harness", id),
      value,
    ]),
  );
  store.save(
    { revision, catalogRevision, overrides: { ...overrides, ...profile, ...TASK_RUNTIME_PROFILE } },
    "e2e-protocol-fixture",
  );
  return {
    sourceSchemaVersion,
    expected: readRuntimeParamsDocument(filePath, catalog),
  };
}
