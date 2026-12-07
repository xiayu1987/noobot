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

import { RUNTIME_EVENTS_CONFIG_ENVS } from "@noobot/shared/runtime-events-config";
import { createAgentContextEnvelope } from "@noobot/context-protocol";
import {
  createTestHookContext,
  createTestHookManager as createAgentHookManager,
  createTestResolveModelMessages,
} from "../helpers/public-runtime-fixtures.js";
import { registerHarnessCore } from "../helpers/runtime-params-fixture.js";

import { exists } from "../test-helpers.js";

test("harness plugin writes manifest, events and context snapshot", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-"));
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    { planningGuidanceMode: "inject", basePath, promptPolicy: false },
  );

  const agentContext = {
    context: createAgentContextEnvelope({
      identity: {
        userId: "u1",
        sessionId: "s1",
        rootSessionId: "s1",
        parentSessionId: "",
        dialogProcessId: "dp1",
        turnScopeId: "t1",
        runId: "r1",
        presentationMessageId: "m1",
      },
      environment: {
        os: { platform: "linux", arch: "x64", timezone: "UTC", nodeVersion: "v0" },
        workspace: { cwd: "/project", basePath, workspaceDirectories: [], globalDefaults: {} },
        permissions: { isSuperUser: false },
      },
      execution: {
        timestamp: "2026-01-01T00:00:00.000Z",
        caller: "user",
        flags: { allowUserInteraction: true, safeConfirm: false },
        model: { runtimeModel: "m1", allEnabledProviders: {} },
        selectedConnectorIds: [],
      },
      messageBlocks: { system: [], history: [{ role: "user", content: "hi" }], incremental: [] },
    }),
    bindings: {
      runtime: {
        basePath,
        userId: "u1",
        userMessageAttachments: [],
        systemRuntime: { sessionId: "s1", dialogProcessId: "dp1" },
      },
      tools: [],
      extensions: {},
    },
  };

  await hookManager.emit("agent.before_context_build", {
    userId: "u1",
    sessionId: "s1",
    dialogProcessId: "dp1",
  });
  await hookManager.emit(
    "agent.after_context_build",
    createTestHookContext(
      {
        userId: "u1",
        sessionId: "s1",
        dialogProcessId: "dp1",
        caller: "user",
        status: "success",
        agentContext,
      },
      {
        messageBlocks: { system: [], history: [{ role: "user", content: "hi" }], incremental: [] },
      },
    ),
  );
  await hookManager.emit(
    "agent.after_turn",
    createTestHookContext(
      {
        userId: "u1",
        sessionId: "s1",
        dialogProcessId: "dp1",
        caller: "user",
        status: "success",
        agentContext,
      },
      {
        messageBlocks: { system: [], history: [{ role: "user", content: "hi" }], incremental: [] },
      },
    ),
  );

  const runDir = path.join(basePath, "runtime", "plugin-data", "harness", "runs", "dp1");
  assert.equal(await exists(path.join(runDir, "harness-run.json")), true);
  assert.equal(await exists(path.join(runDir, "events.jsonl")), true);
  assert.equal(await exists(path.join(runDir, "context-snapshot.json")), true);

  const manifest = JSON.parse(await fs.readFile(path.join(runDir, "harness-run.json"), "utf8"));
  assert.equal(manifest.status, "success");
  assert.equal(manifest.dialogProcessId, "dp1");

  const snapshot = JSON.parse(
    await fs.readFile(path.join(runDir, "context-snapshot.json"), "utf8"),
  );
  assert.equal(snapshot.userId, "u1");
  assert.equal(snapshot.payload.historyMessageCount, 1);
});

test("harness admits a stopped-snapshot continuation without context-build hooks", async (t) => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-"));
  t.after(() => fs.rm(basePath, { recursive: true, force: true }));
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      planningGuidanceMode: "inject",
      basePath,
      resolveModelMessages: createTestResolveModelMessages(),
    },
  );
  const stopped = {
    userId: "u-resume",
    sessionId: "s-resume",
    parentSessionId: "s-parent",
    dialogProcessId: "dp-stopped",
  };
  const ctx = {
    ...stopped,
    dialogProcessId: "dp-continuation",
    resumeFromStoppedSnapshot: true,
  };
  const runsDir = path.join(basePath, "runtime", "plugin-data", "harness", "runs");
  const readManifest = async (id) =>
    JSON.parse(await fs.readFile(path.join(runsDir, id, "harness-run.json"), "utf8"));
  await hookManager.emit("agent.before_context_build", { ...stopped });
  await hookManager.emit("agent.on_abort", { ...stopped, error: new Error("stopped") });
  const stoppedManifest = await readManifest(stopped.dialogProcessId);
  assert.equal(stoppedManifest.status, "abort");
  assert.equal(stoppedManifest.fsmStatus, "failed");
  assert.ok(stoppedManifest.endedAt);

  await hookManager.emit("agent.before_turn", { ...ctx });
  await hookManager.emit("agent.before_llm_call", { ...ctx });
  await hookManager.emit("agent.before_final_output", { ...ctx, result: { output: "resumed" } });
  await hookManager.emit("agent.after_turn", { ...ctx });
  const manifest = await readManifest(ctx.dialogProcessId);
  assert.equal(manifest.status, "success");
  assert.equal(manifest.fsmStatus, "done");
  assert.equal(manifest.dialogProcessId, ctx.dialogProcessId);
  assert.equal(manifest.sessionId, ctx.sessionId);
  assert.equal(manifest.parentSessionId, ctx.parentSessionId);
  assert.deepEqual(await readManifest(stopped.dialogProcessId), stoppedManifest);
  assert.match(
    await fs.readFile(path.join(runsDir, ctx.dialogProcessId, "events.jsonl"), "utf8"),
    /agent\.before_llm_call/,
  );
});

test("harness plugin emits hook summary via client emitter by default", async () => {
  const hookManager = createAgentHookManager();
  const channelEvents = [];
  registerHarnessCore(
    { hookManager },
    { planningGuidanceMode: "inject", trace: false, promptPolicy: false },
  );

  await hookManager.emit("agent.before_turn", {
    userId: "u-channel",
    sessionId: "s-channel",
    dialogProcessId: "dp-channel",
    emitHookClientEvent: (event = "", data = {}) => {
      channelEvents.push({ event, data });
    },
  });

  assert.equal(
    channelEvents.some((item) => item.event === "harness.hook_start"),
    false,
  );
  assert.equal(
    channelEvents.some((item) => item.event === "harness.capability_runtime_done"),
    true,
  );
  assert.equal(
    channelEvents.some((item) => item.event === "harness.hook_end"),
    false,
  );
  const summary = channelEvents.find((item) => item.event === "harness.hook_summary");
  assert.ok(summary);
  assert.equal(summary.data?.point, "agent.before_turn");
  assert.equal(summary.data?.status, "ok");
  assert.equal(typeof summary.data?.durationMs, "number");
  assert.equal(summary.data?.fsmRejected, false);
});

test("harness plugin keeps hook start/end via client emitter in verbose mode", async (t) => {
  const modeEnv = RUNTIME_EVENTS_CONFIG_ENVS.hookRuntimeEvents.mode;
  const previousMode = process.env[modeEnv];
  process.env[modeEnv] = "verbose";
  t.after(() => {
    if (previousMode === undefined) delete process.env[modeEnv];
    else process.env[modeEnv] = previousMode;
  });
  const hookManager = createAgentHookManager();
  const channelEvents = [];
  registerHarnessCore(
    { hookManager },
    { planningGuidanceMode: "inject", trace: false, promptPolicy: false },
  );

  await hookManager.emit("agent.before_turn", {
    userId: "u-channel",
    sessionId: "s-channel",
    dialogProcessId: "dp-channel",
    emitHookClientEvent: (event = "", data = {}) => {
      channelEvents.push({ event, data });
    },
  });

  assert.equal(
    channelEvents.some((item) => item.event === "harness.hook_start"),
    true,
  );
  assert.equal(
    channelEvents.some((item) => item.event === "harness.capability_runtime_done"),
    true,
  );
  const end = channelEvents.find((item) => item.event === "harness.hook_end");
  assert.ok(end);
  assert.equal(end.data?.point, "agent.before_turn");
  assert.equal(end.data?.status, "ok");
  assert.equal(typeof end.data?.durationMs, "number");
});

test("harness plugin deletes related run records on after_session_delete", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-cleanup-"));
  const runsDir = path.join(basePath, "runtime", "plugin-data", "harness", "runs");
  const runA = path.join(runsDir, "run-a");
  const runB = path.join(runsDir, "run-b");
  await fs.mkdir(runA, { recursive: true });
  await fs.mkdir(runB, { recursive: true });
  await fs.writeFile(
    path.join(runA, "harness-run.json"),
    JSON.stringify({ sessionId: "s-delete", dialogProcessId: "run-a" }, null, 2),
    "utf8",
  );
  await fs.writeFile(
    path.join(runB, "harness-run.json"),
    JSON.stringify({ sessionId: "s-keep", dialogProcessId: "run-b" }, null, 2),
    "utf8",
  );

  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    { planningGuidanceMode: "inject", basePath, trace: false, promptPolicy: false },
  );
  await hookManager.emit("service.after_session_delete", {
    deletionKey: '["s-delete"]',
    userId: "u-cleanup",
    sessionId: "s-delete",
    deletedSessionIds: ["s-delete"],
    basePath,
  });

  assert.equal(await exists(runA), false);
  assert.equal(await exists(runB), true);
});

test("harness plugin deletes workflow child run records by manifest.parentSessionId on after_session_delete", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-cleanup-parent-"));
  const runsDir = path.join(basePath, "runtime", "plugin-data", "harness", "runs");
  const runChild = path.join(runsDir, "wf_node_demo_1");
  const runKeep = path.join(runsDir, "wf_node_demo_2");
  await fs.mkdir(runChild, { recursive: true });
  await fs.mkdir(runKeep, { recursive: true });
  await fs.writeFile(
    path.join(runChild, "harness-run.json"),
    JSON.stringify(
      {
        sessionId: "child-session-1",
        parentSessionId: "root-session-delete",
        dialogProcessId: "wf_node_demo_1",
      },
      null,
      2,
    ),
    "utf8",
  );
  await fs.writeFile(
    path.join(runKeep, "harness-run.json"),
    JSON.stringify(
      {
        sessionId: "child-session-2",
        parentSessionId: "root-session-keep",
        dialogProcessId: "wf_node_demo_2",
      },
      null,
      2,
    ),
    "utf8",
  );

  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    { planningGuidanceMode: "inject", basePath, trace: false, promptPolicy: false },
  );
  await hookManager.emit("service.after_session_delete", {
    deletionKey: '["s-delete"]',
    userId: "u-cleanup-parent",
    sessionId: "root-session-delete",
    deletedSessionIds: ["root-session-delete"],
    basePath,
  });

  assert.equal(await exists(runChild), false);
  assert.equal(await exists(runKeep), true);
});
