/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createEmptyTurnSummaryCheckpointState } from "@noobot/context-protocol/policy/summary";
import { createTestAgentExecutionScope } from "../helpers/agent-execution-scope.js";
import { createTestMessagePersistenceReceipts } from "../helpers/message-persistence-receipts.js";
import {
  createTestAttachmentService,
  createTestRuntimeContext,
} from "../helpers/test-runtime-context.js";
import { stubModelTransport, TEST_MODEL_GLOBAL_CONFIG } from "../helpers/test-model-config.js";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

import { createTestSessionExecutionEngine } from "../helpers/session-execution-engine.js";
import { createTestBotManager } from "../helpers/test-bot-manager.js";
import { createStateCommitter } from "../../src/runtime/tool-execution/state-committer.js";
import { executeToolCall } from "../../src/runtime/tool-execution/tool-runner.js";
import { createHookManager, HOOK_POINT } from "@noobot/hook-protocol";
import { createModelContext, resolveContextMessageKey } from "@noobot/context-protocol";
import { createMessageUid } from "@noobot/session-protocol/message-identity";
import { writeContextMessageMetadata } from "@noobot/context-protocol/message/codec";
import { projectSessionRecordToContextMessage } from "@noobot/context-protocol/message/session-projection";

function contextMessage(role, content, turn = {}) {
  return writeContextMessageMetadata(
    { role, content },
    { messageUid: createMessageUid(), ...turn },
  );
}
import { createTurnAcceptanceReceipt } from "@noobot/session-protocol";
import { SESSION_CALLER } from "@noobot/shared/session-caller";
import { createAcceptedRunIdentity } from "../helpers/accepted-run-identity.js";
import { createCanonicalMessageEventSessionManager } from "../helpers/canonical-message-event-session-manager.js";
import { createTestSessionRequiredFields } from "../helpers/session-message-facts.js";
import { TEST_MESSAGE_TS, createTestSessionRunPayload } from "../helpers/session-run-payload.js";

function createWorkspaceService(baseDir) {
  return {
    getWorkspacePath(userId) {
      return path.join(baseDir, userId);
    },
  };
}

async function createTempRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), "noobot-plugin-engine-"));
}

test("_prepareRunConfig attaches independent botHookManager", () => {
  const engine = createTestSessionExecutionEngine({
    workspaceService: createWorkspaceService("/tmp/noobot-test"),
  });
  const prepared = engine._prepareRunConfig({
    userId: "u1",
    runConfig: {
      hookManager: createHookManager(),
    },
  });
  assert.ok(prepared.botHookManager);
  assert.notEqual(prepared.botHookManager, prepared.hookManager);
});

test("_finalizeRunSession preserves the child lifecycle terminal receipt", async () => {
  const engine = createTestSessionExecutionEngine({
    workspaceService: createWorkspaceService("/tmp/noobot-test"),
  });
  const lifecycle = {
    executionId: "agent:workflow-node:t1",
    executionKind: "agent",
    state: "completed",
    revision: 4,
    sequence: 4,
  };
  let forwardedLifecycle = null;
  engine.finalizer.finalizeRunSession = async (payload = {}) => {
    forwardedLifecycle = payload.lifecycle;
    return { lifecycle: payload.lifecycle };
  };

  const result = await engine._finalizeRunSession({
    userId: "u1",
    sessionId: "child-s1",
    lifecycle,
  });

  assert.equal(forwardedLifecycle, lifecycle);
  assert.equal(result.lifecycle, lifecycle);
});

test("_finalizeRunSession forwards the incremental persistence port unchanged", async () => {
  const engine = createTestSessionExecutionEngine({
    workspaceService: createWorkspaceService("/tmp/noobot-test"),
  });
  let forwarded = null;
  engine.finalizer.finalizeRunSession = async (payload = {}) => {
    forwarded = payload;
    return {};
  };
  const turnPersistence = {
    async flush() {},
    async readResultTransfers() {
      return [];
    },
  };

  await engine._finalizeRunSession({
    userId: "u1",
    sessionId: "s1",
    turnPersistence,
  });

  assert.equal(forwarded.turnPersistence, turnPersistence);
});

test("RunConfigPluginPreparer.prepareRunConfig activates harness by Manifest id and resolves basePath", async () => {
  const tempRoot = await createTempRoot();
  const engine = createTestSessionExecutionEngine({
    workspaceService: createWorkspaceService(tempRoot),
  });

  const prepared = engine.runConfigPluginPreparer.prepareRunConfig({
    userId: "u1",
    runConfig: {
      selectedPlugins: ["harness"],
      plugins: {
        harness: {
          enabled: true,
          mode: "on",
        },
      },
    },
  });

  assert.ok(prepared.hookManager);
  assert.equal(prepared.plugins.harness.enabled, true);
  assert.equal(prepared.plugins.harness.basePath, path.join(tempRoot, "u1"));
  assert.equal(prepared.hookManager.list(HOOK_POINT.AGENT.BEFORE_LLM_CALL).length, 1);
  assert.equal(prepared.hookManager.list(HOOK_POINT.AGENT.AFTER_TOOL_CALL).length, 1);

  const messages = [contextMessage("user", "hello")];
  const hookCtx = {
    userId: "u1",
    sessionId: "s1",
    dialogProcessId: "d1",
    contextProtocolVersion: 2,
    agentContext: createTestAgentExecutionScope(
      createTestRuntimeContext({ eventListener: { onEvent() {} } }),
    ),
    modelContext: createModelContext({
      messageBlocks: { system: [], history: [], incremental: messages },
    }),
  };
  await prepared.hookManager.emit(HOOK_POINT.AGENT.BEFORE_CONTEXT_BUILD, {
    userId: hookCtx.userId,
    sessionId: hookCtx.sessionId,
    dialogProcessId: hookCtx.dialogProcessId,
  });
  await prepared.hookManager.emit(HOOK_POINT.AGENT.BEFORE_LLM_CALL, hookCtx);
  await prepared.hookManager.emit(HOOK_POINT.AGENT.AFTER_TURN, hookCtx);

  const resolvedMessages = hookCtx.modelContext.messages;
  const resolvedBlocks = hookCtx.modelContext.messageBlocks;
  assert.equal(resolvedMessages[0].role, "system");
  assert.match(resolvedMessages[0].content, /\[HARNESS_POLICY_SELECTION\]/);
  assert.match(resolvedMessages[0].content, /policy_prompt = harness_policy\/general/);
  assert.doesNotMatch(resolvedMessages[0].content, /execution_first|risk_first/);
  assert.equal(resolvedMessages[1].role, "user");
  assert.equal(resolvedMessages[1].content, "hello");
  assert.equal(resolvedBlocks.system[0], resolvedMessages[0]);
  assert.equal(resolvedBlocks.incremental[0], resolvedMessages[1]);

  const eventsPath = path.join(
    tempRoot,
    "u1",
    "runtime",
    "plugin-data",
    "harness",
    "runs",
    "d1",
    "events.jsonl",
  );
  const promptsPath = path.join(
    tempRoot,
    "u1",
    "runtime",
    "plugin-data",
    "harness",
    "runs",
    "d1",
    "prompts.jsonl",
  );
  assert.match(await fs.readFile(eventsPath, "utf8"), /before_llm_call/);
  assert.match(await fs.readFile(promptsPath, "utf8"), /noobot-harness-policy/);
});

test("Harness before_llm_call preserves canonical ids and block ownership across agent normalization", async () => {
  const tempRoot = await createTempRoot();
  const engine = createTestSessionExecutionEngine({
    workspaceService: createWorkspaceService(tempRoot),
  });
  const prepared = engine.runConfigPluginPreparer.prepareRunConfig({
    userId: "u-identity",
    runConfig: {
      plugins: {
        harness: {
          enabled: true,
          mode: "on",
          trace: false,
          planning: { enabled: false },
          guidance: { enabled: false },
          acceptance: { enabled: false },
          review: { enabled: false },
        },
      },
    },
  });
  const modelContext = createModelContext({
    messageBlocks: {
      system: [contextMessage("system", "system")],
      history: [
        contextMessage("user", "history-user", {
          dialogProcessId: "d-history",
          turnScopeId: "t-history",
        }),
        contextMessage("assistant", "history-assistant", {
          dialogProcessId: "d-history",
          turnScopeId: "t-history",
        }),
      ],
      incremental: [
        contextMessage("user", "current-user", {
          dialogProcessId: "d-current",
          turnScopeId: "t-current",
        }),
        contextMessage("assistant", "current-assistant", {
          dialogProcessId: "d-current",
          turnScopeId: "t-current",
        }),
      ],
    },
  });
  const historyIds = modelContext.messageBlocks.history.map(resolveContextMessageKey);
  const incrementalIds = modelContext.messageBlocks.incremental.map(resolveContextMessageKey);
  const hookCtx = {
    userId: "u-identity",
    sessionId: "s-identity",
    dialogProcessId: "d-current",
    turnScopeId: "t-current",
    contextProtocolVersion: 2,
    modelContext,
  };

  await prepared.hookManager.emit(HOOK_POINT.AGENT.BEFORE_LLM_CALL, hookCtx);

  assert.deepEqual(modelContext.messageBlocks.history.map(resolveContextMessageKey), historyIds);
  assert.deepEqual(
    modelContext.messageBlocks.incremental.map(resolveContextMessageKey),
    incrementalIds,
  );
  assert.deepEqual(
    modelContext.messageBlocks.incremental.map((message) => message.content),
    ["current-user", "current-assistant"],
  );
  assert.equal(
    new Set(modelContext.messages.map(resolveContextMessageKey)).size,
    modelContext.messages.length,
  );
  assert.equal(
    historyIds.some((id) => incrementalIds.includes(id)),
    false,
  );
});

test("preparation borrows a hook manager without taking ownership of existing handlers", () => {
  const hookManager = createHookManager();
  hookManager.on(HOOK_POINT.AGENT.BEFORE_LLM_CALL, () => {}, { id: "existing.before_llm_call" });
  const engine = createTestSessionExecutionEngine({
    workspaceService: createWorkspaceService("/tmp/noobot-test"),
  });

  const input = {
    userId: "u1",
    runConfig: {
      hookManager,
      selectedPlugins: ["harness"],
      plugins: { harness: { enabled: true, mode: "on", basePath: "/tmp/noobot-test/u1" } },
    },
  };
  const host = engine.runConfigPluginPreparer;
  const beforeLlmCall = HOOK_POINT.AGENT.BEFORE_LLM_CALL;
  const existing = hookManager.list(beforeLlmCall);
  const prepared = host.prepareRunConfig(input);
  try {
    assert.equal(prepared.hookManager, hookManager);
    assert.equal(hookManager.list(beforeLlmCall).length, 2);
    assert.throws(() => host.prepareRunConfig({ ...input, runConfig: prepared }), {
      message: "prepareRunConfig requires an unprepared run config",
    });
    assert.equal(hookManager.list(beforeLlmCall).length, 2);
  } finally {
    prepared.pluginActivationScope.dispose();
  }
  assert.deepEqual(hookManager.list(beforeLlmCall), existing);
  const next = host.prepareRunConfig(input);
  try {
    assert.equal(next.hookManager, hookManager);
    assert.equal(hookManager.list(beforeLlmCall).length, 2);
  } finally {
    next.pluginActivationScope.dispose();
  }
  assert.deepEqual(hookManager.list(beforeLlmCall), existing);
});

test("global plugin defaults do not activate a plugin absent from selectedPlugins", () => {
  const tempRoot = "/tmp/noobot-global-plugin-test";
  const engine = createTestSessionExecutionEngine({
    globalConfig: {
      ...TEST_MODEL_GLOBAL_CONFIG,
      plugins: { harness: { enabled: true, mode: "on", trace: false } },
    },
    workspaceService: createWorkspaceService(tempRoot),
  });

  const unselected = engine.runConfigPluginPreparer.prepareRunConfig({
    userId: "u2",
    runConfig: {},
  });
  assert.equal(unselected.plugins.harness, undefined);
  assert.equal(unselected.hookManager.list(HOOK_POINT.AGENT.BEFORE_LLM_CALL).length, 0);

  const selected = engine.runConfigPluginPreparer.prepareRunConfig({
    userId: "u2",
    runConfig: { selectedPlugins: ["harness"] },
  });
  assert.equal(selected.plugins.harness.enabled, true);
  assert.equal(selected.plugins.harness.trace, false);
  assert.equal(selected.plugins.harness.basePath, path.join(tempRoot, "u2"));
});

test("runSession smoke writes harness artifacts through full execution pipeline", async (t) => {
  const restoreFetch = stubModelTransport("WORKFLOW_DSL/1\nEND");
  t.after(restoreFetch);
  const tempRoot = await createTempRoot();
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }));
  const persistedTurns = [];
  const executionLogs = [];
  let capturedRuntime = null;
  let capturedAgentUserMessage = "";

  const sessionId = randomUUID();

  const session = {
    async getRootSessionId({ sessionId }) {
      return sessionId;
    },
    async getContextProjection() {
      return { scope: {}, messages: [] };
    },
    async getSessionRunContext({ userId, sessionId }) {
      return {
        startedAt: TEST_MESSAGE_TS,
        modelAlias: "",
        parentSessionId: "",
        sessionDir: path.join(tempRoot, userId, "runtime", "session", sessionId),
      };
    },
    async createSession() {},
    async getExecutionTurnLogs() {
      return executionLogs;
    },
    async saveExecutionReport() {},
    async appendExecutionLog(payload = {}) {
      executionLogs.push(payload);
    },
    async appendExecutionLogs({ records }) {
      executionLogs.push(...records);
    },
    async appendTurns(payload = {}) {
      persistedTurns.push(...payload.turns);
      return {
        messageReceipts: createTestMessagePersistenceReceipts({
          ...payload,
          messages: payload.turns,
        }),
      };
    },
    async upsertTurnTiming() {},
    async getTurnSummaryCheckpointState({ dialogProcessId, turnScopeId }) {
      return createEmptyTurnSummaryCheckpointState({ dialogProcessId, turnScopeId });
    },
    async withSessionDialogMessageRecords({ dialogProcessId }, consume) {
      async function* records() {
        for (const [index, message] of persistedTurns.entries()) {
          if (message.dialogProcessId === dialogProcessId) yield { ordinal: index + 1, message };
        }
      }
      return consume(records());
    },
    async assertReusedUserTurnIdentity(payload = {}) {
      const messageUid = `sm_${payload.turnScopeId}`;
      const userMessage = {
        messageUid,
        id: messageUid,
        userMessageId: messageUid,
        role: "user",
        type: "message",
        content: "hello plugin",
        userName: payload.userId,
        sessionId: payload.sessionId,
        parentSessionId: payload.parentSessionId,
        dialogProcessId: payload.dialogProcessId,
        turnScopeId: payload.turnScopeId,
        messageOrigin: "natural",
        attachments: [],
        ts: TEST_MESSAGE_TS,
      };
      persistedTurns.push(userMessage);
      return { userMessage };
    },
  };
  const sessionManager = createCanonicalMessageEventSessionManager({
    producerId: "session-execution-engine-harness",
  });

  const engine = createTestSessionExecutionEngine({
    globalConfig: { ...TEST_MODEL_GLOBAL_CONFIG, workspaceRoot: tempRoot },
    session,
    memory: {
      async captureDialogToShortMemory() {},
      async maybeSummarize() {},
    },
    attach: createTestAttachmentService({
      async ingest() {
        throw new Error("harness smoke run carries no raw attachments");
      },
    }),
    skill: {
      async listSkills() {
        return [];
      },
    },
    configService: {
      async loadUserConfig() {
        return { memory: { postprocess_async: false } };
      },
    },
    workspaceService: {
      async ensureUserWorkspace(userId) {
        return path.join(tempRoot, userId);
      },
      getWorkspacePath(userId) {
        return path.join(tempRoot, userId);
      },
    },
    errorLogger: { async log() {} },
    botManager: createTestBotManager(),
    agentRunner: async ({ agentContext, currentUserMessage }) => {
      capturedRuntime = agentContext?.bindings?.runtime || null;
      capturedAgentUserMessage = currentUserMessage.content;
      assert.equal(
        capturedRuntime.systemRuntime.sessionDir,
        path.join(tempRoot, "u1", "runtime", "session", sessionId),
      );
      assert.equal(currentUserMessage.messageUid, "sm_turn-scope-smoke");
      const messages = [projectSessionRecordToContextMessage(currentUserMessage)];
      const hookContext = {
        userId: "u1",
        sessionId,
        dialogProcessId: capturedRuntime.systemRuntime.dialogProcessId,
        agentContext,
        contextProtocolVersion: 2,
        modelContext: createModelContext({
          messageBlocks: { system: [], history: [], incremental: messages },
        }),
      };
      await capturedRuntime.hookManager.emit(HOOK_POINT.AGENT.BEFORE_LLM_CALL, hookContext);
      await capturedRuntime.hookManager.emit(HOOK_POINT.AGENT.AFTER_TURN, hookContext);
      return {
        output: "ok from fake agent",
        modelMessageId: "harness-assistant-message",
        traces: [{ type: "fake" }],
        turnMessages: [
          {
            messageUid: createMessageUid(),
            modelMessageId: "harness-assistant-message",
            role: "assistant",
            type: "message",
            content: "ok from fake agent",
          },
        ],
        modelLoopRound: 0,
        modelMessages: [],
      };
    },
  });

  const originalBuildContextBuilder = engine._buildContextBuilder.bind(engine);
  engine._buildContextBuilder = (options = {}) => {
    const builder = originalBuildContextBuilder(options);
    const bindSessionManager = async (build) => {
      const scope = await build();
      scope.bindings.runtime.sessionManager = sessionManager;
      return scope;
    };
    return {
      ...builder,
      buildSessionContext: () => bindSessionManager(() => builder.buildSessionContext()),
    };
  };

  const result = await engine.runSession(
    createTestSessionRunPayload({
      abortSignal: new AbortController().signal,
      userId: "u1",
      sessionId,
      parentSessionId: "",
      persistenceScope: null,
      caller: SESSION_CALLER.USER,
      dialogProcessId: "dp-scope-smoke",
      turnAcceptance: createTurnAcceptanceReceipt({
        ...createTestSessionRequiredFields(),
        commandId: "turn-scope-smoke",
        sessionId,
        turnScopeId: "turn-scope-smoke",
        dialogProcessId: "dp-scope-smoke",
        messageUid: "sm_turn-scope-smoke",
        aggregateVersion: 1,
      }),
      message: "hello plugin",
      turnScopeId: "turn-scope-smoke",
      runConfig: {
        ...createAcceptedRunIdentity("turn-scope-smoke", { commandId: "turn-scope-smoke" }),
        executionKind: "agent",
        selectedPlugins: ["harness"],
      },
    }),
  );

  assert.equal(result.answer, "ok from fake agent");
  assert.equal(capturedAgentUserMessage, "hello plugin");
  assert.ok(capturedRuntime?.hookManager);
  assert.ok(
    persistedTurns.some(
      (turn) =>
        turn.role === "user" &&
        turn.content === "hello plugin" &&
        turn.turnScopeId === "turn-scope-smoke",
    ),
  );
  assert.ok(
    persistedTurns.some(
      (turn) =>
        turn.role === "assistant" &&
        turn.content === "ok from fake agent" &&
        turn.turnScopeId === "turn-scope-smoke",
    ),
  );

  const runDir = path.join(
    tempRoot,
    "u1",
    "runtime",
    "plugin-data",
    "harness",
    "runs",
    result.dialogProcessId,
  );
  const manifest = JSON.parse(await fs.readFile(path.join(runDir, "harness-run.json"), "utf8"));
  const events = await fs.readFile(path.join(runDir, "events.jsonl"), "utf8");
  const snapshot = JSON.parse(
    await fs.readFile(path.join(runDir, "context-snapshot.json"), "utf8"),
  );
  const prompts = await fs.readFile(path.join(runDir, "prompts.jsonl"), "utf8");

  assert.equal(manifest.dialogProcessId, result.dialogProcessId);
  assert.equal(manifest.userId, "u1");
  assert.match(events, /after_context_build/);
  assert.match(events, /before_llm_call/);
  assert.equal(snapshot.dialogProcessId, result.dialogProcessId);
  assert.equal(snapshot.userId, "u1");
  assert.match(prompts, /noobot-harness-policy/);
});

test("harness records tool call and state commit hook artifacts", async (t) => {
  const tempRoot = await createTempRoot();
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }));
  const hookManager = createHookManager();
  const engine = createTestSessionExecutionEngine({
    workspaceService: createWorkspaceService(tempRoot),
  });
  const dialogProcessId = "dp-tool-state-smoke";
  const sessionId = randomUUID();
  const prepared = engine.runConfigPluginPreparer.prepareRunConfig({
    userId: "u1",
    runConfig: {
      hookManager,
      selectedPlugins: ["harness"],
      plugins: {
        harness: {
          enabled: true,
          mode: "on",
        },
      },
    },
  });
  const runtime = createTestRuntimeContext({
    basePath: path.join(tempRoot, "u1"),
    runConfig: {
      ...prepared,
      turnScopeId: "turn-tool-state-smoke",
      ...createAcceptedRunIdentity("turn-tool-state-smoke"),
    },
    identity: { userId: "u1", sessionId, dialogProcessId },
    systemRuntime: {},
  });
  const agentContext = createTestAgentExecutionScope(runtime, {
    tools: [{ name: "demo_tool" }, { name: "failing_tool" }],
  });
  await hookManager.emit(HOOK_POINT.AGENT.BEFORE_CONTEXT_BUILD, {
    userId: "u1",
    sessionId,
    dialogProcessId,
  });

  const successCall = { id: "call_ok", name: "demo_tool", args: { x: 1 } };
  const successResult = await executeToolCall({
    abortSignal: runtime.abortSignal,
    call: successCall,
    tool: {
      name: "demo_tool",
      async invoke(args) {
        return { ok: true, echoed: args.x };
      },
    },
    runtime,
    agentContext,
    turn: 1,
    toolStartedAtMs: Date.now(),
  });
  assert.equal(successResult.success, true);

  const errorCall = { id: "call_fail", name: "failing_tool", args: { y: 2 } };
  const errorResult = await executeToolCall({
    abortSignal: runtime.abortSignal,
    call: errorCall,
    tool: {
      name: "failing_tool",
      async invoke() {
        throw new Error("boom from test tool");
      },
    },
    runtime,
    agentContext,
    turn: 1,
    toolStartedAtMs: Date.now(),
  });
  assert.equal(errorResult.success, false);
  assert.equal(errorResult.failureReason, "invoke_error");

  const turnMessageStore = {
    items: [],
    push(item = {}) {
      this.items.push(item);
    },
  };
  runtime.materializePendingCurrentTurnMessageEvents = () => ({
    activityTimeline: [],
    toolTimeline: [],
  });
  runtime.persistCurrentTurnMessages = async () => {};
  const committer = createStateCommitter({
    modelContext: createModelContext({
      activeTurnIdentity: { dialogProcessId, turnScopeId: "turn-tool-hook" },
      messageBlocks: { system: [], history: [], incremental: [] },
    }),
    traces: [],
    turnMessageStore,
    dialogProcessId,
    runtime,
    agentContext,
  });
  await committer.pushAssistantMessage({
    content: "assistant committed",
    type: "message",
    messageUid: createMessageUid(),
  });
  await committer.pushToolResult({
    call: successCall,
    toolResultText: successResult.toolResultText,
    transferEnvelopes: successResult.transferEnvelopes,
    resourceRefs: successResult.resourceRefs,
    mutationRefs: successResult.mutationRefs,
  });
  await prepared.hookManager.emit(HOOK_POINT.AGENT.AFTER_TURN, {
    userId: "u1",
    sessionId,
    dialogProcessId,
  });

  const runDir = path.join(
    tempRoot,
    "u1",
    "runtime",
    "plugin-data",
    "harness",
    "runs",
    dialogProcessId,
  );
  const events = await fs.readFile(path.join(runDir, "events.jsonl"), "utf8");
  const eventRecords = events
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

  assert.match(events, /before_tool_call/);
  assert.match(events, /after_tool_call/);
  assert.match(events, /tool_call_error/);
  assert.match(events, /before_state_commit/);
  assert.match(events, /after_state_commit/);
  const hookPayloadOf = (event) => event.payload || event.data || event;
  const hookToolOf = (event) => hookPayloadOf(event).tool || hookPayloadOf(event).toolName;
  assert.ok(
    eventRecords.some((event) => event.kind === "hook" && hookToolOf(event) === "demo_tool"),
  );
  assert.ok(
    eventRecords.some((event) => event.kind === "hook" && hookToolOf(event) === "failing_tool"),
  );
  assert.ok(
    eventRecords.some(
      (event) => event.kind === "hook" && event.point === HOOK_POINT.AGENT.TOOL_CALL_ERROR,
    ),
  );
  assert.ok(
    eventRecords.some(
      (event) => event.kind === "hook" && hookPayloadOf(event).commitType === "assistant_message",
    ),
  );
  assert.ok(
    eventRecords.some(
      (event) => event.kind === "hook" && hookPayloadOf(event).commitType === "tool_result",
    ),
  );
  assert.equal(turnMessageStore.items.length, 2);
});
