/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempDisposable, rm, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "../../../shared/runtime-params.js";
import { getRuntimeThresholdSnapshot } from "../../../shared/runtime-threshold-state.js";
import {
  TaskRepository,
  closeTaskAdmissions,
  withTaskRemovalBarrier,
} from "../../src/runtime/tool-tasks/task-repository.js";

if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

function scope(sessionDir) {
  return {
    sessionDir,
    userId: "alice",
    sessionId: "session",
    turnScopeId: "turn",
    dialogProcessId: "dialog",
    toolCallId: "call",
    toolName: "execute_script",
  };
}

test("persistent deletion admission barrier rejects another process", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-removal-"));
  const owner = scope(directory.path);
  await closeTaskAdmissions(owner);
  const params = new URL("../../../shared/runtime-params.js", import.meta.url).href;
  const repository = new URL("../../src/runtime/tool-tasks/task-repository.js", import.meta.url)
    .href;
  const script = `const {activateRuntimeParams,createDefaultRuntimeParamsDocument}=await import(${JSON.stringify(params)});activateRuntimeParams(createDefaultRuntimeParamsDocument());const {TaskRepository}=await import(${JSON.stringify(repository)});try{await new TaskRepository(${JSON.stringify(owner)}).accept(${JSON.stringify(owner)},{startedAt:1,acceptedAt:2,overdueAt:3});process.exitCode=1;}catch(error){if(!error.message.includes("unavailable"))throw error;}`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
    stdio: "inherit",
  });
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  assert.equal(code, 0);
  assert.deepEqual(await new TaskRepository(owner).list(), []);
});

test("late task writes cannot recreate a removed session directory", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-removal-"));
  const owner = scope(directory.path);
  const repository = new TaskRepository(owner);
  const task = await repository.accept(owner, { startedAt: 1, acceptedAt: 2, overdueAt: 3 });
  await closeTaskAdmissions(owner);
  await withTaskRemovalBarrier(owner, () => rm(directory.path, { recursive: true }));
  await assert.rejects(repository.transition(task, "succeeded", { ok: true }), /unavailable/);
  await assert.rejects(
    repository.accept(owner, { startedAt: 1, acceptedAt: 2, overdueAt: 3 }),
    /unavailable/,
  );
  await assert.rejects(stat(directory.path), { code: "ENOENT" });
  await closeTaskAdmissions(owner);
  await assert.rejects(stat(directory.path), { code: "ENOENT" });
});
