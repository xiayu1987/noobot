/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queryTasks } from "../../src/runtime/tool-tasks/task-query.js";
import { superviseExecution } from "../../src/runtime/tool-tasks/task-supervisor.js";
import { parseHelpCommand } from "../../src/tools/collaboration/help-command-parser.js";
import { createHelpTool } from "../../src/tools/collaboration/help-tool.js";
import { buildAgentContext } from "../tools/helpers/file-script-length-guards-helper.js";
import { run } from "../../src/tools/execution/script-tool/process-exec.js";
import { planTaskControls } from "../../src/runtime/tool-tasks/task-controls.js";
import { createCurrentTurnMessagesStore } from "../../src/runtime/turn/current-turn-ledger.js";
import { SCRIPT_TERMINATION } from "@noobot/execution-isolation-protocol";
import { setup } from "./background-task-fixture.js";

test("help rejects ambiguous or invalid stop requests before dispatch", async () => {
  for (const args of [
    "--id a --id b --stop normal",
    "--id a --stop normal --stop force",
    "--id a --settle true",
    "--id a --stop",
  ]) {
    assert.equal(parseHelpCommand(`--tasks ${args}`).ok, false);
  }
  const stop = "normal";
  const id = "a";
  await assert.rejects(queryTasks({}, { stop }), /requires --id/);
  await assert.rejects(queryTasks({}, { id, stop: "yes" }), /normal or force/);
  await assert.rejects(queryTasks({}, { id, stop, "wait-ms": "1" }), /without --wait-ms/);
  await assert.rejects(queryTasks({}, { id, stop, scope: "turn" }), /without list filters/);
  await assert.rejects(queryTasks({}, { id, stop }, AbortSignal.abort()), { name: "AbortError" });
});

test("help stops a real child before publishing cancelled and preserves the terminal revision", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "task-test-"));
  const fixture = setup(directory.path);
  const agentContext = buildAgentContext(directory.path, "alice", { tools: [{ name: "help" }] });
  const [help] = createHelpTool({ agentContext });
  const { sessionId, sessionDir } = agentContext.bindings.runtime.systemRuntime;
  await mkdir(sessionDir, { recursive: true });
  Object.assign(fixture.scope, { sessionId, sessionDir });
  const controller = new AbortController();
  let control;
  fixture.execution.start = ({ onResource }) => ({
    cancel: (force) => (control ? control(force) : controller.abort()),
    completion: run(
      {
        command: process.execPath,
        args: ["-e", "process.stdout.write(String(process.pid));setTimeout(()=>{},10000)"],
      },
      directory.path,
      12000,
      controller.signal,
      {
        generatedDataRoot: directory.path,
        onResource,
        onControl: (fn) => {
          control = fn;
        },
      },
    ).then((result) => ({
      status: result.termination === SCRIPT_TERMINATION.ABORTED ? "cancelled" : "failed",
      result,
    })),
  });
  const { taskId } = await superviseExecution({ ...fixture, foregroundMs: 500 });
  const command = `--tasks --id ${taskId} --stop normal`;
  try {
    const bindings = { help: { bindingName: "nb_help" } };
    const runtime = {
      systemRuntime: fixture.scope,
      configSnapshot: { config: { tools: { bindings } } },
      currentTurnMessages: createCurrentTurnMessagesStore([]),
    };
    const [pending] = await planTaskControls(runtime, { ending: true });
    const control = JSON.parse(pending.content);
    assert.equal(control.stop.replace("<taskId>", taskId), `nb_help ${command}`);
    const listed = JSON.parse(await help.func({ command: "--tasks" })).tasks[0];
    assert.ok(listed.availableActions.includes("stop"));
    assert.deepEqual(control.tasks[0].availableActions, listed.availableActions);
    await assert.rejects(
      queryTasks({ ...fixture.scope, userId: "bob" }, { id: taskId, stop: "normal" }),
      /Unknown/,
    );
    await assert.rejects(queryTasks(fixture.scope, { id: taskId, stop: "force" }), /unavailable/);
    const stopped = JSON.parse(await help.func({ command }));
    assert.equal(stopped.task.status, "cancelled");
    assert.ok(!stopped.task.availableActions.includes("stop"));
    const { task } = await queryTasks(fixture.scope, { id: taskId });
    assert.equal(task.status, "cancelled");
    assert.equal(task.revision, stopped.task.revision);
    assert.equal(JSON.parse(await help.func({ command })).task.revision, task.revision);
    assert.match(task.result.stdout, /^\d+\s*$/);
    assert.throws(() => process.kill(Number(task.result.stdout), 0), { code: "ESRCH" });
  } finally {
    controller.abort();
    await fixture.released;
  }
});
