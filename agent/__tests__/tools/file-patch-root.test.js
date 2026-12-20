/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { resolvePatchTargetsWithOptions } from "../../src/tools/execution/file-patch.js";
import {
  classifyToolInputPath,
  normalizePathForPlatform,
  TOOL_PATH_VIEWS,
} from "@noobot/path-resolver";
import { ERROR_CODE } from "../../src/shared/errors/constants.js";
import { createTestRuntimeContext } from "../helpers/test-runtime-context.js";
import { createTestAgentExecutionScope } from "../helpers/agent-execution-scope.js";

function buildAgentContext(basePath = "", userId = "u-test", overrides = {}) {
  const runtimeOverrides =
    overrides?.runtime && typeof overrides.runtime === "object" ? overrides.runtime : {};
  return createTestAgentExecutionScope(
    createTestRuntimeContext({
      basePath,
      globalConfig: {},
      userConfig: {},
      identity: { userId, sessionId: "s-1" },
      systemRuntime: {
        config: {},
      },
      ...runtimeOverrides,
    }),
    {
      identity: {
        userId,
        sessionId: "s-1",
        rootSessionId: "s-1",
        parentSessionId: "",
        dialogProcessId: "d-1",
        turnScopeId: "t-1",
        runId: "r-1",
        presentationMessageId: "m-1",
      },
    },
  );
}

async function mkWorkspace(prefix) {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  return basePath;
}

function modifyPatch(target) {
  return [{ oldPath: target, newPath: target, mode: "update", hunks: [] }];
}

test("resolvePatchRoot: 空 root 落在工作区默认根", async () => {
  const basePath = await mkWorkspace("noobot-patch-root-empty-");
  try {
    await fs.writeFile(path.join(basePath, "a.txt"), "one\ntwo\n", "utf8");
    const agentContext = buildAgentContext(basePath);
    const resolved = await resolvePatchTargetsWithOptions({
      patches: modifyPatch("a.txt"),
      agentContext,
      root: "",
    });
    assert.equal(resolved.length, 1);
    assert.equal(
      resolved[0].resolvedOldPath,
      normalizePathForPlatform(path.join(basePath, "a.txt")),
    );
    assert.equal(
      resolved[0].resolvedNewPath,
      normalizePathForPlatform(path.join(basePath, "a.txt")),
    );
  } finally {
    await fs.rm(basePath, { recursive: true, force: true });
  }
});

test("resolvePatchRoot: 工作区相对子目录 root 生效", async () => {
  const basePath = await mkWorkspace("noobot-patch-root-child-");
  try {
    await fs.mkdir(path.join(basePath, "sub"), { recursive: true });
    await fs.writeFile(path.join(basePath, "sub", "b.txt"), "one\ntwo\n", "utf8");
    const agentContext = buildAgentContext(basePath);
    const resolved = await resolvePatchTargetsWithOptions({
      patches: modifyPatch("b.txt"),
      agentContext,
      root: "sub",
    });
    assert.equal(resolved.length, 1);
    assert.equal(
      resolved[0].resolvedOldPath,
      normalizePathForPlatform(path.join(basePath, "sub", "b.txt")),
    );
    assert.equal(
      resolved[0].resolvedNewPath,
      normalizePathForPlatform(path.join(basePath, "sub", "b.txt")),
    );
  } finally {
    await fs.rm(basePath, { recursive: true, force: true });
  }
});

test("resolvePatchRoot: sandbox 模式下 root 保持逻辑路径并只解析一次", async () => {
  const workspaceRoot = await mkWorkspace("noobot-patch-root-sandbox-");
  const basePath = path.join(workspaceRoot, "u-test");
  try {
    await fs.mkdir(path.join(basePath, "runtime", "ops_workdir"), { recursive: true });
    await fs.writeFile(
      path.join(basePath, "runtime", "ops_workdir", "case.txt"),
      "one\ntwo\n",
      "utf8",
    );
    const agentContext = buildAgentContext(basePath, "u-test", {
      runtime: {
        globalConfig: {
          workspaceRoot,
          security: { executionIsolation: { mode: "sandbox" } },
        },
      },
    });
    const resolved = await resolvePatchTargetsWithOptions({
      patches: modifyPatch("case.txt"),
      agentContext,
      root: "runtime/ops_workdir",
    });
    assert.equal(
      resolved[0].resolvedOldPath,
      normalizePathForPlatform(path.join(basePath, "runtime", "ops_workdir", "case.txt")),
    );
    assert.deepEqual(resolved[0].oldPathRef, {
      view: "workspace",
      path: "runtime/ops_workdir/case.txt",
      owner: "u-test",
    });
  } finally {
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test("resolvePatchRoot: 非工作区相对子目录 root 一律拒绝", async () => {
  const basePath = await mkWorkspace("noobot-patch-root-reject-");
  try {
    await fs.writeFile(path.join(basePath, "a.txt"), "one\ntwo\n", "utf8");
    const agentContext = buildAgentContext(basePath);

    assert.equal(classifyToolInputPath("/etc").view, TOOL_PATH_VIEWS.HOST_ABSOLUTE);
    assert.equal(classifyToolInputPath("/project").view, TOOL_PATH_VIEWS.SANDBOX_ABSOLUTE);
    assert.equal(classifyToolInputPath("project").view, TOOL_PATH_VIEWS.VIRTUAL_RELATIVE);

    const invalidRoots = ["..", "../escape", "/etc", "/project", "project", "project/agent"];
    for (const root of invalidRoots) {
      await assert.rejects(
        () =>
          resolvePatchTargetsWithOptions({
            patches: modifyPatch("a.txt"),
            agentContext,
            root,
          }),
        (error) => {
          assert.equal(error.code, ERROR_CODE.RECOVERABLE_PATH_OUT_OF_SCOPE, `root=${root} code`);
          assert.match(
            error.message,
            /patch root must be a workspace-relative child directory/,
            `root=${root} msg`,
          );
          return true;
        },
        `root=${root} should be rejected`,
      );
    }
  } finally {
    await fs.rm(basePath, { recursive: true, force: true });
  }
});
