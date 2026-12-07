/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { createModelContext } from "@noobot/context-protocol";
import { HOOK_POINT } from "@noobot/hook-protocol";
import {
  assertSessionExecutionResult,
  createSessionExecutionMessageSource,
} from "@noobot/agent-transport-protocol/session-execution-result";
import { createEventEnvelope, getEventFamily, validateProtocolEvent } from "@noobot/event-protocol";
import { deriveAgentExecutionId, deriveTurnCommandId } from "@noobot/session-protocol";
import {
  createTransferEnvelope,
  createTransferIdentity,
  createAttachmentReference,
  TRANSFER_DIRECTION,
  TRANSFER_REASON,
} from "@noobot/semantic-transfer-protocol";

import { registerWorkflowAgentHooks as register } from "../../src/core/orchestrator.js";
import { fileURLToPath } from "node:url";
import { loadPluginManifest } from "@noobot/plugin-protocol/manifest-node";
import { WORKFLOW_PLUGIN_DEFAULTS } from "../../src/core/constants.js";
import { resolveWorkflowDialogProcessId } from "../../frontend/utils/workflowDialogProcessId.js";
import { text, isFunction, isObjectLike } from "@noobot/shared/value";

const manifest = await loadPluginManifest(fileURLToPath(new URL("../../", import.meta.url)));

export function createMockBotHookManager() {
  const listeners = new Map();
  const emits = [];
  return {
    listeners,
    emits,
    on(point, handler, options = {}) {
      listeners.set(text(point), { handler, options });
      return () => listeners.delete(text(point));
    },
    async emit(point, payload, invocation) {
      emits.push({ point: text(point), payload });
      const record = listeners.get(text(point));
      if (!record || typeof record.handler !== "function") {
        return { outcomes: [], failures: [] };
      }
      const result = await record.handler(payload || {}, invocation);
      return { outcomes: [{ status: "ok", value: result }], failures: [] };
    },
  };
}

export function workflowDsl(lines = []) {
  return ["WORKFLOW_DSL/1", ...lines, "END"].join("\n");
}

export function simpleActionWorkflowDsl({
  nodeId = "act",
  nodeName = "节点A",
  task = "执行当前请求",
} = {}) {
  return workflowDsl([
    'NODE id=start type=state stateType=start name="开始"',
    `NODE id=${nodeId} type=action name="${nodeName}" task="${task}"`,
    'NODE id=end type=state stateType=end name="结束"',
    `EDGE from=start to=${nodeId}`,
    `EDGE from=${nodeId} to=end`,
  ]);
}

export function createCapabilityModelInvoker(output, calls = null) {
  return async (payload = {}) => {
    if (Array.isArray(calls)) calls.push(payload);
    return { output };
  };
}

export function createExecutionResult(scope, answer = "done") {
  const messageSource = createSessionExecutionMessageSource(scope);
  return assertSessionExecutionResult({
    ...messageSource,
    messageSource,
    answer,
    traces: [],
    transferEnvelopes: [],
  });
}

export function createNodeResult(nodeName, overrides = {}) {
  return {
    sessionId: `session-${nodeName}`,
    dialogProcessId: `dialog-${nodeName}`,
    result: createExecutionResult(
      {
        sessionId: `session-${nodeName}`,
        dialogProcessId: `dialog-${nodeName}`,
        turnScopeId: `turn-${nodeName}`,
      },
      `answer-${nodeName}`,
    ),
    ...overrides,
  };
}

export function createRecordingSubSessionRunner(
  calls,
  { failNodeName = "", failMessage = "" } = {},
) {
  return async (payload = {}) => {
    calls.push(payload);
    const nodeName = String(payload?.metadata?.nodeName || payload?.message || "").trim();
    if (failNodeName && nodeName === failNodeName) {
      throw new Error(failMessage || `${nodeName}失败`);
    }
    return createNodeResult(nodeName);
  };
}

export function createAttachmentPersister({ prefix = "att", counterRef = { value: 0 } } = {}) {
  return async (payload = {}) => {
    counterRef.value += 1;
    const artifactName = String(payload?.artifacts?.[0]?.name || `result-${counterRef.value}.md`);
    return [
      {
        attachmentId: `${prefix}-${counterRef.value}`,
        sessionId: String(payload?.sessionId || "s1"),
        attachmentSource: "model",
        name: artifactName,
        mimeType: "text/markdown",
      },
    ];
  };
}

export function createV2AttachmentTransferEnvelope({
  attachmentId,
  sessionId = "s1",
  turnScopeId = "turn-workflow-test",
  runId = "run-workflow-test",
  producerType = "subagent",
  producerId = "workflow-test-producer",
  transferId = `transfer-${attachmentId}`,
  presentationMessageId = `presentation-${attachmentId}`,
  name = "workflow-result.md",
  mimeType = "text/markdown",
  strategy = "workflow_subagent",
  scenario = "workflow",
  reason = TRANSFER_REASON.WORKFLOW_SUBAGENT,
} = {}) {
  return createTransferEnvelope({
    transferId,
    presentationMessageId,
    identity: createTransferIdentity({
      sessionId,
      turnScopeId,
      runId,
      producer: { type: producerType, id: producerId },
    }),
    direction: TRANSFER_DIRECTION.OUTPUT,
    payload: {
      mode: "attachment",
      attachments: [
        createAttachmentReference({
          identity: { attachmentId, sessionId, attachmentSource: "model" },
          role: "primary",
          name,
          mimeType,
        }),
      ],
    },
    intent: { source: producerType, reason, scenario, strategy },
    meta: { originalLength: 0, persisted: true },
  });
}

export function createSemanticTransferTool({
  prefix = "att",
  counterRef = { value: 0 },
  calls = null,
  sessionId = "",
} = {}) {
  return {
    async transferSemanticContent(payload = {}) {
      const { scenario = "", strategy = "", messages = [] } = payload;
      if (Array.isArray(calls)) calls.push(payload);
      const expectedScenario = "workflow";
      if (
        String(scenario || "") !== expectedScenario ||
        !["workflow_subagent", "workflow_final_plan"].includes(String(strategy || ""))
      ) {
        return { transferEnvelopes: [] };
      }
      const strategyKey = text(strategy);
      const counters =
        counterRef.byStrategy instanceof Map
          ? counterRef.byStrategy
          : (counterRef.byStrategy = new Map());
      const scopedCount = Number(counters.get(strategyKey) || 0) + 1;
      counters.set(strategyKey, scopedCount);
      counterRef.value += 1;
      const nodeName = text(messages?.[0]?.nodeName) || `节点${counterRef.value}`;
      const fileName = `workflow-node-${scopedCount}-${nodeName}-result.md`;
      const attachmentId = `${prefix}-${scopedCount}`;
      const effectiveSessionId = String(
        sessionId || messages?.[0]?.meta?.sessionId || payload?.sessionId || "s1",
      ).trim();
      const effectiveTurnScopeId = String(
        messages?.[0]?.meta?.turnScopeId || payload?.turnScopeId || `turn-${prefix}-${scopedCount}`,
      ).trim();
      const effectiveRunId = String(
        messages?.[0]?.meta?.workflowRunId || payload?.runId || `run-${prefix}-${scopedCount}`,
      ).trim();
      const envelope = createTransferEnvelope({
        transferId: `transfer-${prefix}-${strategyKey}-${scopedCount}`,
        presentationMessageId: `presentation-${prefix}-${strategyKey}-${scopedCount}`,
        identity: createTransferIdentity({
          sessionId: effectiveSessionId,
          turnScopeId: effectiveTurnScopeId,
          runId: effectiveRunId,
          producer: { type: "subagent", id: nodeName },
        }),
        direction: TRANSFER_DIRECTION.OUTPUT,
        payload: {
          mode: "attachment",
          attachments: [
            createAttachmentReference({
              identity: { attachmentId, sessionId: effectiveSessionId, attachmentSource: "model" },
              role: "primary",
              name: fileName,
              mimeType: "text/markdown",
            }),
          ],
        },
        intent: {
          source: "subagent",
          reason: TRANSFER_REASON.WORKFLOW_SUBAGENT,
          scenario: expectedScenario,
          strategy,
        },
        meta: { originalLength: 0, persisted: true },
      });
      return {
        transferEnvelopes: [envelope],
        ...(String(payload?.strategy || "") === "workflow_subagent" && text(payload?.content)
          ? { injectionMessage: String(payload.content).trim() }
          : {}),
      };
    },
  };
}

export function createBaseContext(overrides = {}) {
  const context = {
    userId: "u1",
    sessionId: "s1",
    dialogProcessId: "d1",
    userMessage: "请执行一个工作流",
    userMessageAttachments: [],
    runConfig: { locale: "zh-CN" },
    ...overrides,
  };
  if (!context.modelContext) {
    context.modelContext = createModelContext({
      messageBlocks: { system: [], history: [], incremental: [] },
    });
  }
  context.contextProtocolVersion = 1;
  return context;
}

export function createContextWithSharedTools(sharedTools = {}, overrides = {}) {
  return createBaseContext({
    agentContext: {
      bindings: { runtime: { sharedTools }, tools: [], extensions: {} },
    },
    ...overrides,
  });
}

export function installTurnMessageEventRuntimeFixture(context = {}) {
  const target = context && typeof context === "object" ? context : {};
  if (!target.modelContext) {
    target.modelContext = createModelContext({
      messageBlocks: { system: [], history: [], incremental: [] },
    });
  }
  target.contextProtocolVersion = 1;
  const runConfig =
    target.runConfig && typeof target.runConfig === "object"
      ? target.runConfig
      : (target.runConfig = {});
  const sessionId = text(target.sessionId) || "test-session";
  const dialogProcessId = text(target.dialogProcessId) || "test-dialog";
  if (Object.hasOwn(runConfig, "turnScopeId")) {
    throw new TypeError(
      "fixture runConfig must not carry turnScopeId; inject it on the hook context",
    );
  }
  if (!text(target.turnScopeId)) {
    target.turnScopeId = `test-turn:${sessionId}:${dialogProcessId}`;
  }
  runConfig.commandId = deriveTurnCommandId(target.turnScopeId);
  if (!text(runConfig.executionId)) {
    runConfig.executionId = deriveAgentExecutionId({ turnScopeId: target.turnScopeId });
  }
  if (!text(runConfig.rootExecutionId)) {
    runConfig.rootExecutionId = runConfig.executionId;
  }
  if (!text(runConfig.presentationMessageId)) {
    runConfig.presentationMessageId = `test-presentation:${sessionId}:${dialogProcessId}`;
  }
  const existingAgentContext =
    target.agentContext && typeof target.agentContext === "object" ? target.agentContext : null;
  const agentContext = existingAgentContext || {};
  const bindings =
    agentContext.bindings && typeof agentContext.bindings === "object"
      ? agentContext.bindings
      : (agentContext.bindings = {});
  const runtime =
    bindings.runtime && typeof bindings.runtime === "object"
      ? bindings.runtime
      : (bindings.runtime = {});
  const runtimeSharedTools =
    runtime.sharedTools && typeof runtime.sharedTools === "object" ? runtime.sharedTools : {};
  if (!runtimeSharedTools.semanticTransfer) {
    runtimeSharedTools.semanticTransfer = createSemanticTransferTool();
  }
  runtime.sharedTools = runtimeSharedTools;
  if (!isObjectLike(runtime.runConfig)) runtime.runConfig = runConfig;
  if (!isObjectLike(runtime.systemRuntime)) runtime.systemRuntime = { persistenceScope: null };
  if (!runtime.sessionManager) {
    const sequences = new Map();
    runtime.sessionManager = {
      async commitAuthorityEvent({
        sessionId: authoritySessionId,
        family,
        identity,
        causality,
        ordering,
        producer,
        payload,
      }) {
        const stream = `${ordering.domain}:${ordering.scopeId}`;
        const sequence = (sequences.get(stream) || 0) + 1;
        sequences.set(stream, sequence);
        const envelope = createEventEnvelope({
          family,
          schemaVersion: getEventFamily(family).schemaVersion,
          identity: {
            ...identity,
            eventId: `test-event:${stream}:${sequence}`,
            sessionId: text(authoritySessionId),
          },
          causality,
          ordering: { ...ordering, sequence, aggregateVersion: sequence },
          producer,
          occurredAt: new Date(sequence * 1000).toISOString(),
          payload,
        });
        const validation = validateProtocolEvent(envelope);
        assert.equal(validation.valid, true, validation.errors?.join(","));
        return { committed: true, envelope, aggregateVersion: sequence };
      },
    };
  }
  if (!Array.isArray(bindings.tools)) {
    bindings.tools = Array.isArray(agentContext?.payload?.tools?.registry)
      ? agentContext.payload.tools.registry
      : [];
  }
  if (!isObjectLike(bindings.extensions)) {
    bindings.extensions = {};
  }

  if (!existingAgentContext) target.agentContext = agentContext;
  if (!isFunction(target.claimAgentDispatch)) {
    target.claimAgentDispatch = () => {};
  }
  if (!isFunction(target?.eventListener?.onEvent)) {
    target.eventListener = { async onEvent() {} };
  }
  if (!isFunction(runtime.materializeUnownedCurrentTurnMessageEvents)) {
    runtime.materializeUnownedCurrentTurnMessageEvents = () => {
      return { activityTimeline: [], toolTimeline: [] };
    };
  }
  return target;
}

export function createTestHookInvocation() {
  return { signal: new AbortController().signal };
}

export function getBeforeDispatch(hookManager) {
  const beforeDispatch = hookManager.listeners.get(HOOK_POINT.BOT.BEFORE_AGENT_DISPATCH);
  assert.ok(beforeDispatch?.handler);
  return {
    ...beforeDispatch,
    handler(context, invocation) {
      return beforeDispatch.handler(installTurnMessageEventRuntimeFixture(context), invocation);
    },
  };
}

export async function runWorkflowHook({ options = {}, context = {} } = {}) {
  const hookManager = createMockBotHookManager();
  registerWorkflowAgentHooks({
    hookManager,
    config: { enabled: true, mode: "on", ...options },
  });
  const ctx = createBaseContext(context);
  const dispatchOutcome = await getBeforeDispatch(hookManager).handler(
    ctx,
    createTestHookInvocation(),
  );
  return { hookManager, ctx, dispatchOutcome, agentResult: dispatchOutcome?.result };
}

export function callsByNodeName(calls = []) {
  return new Map(calls.map((call) => [text(call?.metadata?.nodeName), call]));
}

export function workflowTurn(agentResult) {
  return agentResult.turnMessages.find(
    (item) => item?.pluginMessage === true && item?.pluginMeta?.kind === "workflow",
  );
}

export const workflowRuntimeParamDefaults = Object.freeze(
  Object.fromEntries(
    manifest.contributes.runtimeParams.map(({ id, defaultValue }) => [id, defaultValue]),
  ),
);

function registerWorkflowAgentHooks(options) {
  return register({ runtimeParams: workflowRuntimeParamDefaults, ...options });
}

export { registerWorkflowAgentHooks, WORKFLOW_PLUGIN_DEFAULTS, resolveWorkflowDialogProcessId };
