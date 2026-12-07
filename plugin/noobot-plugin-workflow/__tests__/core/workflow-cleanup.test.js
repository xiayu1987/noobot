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
import { setTimeout as delay } from "node:timers/promises";
import { createHookManager, HOOK_POINT } from "@noobot/hook-protocol";
import { registerWorkflowSessionCleanupHook } from "../../src/core/orchestrator/session-cleanup.js";
import { cleanupWorkflowBySessionIds } from "../../src/utils/cleanup.js";

test("workflow cleanup validates all paths before deletion and propagates filesystem failures", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "workflow-cleanup-"));
  const signal = new AbortController().signal;
  try {
    const root = path.join(base, "runtime/plugin-data/workflow/session");
    await fs.mkdir(path.join(root, "keep"), { recursive: true });
    await assert.rejects(
      cleanupWorkflowBySessionIds(base, ["keep", "../escape"], signal),
      TypeError,
    );
    for (const sessionId of [42, null, {}, [], " keep ", "bad..segment", "bad:segment"]) {
      await assert.rejects(
        cleanupWorkflowBySessionIds(base, ["keep", sessionId], signal),
        TypeError,
      );
    }
    assert.equal((await fs.stat(path.join(root, "keep"))).isDirectory(), true);
    await cleanupWorkflowBySessionIds(base, ["absent"], signal);
    await fs.writeFile(path.join(root, "blocked"), "file");
    await assert.rejects(cleanupWorkflowBySessionIds(base, ["blocked/child"], signal), TypeError);
    await fs.rm(root, { recursive: true });
    await fs.writeFile(root, "file");
    await assert.rejects(cleanupWorkflowBySessionIds(base, ["child"], signal), { code: "ENOTDIR" });
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test("workflow cleanup drains the active deletion on timeout and leaves later targets for replay", async (t) => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "workflow-cleanup-timeout-"));
  const nativeRm = fs.rm;
  t.after(() => nativeRm(basePath, { recursive: true, force: true }));
  const directory = (id) => path.join(basePath, "runtime/plugin-data/workflow/session", id);
  await Promise.all([
    fs.mkdir(directory("first"), { recursive: true }),
    fs.mkdir(directory("second"), { recursive: true }),
  ]);
  const timeoutMs = 20;
  const simulateSlowRemoval = t.mock.method(fs, "rm", async (target, options) => {
    if (target === directory("first")) await delay(timeoutMs * 3);
    return nativeRm(target, options);
  });
  const hooks = createHookManager();
  const register = (deadline) =>
    registerWorkflowSessionCleanupHook({
      hookManager: hooks,
      options: { priority: 1, timeoutMs: deadline },
    });
  const point = HOOK_POINT.SERVICE.AFTER_SESSION_DELETE;
  const context = {
    basePath,
    userId: "user",
    deletionKey: "deletion",
    deletedSessionIds: ["first", "second"],
  };
  const unregister = register(timeoutMs);
  await assert.rejects(hooks.emit(point, context), (error) => {
    assert.equal(error.cause?.code, "HOOK_TIMEOUT");
    assert.equal(error.cause.timeoutMs, timeoutMs);
    return true;
  });
  await assert.rejects(fs.stat(directory("first")), { code: "ENOENT" });
  assert.equal((await fs.stat(directory("second"))).isDirectory(), true);
  assert.deepEqual(
    simulateSlowRemoval.mock.calls.map(({ arguments: [target] }) => target),
    [directory("first")],
  );
  simulateSlowRemoval.mock.restore();
  unregister();
  register(1000);
  await hooks.emit(point, context);
  await assert.rejects(fs.stat(directory("second")), { code: "ENOENT" });
});
