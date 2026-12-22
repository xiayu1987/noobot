/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  createDefaultRuntimeParamsDocument,
  RUNTIME_PARAMS_SCHEMA_VERSION,
} from "@noobot/shared/runtime-params";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import { pluginRuntimeParamKey } from "@noobot/plugin-protocol";
import { HARNESS_RUNTIME_PROFILE } from "../../client/noobot-chat/tests/e2e/protocol/fixtures/harness-runtime-profile.js";
const execute = promisify(execFile);
const entry = new URL("./prepare-protocol-runtime-params.mjs", import.meta.url).href;
const source = `
  const { prepareProtocolRuntimeParams } = await import(${JSON.stringify(entry)});
  const { activeRuntimeParams } = await import("@noobot/shared/runtime-params");
  const result = await prepareProtocolRuntimeParams(JSON.parse(process.argv[1]));
  console.log(JSON.stringify({ ...result, active: activeRuntimeParams() }));
`;

test("filtered protocol E2E stages Harness settings without replacing its active snapshot", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-protocol-params-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspaceRoot = path.join(root, "target");
  const globalConfigPath = path.join(root, "global.json");
  const pluginRootDir = path.resolve(import.meta.dirname, "../../plugin");
  const file = WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE;
  const targetFile = path.join(workspaceRoot, file);
  const overrides = { "time.tools.processSettleGraceMs": 7000 };
  const legacy = JSON.stringify({
    ...createDefaultRuntimeParamsDocument(),
    schemaVersion: 3,
    overrides,
  });
  await mkdir(workspaceRoot);
  await writeFile(targetFile, legacy);
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  const prepare = () =>
    execute(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        source,
        JSON.stringify({ workspaceRoot, globalConfigPath, pluginRootDir, suite: "all" }),
      ],
      { env, cwd: import.meta.dirname },
    );
  await writeFile(
    globalConfigPath,
    JSON.stringify({ plugins: { workflow: { nodeAgentTimeoutMs: 1000 } } }),
  );
  await assert.rejects(prepare, /Resolve scoped plugin runtime options/);
  assert.equal(await readFile(targetFile, "utf8"), legacy);

  await writeFile(globalConfigPath, "{}");
  const { sourceSchemaVersion, expected, active } = JSON.parse((await prepare()).stdout);
  assert.equal(sourceSchemaVersion, 3);
  assert.equal(expected.schemaVersion, RUNTIME_PARAMS_SCHEMA_VERSION);
  assert.deepEqual(expected.overrides, {
    ...overrides,
    "time.tools.foregroundWaitMs": 40000,
    "time.tools.backgroundOverdueMs": 60000,
    "time.tools.managedExecutionDeadlineMs": 600000,
    ...Object.fromEntries(
      Object.entries(HARNESS_RUNTIME_PROFILE).map(([id, value]) => [
        pluginRuntimeParamKey("harness", id),
        value,
      ]),
    ),
  });
  assert.deepEqual(JSON.parse(await readFile(targetFile, "utf8")), expected);
  assert.deepEqual(active.overrides, overrides);
});
