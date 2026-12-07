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
const execute = promisify(execFile);
const entry = new URL("./prepare-runtime-params.mjs", import.meta.url).href;
const source = `
  const { prepareNativeRuntimeParams } = await import(${JSON.stringify(entry)});
  console.log(JSON.stringify(await prepareNativeRuntimeParams(JSON.parse(process.argv[1]))));
`;

test("Windows E2E initializes its proxy separately and stages unchanged bytes for desktop migration", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-native-params-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceRoot = path.join(root, "source");
  const workspaceRoot = path.join(root, "target");
  const globalConfigPath = path.join(root, "global.json");
  const pluginRootDir = path.resolve(import.meta.dirname, "../../plugin");
  const file = WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE;
  const sourceFile = path.join(sourceRoot, file);
  const targetFile = path.join(workspaceRoot, file);
  const overrides = { "time.tools.processSettleGraceMs": 7000 };
  const legacy = JSON.stringify({
    ...createDefaultRuntimeParamsDocument(),
    schemaVersion: 3,
    overrides,
  });
  await Promise.all([mkdir(sourceRoot), mkdir(workspaceRoot)]);
  await writeFile(sourceFile, legacy);
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  const prepare = () =>
    execute(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        source,
        JSON.stringify({ sourceRoot, workspaceRoot, globalConfigPath, pluginRootDir }),
      ],
      { env },
    );
  await writeFile(
    globalConfigPath,
    JSON.stringify({ plugins: { workflow: { nodeAgentTimeoutMs: 1000 } } }),
  );
  await assert.rejects(prepare, /Resolve scoped plugin runtime options/);
  await assert.rejects(readFile(targetFile, "utf8"), { code: "ENOENT" });

  await writeFile(globalConfigPath, "{}");
  const { sourceSchemaVersion, expected, fileExpected } = JSON.parse((await prepare()).stdout);
  assert.equal(sourceSchemaVersion, 3);
  assert.equal(fileExpected, true);
  assert.equal(expected.schemaVersion, RUNTIME_PARAMS_SCHEMA_VERSION);
  assert.deepEqual(expected.overrides, overrides);
  assert.equal(await readFile(targetFile, "utf8"), legacy);
  assert.equal(await readFile(sourceFile, "utf8"), legacy);
});
