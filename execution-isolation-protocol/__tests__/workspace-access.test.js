/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveScriptExecutionPlan,
  resolveToolExecutionPolicy,
  resolveWorkspaceAccess,
} from "../src/index.js";

function access(toolName, mode, capabilities) {
  const policy = resolveToolExecutionPolicy({
    toolName,
    globalConfig: { security: { executionIsolation: { mode } } },
  });
  return resolveWorkspaceAccess({ toolName, policy, capabilities });
}

test("script execution plan binds the runner without changing the isolation view", () => {
  for (const [mode, provider, runner, workspaceAccess] of [
    ["host", "local", "local", "direct"],
    ["host", "ubuntu", "ubuntu", "transfer"],
    ["host", "termux", "termux", "transfer"],
    ["sandbox", "local", "docker", "mounted"],
  ]) {
    const policy = resolveToolExecutionPolicy({
      toolName: "execute_script",
      globalConfig: { security: { executionIsolation: { mode } } },
    });
    const plan = resolveScriptExecutionPlan({ policy, capabilities: { provider, shell: true } });
    assert.ok(Object.isFrozen(plan));
    assert.deepEqual(plan, { provider: runner, executionView: policy.view, workspaceAccess });
  }
});

test("workspace mapping is independent of host authorization", () => {
  assert.equal(access("read_file", "host"), "direct");
  assert.equal(access("execute_native_script", "host"), "explicit_inputs");
  assert.equal(access("execute_adb_shell", "host"), "none");
  assert.equal(access("execute_android_accessibility", "host"), "none");
  const local = { provider: "local", shell: true };
  assert.equal(access("execute_script", "host", local), "direct");
  assert.equal(access("execute_script", "sandbox", local), "mounted");
  for (const provider of ["ubuntu", "termux"]) {
    const capabilities = { provider, shell: true };
    assert.equal(access("execute_script", "host", capabilities), "transfer");
    assert.throws(
      () => access("execute_script", "sandbox", capabilities),
      /transfer_mount_conflict/u,
    );
  }
});

test("invalid execution capabilities never select local execution", () => {
  for (const capabilities of [
    undefined,
    {},
    { provider: "local", shell: false },
    { provider: "unknown", shell: true },
  ]) {
    assert.throws(
      () => access("execute_script", "host", capabilities),
      /execution_(shell_required|provider_invalid)/u,
    );
  }
});
