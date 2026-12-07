/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import express from "express";
import {
  createPluginHostFacade,
  initializePluginRuntimeParams,
  loadNoobotPlugins,
} from "@noobot/plugin-runtime";
import {
  PLUGIN_HOST_PORT,
  PLUGIN_RUNTIME_PARAM_CONSUMER_STATE,
  pluginRuntimeParamKey,
  resolvePluginQuickSettings,
} from "@noobot/plugin-protocol";
import { RUNTIME_PARAMS_API } from "@noobot/shared/runtime-params";
import { createHookManager, HOOK_POINT } from "@noobot/hook-protocol";
import { listenHttpTestServer } from "@noobot/shared/testing/http-test-server";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import {
  AGENT_COMMAND,
  ROOT_PARENT_SESSION_ID,
  createTurnRunCommand,
} from "@noobot/agent-transport-protocol";
import { createChatRunService } from "../../services/chat-run-service.js";
import { createAuthService } from "../../services/auth-service.js";
import { registerRuntimeParamsRoutes } from "../../routes/runtime-params-routes.js";
import { RunConfigPluginPreparer } from "../../../agent/src/bot/session/run-config-plugin-preparer.js";
import { executeToolCall } from "../../../agent/__tests__/runtime/core/tool-runner.test-helpers.js";
import { createTestRuntimeContext } from "../../../agent/__tests__/helpers/test-runtime-context.js";

import { getFsAdapter, setFsAdapter } from "@noobot/storage-engine/fs-adapter";
import { createRunPaths } from "../../../plugin/noobot-plugin-harness/src/core/context.js";
import { createPluginRuntimeContext } from "../../../plugin/noobot-plugin-harness/src/index.js";
import { injectPrompt } from "../../../plugin/noobot-plugin-harness/src/tracing/buffer-manager.js";
import { relaySeparateModelOutputAsUserMessage } from "../../../plugin/noobot-plugin-harness/src/capabilities/handlers/shared/relay-model-output.js";
import { invokeCapabilityModel } from "../../../plugin/noobot-plugin-harness/src/capabilities/handlers/shared/model/invocation-utils.js";
import { buildCapabilityModelMessages } from "../../../plugin/noobot-plugin-harness/src/capabilities/handlers/shared/model/message-factory.js";
import { applyDynamicPolicyPromptFromText } from "../../../plugin/noobot-plugin-harness/src/capabilities/handlers/shared/workflow/dynamic-policy-prompt.js";
import { buildPromptRecord } from "../../../plugin/noobot-plugin-harness/src/data/record-builders.js";
import { markHarnessTurnLifecycle } from "../../../plugin/noobot-plugin-harness/src/capabilities/handlers/shared/runtime/lifecycle-utils.js";
import {
  cleanupExpiredPendingOnHook,
  setPendingStateWithMeta,
} from "../../../plugin/noobot-plugin-harness/src/capabilities/pending-cleanup.js";
import {
  appendJsonlBuffered,
  flushAllJsonlBuffers,
  flushAllManifests,
  initializeRun,
  readJson,
  updateManifestCached,
} from "../../../plugin/noobot-plugin-harness/src/store/store.js";

const [root, phase] = process.argv.slice(2);
const key = (id) => pluginRuntimeParamKey("harness", id);
const filePath = path.join(root, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
await initializePluginRuntimeParams({ filePath });
const {
  createAgentContext,
  createGuidanceHandler,
  createPlanningAgentContext,
  createPlanningHandler,
} =
  await import("../../../plugin/noobot-plugin-harness/__tests__/helpers/guidance-plan-update-threshold-helper.js");

const { ensureTestHookContext } =
  await import("../../../plugin/noobot-plugin-harness/__tests__/helpers/public-runtime-fixtures.js");

const app = express();
app.use(express.json());
const auth = createAuthService({ translateText: (id) => id });
const admin = auth.issueApiKey({ userId: "admin", role: "super_admin" });
const loadedDynamicPlugins = await loadNoobotPlugins({ pluginIds: ["harness"] });
assert.deepEqual(loadedDynamicPlugins.errors, []);
const agentHost = new RunConfigPluginPreparer({
  globalConfig: {},
  workspaceService: { getWorkspacePath: () => root },
  loadedDynamicPlugins,
  createPluginResolveModelMessages: () => () => [],
  createDetachedSubSessionRunner: () =>
    assert.fail("Harness does not declare a sub-session runner"),
});
registerRuntimeParamsRoutes(app, {
  ...auth,
  workspaceRootPath: () => root,
  readAgentRuntimeParamReceipt: (pluginId, paramId) =>
    agentHost.readRuntimeParamReceipt(pluginId, paramId),
  readServiceRuntimeParamReceipt: () => ({
    state: PLUGIN_RUNTIME_PARAM_CONSUMER_STATE.UNCONFIRMED,
  }),
});
const server = await listenHttpTestServer(createServer(app));
const url = `http://127.0.0.1:${server.address().port}${RUNTIME_PARAMS_API}`;
const headers = { "x-api-key": admin, "Content-Type": "application/json" };
const initial = await (await fetch(url, { headers })).json();
const save = (overrides) =>
  fetch(url, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      revision: initial.revision,
      catalogRevision: initial.catalogRevision,
      overrides,
    }),
  });
const size = "jsonlFlushMaxSize";
const base = "jsonlRetryBaseDelayMs";
const max = "jsonlRetryMaxDelayMs";
const relayLimit = 7;
const pendingTtl = 1;
const pendingCooldown = 20;
const totalFailureLimit = 2;
const defaults = Object.fromEntries(
  initial.catalog
    .filter(({ module }) => module === "harness")
    .map(({ id, defaultValue }) => [id, defaultValue]),
);
const coreDeadline = "time.capability.harnessHookMinTimeoutMs";
const hookDeadline = key("timeoutMs");
const deadlineOverrides = {
  [coreDeadline]: 120000,
  [hookDeadline]: 150000,
  [key("capabilityModelTimeoutMs")]: 100000,
};
const modes = { general: "full", programming: "programming", text: "text" };
const schedules = [
  [
    "SummaryTurns",
    "summaryTurns",
    "guidance",
    "guidance",
    "summary_scheduled_by_turn_threshold",
    2,
  ],
  [
    "PlanUpdateTriggerTurns",
    "planUpdateTurns",
    "planning",
    "planning",
    "planning_revision_scheduled_by_turn_threshold",
    1,
  ],
  [
    "PhaseAcceptanceTriggerTurns",
    "phaseAcceptanceTurns",
    "planning",
    "acceptance",
    "phase_acceptance_scheduled_by_turn_threshold",
    1,
  ],
];
const sceneOverrides = Object.fromEntries(
  Object.values(modes).flatMap((mode, index) =>
    schedules.map(([suffix]) => {
      const id = `${mode}${suffix}`;
      return [key(id), defaults[id] + index + 1];
    }),
  ),
);

async function verifySceneSchedules(runtimeParams) {
  const deps = { shouldProcessPrimaryToolHooks: () => true };
  const handlers = { guidance: createGuidanceHandler(deps), planning: createPlanningHandler(deps) };
  for (const [scenario, mode] of Object.entries(modes)) {
    for (const [suffix, counter, capability, domain, event, offset] of schedules) {
      const id = `${mode}${suffix}`;
      const threshold = phase === "save" ? defaults[id] : sceneOverrides[key(id)];
      for (const reached of [false, true]) {
        const expectedCount = threshold + offset - (reached ? 1 : 2);
        const repeatedTurn = expectedCount === 0;
        const lastCounterTurn =
          capability === "planning" ? "lastPlanningCounterTurn" : "lastGuidanceAnalysisCounterTurn";
        const agentContext = createAgentContext({
          counters: {
            [counter]: expectedCount - Number(!repeatedTurn),
            [lastCounterTurn]: Number(repeatedTurn),
          },
        });
        await handlers[capability]({
          capability,
          point: "agent.before_llm_call",
          ctx: {
            turn: 1,
            agentContext,
            runConfig: { scenario },
            messageBlocks: {
              system: [],
              history: [],
              incremental: [{ role: "user", content: "Continue" }],
            },
          },
          meta: { harness: { runtimeParams, planningGuidanceMode: "inject" } },
        });
        const logged = agentContext.bindings.extensions.harness.logs[domain].find(
          (item) => item.event === event,
        );
        assert.equal(Boolean(logged), reached, `${scenario}/${event} at ${expectedCount}`);
        if (repeatedTurn)
          assert.equal(agentContext.bindings.extensions.harness.state.counters[counter], 0);
        if (reached) {
          assert.equal(logged.detail.thresholdSource, "registered");
          assert.equal(logged.detail.triggerTurns, threshold);
        }
      }
    }
  }
}

function verifyPendingExpiry(meta) {
  const ttl = phase === "save" ? defaults.pendingTtlHookTurns : pendingTtl;
  const cooldown = phase === "save" ? defaults.pendingWarnCooldownTurns : pendingCooldown;
  const agentContext = createAgentContext();
  const ctx = ensureTestHookContext({ agentContext });
  const { state, logs } = agentContext.bindings.extensions.harness;
  const tick = () => cleanupExpiredPendingOnHook(HOOK_POINT.AGENT.BEFORE_LLM_CALL, ctx, meta);
  const expire = () => {
    setPendingStateWithMeta(state, "analysis", true);
    for (let turn = 0; turn < ttl; turn += 1) assert.equal(tick(), false);
    assert.equal(state.pending.analysis, true);
    assert.equal(tick(), true);
    assert.equal(state.pending.analysis, false);
  };
  const warnings = () => logs.guidance.filter(({ event }) => event === "pending_state_ttl_cleaned");
  expire();
  const firstWarning = state.counters.hookTurns;
  expire();
  assert.equal(warnings().length, ttl + 1 >= cooldown ? 2 : 1);
  if (warnings().length === 1) {
    while (state.counters.hookTurns < firstWarning + cooldown - ttl - 1) tick();
    expire();
    assert.equal(warnings().length, 2);
    assert.equal(warnings()[1].detail.hookTurns, firstWarning + cooldown);
  }
}

async function verifyRecoverableToolLifecycle(runtimeParams) {
  const { registerHarnessCore } = await import("noobot-plugin-harness");
  const hookManager = createHookManager();
  registerHarnessCore(
    { runtimeParams, hookManager },
    {
      basePath: root,
      planningGuidanceMode: "inject",
      promptPolicy: false,
    },
  );
  const identity = {
    userId: "admin",
    sessionId: "tool-recovery",
    parentSessionId: "",
    dialogProcessId: `tool-recovery-${phase}`,
    turnScopeId: "tool-recovery",
  };
  const emit = (point, fields = {}) =>
    hookManager.emit(point, ensureTestHookContext({ ...identity, ...fields }));
  const invoke = (call, invokeTool) =>
    executeToolCall({
      runtime: createTestRuntimeContext({ identity, runConfig: { hookManager } }),
      call,
      tool: { name: call.name, invoke: invokeTool },
    });
  const call = { id: "fail", name: "read_file", args: {} };
  await emit(HOOK_POINT.AGENT.BEFORE_CONTEXT_BUILD);
  await emit(HOOK_POINT.AGENT.AFTER_LLM_CALL, { calls: [call] });
  await emit(HOOK_POINT.AGENT.BEFORE_TOOL_CALLS, { calls: [call] });
  const run = createRunPaths(identity, { basePath: root });
  await flushAllManifests();
  assert.equal((await readJson(run.manifest)).fsmStatus, "executing", "before tool invocation");
  const failure = await invoke(call, () => {
    throw new Error("recoverable probe error");
  });
  assert.equal(failure.success, false);
  await flushAllManifests();
  assert.equal((await readJson(run.manifest)).fsmStatus, "executing");
  const success = await invoke({ ...call, id: "success" }, () =>
    JSON.stringify({ toolName: call.name, ok: true, resolvedPath: "probe.txt" }),
  );
  assert.equal(success.success, true, success.toolResultText);
  await emit(HOOK_POINT.AGENT.BEFORE_FINAL_OUTPUT);
  await emit(HOOK_POINT.AGENT.AFTER_TURN);
  const manifest = await readJson(run.manifest);
  assert.equal(manifest.status, "success");
  assert.equal(manifest.fsmStatus, "done");
  const events = (await fs.readFile(run.events, "utf8")).trim().split("\n").map(JSON.parse);
  assert.ok(events.some(({ point }) => point === HOOK_POINT.AGENT.TOOL_CALL_ERROR));
  assert.ok(!events.some(({ kind, to }) => kind === "fsm" && to === "failed"));
  assert.ok(!events.some(({ type }) => type === "fsm_transition_rejected"));
}

async function verifyAccumulatedFailures(guidance, meta) {
  const agentContext = createPlanningAgentContext();
  const ctx = ensureTestHookContext({ agentContext, toolName: "read_file" });
  const { state } = agentContext.bindings.extensions.harness;
  const capability = "guidance";
  const hookManager = createHookManager();
  const observed = [];
  const failurePoints = [HOOK_POINT.AGENT.TOOL_CALL_ERROR, HOOK_POINT.AGENT.AFTER_TOOL_CALL];
  for (const point of failurePoints) {
    hookManager.on(
      point,
      async ({ toolName, success }) => {
        await guidance({ point, capability, ctx: { ...ctx, toolName, success }, meta });
        observed.push({ point, failures: state.counters.totalToolFailures });
      },
      { id: `test.${point}` },
    );
  }
  const total = phase === "save" ? defaults.guidanceTotalToolFailures : totalFailureLimit;
  for (let count = 1; count <= total; count += 1) {
    const result = await executeToolCall({
      runtime: createTestRuntimeContext({ runConfig: { hookManager } }),
      call: { id: `failure-${count}`, name: ctx.toolName, args: {} },
      tool: {
        name: ctx.toolName,
        invoke() {
          throw new Error("intentional test failure");
        },
      },
    });
    assert.equal(result.success, false);
    assert.deepEqual(observed.splice(0), [
      { point: HOOK_POINT.AGENT.TOOL_CALL_ERROR, failures: count - 1 },
      { point: HOOK_POINT.AGENT.AFTER_TOOL_CALL, failures: count },
    ]);
    assert.equal(state.pending.guidance === "accumulated_failures", count === total);
    await guidance({
      point: HOOK_POINT.AGENT.AFTER_TOOL_CALL,
      capability,
      ctx: { ...ctx, success: true },
      meta,
    });
    assert.equal(state.counters.consecutiveToolFailures, 0);
  }
}

async function verifyQuickSettings() {
  const param = key("analysisTurns");
  assert.equal(
    initial.catalog.some(({ key }) => key === param),
    false,
  );
  const { mapAgentRunCommand } = createChatRunService({ normalizeLocale: (locale) => locale });
  assert.equal((await save({ [param]: 8 })).status, 400);
  const prepare = (scenario, selection) => {
    const command = createTurnRunCommand({
      commandType: AGENT_COMMAND.SEND,
      identity: {
        sessionId: "quick-test",
        parentSessionId: ROOT_PARENT_SESSION_ID,
        turnScopeId: "quick-turn",
      },
      input: { message: "Continue", attachments: [] },
      preferences: { scenario, selectedPlugins: ["harness"], pluginQuickSettings: selection },
      presentation: { userMessageId: "user-1", presentationMessageId: "assistant-1" },
      concurrency: { expectedTurnRevision: 0, expectedAggregateVersion: 0 },
    });
    const { userId, runConfig } = mapAgentRunCommand(command, { userId: "admin" });
    runConfig.plugins = {
      harness: {
        trace: false,
        writePrompts: false,
        promptPolicy: false,
        planningGuidanceMode: "inject",
      },
    };
    agentHost.resolveExecutionIntent({ userId, runConfig, turnScopeId: "quick-turn" });
    return agentHost.prepareRunConfig({ userId, runConfig });
  };
  assert.throws(
    () => prepare("programming", { [key("timeoutMs")]: 8 }),
    /unavailable_plugin_quick_setting/,
  );
  assert.throws(() => prepare("programming", { [param]: 11 }), /invalid_plugin_quick_setting/);
  const first = prepare("programming", { [param]: 2 });
  const next = prepare("programming", { [param]: 8 });
  const other = prepare("text");
  const custom = prepare("custom", { [param]: 4 });
  async function schedule(runConfig, turns) {
    const agentContext = createAgentContext({
      counters: { analysisTurns: turns - 1, lastGuidanceAnalysisCounterTurn: 1 },
    });
    const ctx = ensureTestHookContext({
      runConfig,
      agentContext,
      turn: 2,
      messageBlocks: {
        system: [],
        history: [],
        incremental: [{ role: "user", content: "Continue" }],
      },
    });
    await runConfig.hookManager.emit(HOOK_POINT.AGENT.BEFORE_LLM_CALL, ctx);
    return agentContext.bindings.extensions.harness.logs.guidance.find(
      ({ event }) => event === "guidance_analysis_scheduled_by_turn_threshold",
    )?.detail;
  }
  try {
    assert.equal(await schedule(next, 2), undefined);
    assert.equal((await schedule(first, 2)).triggerTurns, 2);
    assert.equal((await schedule(next, 8)).triggerTurns, 8);
    assert.equal((await schedule(other, 1)).triggerTurns, 1);
    assert.equal((await schedule(custom, 4)).triggerTurns, 4);
  } finally {
    for (const run of [first, next, other, custom]) run.pluginActivationScope.dispose();
  }
}

async function verifyAgentHookDeadline() {
  const expected = phase === "save" ? defaults.timeoutMs : deadlineOverrides[hookDeadline];
  const point = HOOK_POINT.AGENT.BEFORE_CONTEXT_BUILD;
  const { hookManager, pluginActivationScope } = agentHost.prepareRunConfig({
    userId: "admin",
    runConfig: {
      selectedPlugins: ["harness"],
      plugins: { harness: { trace: false, writePrompts: false, promptPolicy: false } },
    },
  });
  try {
    const state = await (await fetch(url, { headers })).json();
    const { consumerReceipts } = state.catalog.find(({ key }) => key === hookDeadline);
    assert.deepEqual(
      consumerReceipts.find(({ surface }) => surface === "agent"),
      {
        surface: "agent",
        state: "active",
        revision: initial.revision,
        value: expected,
      },
    );
    const nativeSetTimeout = globalThis.setTimeout;
    const scheduled = [];
    const events = [];
    globalThis.setTimeout = (fn, ms, ...args) => {
      if (ms === expected) scheduled.push({ ms, fire: () => fn(...args) });
      return nativeSetTimeout(fn, ms, ...args);
    };
    try {
      await assert.rejects(
        hookManager.emit(point, {
          emitHookClientEvent(event) {
            events.push(event);
            if (event === "harness.capability_runtime_done") scheduled[0]?.fire();
          },
        }),
        (error) => {
          assert.equal(error.code, "HOOK_EXECUTION_FAILED");
          assert.equal(error.cause.code, "HOOK_TIMEOUT");
          assert.equal(error.cause.timeoutMs, expected);
          assert.equal(error.outcomes[0].status, "timed_out");
          return true;
        },
      );
      assert.deepEqual(
        scheduled.map(({ ms }) => ms),
        [expected],
      );
      assert.ok(events.includes("harness.capability_runtime_done"));
    } finally {
      globalThis.setTimeout = nativeSetTimeout;
    }
  } finally {
    pluginActivationScope.dispose();
  }
}

async function verifyJsonlFlushOptions() {
  const prepare = (jsonlFlushStrategy) =>
    agentHost.prepareRunConfig({
      userId: "admin",
      runConfig: {
        selectedPlugins: ["harness"],
        plugins: { harness: { promptPolicy: false, jsonlFlushStrategy } },
      },
    });
  assert.throws(() => prepare({ onError: "false" }), /onError: expected a boolean/);
  for (const [point, option] of [
    [HOOK_POINT.AGENT.AFTER_TURN, "onTerminal"],
    [HOOK_POINT.AGENT.ON_ERROR, "onError"],
  ]) {
    const deferred = prepare({ [option]: false });
    const immediate = prepare({});
    const context = (suffix) =>
      ensureTestHookContext({ sessionId: "jsonl-test", dialogProcessId: `${option}-${suffix}` });
    const delayed = context("delayed");
    const current = context("immediate");
    const delayedRun = createRunPaths(delayed, { basePath: root });
    const currentRun = createRunPaths(current, { basePath: root });
    try {
      await deferred.hookManager.emit(HOOK_POINT.AGENT.BEFORE_CONTEXT_BUILD, delayed);
      await immediate.hookManager.emit(HOOK_POINT.AGENT.BEFORE_CONTEXT_BUILD, current);
      await deferred.hookManager.emit(point, delayed);
      await immediate.hookManager.emit(point, current);
      assert.match(await fs.readFile(currentRun.events, "utf8"), new RegExp(point));
      await assert.rejects(fs.access(delayedRun.events), { code: "ENOENT" });
      const { options } = createPluginRuntimeContext(
        { runtimeParams: defaults },
        { jsonlFlushStrategy: { [option]: false } },
      );
      await appendJsonlBuffered(
        delayedRun,
        delayedRun.events,
        { capacityProbe: true },
        {
          ...options.jsonlFlushStrategy,
          maxSize: 1,
        },
      );
      const records = (await fs.readFile(delayedRun.events, "utf8"))
        .trim()
        .split("\n")
        .map(JSON.parse);
      assert.ok(records.some((record) => record.point === point));
      assert.deepEqual(records.at(-1), { capacityProbe: true });
    } finally {
      deferred.pluginActivationScope.dispose();
      immediate.pluginActivationScope.dispose();
    }
  }
}

try {
  if (phase === "save") {
    await verifyQuickSettings();
    await verifyJsonlFlushOptions();
    for (const overrides of [
      { [key(size)]: 5, [key("jsonlMaxBufferEntries")]: 4 },
      { [key(base)]: 5, [key(max)]: 4 },
      { [hookDeadline]: 300000, [coreDeadline]: 300001 },
    ]) {
      const response = await save(overrides);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).code, "INVALID_RUNTIME_PARAM_RELATION");
      await assert.rejects(fs.access(filePath), { code: "ENOENT" });
    }
    const response = await save({
      ...sceneOverrides,
      ...deadlineOverrides,
      [key(size)]: 1,
      [key(base)]: 21,
      [key(max)]: 25,
      [key("maxPreviewChars")]: 7,
      [key("completedDialogIds")]: 1,
      [key("manifestDebounceMs")]: 0,
      [key("summaryMessageChars")]: 5,
      [key("guidanceConsecutiveToolFailures")]: 2,
      [key("guidanceTotalToolFailures")]: totalFailureLimit,
      [key("pendingTtlHookTurns")]: pendingTtl,
      [key("pendingWarnCooldownTurns")]: pendingCooldown,
      [key("planningCaptureMaxAttempts")]: 3,
      [key("planUpdateRevisionMaxAttempts")]: 1,
      [key("planUpdateRefinementMaxAttempts")]: 2,
      [key("dynamicPolicyPromptMaxChars")]: 7,
      [key("auxiliarySnapshotMaxEntries")]: 1,
      [key("relayMaxChars")]: relayLimit,
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).restartRequired, true);
  } else {
    assert.equal(initial.restartRequired, false);
  }
  await verifyAgentHookDeadline();
  const entry = loadedDynamicPlugins.registry.get("harness");
  const host = createPluginHostFacade({
    entry,
    quickSettings: resolvePluginQuickSettings([entry], "full").get("harness"),
    capabilityAdapters: {
      [PLUGIN_HOST_PORT.HOOKS_REGISTER]: { path: ["hooks", "register"], value() {} },
      [PLUGIN_HOST_PORT.POLICY_PATCH]: { path: ["policy", "patch"], value() {} },
    },
  });
  const { options } = createPluginRuntimeContext(host);
  const completionContext = { bindings: { extensions: {} } };
  for (const dialogProcessId of ["first", "second"]) {
    markHarnessTurnLifecycle(
      "agent.after_turn",
      { agentContext: completionContext, dialogProcessId },
      options.runtimeParams,
    );
  }
  assert.deepEqual(
    completionContext.bindings.extensions.harness.completedDialogProcessIds,
    phase === "save" ? ["first", "second"] : ["second"],
  );
  await verifySceneSchedules(options.runtimeParams);
  const { verifyHarnessPlanUpdateLimits } = await import("./harness-plan-update-probe.js");
  await verifyHarnessPlanUpdateLimits(options.runtimeParams, {
    revision: phase === "save" ? defaults.planUpdateRevisionMaxAttempts : 1,
    refinement: phase === "save" ? defaults.planUpdateRefinementMaxAttempts : 2,
  });
  const strategy = options.jsonlFlushStrategy;
  const guidance = createGuidanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const agentContext = createPlanningAgentContext();
  const ctx = {
    agentContext,
    messageBlocks: {
      system: [],
      history: [],
      incremental: [
        {
          role: "assistant",
          content: "",
          tool_calls: [{ id: "read", name: "read_file", args: {} }],
        },
        {
          role: "tool",
          tool_call_id: "read",
          toolName: "read_file",
          content: "long enough for summary",
        },
      ],
    },
  };
  const meta = {
    harness: { runtimeParams: options.runtimeParams, planningGuidanceMode: "inject" },
  };
  verifyPendingExpiry(meta);
  await verifyAccumulatedFailures(guidance, meta);
  await verifyRecoverableToolLifecycle(options.runtimeParams);
  await guidance({ point: "agent.before_llm_call", capability: "guidance", ctx, meta });
  const bucket = agentContext.bindings.extensions.harness;
  assert.equal(
    bucket.logs.guidance.some(({ event }) => event === "summary_scheduled_by_char_threshold"),
    phase === "restart",
  );
  const failTool = () =>
    guidance({
      point: HOOK_POINT.AGENT.AFTER_TOOL_CALL,
      capability: "guidance",
      ctx: { ...ctx, success: false },
      meta,
    });
  await failTool();
  assert.notEqual(bucket.state.pending.guidance, "consecutive_failures");
  await failTool();
  assert.equal(bucket.state.pending.guidance === "consecutive_failures", phase === "restart");
  const { maybeCapturePlanningResult } =
    await import("../../../plugin/noobot-plugin-harness/src/capabilities/handlers/planning/capture-runner.js");
  const planningContext = createPlanningAgentContext();
  const { createTestHookContext, createTestModelResponse } =
    await import("../../../plugin/noobot-plugin-harness/__tests__/helpers/public-runtime-fixtures.js");
  const relayText = "Observe the complete auxiliary output.";
  for (const purpose of ["guidance", "summary"]) {
    const relayCtx = createTestHookContext();
    assert.equal(
      relaySeparateModelOutputAsUserMessage(relayCtx, {
        purpose,
        content: relayText,
        toolNameBindings: {},
        runtimeParams: options.runtimeParams,
      }),
      true,
    );
    const actual = relayCtx.modelContext.messages.at(-1).content;
    if (phase === "save" || purpose === "summary") {
      assert.ok(actual.endsWith(`\n${relayText}`));
    } else {
      assert.ok(actual.includes(`\n${relayText.slice(0, relayLimit)}\n[内容截断：`));
      assert.ok(!actual.includes(relayText));
      assert.match(actual, new RegExp(`超过注入上限 ${relayLimit} 字符`));
    }
  }
  const policyBucket = {};
  const policyText = "Observe the dynamic policy from the active snapshot.";
  const policyCtx = createTestHookContext(
    {
      agentContext: { bindings: { extensions: { harness: policyBucket } } },
    },
    {
      messageBlocks: {
        system: [],
        history: [],
        incremental: [{ role: "user", content: "continue" }],
      },
    },
  );
  applyDynamicPolicyPromptFromText(
    policyBucket,
    `[HARNESS_DYNAMIC_POLICY_PROMPT]\nscenario = programming\nprompt:\n${policyText}\n[/HARNESS_DYNAMIC_POLICY_PROMPT]`,
  );
  await injectPrompt("agent.before_llm_call", policyCtx, { ...options, writePrompts: false });
  const expectedPolicy = phase === "save" ? policyText : "Observe";
  const injectedPolicy = policyCtx.modelContext.messages.find(({ content }) =>
    String(content).includes("policy_prompt = harness_policy/dynamic/programming"),
  );
  assert.equal(injectedPolicy.content.split("\n").at(-1), expectedPolicy);
  assert.deepEqual(JSON.parse(policyBucket.policyPromptState.injectedDynamicSignature), {
    scenario: "programming",
    prompt: expectedPolicy,
  });
  assert.equal(policyBucket.dynamicPolicyPrompt.prompt, policyText);
  const requests = [];
  for (const [sessionId, task] of [
    ["cache-a", "First request"],
    ["cache-b", "Other session"],
    ["cache-a", "Next request"],
  ]) {
    await invokeCapabilityModel({
      runtimeParams: options.runtimeParams,
      purpose: "analysis",
      ctx: { sessionId, modelContext: { checkpointRevision: 0 } },
      invokePayload: { messages: buildCapabilityModelMessages({ task }) },
      invoker: async ({ messages }) => {
        requests.push(messages.map(({ content }) => content));
        return createTestModelResponse("ok");
      },
    });
  }
  assert.ok(requests[2].includes("Next request"));
  assert.equal(requests[2].includes("First request"), phase === "save");
  assert.ok(!requests[2].includes("Other session"));
  const captureContext = createTestHookContext({ agentContext: planningContext, calls: [] });
  const planningBucket = planningContext.bindings.extensions.harness;
  const maxAttempts = phase === "save" ? defaults.planningCaptureMaxAttempts : 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    planningBucket.state.flags.planningPromptInjected = true;
    captureContext.modelResponse = { text: attempt % 2 ? "Not a plan" : "" };
    await maybeCapturePlanningResult(captureContext, meta);
    assert.equal(planningBucket.state.flags.planningCaptured === true, attempt === maxAttempts);
  }
  const scheduled = planningBucket.logs.planning.filter(
    ({ event }) => event === "planning_checklist_retry_scheduled",
  );
  assert.deepEqual(
    scheduled.map(({ detail }) => [detail.attempts, detail.maxAttempts]),
    Array.from({ length: maxAttempts - 1 }, (_, index) => [index + 1, maxAttempts]),
  );
  const run = createRunPaths({ sessionId: "session", dialogProcessId: phase }, { basePath: root });
  await initializeRun(run);
  const content = "a trace of a recorded prompt";
  assert.equal(
    buildPromptRecord({ content, maxPreviewChars: options.runtimeParams.maxPreviewChars })
      .contentPreview,
    phase === "save" ? content : content.slice(0, 7),
  );
  await updateManifestCached(run, options.runtimeParams, (manifest) => ({
    ...manifest,
    status: "running",
  }));
  assert.equal((await readJson(run.manifest)).status, phase === "save" ? undefined : "running");
  await flushAllManifests();
  assert.equal((await readJson(run.manifest)).status, "running");
  const adapter = getFsAdapter();
  const setTimeout = globalThis.setTimeout;
  const random = Math.random;
  try {
    await appendJsonlBuffered(run, run.events, { id: 1 }, strategy);
    if (phase === "save") await assert.rejects(fs.access(run.events), { code: "ENOENT" });
    else assert.equal(await fs.readFile(run.events, "utf8"), '{"id":1}\n');
    setFsAdapter({
      ...adapter,
      open: (file, flags, ...args) => {
        if (file === run.events && flags === "a+") throw new Error("injected JSONL write error");
        return adapter.open(file, flags, ...args);
      },
    });
    const delays = [];
    globalThis.setTimeout = (fn, ms, ...args) => {
      delays.push(ms);
      return setTimeout(fn, 2 ** 30, ...args);
    };
    Math.random = () => 0.5;
    await assert.rejects(
      appendJsonlBuffered(run, run.events, { id: 2 }, strategy, { reason: "error" }),
      /injected JSONL write error/,
    );
    assert.ok(delays.includes(phase === "save" ? defaults[base] : 21), JSON.stringify(delays));
  } finally {
    globalThis.setTimeout = setTimeout;
    Math.random = random;
    setFsAdapter(adapter);
    await flushAllJsonlBuffers();
  }
  assert.equal(await fs.readFile(run.events, "utf8"), '{"id":1}\n{"id":2}\n');
} finally {
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
