/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { createModelRequestExecutor, normalizeRuntimeModelSpec } from "@noobot/model-runtime";
import {
  MODEL_ERROR_CODE,
  MODEL_REQUEST_EVENT,
  MODEL_CONTEXT_SEQUENCE_POLICY,
  MODEL_ERROR_KIND,
  isModelRetryEvent,
  ModelProtocolError,
  requireInvocationScope,
  requireModelPort,
  requireModelSpec,
  validateModelResponse,
  collectToolMessageIds,
  createToolNameBinding,
  createToolResultIdentityResolver,
  projectToolMessageNames,
  isToolResultMessage,
  projectToolResultName,
  projectToolChoiceNames,
  restoreToolOutputNames,
  projectToolDefinitionNames,
  projectToolNamePrompt,
} from "@noobot/model-protocol";
import { emitEvent, hasEventListener } from "../events/index.js";
import { emitMessageEvent } from "../events/message-event-stream.js";
import { ACTIVITY_KIND, MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import { tEngine } from "./i18n-adapter.js";
import { resolveEffectiveModelSpec } from "./run-config/index.js";
import { applyActiveModelSpec } from "../models/runtime/model-manager.js";
import { projectToolsForModel } from "../models/tool/model-tool-definition.js";
import { text, isObjectLike, isPlainObject } from "@noobot/shared/value";
import { decodeToolDeliveryText } from "@noobot/event-protocol/tool-result";
import { projectToolResultObjectForModel } from "../tools/core/tool-json-result.js";

function resolveCredential(modelSpec = {}) {
  return text(modelSpec.api_key);
}

function createCredentialPort() {
  return Object.freeze({
    async resolve({ modelSpec }) {
      const apiKey = resolveCredential(modelSpec || {});
      if (!apiKey) {
        throw new ModelProtocolError(
          `model credential missing: ${modelSpec?.alias || modelSpec?.model || "unknown"}`,
          {
            code: MODEL_ERROR_CODE.CREDENTIAL_MISSING,
            kind: MODEL_ERROR_KIND.AUTHENTICATION,
            details: { alias: modelSpec?.alias || "", model: modelSpec?.model || "" },
          },
        );
      }
      return apiKey;
    },
  });
}

function createObservationPort({ modelState }) {
  return Object.freeze({
    emit(type, payload = {}) {
      return emitEvent(modelState.runtime.eventListener, type, payload);
    },
  });
}

function createConversationObservationPort({ modelState }) {
  const emitRetry = async (type, payload) => {
    await emitEvent(modelState.runtime.eventListener, type, payload);
    if (!hasEventListener(modelState.runtime.eventListener)) return;
    return emitMessageEvent(
      { eventListener: modelState.runtime.eventListener, runtime: modelState.runtime },
      MESSAGE_EVENT_TYPE.THINKING,
      {
        activityId: `model-retry:${payload.invocation.invocationId}`,
        activityKind: ACTIVITY_KIND.MODEL_RETRY,
        text: tEngine(modelState.runtime, "agent.modelRetry", payload),
      },
    );
  };
  return Object.freeze({
    emit(type, payload = {}) {
      if (isModelRetryEvent(type)) return emitRetry(type, payload);
      return emitEvent(modelState.runtime.eventListener, type, payload);
    },
  });
}

const CALLER_INVOCATION_FIELDS = new Set(["flow", "purpose", "domain", "contextSequencePolicy"]);

function buildInvocation(modelState, invocation) {
  if (!isPlainObject(invocation)) throw new TypeError("model invocation must be an object");
  for (const field of Object.keys(invocation)) {
    if (!CALLER_INVOCATION_FIELDS.has(field)) {
      throw new TypeError(`model invocation.${field} is owned by the model host`);
    }
  }
  return {
    requestId: randomUUID(),
    invocationId: randomUUID(),
    ...modelState.invocationIdentity,
    flow: invocation.flow,
    purpose: invocation.purpose,
    domain: invocation.domain,
    contextSequencePolicy: invocation.contextSequencePolicy,
  };
}

function buildRequestMetadata(modelState, invocation) {
  if (invocation.contextSequencePolicy !== MODEL_CONTEXT_SEQUENCE_POLICY.CHECKPOINT_APPEND_ONLY) {
    return undefined;
  }
  return {
    context: { summaryCheckpointRevision: modelState.runtime.summaryCheckpointRevision },
  };
}

function createModelPort({ resolveTurnModelSpec, modelState, observationPort, configService }) {
  const { runtime } = modelState;
  let cached;
  function executorFor(revision, userRevision) {
    if (cached && cached.revision === revision && cached.userRevision === userRevision)
      return cached.executor;
    const executor = createModelRequestExecutor({
      credentialPort: createCredentialPort(),
      observationPort: {
        emit(type, payload) {
          if (type !== MODEL_REQUEST_EVENT.STARTED || !revision)
            return observationPort.emit(type, payload);
          return observationPort.emit(type, {
            ...payload,
            configRevision: revision,
            ...(userRevision ? { userConfigRevision: userRevision } : {}),
          });
        },
      },
      providerRuntime: { fetchImpl: runtime.sharedTools.fetch },
    });
    cached = { revision, userRevision, executor };
    return executor;
  }
  const port = {
    async invoke({
      model,
      messages = [],
      tools = [],
      options = {},
      policies = {},
      invocation,
      operation,
    } = {}) {
      const selection = requireModelSpec(model || resolveTurnModelSpec());
      const connection = configService?.resolveModelConnection(selection, runtime.userConfig);
      const requestModelSpec = connection
        ? requireModelSpec(normalizeRuntimeModelSpec(connection.model))
        : selection;
      const executor = executorFor(connection?.revision, connection?.userRevision);
      const binding = createToolNameBinding({
        tools,
        historyToolIds: collectToolMessageIds(messages),
        bindings: modelState.runtime.configSnapshot.config.tools?.bindings,
      });
      const mapName = (name) => binding.toBindingName(name);
      const resolveResultIdentity = createToolResultIdentityResolver(messages);
      const projectedTools = projectToolsForModel(tools, {
        strict: options?.toolBinding?.strict === true,
      }).map((tool) => projectToolDefinitionNames(tool, binding));
      const projectedOptions = {
        streaming: modelState.runtime.runConfig.streaming,
        ...options,
      };
      for (const key of ["invoke", "toolBinding"]) {
        if (options[key]?.tool_choice !== undefined) {
          projectedOptions[key] = {
            ...options[key],
            tool_choice: projectToolChoiceNames(options[key].tool_choice, binding),
          };
        }
      }
      const response = await executor.invoke({
        model: requestModelSpec,
        operation,
        messages: messages.map((message) => {
          const projected = projectToolMessageNames(message, mapName);
          projected.content = isToolResultMessage(message)
            ? JSON.stringify(
                projectToolResultObjectForModel(
                  projectToolResultName(
                    decodeToolDeliveryText(message.content),
                    resolveResultIdentity(message),
                    mapName,
                  ),
                ),
              )
            : projectToolNamePrompt(projected.content, binding);
          return projected;
        }),
        tools: projectedTools,
        options: projectedOptions,
        policies,
        metadata: buildRequestMetadata(modelState, invocation),
        invocation: buildInvocation(modelState, invocation),
      });
      validateModelResponse(response);
      const restoredOutputs = new WeakMap();
      const restoreOutput = (output) => {
        if (!restoredOutputs.has(output))
          restoredOutputs.set(output, restoreToolOutputNames(output, binding));
        return restoredOutputs.get(output);
      };
      return validateModelResponse({
        ...response,
        toolNameBindings: binding.bindings,
        output: restoreOutput(response.output),
        execution: {
          ...response.execution,
          attempts: response.execution.attempts.map((attempt) => ({
            ...attempt,
            ...(attempt.output ? { output: restoreOutput(attempt.output) } : {}),
          })),
        },
      });
    },
  };
  return requireModelPort(Object.freeze(port));
}

function createAgentModelPort(modelState) {
  return createModelPort({
    modelState,
    configService: modelState.runtime.botManager?.configService,
    observationPort: createConversationObservationPort({ modelState }),
    resolveTurnModelSpec: () => modelState.activeModelSpec,
  });
}

export function createAgentAuxiliaryModelPort({ modelSpec, modelState }) {
  const auxiliaryModelSpec = requireModelSpec(modelSpec);
  const auxiliaryModelState = {
    ...modelState,
    invocationIdentity: requireInvocationScope(
      modelState.invocationIdentity,
      "agent auxiliary model host identity",
    ),
  };
  return createModelPort({
    modelState: auxiliaryModelState,
    configService: auxiliaryModelState.runtime.configService,
    observationPort: createObservationPort({ modelState: auxiliaryModelState }),
    resolveTurnModelSpec: () => auxiliaryModelSpec,
  });
}

export function requireRuntimeModelHost(runtime) {
  const host = runtime?.modelHost;
  if (!isObjectLike(host)) throw new TypeError("runtime.modelHost is required");
  requireModelPort(host.modelPort);
  return host;
}

export function initializeAgentModelHost({ runtime, invocationIdentity }) {
  if (!isPlainObject(runtime)) {
    throw new TypeError("agent model host requires runtime");
  }
  const identity = requireInvocationScope(invocationIdentity, "agent model host identity");
  if (runtime.modelHost) {
    throw new TypeError("agent model host already initialized");
  }

  const { configSnapshot, runConfig } = runtime;
  const modelState = {
    defaultModelSpec: null,
    runtime,
    invocationIdentity: identity,
  };
  const modelSpec = applyActiveModelSpec(
    modelState,
    resolveEffectiveModelSpec({
      effectiveConfig: configSnapshot.config,
      selectedModel: runConfig.selectedModel,
      scenario: runConfig.scenario,
    }),
    { source: "model_host" },
  );
  modelState.defaultModelSpec = modelSpec;
  const modelPort = createAgentModelPort(modelState);
  modelState.modelPort = modelPort;
  const host = Object.freeze({
    modelSpec,
    modelPort,
    modelState,
    invocationIdentity: identity,
  });
  runtime.modelHost = host;
  emitEvent(runtime.eventListener, "model_selected", {
    alias: modelSpec.alias,
    model: modelSpec.model,
  });
  return host;
}
