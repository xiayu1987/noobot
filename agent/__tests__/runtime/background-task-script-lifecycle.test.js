/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { mkdtempDisposable, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  test,
  assert,
  buildAgentContext,
  buildAttachmentService,
  createScriptTool,
  executeToolCall,
} from "../tools/helpers/file-script-length-guards-helper.js";
import { nodeScriptCommand } from "../helpers/node-script-command.js";
import { deliverManagedCall } from "../../src/runtime/tool-tasks/managed-call.js";
import { TaskRepository, readTaskArtifacts } from "../../src/runtime/tool-tasks/task-repository.js";
import { queryTasks } from "../../src/runtime/tool-tasks/task-query.js";
import { buildToolArtifactTimelineProjection } from "../../src/session/session-summary-builders/turn-artifact-projection.js";

for (const failure of ["none", "missing-output", "nonzero-exit"]) {
  const fails = failure !== "none";
  test(`real managed script settles late output after original turn abort, failure=${failure}`, async () => {
    await using directory = await mkdtempDisposable(join(tmpdir(), "managed-script-lifecycle-"));
    const abort = new AbortController();
    const released = Promise.withResolvers();
    const publications = [];
    let releases = 0;
    const agentContext = buildAgentContext(directory.path, "alice", {
      runtime: {
        abortSignal: abort.signal,
        attachmentService: buildAttachmentService(),
        sessionManager: {
          async commitAuthorityEvent(request) {
            publications.push(request);
            return { committed: true, deduplicated: true };
          },
        },
        systemRuntime: {
          isSuperUser: true,
          config: { safeConfirm: false },
          pluginActivationScope: {
            retain: () => () => {
              releases++;
              released.resolve();
            },
          },
        },
      },
    });
    const runtime = agentContext.bindings.runtime;
    await mkdir(runtime.systemRuntime.sessionDir, { recursive: true });
    const [tool] = createScriptTool({
      agentContext,
      executionCapabilities: { provider: "local", shell: true },
    });
    assert.equal(tool.metadata.executionCapability, "managed");
    const command = await nodeScriptCommand(
      directory.path,
      `import { access, appendFile, writeFile } from 'node:fs/promises';
       import { setTimeout } from 'node:timers/promises';
       await appendFile('starts', String(process.pid) + '\\n');
       for (;;) {
         try { await access('finish'); break; }
         catch (error) { if (error.code !== 'ENOENT') throw error; }
         await setTimeout(10);
       }
       ${fails ? "" : "await writeFile('report.txt', 'late output');"}
       process.stdout.write('late result');
       ${failure === "nonzero-exit" ? "process.exitCode = 7;" : ""}`,
    );
    const call = {
      id: "real-script-call",
      name: "execute_script",
      args: { command, riskLevel: "low", outputFiles: ["report.txt"] },
    };
    let receipt;
    try {
      receipt = await deliverManagedCall(
        { runtime, agentContext, call, tool, abortSignal: abort.signal },
        async (options) => ({
          status: "fulfilled",
          result: await executeToolCall({ ...options, turn: 1, executionScope: "primary" }),
          error: null,
        }),
        { foregroundWaitMs: 5, backgroundOverdueMs: 10000 },
      );
      assert.equal(receipt.result.delivery?.kind, "accepted", receipt.result.toolResultText);
      assert.equal(releases, 0);
      abort.abort();
      await writeFile(join(directory.path, "finish"), "ready");
      const { task } = await queryTasks(runtime.systemRuntime, {
        id: receipt.result.delivery.taskId,
        "wait-ms": "30000",
      });
      await released.promise;
      assert.equal(task.status, fails ? "failed" : "succeeded");
      if (fails) {
        assert.equal(task.result.output.ok, false);
        assert.equal(
          task.result.output.code,
          failure === "nonzero-exit"
            ? "RECOVERABLE_SCRIPT_NONZERO_EXIT"
            : "RECOVERABLE_FILE_NOT_FOUND",
        );
      } else {
        assert.equal(task.result.output.stdout, "late result");
        assert.equal(task.result.output.exitCode, 0);
      }
      assert.equal(releases, 1);
      assert.equal(
        (await readFile(join(directory.path, "starts"), "utf8")).trim().split("\n").length,
        1,
      );
      assert.equal(publications.length, fails ? 0 : 1);
      const artifacts = await readTaskArtifacts(runtime.systemRuntime);
      assert.equal(artifacts.length, fails ? 0 : 1);
      const { timelineByRoute } = buildToolArtifactTimelineProjection({
        sessionId: runtime.systemRuntime.sessionId,
        messages: [],
        backgroundTasks: artifacts,
      });
      assert.equal(timelineByRoute.size, fails ? 0 : 1);
      if (!fails) {
        const [timeline] = timelineByRoute.values();
        assert.equal(timeline[0].toolCallId, call.id);
        assert.equal(timeline[0].resultEvent.turnScopeId, runtime.systemRuntime.turnScopeId);
        assert.ok(timeline[0].transferEnvelopes.length > 0);
        assert.equal(
          (await new TaskRepository(runtime.systemRuntime).detail(task.taskId)).revision,
          2,
        );
      }
    } finally {
      await writeFile(join(directory.path, "finish"), "ready");
      if (receipt?.result.delivery?.kind === "accepted") await released.promise;
    }
  });
}
