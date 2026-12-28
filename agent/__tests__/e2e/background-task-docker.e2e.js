/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { EventEmitter } from "node:events";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "../../../shared/runtime-params.js";
import { getRuntimeThresholdSnapshot } from "../../../shared/runtime-threshold-state.js";
import { resolveToolExecutionPolicy } from "../../src/config/index.js";
import {
  runDockerCommand,
  isDockerExecutionRunning,
} from "../../src/tools/execution/script-tool/docker-runner.js";
import {
  executionResourceMatches,
  terminateExecutionResource,
} from "../../src/runtime/tool-tasks/execution-resource.js";
import {
  superviseExecution,
  stopTask,
  reconcileUnownedTasks,
} from "../../src/runtime/tool-tasks/task-supervisor.js";
import { queryTasks } from "../../src/runtime/tool-tasks/task-query.js";
import { TaskRepository } from "../../src/runtime/tool-tasks/task-repository.js";
import {
  createProcessTreeResource,
  processResourceMatches,
} from "@noobot/platform-compatibility/process";

const exec = promisify(execFile);
if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

test(
  "Docker handoff, cancellation, orphan recovery and failed container cleanup",
  { timeout: 60000 },
  async (t) => {
    await using directory = await mkdtempDisposable(join(tmpdir(), "background-docker-"));
    const containerName = `noobot-background-test-${randomUUID()}`;
    const scope = {
      sessionDir: directory.path,
      userId: "alice",
      sessionId: "docker-session",
      turnScopeId: "docker-turn",
      dialogProcessId: "docker-dialog",
      toolCallId: "docker-call",
      toolName: "execute_script",
    };
    const policy = resolveToolExecutionPolicy({
      toolName: "execute_script",
      globalConfig: {
        security: {
          executionIsolation: {
            mode: "sandbox",
            sandbox: {
              provider: "docker",
              scope: "global",
              containerName,
              image: "nikolaik/python-nodejs:python3.12-nodejs26-bookworm",
              mounts: [],
            },
          },
        },
      },
    });
    const events = new EventEmitter();
    const errors = [];
    events.on("error", (error) => errors.push(error));
    const executions = [];
    function start(command, registerResource) {
      const controller = new AbortController();
      const completion = runDockerCommand({
        basePath: directory.path,
        userId: "alice",
        command,
        timeout: 30000,
        isolation: policy.isolation,
        workdir: "/workspace",
        abortSignal: controller.signal,
        runnerOptions: { generatedDataRoot: directory.path, onResource: registerResource },
      });
      const entry = { completion, cancel: () => controller.abort() };
      executions.push(entry);
      return entry;
    }
    async function waitUntilRunning(resource) {
      for (let i = 0; i < 100; i++) {
        if (await isDockerExecutionRunning(resource)) return;
        await delay(10);
      }
      assert.fail("Container execution never started");
    }
    try {
      await t.test(
        "handoff retains the original execution and a real stop reaps both resources",
        async () => {
          let resource;
          let starts = 0;
          const receipt = await superviseExecution({
            scope,
            events,
            foregroundMs: 20,
            overdueMs: 20000,
            execution: {
              start({ onResource }) {
                starts++;
                const ready = Promise.withResolvers();
                const entry = start("printf 'started'; sleep 20", (value) => {
                  resource = value;
                  onResource(value);
                  ready.resolve(value);
                });
                return {
                  ...entry,
                  ready: ready.promise,
                  completion: entry.completion.then((result) => ({
                    status:
                      result.termination === "aborted"
                        ? "cancelled"
                        : result.ok
                          ? "succeeded"
                          : "failed",
                    result,
                  })),
                };
              },
            },
          });
          assert.equal(receipt.kind, "accepted");
          assert.equal(resource.kind, "docker-exec");
          await waitUntilRunning(resource);
          assert.equal((await queryTasks(scope, { id: receipt.taskId })).task.status, "running");
          const task = await stopTask(scope, receipt.taskId);
          assert.equal(task.status, "cancelled");
          assert.equal(starts, 1);
          assert.equal(await executionResourceMatches(resource), false);
        },
      );
      await t.test(
        "lost supervisor recovery stops the container operation and its host client",
        async () => {
          const ready = Promise.withResolvers();
          const entry = start("sleep 20", ready.resolve);
          const resource = await ready.promise;
          await waitUntilRunning(resource);
          const deadOwner = {
            ...createProcessTreeResource(process.pid),
            startToken: "different-start-token",
          };
          const task = await new TaskRepository(scope).accept(
            { ...scope, toolCallId: "orphan-call" },
            {
              startedAt: 1,
              acceptedAt: 2,
              overdueAt: 30000,
              resource,
              supervisorResource: deadOwner,
            },
          );
          await reconcileUnownedTasks(scope);
          assert.equal((await queryTasks(scope, { id: task.taskId })).task.status, "running");
          assert.equal((await stopTask(scope, task.taskId, { force: true })).status, "cancelled");
          await entry.completion;
          assert.equal(await executionResourceMatches(resource), false);
        },
      );
      await t.test(
        "unavailable container still reaps the host client and reports unconfirmed cleanup",
        async () => {
          const ready = Promise.withResolvers();
          const entry = start("sleep 20", ready.resolve);
          const resource = await ready.promise;
          await waitUntilRunning(resource);
          await assert.rejects(
            terminateExecutionResource({ ...resource, containerName: `${containerName}-missing` }),
            /cleanup failed/,
          );
          assert.equal(processResourceMatches(resource.process), false);
          await terminateExecutionResource(resource);
          await entry.completion;
          assert.equal(await executionResourceMatches(resource), false);
        },
      );
      assert.deepEqual(errors, []);
    } finally {
      for (const entry of executions) entry.cancel();
      await Promise.allSettled(executions.map((entry) => entry.completion));
      await exec("docker", ["rm", "-f", containerName]);
    }
  },
);
