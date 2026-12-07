/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { RunConfigPluginPreparer } from "../../src/bot/session/run-config-plugin-preparer.js";
import { createDetachedSubSessionRunner } from "../../src/bot/session/detached-subsession-runner.js";
import {
  DETACHED_REQUEST_METADATA,
  createCompleteStrategy,
  createDeps,
  createParentExecutionScope,
} from "./detached-subsession-runner.test-helpers.js";
import { createTestRuntimeContext } from "../helpers/test-runtime-context.js";
import { createTestAgentExecutionScope } from "../helpers/agent-execution-scope.js";
import { createTestModelHost } from "../helpers/test-model-host.js";
import { TEST_RUN_PREFERENCES } from "../helpers/run-preferences.js";
import {
  ACCEPTED_TURN_STARTED_AT,
  createCanonicalHandledResult,
  createRunner,
  persistedUserMessage,
} from "./execution/runner-bot-hook.fixtures.js";

function entry({ id, hooks = [], emits = [], executionIntent, activate } = {}) {
  const ports = ["hooks.register"];
  if (emits.length) ports.push("hooks.emit");
  if (id === "demo") ports.push("policy.patch");
  return {
    pluginId: id,
    surface: "agent",
    manifest: {
      protocolVersion: 2,
      id,
      name: id,
      version: "1.0.0",
      entries: { agent: "agent.js" },
      contributes: {
        agent: {
          hooks: {
            registers: hooks.map((point) => ({
              id: point === "agent.before_turn" ? "before" : "dispatch",
              point,
            })),
            emits,
          },
          ...(executionIntent ? { executionIntent } : {}),
        },
      },
      requires: { ports, permissions: [], authenticatedRoutes: [] },
      enabledByDefault: true,
    },
    activate,
  };
}

function activation(id, hostAction = () => {}) {
  return (host, config) => {
    hostAction(host, config);
    return { protocolVersion: 2, pluginId: id, surface: "agent", dispose() {} };
  };
}

function preparer(entries, { globalConfig = {}, runtimeParamsRevision } = {}) {
  return new RunConfigPluginPreparer({
    globalConfig,
    workspaceService: { getWorkspacePath: (userId) => `/tmp/noobot-preparer/${userId}` },
    loadedDynamicPlugins: {
      registry: new Map(entries.map((item) => [item.pluginId, item])),
      runtimeParamsRevision,
    },
    createPluginResolveModelMessages: () => () => [],
    createDetachedSubSessionRunner: () => async () => {
      throw new Error("detached runner not provided");
    },
  });
}

test("runtime parameter receipts reflect live concurrent scopes, not historical activations", () => {
  const demo = {
    ...entry({ id: "demo", activate: activation("demo") }),
    runtimeParams: { limit: 7 },
  };
  const host = preparer([demo], { runtimeParamsRevision: 3 });
  const read = () => host.readRuntimeParamReceipt("demo", "limit");
  const loaded = { state: "loaded", revision: 3, value: 7 };
  const active = { ...loaded, state: "active" };
  assert.deepEqual(read(), loaded);
  const input = { userId: "u1", runConfig: { selectedPlugins: ["demo"] } };
  const first = host.prepareRunConfig(input).pluginActivationScope;
  const second = host.prepareRunConfig(input).pluginActivationScope;
  assert.deepEqual(read(), active);
  first.dispose();
  assert.deepEqual(read(), active);
  second.dispose();
  second.dispose();
  assert.deepEqual(read(), loaded);
});

test("failed detached handoff does not activate the child or release the parent", async () => {
  let activations = 0;
  const demo = {
    ...entry({ id: "demo", activate: activation("demo", () => activations++) }),
    runtimeParams: { limit: 7 },
  };
  const host = preparer([demo], { runtimeParamsRevision: 3 });
  const read = () => host.readRuntimeParamReceipt("demo", "limit");
  const loaded = { state: "loaded", revision: 3, value: 7 };
  const active = { ...loaded, state: "active" };
  const error = new Error("detached start could not be committed");
  const { calls, deps } = createDeps();
  deps.session.applyTurnLifecycleEvent = async () => {
    throw error;
  };
  const run = createDetachedSubSessionRunner(deps);
  const request = (runConfig) => ({
    strategy: createCompleteStrategy(),
    metadata: DETACHED_REQUEST_METADATA,
    abortSignal: new AbortController().signal,
    attachments: [],
    parentExecutionScope: createParentExecutionScope({
      runConfig: { hookManager: null, ...runConfig },
    }),
  });
  const runConfig = { selectedPlugins: ["demo"] };
  await assert.rejects(run(request(runConfig)), (failure) => failure === error);
  assert.deepEqual(read(), loaded);
  assert.equal(activations, 0);

  const parent = host.prepareRunConfig({ userId: "u1", runConfig });
  try {
    await assert.rejects(run(request(parent)), (failure) => failure === error);
    assert.deepEqual(read(), active);
    assert.equal(activations, 1);
    assert.deepEqual(calls.runSessionPayloads, []);
  } finally {
    parent.pluginActivationScope.dispose();
  }
  assert.deepEqual(read(), loaded);
});

test("activation rollback disposes staged plugins without replacing the original error", () => {
  const failure = new Error("plugin activation failed");
  let disposals = 0;
  const demo = {
    ...entry({
      id: "demo",
      activate: () => ({
        protocolVersion: 2,
        pluginId: "demo",
        surface: "agent",
        dispose: () => disposals++,
      }),
    }),
    runtimeParams: { limit: 7 },
  };
  const failing = entry({
    id: "failing",
    activate: () => {
      throw failure;
    },
  });
  const host = preparer([demo, failing], { runtimeParamsRevision: 3 });
  assert.throws(
    () =>
      host.prepareRunConfig({ userId: "u1", runConfig: { selectedPlugins: ["demo", "failing"] } }),
    (error) => error === failure,
  );
  assert.equal(disposals, 1);
  assert.deepEqual(host.readRuntimeParamReceipt("demo", "limit"), {
    state: "loaded",
    revision: 3,
    value: 7,
  });
});

for (const fails of [false, true]) {
  test(`detached handoff releases only the child activation on ${fails ? "failure" : "success"}`, async () => {
    const { calls, deps } = createDeps();
    const activity = [];
    const demo = entry({
      id: "demo",
      activate: () => {
        const owner = activity.length ? "child" : "parent";
        activity.push(`activate:${owner}`);
        return {
          protocolVersion: 2,
          pluginId: "demo",
          surface: "agent",
          dispose: () => activity.push(`dispose:${owner}`),
        };
      },
    });
    const host = preparer([demo]);
    const parent = host.prepareRunConfig({
      userId: "u1",
      runConfig: { ...TEST_RUN_PREFERENCES, selectedPlugins: ["demo"] },
    });
    const failure = new Error("child agent failed");
    deps.sessionRunner = createRunner({
      initializeRunSessionRuntime: async ({
        sessionId,
        parentSessionId,
        dialogProcessId,
        eventListener,
      }) => ({
        usedSessionId: sessionId,
        parentSessionId,
        dialogProcessId,
        startedAt: ACCEPTED_TURN_STARTED_AT,
        userConfig: {},
        runtimeEventListener: eventListener,
      }),
      assertReusedUserTurnIdentity: async (identity) => ({
        userMessage: {
          ...persistedUserMessage(identity),
          ...calls.lifecyclePayloads[0].userMessage,
          messageUid: `sm_${identity.turnScopeId}`,
        },
      }),
      prepareRunConfig: (payload) => {
        assert.deepEqual(
          calls.lifecyclePayloads.map(({ eventType }) => eventType),
          ["turn.action_accepted", "turn.processing_started"],
        );
        return host.prepareRunConfig(payload);
      },
      agentRunner: async () => {
        assert.deepEqual(activity, ["activate:parent", "activate:child"]);
        if (fails) throw failure;
        return createCanonicalHandledResult("child done");
      },
      finalizeRunSession: async ({ sessionId, dialogProcessId, turnScopeId }) => ({
        answer: "child done",
        traces: [],
        sessionId,
        dialogProcessId,
        turnScopeId,
        messageSource: { sessionId, dialogProcessId, turnScopeId },
        transferEnvelopes: [],
      }),
    });
    try {
      const run = createDetachedSubSessionRunner(deps)({
        strategy: createCompleteStrategy(),
        metadata: DETACHED_REQUEST_METADATA,
        parentExecutionScope: createParentExecutionScope({ runConfig: parent }),
        message: "child request",
        abortSignal: new AbortController().signal,
        attachments: [],
      });
      if (fails) await assert.rejects(run, { message: failure.message });
      else assert.equal((await run).result.answer, "child done");
      assert.equal(
        calls.lifecyclePayloads.at(-1).eventType,
        fails ? "turn.failed" : "turn.completed",
      );
      assert.deepEqual(activity, ["activate:parent", "activate:child", "dispose:child"]);
    } finally {
      parent.pluginActivationScope.dispose();
    }
    assert.equal(activity.at(-1), "dispose:parent");
  });
}

test("pluginPolicy none disables plugin selection for tool sub-sessions", () => {
  const demo = entry({ id: "demo", activate: activation("demo") });
  const prepared = preparer([demo]).prepareRunConfig({
    userId: "u1",
    runConfig: {
      selectedPlugins: ["demo"],
      pluginPolicy: { mode: "none" },
    },
  });
  assert.deepEqual(prepared.selectedPlugins, []);
  assert.equal(prepared.hookManager, null);
  assert.equal(prepared.botHookManager, null);
});

test("activates selected Manifest ids and scopes declared hook registrations", () => {
  const demo = entry({
    id: "demo",
    hooks: ["agent.before_turn"],
    activate: activation("demo", (host) => {
      host.hooks.register("agent.before_turn", () => {}, { id: "before", priority: 10 });
      host.policy.patch({ denyToolNames: ["unsafe_tool"] });
    }),
  });
  const prepared = preparer([demo]).prepareRunConfig({
    userId: "u1",
    runConfig: { selectedPlugins: ["demo"], plugins: { demo: { trace: false } } },
  });

  assert.equal(prepared.plugins.demo.enabled, true);
  assert.equal(prepared.plugins.demo.mode, "on");
  assert.deepEqual(prepared.toolPolicy.denyToolNames, ["unsafe_tool"]);
  assert.equal(prepared.hookManager.list("agent.before_turn")[0].id, "demo:before");
  assert.equal("agentPlugin" in prepared.plugins, false);
  assert.equal("botPlugin" in prepared.plugins, false);
});

test("rejects registration of an undeclared hook", () => {
  const demo = entry({
    id: "demo",
    activate: activation("demo", (host) =>
      host.hooks.register("agent.before_turn", () => {}, { id: "hidden" }),
    ),
  });
  assert.throws(
    () =>
      preparer([demo]).prepareRunConfig({ userId: "u1", runConfig: { selectedPlugins: ["demo"] } }),
    /did not declare hook/,
  );
});

test("routes declared bot hooks and workflow emissions through the orchestration manager", async () => {
  const demo = entry({
    id: "demo",
    hooks: ["bot.before_agent_dispatch"],
    emits: ["workflow.node_agent_execute"],
    activate: activation("demo", (host) => {
      host.hooks.register("bot.before_agent_dispatch", () => {}, { id: "dispatch" });
      void host.hooks.emit("workflow.node_agent_execute", {});
    }),
  });
  const prepared = preparer([demo]).prepareRunConfig({
    userId: "u1",
    runConfig: { selectedPlugins: ["demo"] },
  });
  assert.equal(prepared.botHookManager.list("bot.before_agent_dispatch")[0].id, "demo:dispatch");
  assert.equal(prepared.hookManager.list("bot.before_agent_dispatch").length, 0);
});

test("derives the single selected execution intent from Manifest", () => {
  const workflow = entry({
    id: "workflow",
    hooks: ["bot.before_agent_dispatch"],
    executionIntent: {
      kind: "workflow",
      idPrefix: "workflow",
      originType: "workflow",
      originIdKey: "workflowRunId",
      stage: "planning",
    },
    activate: activation("workflow"),
  });
  const intent = preparer([workflow]).resolveExecutionIntent({
    runConfig: { selectedPlugins: ["workflow"] },
    turnScopeId: "turn-1",
  });
  assert.equal(intent.executionId, "workflow:turn-1");
  assert.equal(intent.executionKind, "workflow");
  assert.deepEqual(intent.origin, { type: "workflow", workflowRunId: "workflow:turn-1" });
});

test("configuration mode cannot select a workflow omitted from the turn protocol", () => {
  const workflow = entry({
    id: "workflow",
    hooks: ["bot.before_agent_dispatch"],
    executionIntent: {
      kind: "workflow",
      idPrefix: "workflow",
      originType: "workflow",
      originIdKey: "workflowRunId",
      stage: "planning",
    },
    activate: activation("workflow"),
  });
  const instance = preparer([workflow], {
    globalConfig: { plugins: { workflow: { enabled: true, mode: "on" } } },
  });

  const intent = instance.resolveExecutionIntent({
    runConfig: { selectedPlugins: [] },
    turnScopeId: "turn-plain",
  });
  const prepared = instance.prepareRunConfig({
    userId: "u1",
    runConfig: { selectedPlugins: [] },
  });

  assert.equal(intent.executionId, "agent:turn-plain");
  assert.equal(intent.executionKind, "agent");
  assert.equal(prepared.plugins.workflow, undefined);
  assert.equal(prepared.botHookManager.list("bot.before_agent_dispatch").length, 0);
});

test("an unavailable plugin cannot be activated by selectedPlugins", () => {
  const demo = entry({
    id: "demo",
    hooks: ["agent.before_turn"],
    activate: activation("demo"),
  });
  const instance = preparer([demo], {
    globalConfig: { plugins: { demo: { enabled: false, mode: "on" } } },
  });

  const prepared = instance.prepareRunConfig({
    userId: "u1",
    runConfig: { selectedPlugins: ["demo"] },
  });

  assert.equal(prepared.plugins.demo, undefined);
  assert.equal(prepared.hookManager.list("agent.before_turn").length, 0);
});

test("agent lifecycle capability invoker prefixes flow with the plugin id", async () => {
  const demo = entry({
    id: "demo",
    hooks: ["agent.before_turn"],
    activate: activation("demo", (host) =>
      host.hooks.register("agent.before_turn", () => {}, { id: "before" }),
    ),
  });
  demo.manifest.contributes.agent.capabilityModel = true;
  const instance = preparer([demo], {
    globalConfig: {
      defaultProvider: "openai",
      providers: {
        openai: {
          enabled: true,
          model: "gpt-4",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
        },
      },
    },
  });
  const prepared = instance.prepareRunConfig({
    userId: "u1",
    runConfig: { selectedPlugins: ["demo"] },
  });
  const requests = [];
  const modelPort = {
    async invoke(request) {
      requests.push(request);
      throw new Error("request captured");
    },
  };
  const runtime = createTestRuntimeContext({
    modelHost: createTestModelHost({ modelPort, modelSpec: {} }),
    identity: { turnScopeId: "turn-demo" },
    systemRuntime: {},
  });
  await assert.rejects(
    prepared.plugins.demo.capabilityModelInvoker({
      purpose: "planning",
      streaming: false,
      domain: "workflow",
      pluginFlow: "plan",
      ctx: { agentContext: createTestAgentExecutionScope(runtime) },
      signal: new AbortController().signal,
    }),
    /request captured/,
  );
  assert.equal(requests[0].options.headers["X-Plugin-Flow"], "demo.plan");
  assert.equal(requests[0].invocation.flow, "demo.plan");
});

test("RunConfigPluginPreparer rejects incomplete dependencies and missing userId", () => {
  const complete = {
    globalConfig: {},
    workspaceService: { getWorkspacePath: () => "/tmp/noobot-preparer" },
    loadedDynamicPlugins: { registry: new Map() },
    createPluginResolveModelMessages: () => () => [],
    createDetachedSubSessionRunner: () => async () => ({}),
  };
  for (const key of Object.keys(complete)) {
    assert.throws(
      () => new RunConfigPluginPreparer({ ...complete, [key]: undefined }),
      TypeError,
      key,
    );
  }
  assert.throws(
    () => new RunConfigPluginPreparer({ ...complete, workspaceService: {} }),
    /getWorkspacePath/,
  );
  const demo = entry({ id: "demo", activate: activation("demo") });
  assert.throws(
    () => preparer([demo]).prepareRunConfig({ runConfig: { selectedPlugins: ["demo"] } }),
    /requires userId/,
  );
});
