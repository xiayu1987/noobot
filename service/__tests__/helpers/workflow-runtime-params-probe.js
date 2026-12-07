/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import express from "express";
import {
  WORKFLOW_MESSAGE_PHASE,
  WORKFLOW_NODE_STATUS,
  WORKFLOW_RUNTIME_EVENT,
} from "@noobot/event-protocol/workflow-runtime-event";
import { HOOK_POINT } from "@noobot/hook-protocol";
import { initializePluginRuntimeParams, loadNoobotPlugins } from "@noobot/plugin-runtime";
import { pluginRuntimeParamKey } from "@noobot/plugin-protocol";
import { RUNTIME_PARAMS_API, RUNTIME_PARAMS_SNAPSHOT_API } from "@noobot/shared/runtime-params";
import { listenHttpTestServer } from "@noobot/shared/testing/http-test-server";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import { resolvePluginDataRelativePath } from "@noobot/workspace-protocol";
import { createAuthService } from "../../services/auth-service.js";
import { registerRuntimeParamsRoutes } from "../../routes/runtime-params-routes.js";
import { createServicePluginHost } from "../../services/service-plugin-host.js";
import { RunConfigPluginPreparer } from "../../../agent/src/bot/session/run-config-plugin-preparer.js";
import { createTestAgentExecutionScope } from "../../../agent/__tests__/helpers/agent-execution-scope.js";
import { createTestRuntimeContext } from "../../../agent/__tests__/helpers/test-runtime-context.js";

const [root, phase, requested] = process.argv.slice(2);
const id = "nodeAgentTimeoutMs";
const key = pluginRuntimeParamKey("workflow", id);
const hookKey = pluginRuntimeParamKey("workflow", "timeoutMs");
const descriptionKey = pluginRuntimeParamKey("workflow", "planningToolDescriptionChars");
const previewKey = pluginRuntimeParamKey("workflow", "semanticPreviewChars");
const hookTimeout = 12345;
await initializePluginRuntimeParams({
  filePath: path.join(root, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE),
});

const fixture =
  await import("../../../plugin/noobot-plugin-workflow/__tests__/helpers/workflow-hook-session-strategy-helper.js");
const semanticText = fixture.simpleActionWorkflowDsl();
const planningCalls = [];
const modelPort = {
  async invoke(request) {
    planningCalls.push(request);
    return { output: { text: semanticText, toolCalls: [] } };
  },
};
let onNodeStarted;
async function runNode({ strategy, abortSignal }) {
  if (onNodeStarted) {
    const onStart = onNodeStarted;
    try {
      await new Promise((_, reject) => {
        abortSignal.addEventListener("abort", () => reject(abortSignal.reason), { once: true });
        onStart();
      });
    } finally {
      await new Promise((resolve) => setImmediate(resolve));
      onStart.exits.push(abortSignal.reason);
    }
  }
  return {
    lifecycle: {
      executionId: strategy.executionId,
      executionKind: "agent",
      state: "completed",
      revision: 4,
      sequence: 4,
    },
    sessionId: strategy.sessionId,
    dialogProcessId: strategy.dialogProcessId,
    result: fixture.createExecutionResult(strategy),
  };
}

function workflowContext(overrides, tools = []) {
  const context = fixture.createBaseContext(overrides);
  Object.assign(context.runConfig, { streaming: false, hookManager: null });
  context.agentContext = createTestAgentExecutionScope(
    createTestRuntimeContext({ runConfig: context.runConfig, modelHost: { modelPort } }),
    { tools },
  );
  return context;
}

async function emitDispatch(manager, context) {
  const { outcomes } = await manager.emit(
    HOOK_POINT.BOT.BEFORE_AGENT_DISPATCH,
    fixture.installTurnMessageEventRuntimeFixture(context),
  );
  assert.equal(outcomes.length, 1);
  return outcomes[0].value;
}

async function verifyAgentDeadline(manager, hookMs, nodeMs, deadline) {
  const nativeSetTimeout = globalThis.setTimeout;
  const scheduled = [];
  const exits = [];
  const events = [];
  const hookExpires = deadline === "hook";
  const code = hookExpires ? "HOOK_TIMEOUT" : "WORKFLOW_NODE_TIMEOUT";
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === hookMs || ms === nodeMs) scheduled.push({ ms, fire: () => fn(...args) });
    return nativeSetTimeout(fn, ms, ...args);
  };
  onNodeStarted = Object.assign(() => scheduled[hookExpires ? 0 : 1].fire(), { exits });
  const emit = () =>
    emitDispatch(
      manager,
      workflowContext({
        dialogProcessId: `deadline-${deadline}`,
        eventListener: { onEvent: (event) => events.push(event) },
      }),
    );
  try {
    if (hookExpires) {
      await assert.rejects(emit(), (error) => {
        assert.equal(error.code, "HOOK_EXECUTION_FAILED");
        assert.equal(error.cause, exits[0]);
        assert.equal(error.cause.timeoutMs, hookMs);
        return true;
      });
    } else {
      assert.deepEqual((await emit()).failure, {
        code,
        message: `workflow node sub-session timeout (${nodeMs}ms)`,
      });
    }
    assert.deepEqual(
      scheduled.map(({ ms }) => ms),
      [hookMs, nodeMs],
    );
    assert.deepEqual(
      exits.map((error) => error.code),
      [code],
    );
    const terminal = events
      .filter(
        ({ data }) => data?.envelope?.identity.eventType === WORKFLOW_RUNTIME_EVENT.NODE_STATE,
      )
      .at(-1).data.envelope.payload;
    assert.equal(
      terminal.status,
      hookExpires ? WORKFLOW_NODE_STATUS.STOPPED : WORKFLOW_NODE_STATUS.FAILED,
    );
    assert.equal(terminal.failure.code, code);
  } finally {
    onNodeStarted = undefined;
    globalThis.setTimeout = nativeSetTimeout;
  }
}

async function verifyServiceCleanupDeadline(host, expectedTimeoutMs) {
  const deletedSessionIds = ["cleanup-first", "cleanup-second"];
  const targets = deletedSessionIds.map((id) =>
    path.join(root, resolvePluginDataRelativePath("workflow", "session", id)),
  );
  await Promise.all(targets.map((target) => fs.mkdir(target, { recursive: true })));
  const emit = () =>
    host.emitAfterSessionDelete({
      bot: { getWorkspacePath: () => root },
      userId: "admin",
      deletionKey: "cleanup-probe",
      deletedSessionIds,
      pluginHandlerIds: host.listSessionDeletionHandlers(),
    });
  const nativeRm = fs.rm;
  const nativeSetTimeout = globalThis.setTimeout;
  let fireDeadline;
  const scheduled = [];
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === expectedTimeoutMs) {
      scheduled.push(ms);
      fireDeadline = () => fn(...args);
    }
    return nativeSetTimeout(fn, ms, ...args);
  };
  fs.rm = async (target, options) => {
    if (target === targets[0]) fireDeadline();
    return nativeRm(target, options);
  };
  try {
    await assert.rejects(emit(), (error) => {
      assert.equal(error.code, "HOOK_EXECUTION_FAILED");
      assert.equal(error.cause.code, "HOOK_TIMEOUT");
      assert.equal(error.cause.timeoutMs, expectedTimeoutMs);
      return true;
    });
    assert.deepEqual(scheduled, [expectedTimeoutMs]);
  } finally {
    fs.rm = nativeRm;
    globalThis.setTimeout = nativeSetTimeout;
  }
  await assert.rejects(fs.access(targets[0]), { code: "ENOENT" });
  await fs.access(targets[1]);
  await emit();
  await assert.rejects(fs.access(targets[1]), { code: "ENOENT" });
}

const app = express();
app.use(express.json());
const auth = createAuthService({ translateText: (key) => key });
const admin = auth.issueApiKey({ userId: "admin", role: "super_admin" });
const agent = await loadNoobotPlugins({ pluginIds: ["workflow"] });
assert.deepEqual(agent.errors, []);
const agentHost = new RunConfigPluginPreparer({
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
  workspaceService: { getWorkspacePath: () => root },
  loadedDynamicPlugins: agent,
  createPluginResolveModelMessages: () => () => [],
  createDetachedSubSessionRunner: () => runNode,
});
const serviceHost = createServicePluginHost({
  loadPluginRuntime: (options) => loadNoobotPlugins({ ...options, pluginIds: ["workflow"] }),
});
registerRuntimeParamsRoutes(app, {
  ...auth,
  workspaceRootPath: () => root,
  readAgentRuntimeParamReceipt: (pluginId, paramId) =>
    agentHost.readRuntimeParamReceipt(pluginId, paramId),
  readServiceRuntimeParamReceipt: serviceHost.readRuntimeParamReceipt,
});
await serviceHost.registerServiceRoutes(app, {
  enforceUserScopeParam: (_req, _res, next) => next(),
  runBotOperation: (op) => op(),
  ports: {
    sessions: {
      forPlugin: () => ({
        readSnapshot() {},
        readThinkingDetail() {},
        releaseThinkingDetail() {},
        readExecutionReport() {},
      }),
    },
    http: { status: { BAD_REQUEST: 400, NOT_FOUND: 404 } },
  },
});
const server = await listenHttpTestServer(createServer(app));
const url = `http://127.0.0.1:${server.address().port}`;
async function request(endpoint, method = "GET", body) {
  const response = await fetch(`${url}${endpoint}`, {
    method,
    headers: { "x-api-key": admin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 200);
  return response.json();
}

try {
  const initial = await request(RUNTIME_PARAMS_API);
  const definition = initial.catalog.find((item) => item.key === key);
  const hookDefinition = initial.catalog.find((item) => item.key === hookKey);
  const overrides = {
    [key]: Number(requested),
    [hookKey]: hookTimeout,
    [descriptionKey]: 80,
    [previewKey]: 40,
  };
  const activeTextLimit = (textKey) =>
    phase === "save"
      ? initial.catalog.find((item) => item.key === textKey).defaultValue
      : overrides[textKey];
  const activeHookTimeout = phase === "save" ? hookDefinition.defaultValue : hookTimeout;
  assert.equal(Object.hasOwn(hookDefinition, "activeValue"), false);
  assert.deepEqual(hookDefinition.consumerReceipts, [
    { surface: "agent", state: "loaded", revision: initial.revision, value: activeHookTimeout },
    { surface: "service", state: "active", revision: initial.revision, value: activeHookTimeout },
  ]);
  const value = Number(requested);
  const expectedNodeTimeout = phase === "save" ? definition.defaultValue : value;
  assert.deepEqual(definition.consumerReceipts, [
    { surface: "agent", state: "loaded", revision: initial.revision, value: expectedNodeTimeout },
  ]);
  if (process.send) {
    const continuation = once(process, "message");
    process.send({ url, admin, overrides, expectedNodeTimeout });
    const [command] = await continuation;
    assert.equal(command, "continue");
  }
  if (phase === "save") {
    const saved = process.send
      ? await request(RUNTIME_PARAMS_API)
      : await request(RUNTIME_PARAMS_API, "PUT", {
          revision: initial.revision,
          catalogRevision: initial.catalogRevision,
          overrides,
        });
    assert.equal(saved.restartRequired, true);
    for (const row of [definition, hookDefinition]) {
      assert.deepEqual(
        saved.catalog.find((item) => item.key === row.key).consumerReceipts,
        row.consumerReceipts,
      );
    }
    assert.deepEqual(saved.overrides, overrides);
  } else {
    assert.equal(initial.restartRequired, false);
  }
  const snapshot = await request(RUNTIME_PARAMS_SNAPSHOT_API);
  assert.equal(Object.hasOwn(snapshot.overrides, key), false);
  const receiptFor = async () =>
    (await request(RUNTIME_PARAMS_API)).catalog.find((item) => item.key === key).consumerReceipts;
  assert.equal(serviceHost.listSessionDeletionHandlers().length, 1);
  await verifyServiceCleanupDeadline(serviceHost, activeHookTimeout);
  const runConfig = { selectedPlugins: ["workflow"] };
  assert.throws(
    () =>
      agentHost.prepareRunConfig({
        userId: "admin",
        runConfig: { ...runConfig, plugins: { workflow: { [id]: 7777 } } },
      }),
    /through runtime parameters, not plugin options/,
  );
  const { pluginActivationScope: scope, botHookManager } = agentHost.prepareRunConfig({
    userId: "admin",
    runConfig,
  });
  try {
    for (const deadline of ["node", "hook"]) {
      await verifyAgentDeadline(botHookManager, activeHookTimeout, expectedNodeTimeout, deadline);
    }
    assert.deepEqual(await receiptFor(), [
      { surface: "agent", state: "active", revision: initial.revision, value: expectedNodeTimeout },
    ]);

    const events = [];
    const description = "a".repeat(600);
    const completed = await emitDispatch(
      botHookManager,
      workflowContext(
        {
          dialogProcessId: "text-probe",
          eventListener: { onEvent: (event) => events.push(event) },
        },
        [{ name: "sample", description }],
      ),
    );
    const prompt = planningCalls
      .at(-1)
      .messages.map(({ content }) => content)
      .join("\n");
    assert.ok(
      prompt.includes(
        `"description": "${description.slice(0, activeTextLimit(descriptionKey))}..."`,
      ),
    );
    const final = fixture.workflowTurn(completed.result).pluginMeta;
    assert.equal(final.phase, WORKFLOW_MESSAGE_PHASE.COMPLETED);
    const planning = events.find(
      ({ data }) => data?.envelope?.identity.eventType === WORKFLOW_RUNTIME_EVENT.PLANNING,
    );
    const expectedPreview = semanticText.slice(0, activeTextLimit(previewKey));
    assert.equal(
      planning.data.envelope.payload.workflowPayload.interaction.semanticTextPreview,
      expectedPreview,
    );
    assert.equal(final.payload.interaction.semanticTextPreview, expectedPreview);
  } finally {
    scope.dispose();
  }
  assert.deepEqual(await receiptFor(), definition.consumerReceipts);
} finally {
  await serviceHost.dispose();
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
