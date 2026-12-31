/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import { auditSuiteConfiguration } from "./configuration-audit.mjs";

test("audit reports every changed document without exposing its contents", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-audit-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const configPath = path.join(root, "global.config.json");
  const paramsPath = path.join(root, "config-params.json");
  const runtimePath = path.join(root, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
  const config = { workspace_root: root, default_provider: "selected" };
  const params = { values: { token: "private" } };
  const runtimeParams = { sourceSchemaVersion: 1, expected: { schemaVersion: 2 } };
  const audit = () => auditSuiteConfiguration({ configPath, config, params, runtimeParams });
  fs.writeFileSync(configPath, JSON.stringify(config));
  fs.writeFileSync(paramsPath, JSON.stringify(params));
  fs.writeFileSync(runtimePath, JSON.stringify(runtimeParams.expected));
  assert.equal(audit().status, "passed");
  fs.writeFileSync(configPath, JSON.stringify({ ...config, default_provider: "other" }));
  fs.writeFileSync(paramsPath, "private invalid document");
  fs.unlinkSync(runtimePath);
  assert.deepEqual(audit(), {
    status: "failed",
    model: "selected",
    failures: [
      "global.config.json: mismatch",
      "config-params.json: SyntaxError",
      `${path.basename(runtimePath)}: ENOENT`,
    ],
  });
});
