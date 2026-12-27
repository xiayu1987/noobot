/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createAndroidAccessibilityTool } from "../../src/tools/execution/android-accessibility-tool.js";
import { createTestRuntimeContext } from "../helpers/test-runtime-context.js";
import { createTestAgentExecutionScope } from "../helpers/agent-execution-scope.js";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "../../../shared/runtime-params.js";
import { getRuntimeThresholdSnapshot } from "../../../shared/runtime-threshold-state.js";

if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

function tools(mode, isSuperUser, accessibilitySession) {
  const agentContext = createTestAgentExecutionScope(
    createTestRuntimeContext({
      identity: { sessionId: "ui-policy" },
      globalConfig: { security: { executionIsolation: { mode } } },
      systemRuntime: { persistenceScope: null, isSuperUser },
    }),
    { tools: [{ name: "execute_android_accessibility" }] },
  );
  return createAndroidAccessibilityTool({ agentContext }, { accessibilitySession });
}

test("Android UI registration requires host, administrator and an active grant", () => {
  const grant = crypto.randomUUID();
  assert.equal(tools("host", true, grant).length, 1);
  assert.deepEqual(tools("host", true, ""), []);
  assert.deepEqual(tools("sandbox", true, grant), []);
  assert.deepEqual(tools("host", false, grant), []);
});

test("Android accessibility exposes only the script contract", () => {
  const [tool] = tools("host", true, crypto.randomUUID());
  assert.deepEqual(Object.keys(tool.schema.shape).sort(), ["arguments", "script_body"]);
  assert.equal(
    tool.schema.safeParse({ script_body: "return args;", arguments: { count: 2 } }).success,
    true,
  );
  for (const params of [
    { operation: "snapshot" },
    { script_body: "return 1;", nodeId: 1 },
    { script_body: "return 1;", riskLevel: "critical" },
    { script_body: "" },
    { script_body: 3 },
    { script_body: "return 1;", arguments: [] },
    { script_body: "return 1;", arguments: null },
  ])
    assert.equal(tool.schema.safeParse(params).success, false);
});
