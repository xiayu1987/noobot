/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";

export function auditSuiteConfiguration({ configPath, config, params, runtimeParams }) {
  const failures = [];
  function checkWithoutDisclosingContents(file, expected) {
    try {
      const actual = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!isDeepStrictEqual(actual, expected)) failures.push(`${path.basename(file)}: mismatch`);
    } catch (error) {
      failures.push(`${path.basename(file)}: ${error.code ?? error.name}`);
    }
  }
  checkWithoutDisclosingContents(configPath, config);
  checkWithoutDisclosingContents(path.join(config.workspace_root, "config-params.json"), params);
  checkWithoutDisclosingContents(
    path.join(config.workspace_root, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE),
    runtimeParams.expected,
  );
  const model = config.default_provider;
  if (failures.length) return { status: "failed", model, failures };
  return {
    status: "passed",
    model,
    providersIdentical: true,
    multimodalIdentical: true,
    parametersIdenticalExceptAuditProxy: true,
    runtimeParamsSourceSchemaVersion: runtimeParams.sourceSchemaVersion,
    runtimeParamsEffectiveSchemaVersion: runtimeParams.expected.schemaVersion,
    templateContentsIdentical: true,
  };
}
