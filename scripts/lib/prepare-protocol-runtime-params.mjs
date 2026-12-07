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
import { migrateServiceRuntimeParams } from "../../service/runtime-params-migration.js";

// The caller passes only its isolated E2E workspace, never the source workspace.
export async function prepareProtocolRuntimeParams({
  workspaceRoot,
  globalConfigPath,
  pluginRootDir,
  suite,
}) {
  const { sourceSchemaVersion } = await migrateServiceRuntimeParams({
    workspaceRoot,
    globalConfigPath,
    pluginRootDir,
    write: true,
  });
  if (suite !== "full" && suite !== "all") return;
  const filePath = path.join(workspaceRoot, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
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
    { revision, catalogRevision, overrides: { ...overrides, ...profile } },
    "e2e-protocol-fixture",
  );
  return {
    sourceSchemaVersion,
    expected: readRuntimeParamsDocument(filePath, catalog),
  };
}
