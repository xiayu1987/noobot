/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "../../../shared/runtime-params.js";
import { getRuntimeThresholdSnapshot } from "../../../shared/runtime-threshold-state.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { superviseExecution } from "../../src/runtime/tool-tasks/task-supervisor.js";
import { queryTasks } from "../../src/runtime/tool-tasks/task-query.js";
import { run } from "../../src/tools/execution/script-tool/process-exec.js";

if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

test(
  "same process continues beyond the production 300 second foreground deadline",
  { timeout: 340000 },
  async () => {
    await using directory = await mkdtempDisposable(join(tmpdir(), "task-deadline-e2e-"));
    const scope = {
      sessionDir: directory.path,
      userId: "deadline-test",
      sessionId: "deadline-session",
      turnScopeId: "deadline-turn",
      dialogProcessId: "deadline-dialog",
      toolCallId: "deadline-call",
      toolName: "execute_script",
    };
    const controller = new AbortController();
    const events = new EventEmitter();
    const errors = [];
    events.on("error", (error) => errors.push(error));
    let starts = 0;
    let completion;
    const foregroundMs = TIME_THRESHOLDS.tools.foregroundWaitMs;
    assert.equal(foregroundMs, 300000);
    const beganAt = Date.now();
    try {
      const receipt = await superviseExecution({
        scope,
        events,
        foregroundMs,
        overdueMs: TIME_THRESHOLDS.tools.backgroundOverdueMs,
        execution: {
          start() {
            starts++;
            completion = run(
              {
                command: process.execPath,
                args: [
                  "-e",
                  "console.log(process.pid);setTimeout(()=>console.log(process.pid),305000)",
                ],
              },
              directory.path,
              320000,
              controller.signal,
              { generatedDataRoot: directory.path },
            ).then((result) => ({ status: result.ok ? "succeeded" : "failed", result }));
            return { completion, cancel: () => controller.abort() };
          },
        },
      });
      assert.equal(receipt.kind, "accepted");
      assert.ok(receipt.acceptedAt - beganAt >= foregroundMs);
      const pending = await queryTasks(scope, { id: receipt.taskId });
      assert.equal(pending.task.status, "running");
      const { task } = await queryTasks(scope, { id: receipt.taskId, "wait-ms": "30000" });
      assert.equal(task.status, "succeeded");
      assert.match(task.result.stdout, /^(\d+)\r?\n\1\r?\n$/);
      assert.equal(starts, 1);
      assert.deepEqual(errors, []);
      console.log(
        JSON.stringify({
          taskId: task.taskId,
          elapsedMs: Date.now() - beganAt,
          starts,
          stdout: task.result.stdout,
        }),
      );
    } finally {
      controller.abort();
      await completion;
    }
  },
);
