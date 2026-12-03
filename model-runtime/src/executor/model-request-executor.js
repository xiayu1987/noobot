/* Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { monotonicTiming } from "@noobot/shared/monotonic-clock-node";
import { createMeasuredFetch } from "./request-measurement.js";
import { summarizeDiagnosticMessages } from "@noobot/shared/message-diagnostics";
import {
  createModelRequest,
  createModelResponse,
  classifyModelFailure,
  MODEL_ATTEMPT_KIND,
  MODEL_ATTEMPT_STATUS,
  MODEL_INVOCATION_EVENT,
  MODEL_CONTEXT_TRACE,
  MODEL_OPERATION_KIND,
  MODEL_ERROR_CODE,
  MODEL_ERROR_KIND,
  MODEL_RESPONSE_SOURCE,
  ModelProtocolError,
  ResponsesOutputFormatError,
  normalizeRetryPolicy,
  mayReplayModelRequest,
  MODEL_REQUEST_REVISION,
  MODEL_RECOVERY_ACTION,
  resolveModelFailureRecovery,
  resolveUntriedStreamingMode,
  resolveModelRetryDelay,
  isModelRetryEvent,
  NOOP_OBSERVATION_PORT,
  requireModelResponseSource,
  projectModelAttemptError,
  projectModelInvocationFailure,
  requireCredentialPort,
  requireObservationPort,
  requireOperationStreamingModes,
  resolveModelGenerationStreamingModes,
  SYSTEM_CLOCK_PORT,
} from "@noobot/model-protocol";
import { normalizeMessages } from "../normalization/message-normalizer.js";
import {
  normalizeModelOutput,
  normalizeModelResponse,
} from "../normalization/response-normalizer.js";
import { classifyReasoningOnly } from "../policies/reasoning-retry-policy.js";
import { classifyEmptyResponse } from "../policies/empty-response-retry-policy.js";
import { isToolCallStreamingMismatch } from "../policies/tool-call-retry-policy.js";
import { runModelAttempt } from "./attempt-runner.js";
import { executeTransportRetry } from "./retry-coordinator.js";
import { createProviderAdapterRegistry } from "../adapters/registry.js";
import { executeNativeGeneration } from "../adapters/native-generation.js";
import {
  resolvePreferredStreaming,
  streamingProviderCacheKey,
} from "../policies/streaming-mode-policy.js";
import { text, isFunction } from "@noobot/shared/value";

const CHAT_STREAMING_MODES = Object.freeze([true, false]);

function projectObservableModel(model = {}) {
  return Object.freeze({
    alias: text(model.alias),
    model: text(model.model),
    operatorId: text(model.operatorId),
    modelFamily: text(model.modelFamily),
    adapterId: text(model.adapterId),
  });
}

function buildInvocationHeaders({
  model = {},
  invocation = {},
  operationKind = "",
  headers = {},
} = {}) {
  return {
    "X-Model-Name": text(model.model),
    "X-Model-Operation": operationKind,
    "X-Plugin-Flow": invocation.flow,
    "X-Plugin-Purpose": invocation.purpose,
    "X-Plugin-Domain": invocation.domain,
    ...(invocation.sessionId ? { "X-Plugin-Session-Id": invocation.sessionId } : {}),
    ...(invocation.parentSessionId ? { parentSessionid: invocation.parentSessionId } : {}),
    ...(headers || {}),
  };
}

export function createModelRequestExecutor({
  registry = createProviderAdapterRegistry(),
  credentialPort,
  observationPort = NOOP_OBSERVATION_PORT,
  clock = SYSTEM_CLOCK_PORT,
  clientDecorator = null,
  providerRuntime = {},
} = {}) {
  requireCredentialPort(credentialPort);
  requireObservationPort(observationPort);
  const { fetchImpl = globalThis.fetch, ...adapterRuntime } = providerRuntime;
  const modelObservationStates = new Map();
  const streamingModes = new Map();
  const previousBodies = new Map();
  const resolveModelObservationState = (modelSpec = {}) => {
    const key = JSON.stringify([
      modelSpec.operatorId,
      modelSpec.adapterId,
      modelSpec.alias,
      modelSpec.model,
    ]);
    let state = modelObservationStates.get(key);
    if (!state) {
      state = { modelInstanceId: randomUUID(), sequence: 0 };
      modelObservationStates.set(key, state);
    }
    return state;
  };
  return Object.freeze({
    async invoke(input = {}) {
      const messages = normalizeMessages(input.messages);
      let reasoningOnlyAttempts = 0;
      let emptyResponseAttempts = 0;
      let toolCallRecoveryAttempts = 0;
      let totalAttempts = 0;
      const attempts = [];
      const requestBase = createModelRequest({ ...input, messages });
      const retry = normalizeRetryPolicy(input.policies?.retry, requestBase.operation.kind);
      const invocation = requestBase.invocation;
      const adapter = registry.resolve(requestBase.model);
      const streamingCacheKey = streamingProviderCacheKey({
        model: requestBase.model,
        operation: requestBase.operation,
        tools: requestBase.tools,
      });
      const streamingRequired = requestBase.options.streamingRequired === true;
      const cacheStreaming =
        requestBase.operation.kind === MODEL_OPERATION_KIND.CHAT && !streamingRequired;
      let streaming = resolvePreferredStreaming({
        requested: input.options?.streaming === true,
        cached: cacheStreaming ? streamingModes.get(streamingCacheKey) : undefined,
      });
      const modelObservationState = resolveModelObservationState(requestBase.model);
      const observableModel = projectObservableModel(requestBase.model);
      const classifications = new Map();
      const classify = (error) => {
        if (!classifications.has(error)) {
          classifications.set(
            error,
            classifyModelFailure(error, (value) =>
              adapter.classifyError(value, {
                operatorId: requestBase.model.operatorId,
                clock,
              }),
            ),
          );
        }
        return classifications.get(error);
      };
      const observe = (type, payload = {}) =>
        observationPort.emit(type, {
          invocation,
          ...payload,
          timing: monotonicTiming(),
          model: observableModel,
          ...(isModelRetryEvent(type)
            ? { retryCount: totalAttempts, maxRetries: retry.maxTotalAttempts - 1 }
            : {}),
        });
      const measuredFetch = createMeasuredFetch({
        fetchImpl,
        previousBodies,
        invocation,
        model: requestBase.model,
        operationKind: requestBase.operation.kind,
        attempt: () => totalAttempts,
        observe,
        onOutput: ({ providerToolObserved = false }) => {
          attemptState.outputObserved = true;
          attemptState.providerToolObserved ||= providerToolObserved;
        },
      });
      const isCancelled = (error) =>
        requestBase.options.signal?.aborted || classify(error).kind === MODEL_ERROR_KIND.ABORTED;
      const pushAttempt = ({ status, kind, attemptStreaming = streaming, output, error }) =>
        attempts.push({
          attempt: totalAttempts,
          status,
          kind,
          streaming: attemptStreaming,
          output,
          ...(error ? { error } : {}),
        });
      const recordFailedAttempt = (kind, error, attemptStreaming, output) => {
        if (isCancelled(error)) return;
        const classification = classify(error);
        pushAttempt({
          status: MODEL_ATTEMPT_STATUS.FAILED,
          kind,
          attemptStreaming,
          output,
          error: projectModelAttemptError({
            message: String(error?.message ?? error),
            code: text(error?.code) || null,
            ...classification,
          }),
        });
      };
      const recordingAttempt = async (kind, attemptStreaming, run) => {
        try {
          return await run();
        } catch (error) {
          recordFailedAttempt(kind, error, attemptStreaming);
          throw error;
        }
      };
      const failAttempt = (kind, error, output) => {
        recordFailedAttempt(kind, error, streaming, output);
        return error;
      };
      let terminalObservationEmitted = false;
      const observeTerminalError = async (error) => {
        if (terminalObservationEmitted) return;
        terminalObservationEmitted = true;
        if (isCancelled(error)) {
          await observe(MODEL_INVOCATION_EVENT.CANCELLED, { attemptCount: totalAttempts });
          return;
        }
        const classification = classify(error);
        await observe(MODEL_INVOCATION_EVENT.FAILED, {
          ...projectModelInvocationFailure({
            attemptCount: totalAttempts,
            message: String(error?.message ?? error),
            code: text(error?.code) || null,
            kind: classification.kind,
            classificationError: classification.classificationError,
            failedAttempts: attempts
              .filter(({ status }) => status === MODEL_ATTEMPT_STATUS.FAILED)
              .map(({ attempt, kind, error: attemptError }) => ({
                attempt,
                kind,
                error: attemptError,
              })),
          }),
          recoveryContext: {
            outputObserved: attemptState.outputObserved,
            maxTotalAttempts: retry.maxTotalAttempts,
            transportMaxAttempts: retry.transport.maxAttempts,
            retryAfterMs: classification.retryAfterMs ?? null,
          },
        });
      };
      const respond = async (output, result) => {
        const response = createModelResponse({
          invocation,
          operationKind: requestBase.operation.kind,
          output,
          result,
          attemptCount: totalAttempts,
          attempts,
          model: requestBase.model,
          provider: {
            operatorId: requestBase.model.operatorId,
            adapterId: adapter.id,
          },
        });
        terminalObservationEmitted = true;
        await observe(MODEL_INVOCATION_EVENT.COMPLETED, {
          attemptCount: totalAttempts,
          operationKind: requestBase.operation.kind,
        });
        if (cacheStreaming) streamingModes.set(streamingCacheKey, streaming);
        return response;
      };
      const retryToolCallRecovery = async (kind, output) => {
        if (!canReplay() || toolCallRecoveryAttempts >= retry.toolCallMismatch.maxAttempts)
          return false;
        pushAttempt({ status: MODEL_ATTEMPT_STATUS.RETRY, kind, output });
        toolCallRecoveryAttempts += 1;
        await observe(MODEL_INVOCATION_EVENT.SEMANTIC_RETRY, {
          kind,
          attempt: totalAttempts,
          nextStreaming: streaming,
        });
        return true;
      };
      const retrySemantic = async (kind, output, delayMs) => {
        pushAttempt({ status: MODEL_ATTEMPT_STATUS.RETRY, kind, output });
        await observe(MODEL_INVOCATION_EVENT.SEMANTIC_RETRY, {
          kind,
          attempt: totalAttempts,
          ...(delayMs === undefined ? {} : { delayMs }),
        });
        if (delayMs > 0) await clock.sleep(delayMs, { signal: requestBase.options.signal });
        requestBase.options.signal?.throwIfAborted();
        return true;
      };
      const nativeGeneration = requestBase.operation.kind === MODEL_OPERATION_KIND.MEDIA_GENERATION;
      const operationTransport = nativeGeneration
        ? executeNativeGeneration
        : adapter.executeOperation;
      const invokeOperationTransport = (credential) =>
        executeTransportRetry({
          recoveryContext: { operationKind: requestBase.operation.kind },
          policy: retry.transport,
          canRetry: canReplayAfterFailure,
          clock,
          classify,
          observe,
          signal: requestBase.options.signal,
          run: async () => {
            totalAttempts += 1;
            attemptState = { outputObserved: false };
            await observe(MODEL_INVOCATION_EVENT.ATTEMPT_STARTED, {
              attempt: totalAttempts,
              operationKind: requestBase.operation.kind,
              streaming,
            });
            return recordingAttempt(MODEL_ATTEMPT_KIND.TRANSPORT, streaming, () =>
              operationTransport({
                modelSpec: requestBase.model,
                credential,
                operation: requestBase.operation,
                streaming,
                headers: buildInvocationHeaders({
                  model: requestBase.model,
                  invocation,
                  operationKind: requestBase.operation.kind,
                  headers: requestBase.options.headers,
                }),
                signal: requestBase.options.signal,
                locale: requestBase.options.locale,
                clock,
                ...adapterRuntime,
                fetch: measuredFetch,
              }),
            );
          },
        });
      const tryOperationTransport = async (credential, modes) => {
        try {
          return { result: await invokeOperationTransport(credential) };
        } catch (error) {
          if (!(await switchStreamingMode(error, modes))) throw error;
          return { switched: true };
        }
      };
      const attemptOperationTransport = async (credential, modes) => {
        while (true) {
          const attempt = await tryOperationTransport(credential, modes);
          if (!attempt.switched) return attempt.result;
        }
      };
      const executeOperation = async (credential) => {
        if (!isFunction(operationTransport)) {
          throw new TypeError(
            `provider adapter ${adapter.id} does not support operation: ${requestBase.operation.kind}`,
          );
        }
        const modes = requireOperationStreamingModes(
          nativeGeneration
            ? resolveModelGenerationStreamingModes(requestBase.model, requestBase.operation)
            : adapter.resolveOperationStreamingModes({
                modelSpec: requestBase.model,
                operation: requestBase.operation,
              }),
        );
        if (!modes.includes(streaming)) [streaming] = modes;
        const result = await attemptOperationTransport(credential, modes);
        const output = await recordingAttempt(MODEL_ATTEMPT_KIND.RESPONSE, streaming, () =>
          normalizeModelOutput(
            { content: result.value?.rawText || "" },
            MODEL_RESPONSE_SOURCE.MESSAGE,
          ),
        );
        pushAttempt({
          status: MODEL_ATTEMPT_STATUS.COMPLETED,
          kind: MODEL_ATTEMPT_KIND.RESPONSE,
          output,
        });
        return respond(output, result.value);
      };
      let attemptState = { outputObserved: false };
      const triedStreamingModes = new Set();
      const canReplay = (outputResettable = false) =>
        mayReplayModelRequest({
          outputObserved: attemptState.outputObserved,
          outputResettable,
          attempts: totalAttempts,
          maxAttempts: retry.maxTotalAttempts,
          signal: requestBase.options.signal,
        });
      const { callbacks } = requestBase.options;
      const canResetStream =
        !callbacks ||
        (Array.isArray(callbacks) &&
          callbacks.every(
            (callback) =>
              callback?.awaitHandlers === true && isFunction(callback.handleStreamRetry),
          ));
      const canReplayAfterFailure = (error) => {
        if (canReplay()) return true;
        const resettableChatStream =
          streaming &&
          requestBase.operation.kind === MODEL_OPERATION_KIND.CHAT &&
          adapter.resolveResponseSource({ modelSpec: requestBase.model }) ===
            MODEL_RESPONSE_SOURCE.RESPONSES &&
          canResetStream &&
          resolveModelFailureRecovery(classify(error)).action === MODEL_RECOVERY_ACTION.RETRY_SAME;
        return (
          !attemptState.providerToolObserved &&
          (resettableChatStream ||
            (error instanceof ResponsesOutputFormatError &&
              (requestBase.operation.kind === MODEL_OPERATION_KIND.MULTIMODAL_PARSE ||
                (requestBase.operation.kind === MODEL_OPERATION_KIND.CHAT && canResetStream)))) &&
          canReplay(true)
        );
      };
      const resetStreamForRetry = async () => {
        if (!attemptState.outputObserved || !Array.isArray(callbacks)) return;
        for (const callback of callbacks) await callback.handleStreamRetry();
      };
      const emitContextTrace = (request) => {
        modelObservationState.sequence += 1;
        return observationPort.emit(MODEL_CONTEXT_TRACE.EVENT, {
          stage: MODEL_CONTEXT_TRACE.INVOKE_STAGE,
          authority: MODEL_CONTEXT_TRACE.INVOKE_AUTHORITY,
          protocolVersion: MODEL_CONTEXT_TRACE.PROTOCOL_VERSION,
          modelInstanceId: modelObservationState.modelInstanceId,
          invocationId: invocation.invocationId,
          invocationSequence: modelObservationState.sequence,
          attempt: totalAttempts,
          model: {
            alias: text(request.model.alias),
            name: text(request.model.model),
            streaming,
            boundToolCount: request.tools.length,
          },
          invocation,
          ...request.metadata,
          messages: summarizeDiagnosticMessages(request.messages),
        });
      };
      const createChatClient = (request, credential) => {
        const baseClient = adapter.createClient({
          modelSpec: request.model,
          credential,
          streaming,
          headers: buildInvocationHeaders({
            model: request.model,
            invocation,
            operationKind: request.operation.kind,
            headers: request.options.headers,
          }),
          flow: invocation.flow,
          fetch: measuredFetch,
        });
        return typeof clientDecorator === "function"
          ? clientDecorator(baseClient, { request })
          : baseClient;
      };
      const invokeChatAttempt = (request, client, responseSource) =>
        executeTransportRetry({
          policy: retry.transport,
          canRetry: canReplayAfterFailure,
          beforeRetry: resetStreamForRetry,
          clock,
          classify,
          observe,
          signal: request.options.signal,
          run: async () => {
            totalAttempts += 1;
            attemptState = { outputObserved: false };
            await emitContextTrace(request);
            await observe(MODEL_INVOCATION_EVENT.ATTEMPT_STARTED, {
              attempt: totalAttempts,
              streaming,
            });
            const value = await recordingAttempt(MODEL_ATTEMPT_KIND.TRANSPORT, streaming, () =>
              runModelAttempt({
                adapter,
                client,
                streaming,
                modelSpec: request.model,
                messages: request.messages,
                tools: request.tools,
                toolOptions: request.options.toolBinding || {},
                invokeOptions: {
                  ...request.options.invoke,
                  signal: request.options.signal,
                  callbacks: request.options.callbacks,
                },
              }),
            );
            const normalized = await recordingAttempt(MODEL_ATTEMPT_KIND.RESPONSE, streaming, () =>
              normalizeModelResponse(value, responseSource),
            );
            return { value, normalized };
          },
        });
      const switchStreamingMode = async (error, modes) => {
        if (streamingRequired || !canReplay()) return false;
        const classification = classify(error);
        const recovery = resolveModelFailureRecovery(classification, {
          operationKind: requestBase.operation.kind,
        });
        if (recovery.revision !== MODEL_REQUEST_REVISION.SET_STREAMING_MODE) return false;
        triedStreamingModes.add(streaming);
        const nextStreaming = resolveUntriedStreamingMode({
          modes,
          triedModes: triedStreamingModes,
        });
        if (nextStreaming === null) return false;
        const delayMs = resolveModelRetryDelay({
          attempt: totalAttempts,
          baseDelayMs: retry.transport.baseDelayMs,
          retryAfterMs: classification.retryAfterMs,
        });
        if (delayMs === null) return false;
        streaming = nextStreaming;
        await observe(MODEL_INVOCATION_EVENT.STREAMING_MODE_RETRY, {
          attempt: totalAttempts,
          nextStreaming: streaming,
          reason: "request_failed_before_output",
          error: attempts.at(-1)?.error,
          recovery,
        });
        await clock.sleep(delayMs, { signal: requestBase.options.signal });
        requestBase.options.signal?.throwIfAborted();
        return true;
      };
      const attemptChat = async (request, client, responseSource) => {
        try {
          return { result: await invokeChatAttempt(request, client, responseSource) };
        } catch (error) {
          if (!(await switchStreamingMode(error, CHAT_STREAMING_MODES))) throw error;
          return { switched: true };
        }
      };
      const shouldRetryChatResponse = async (responseSource, value, normalized) => {
        const { output, invalidToolCalls } = normalized;
        if (
          streaming &&
          isToolCallStreamingMismatch(responseSource, { ...output, invalidToolCalls }) &&
          (await retryToolCallRecovery(MODEL_ATTEMPT_KIND.TOOL_CALL_STREAMING_MISMATCH, output))
        ) {
          return true;
        }
        if (invalidToolCalls.length) {
          if (
            streaming &&
            (await retryToolCallRecovery(MODEL_ATTEMPT_KIND.TOOL_CALL_INVALID, output))
          ) {
            return true;
          }
          throw failAttempt(
            MODEL_ATTEMPT_KIND.TOOL_CALL_INVALID,
            new ModelProtocolError("model returned an invalid tool call", {
              code: MODEL_ERROR_CODE.TOOL_CALL_INVALID,
              kind: MODEL_ERROR_KIND.TOOL_CALL_INVALID,
              details: { attemptCount: totalAttempts, invalidToolCalls },
            }),
            output,
          );
        }
        if (classifyReasoningOnly(value) && output.toolCalls.length === 0) {
          if (canReplay() && reasoningOnlyAttempts < retry.reasoningOnly.maxAttempts) {
            reasoningOnlyAttempts += 1;
            return retrySemantic(MODEL_ATTEMPT_KIND.REASONING_ONLY, output);
          }
          throw failAttempt(
            MODEL_ATTEMPT_KIND.REASONING_ONLY,
            new ModelProtocolError("model returned reasoning without a final answer", {
              code: MODEL_ERROR_CODE.REASONING_RETRY_EXHAUSTED,
              kind: MODEL_ERROR_KIND.REASONING_ONLY,
              details: { attemptCount: totalAttempts, reasoning: output.reasoning },
            }),
            output,
          );
        }
        if (!classifyEmptyResponse(output)) return false;
        if (canReplay() && emptyResponseAttempts < retry.emptyResponse.maxAttempts) {
          emptyResponseAttempts += 1;
          return retrySemantic(
            MODEL_ATTEMPT_KIND.EMPTY_RESPONSE,
            output,
            resolveModelRetryDelay({
              attempt: emptyResponseAttempts,
              baseDelayMs: retry.emptyResponse.baseDelayMs,
            }),
          );
        }
        throw failAttempt(
          MODEL_ATTEMPT_KIND.EMPTY_RESPONSE,
          new ModelProtocolError("model returned no final text or tool call", {
            code: MODEL_ERROR_CODE.EMPTY_RESPONSE_RETRY_EXHAUSTED,
            kind: MODEL_ERROR_KIND.EMPTY_RESPONSE,
            details: { attemptCount: totalAttempts, finishReason: output.finishReason },
          }),
          output,
        );
      };
      const executeChat = async (responseSource, credential) => {
        while (true) {
          const request = createModelRequest({
            ...requestBase,
            messages,
            options: { ...input.options, streaming },
          });
          const attempt = await attemptChat(
            request,
            createChatClient(request, credential),
            responseSource,
          );
          if (attempt.switched) continue;
          const { value, normalized } = attempt.result.value;
          if (await shouldRetryChatResponse(responseSource, value, normalized)) continue;
          pushAttempt({
            status: MODEL_ATTEMPT_STATUS.COMPLETED,
            kind: MODEL_ATTEMPT_KIND.RESPONSE,
            output: normalized.output,
          });
          return respond(normalized.output, {});
        }
      };
      const resolveCredential = async () => {
        const credential = await credentialPort.resolve({
          modelSpec: requestBase.model,
          invocation,
        });
        if (credential) return credential;
        throw new ModelProtocolError(
          `model credential missing: ${requestBase.model.alias || requestBase.model.model}`,
          {
            code: MODEL_ERROR_CODE.CREDENTIAL_MISSING,
            kind: MODEL_ERROR_KIND.AUTHENTICATION,
            details: { alias: requestBase.model.alias, model: requestBase.model.model },
          },
        );
      };
      await observe(MODEL_INVOCATION_EVENT.STARTED);
      try {
        const responseSource = requireModelResponseSource(
          adapter.resolveResponseSource({ modelSpec: requestBase.model }),
        );
        const credential = await resolveCredential();
        if (requestBase.operation.kind !== MODEL_OPERATION_KIND.CHAT) {
          return await executeOperation(credential);
        }
        return await executeChat(responseSource, credential);
      } catch (error) {
        await observeTerminalError(error);
        throw error;
      }
    },
  });
}
