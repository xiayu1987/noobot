/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { RUNTIME_PARAMS_SCHEMA_VERSION } from "@noobot/shared/runtime-params";
import { WORKSPACE_LAYOUT, WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import { migrateServiceRuntimeParams } from "../runtime-params-migration.js";

test("invalid user configuration defers publication but not validated startup", async (context) => {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-preflight-"));
  context.after(() => rm(workspaceRoot, { recursive: true, force: true }));
  const globalConfigPath = path.join(workspaceRoot, "global.config.json");
  const params = path.join(workspaceRoot, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
  const directory = path.join(workspaceRoot, "user-one");
  const user = path.join(directory, WORKSPACE_LAYOUT.CONFIG_FILE);
  const old = JSON.stringify({ schemaVersion: 4, revision: 0, overrides: {}, history: [] });
  await mkdir(directory);
  await writeFile(params, old);
  await writeFile(globalConfigPath, "{}");
  await writeFile(user, "{");
  const target = {
    workspaceRoot,
    globalConfigPath,
    pluginRootDir: fileURLToPath(new URL("../../plugin", import.meta.url)),
  };
  await assert.rejects(migrateServiceRuntimeParams({ ...target, write: true }), SyntaxError);
  const pending = [];
  const launch = () =>
    migrateServiceRuntimeParams({
      ...target,
      startup: true,
      onDeferred: (...args) => pending.push(args),
    });
  await launch();
  const [[snapshot, cause, blockers]] = pending;
  assert.equal(snapshot.schemaVersion, RUNTIME_PARAMS_SCHEMA_VERSION);
  assert.equal(cause, "RUNTIME_PARAMS_PREFLIGHT_BLOCKED");
  assert.deepEqual(blockers, [{ filePath: user, code: "INVALID_USER_CONFIG" }]);
  assert.equal(await readFile(params, "utf8"), old);
  assert.equal(await readFile(user, "utf8"), "{");
  await writeFile(globalConfigPath, "{");
  await assert.rejects(launch(), SyntaxError);
  await writeFile(globalConfigPath, "{}");
  await writeFile(user, "{}");
  await launch();
  assert.deepEqual(JSON.parse(await readFile(params, "utf8")), snapshot);
  assert.equal(await launch(), undefined);
  assert.equal(pending.length, 1);
});
