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
import { HOOK_POINT } from "@noobot/hook-protocol";
import { flushAllManifests } from "../../src/store/store.js";

import { createTestHookManager as createAgentHookManager } from "../helpers/public-runtime-fixtures.js";
import { harnessRuntimeParams, registerHarnessCore } from "../helpers/runtime-params-fixture.js";

import { waitForFile, readJsonl } from "../test-helpers.js";

for (const sweep of [true, false])
  test(`Harness resumes expired FSM state before manifest flush (sweep: ${sweep})`, async (t) => {
    const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-"));
    t.after(async () => {
      await flushAllManifests();
      await fs.rm(basePath, { recursive: true });
    });
    let now = Date.now();
    t.mock.method(Date, "now", () => now);
    t.mock.timers.enable({ apis: ["setInterval"] });
    const hookManager = createAgentHookManager();
    const runtimeParams = {
      ...harnessRuntimeParams,
      fsmCacheMaxAgeMs: 10,
      fsmCacheCleanupIntervalMs: 11,
      manifestDebounceMs: 60000,
      jsonlFlushMaxSize: 1,
    };
    registerHarnessCore(
      { runtimeParams, hookManager },
      { basePath, planningGuidanceMode: "inject", promptPolicy: false },
    );
    const identity = { userId: "u", sessionId: "s", dialogProcessId: "dp-expiry" };
    const manifestPath = path.join(
      basePath,
      "runtime",
      "plugin-data",
      "harness",
      "runs",
      identity.dialogProcessId,
      "harness-run.json",
    );
    const readManifest = async () => JSON.parse(await fs.readFile(manifestPath, "utf8"));
    await hookManager.emit(HOOK_POINT.AGENT.BEFORE_CONTEXT_BUILD, { ...identity });
    await flushAllManifests();
    assert.equal((await readManifest()).fsmStatus, "planning");
    await hookManager.emit(HOOK_POINT.AGENT.AFTER_LLM_CALL, {
      ...identity,
      calls: [{ id: "call", name: "read_file", args: {} }],
    });
    assert.equal((await readManifest()).fsmStatus, "planning");
    now += sweep ? runtimeParams.fsmCacheCleanupIntervalMs : runtimeParams.fsmCacheMaxAgeMs;
    if (sweep) t.mock.timers.tick(runtimeParams.fsmCacheCleanupIntervalMs);
    await hookManager.emit(HOOK_POINT.AGENT.BEFORE_TOOL_CALLS, { ...identity });
    await flushAllManifests();
    const manifest = await readManifest();
    assert.equal(manifest.fsmStatus, "executing");
    assert.equal(manifest.fsm.resumedFromCheckpoint, true);
  });

test("harness plugin rejects illegal FSM transitions and audits state commits", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-"));
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    {
      runtimeParams: { ...harnessRuntimeParams, jsonlFlushMaxSize: 1, manifestDebounceMs: 0 },
      hookManager,
    },
    {
      planningGuidanceMode: "inject",
      basePath,
      promptPolicy: false,
    },
  );

  const identity = {
    userId: "u-fsm",
    sessionId: "s-fsm",
    dialogProcessId: "dp-fsm",
  };
  await hookManager.emit("agent.before_context_build", { ...identity });
  await hookManager.emit("agent.before_tool_calls", { ...identity });
  await hookManager.emit("agent.on_error", {
    userId: "u-fsm",
    sessionId: "s-fsm",
    dialogProcessId: "dp-fsm",
    error: new Error("forced"),
  });

  const runDir = path.join(basePath, "runtime", "plugin-data", "harness", "runs", "dp-fsm");
  await waitForFile(path.join(runDir, "events.jsonl"));
  const manifest = JSON.parse(await fs.readFile(path.join(runDir, "harness-run.json"), "utf8"));
  assert.equal(manifest.fsmStatus, "failed");

  const commits = await readJsonl(path.join(runDir, "events.jsonl"));
  assert.equal(
    commits.some((item) => item.kind === "fsm" && item.type === "fsm_transition_rejected"),
    true,
  );
  assert.equal(
    commits.some(
      (item) => item.kind === "fsm" && item.type === "fsm_transition" && item.to === "failed",
    ),
    true,
  );
});

test("harness plugin can resume FSM from manifest checkpoint", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-"));
  const runDir = path.join(basePath, "runtime", "plugin-data", "harness", "runs", "dp-resume");
  await fs.mkdir(runDir, { recursive: true });
  await fs.writeFile(
    path.join(runDir, "harness-run.json"),
    JSON.stringify(
      {
        status: "running",
        fsmStatus: "planning",
        sessionId: "s-resume",
        parentSessionId: null,
        startedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
    "utf8",
  );

  {
    const hookManager = createAgentHookManager();
    registerHarnessCore(
      {
        runtimeParams: { ...harnessRuntimeParams, jsonlFlushMaxSize: 1, manifestDebounceMs: 0 },
        hookManager,
      },
      {
        planningGuidanceMode: "inject",
        basePath,
        promptPolicy: false,
      },
    );
    await hookManager.emit("agent.after_llm_call", {
      userId: "u-resume",
      sessionId: "s-resume",
      dialogProcessId: "dp-resume",
      agentContext: {
        bindings: {
          extensions: {
            harness: {
              planText: "1. t1",
            },
          },
        },
      },
    });
  }

  const manifest = JSON.parse(await fs.readFile(path.join(runDir, "harness-run.json"), "utf8"));
  assert.equal(manifest.fsmStatus, "planned");
  assert.equal(manifest.fsm?.resumedFromCheckpoint, true);

  await waitForFile(path.join(runDir, "events.jsonl"));
  const commits = await readJsonl(path.join(runDir, "events.jsonl"));
  assert.equal(
    commits.some((item) => item.kind === "fsm" && item.type === "fsm_resume"),
    true,
  );
  assert.equal(
    commits.some(
      (item) => item.kind === "fsm" && item.type === "fsm_transition" && item.to === "planned",
    ),
    true,
  );
});

test("harness FSM transition matrix (table-driven)", async (t) => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-"));
  t.after(() => fs.rm(basePath, { recursive: true }));
  const hookManager = createAgentHookManager();
  const runId = "dp-fsm-matrix";
  registerHarnessCore(
    {
      runtimeParams: { ...harnessRuntimeParams, jsonlFlushMaxSize: 1, manifestDebounceMs: 0 },
      hookManager,
    },
    {
      planningGuidanceMode: "inject",
      basePath,
      promptPolicy: false,
    },
  );
  const runDir = path.join(basePath, "runtime", "plugin-data", "harness", "runs", runId);
  const manifestPath = path.join(runDir, "harness-run.json");
  const eventsPath = path.join(runDir, "events.jsonl");

  const cases = [
    {
      name: "idle -> planning",
      point: "agent.before_context_build",
      ctx: {},
      expectedState: "planning",
      expectedAccepted: true,
      expectedCommitType: "fsm_transition",
    },
    {
      name: "planning -> planned from LLM tool calls",
      point: "agent.after_llm_call",
      ctx: {
        calls: [{ id: "call-1", name: "read_file", args: {} }],
      },
      expectedState: "planned",
      expectedAccepted: true,
      expectedCommitType: "fsm_transition",
    },
    {
      name: "planned -> executing",
      point: "agent.before_tool_calls",
      ctx: {},
      expectedState: "executing",
      expectedAccepted: true,
      expectedCommitType: "fsm_transition",
    },
    {
      name: "executing -> verifying",
      point: "agent.before_final_output",
      ctx: { result: { output: "ok" } },
      expectedState: "verifying",
      expectedAccepted: true,
      expectedCommitType: "fsm_transition",
    },
    {
      name: "verifying -> done",
      point: "agent.after_turn",
      ctx: {},
      expectedState: "done",
      expectedAccepted: true,
      expectedCommitType: "fsm_transition",
    },
    {
      name: "done -X-> executing should be rejected",
      point: "agent.before_tool_calls",
      ctx: {},
      expectedState: "done",
      expectedAccepted: false,
      expectedCommitType: "fsm_transition_rejected",
      expectedAttemptedTo: "executing",
    },
    {
      name: "late failure cannot replace success",
      point: "agent.on_error",
      ctx: { error: new Error("late failure") },
      expectedState: "done",
      expectedAccepted: false,
      expectedCommitType: "fsm_transition_rejected",
      expectedAttemptedTo: "failed",
    },
  ];

  let seenCommits = 0;
  let completion;
  for (const item of cases) {
    await hookManager.emit(item.point, {
      userId: "u-fsm-matrix",
      sessionId: "s-fsm-matrix",
      dialogProcessId: runId,
      ...item.ctx,
    });

    const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    assert.equal(manifest.fsmStatus, item.expectedState, item.name);
    if (item.expectedState === "done") {
      assert.equal(manifest.status, "success", item.name);
      assert.ok(manifest.endedAt, item.name);
      const outcome = { endedAt: manifest.endedAt, error: manifest.error };
      if (completion) assert.deepEqual(outcome, completion, item.name);
      else completion = outcome;
    } else {
      assert.equal(manifest.status, "running", item.name);
      assert.equal(manifest.endedAt, undefined, item.name);
    }

    await waitForFile(eventsPath);
    const commits = await readJsonl(eventsPath);
    assert.equal(commits.length > seenCommits, true, `${item.name}: no new state commit`);
    const last = commits.findLast(
      (commit) => commit.kind === "fsm" && commit.type === item.expectedCommitType,
    );
    seenCommits = commits.length;

    assert.ok(last, `${item.name}: missing ${item.expectedCommitType}`);
    assert.equal(last.type, item.expectedCommitType, item.name);
    assert.equal(last.accepted, item.expectedAccepted, item.name);
    if (item.expectedAccepted) {
      assert.equal(last.to, item.expectedState, item.name);
    } else {
      assert.equal(last.from, "done", item.name);
      assert.equal(last.to, item.expectedAttemptedTo, item.name);
    }
  }
});

test("harness FSM remains planning when checklist is absent", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-"));
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    {
      runtimeParams: { ...harnessRuntimeParams, jsonlFlushMaxSize: 1, manifestDebounceMs: 0 },
      hookManager,
    },
    {
      planningGuidanceMode: "inject",
      basePath,
      promptPolicy: false,
    },
  );
  const runId = "dp-fsm-stay";
  const runDir = path.join(basePath, "runtime", "plugin-data", "harness", "runs", runId);

  await hookManager.emit("agent.before_context_build", {
    userId: "u-fsm-stay",
    sessionId: "s-fsm-stay",
    dialogProcessId: runId,
  });
  await hookManager.emit("agent.after_llm_call", {
    userId: "u-fsm-stay",
    sessionId: "s-fsm-stay",
    dialogProcessId: runId,
    modelResponse: { text: "先读取上下文" },
    calls: [],
    agentContext: {
      bindings: { extensions: { harness: {} } },
    },
  });

  const manifest = JSON.parse(await fs.readFile(path.join(runDir, "harness-run.json"), "utf8"));
  assert.equal(manifest.fsmStatus, "planning");
  const commits = await readJsonl(path.join(runDir, "events.jsonl"));
  assert.equal(
    commits.some(
      (item) => item.kind === "fsm" && item.type === "fsm_transition" && item.to === "planned",
    ),
    false,
  );
});
