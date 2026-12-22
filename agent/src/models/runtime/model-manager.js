/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { emitEvent, hasEventListener } from "../../events/index.js";
import {
  appendAssistantDraftContent,
  emitMessageEvent,
  resetAssistantDraftContent,
} from "../../events/message-event-stream.js";
import { createLlmDeltaVisibilityFilter } from "../../events/llm-filter.js";
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import { resolveModelSpecByName } from "../index.js";
import { isPlainObject, text } from "@noobot/shared/value";

function requireResolvedModelSpec(spec, source) {
  if (!isPlainObject(spec) || !text(spec.model)) {
    throw new TypeError(`model spec not resolved: ${source}`);
  }
  return spec;
}

export function applyActiveModelSpec(modelState, spec, { source }) {
  const resolvedSpec = requireResolvedModelSpec(spec, source);
  modelState.activeModelSpec = resolvedSpec;
  return resolvedSpec;
}

export function resolveLlmForTurn(modelState) {
  const { runtime, defaultModelSpec } = modelState;
  const runtimeModel = text(runtime.runtimeModel);
  const targetSpec = runtimeModel
    ? requireResolvedModelSpec(
        resolveModelSpecByName({
          modelName: runtimeModel,
          globalConfig: runtime.globalConfig,
          userConfig: runtime.userConfig,
        }),
        `runtimeModel ${runtimeModel}`,
      )
    : requireResolvedModelSpec(defaultModelSpec, "defaultModelSpec");
  if (targetSpec.model === modelState.activeModelSpec.model) return;
  applyActiveModelSpec(modelState, targetSpec, { source: "turn" });
  emitEvent(runtime.eventListener, "model_switched", {
    alias: targetSpec.alias,
    model: targetSpec.model,
  });
}

function createVisibleStream(emitDelta, resetDelta) {
  let visibilityFilter = createLlmDeltaVisibilityFilter();
  let emitted = false;
  const emitVisibleDelta = (visibleText) => {
    if (!visibleText) return null;
    emitted = true;
    return emitDelta(visibleText);
  };
  function clearDraft() {
    if (!emitted) return null;
    emitted = false;
    return resetDelta();
  }
  const callbacks = [
    {
      awaitHandlers: true,
      handleLLMNewToken: (token) => emitVisibleDelta(visibilityFilter.push(token)),
      handleLLMEnd: () => emitVisibleDelta(visibilityFilter.flush()),
      handleStreamRetry() {
        visibilityFilter = createLlmDeltaVisibilityFilter();
        return clearDraft();
      },
    },
  ];
  return { callbacks, clearDraft };
}

export function createStreamingCallbacks(eventListener, runtime) {
  if (!hasEventListener(eventListener)) return undefined;
  return createVisibleStream(
    (visibleText) => {
      appendAssistantDraftContent(runtime, visibleText);
      return emitMessageEvent({ eventListener, runtime }, MESSAGE_EVENT_TYPE.LLM_DELTA, {
        text: visibleText,
      });
    },
    () => {
      resetAssistantDraftContent(runtime);
      return emitMessageEvent({ eventListener, runtime }, MESSAGE_EVENT_TYPE.LLM_DELTA, {
        text: "",
        reset: true,
      });
    },
  ).callbacks;
}

export function createModelActivity(
  eventListener,
  runtime,
  {
    activityKind,
    activityEventType,
    purpose,
    pluginFlow,
    chain,
    relayCorrelationId,
    activityId = randomUUID(),
    streaming,
  },
) {
  const activity = {
    activityId,
    activityKind,
    ...(purpose === undefined ? {} : { purpose }),
    ...(pluginFlow === undefined ? {} : { pluginFlow }),
    ...(chain === undefined ? {} : { chain }),
    ...(relayCorrelationId === undefined ? {} : { relayCorrelationId }),
  };
  if (!hasEventListener(eventListener)) {
    return { callbacks: undefined, complete: async () => null };
  }
  const emitDelta = (delta) =>
    emitMessageEvent({ eventListener, runtime }, MESSAGE_EVENT_TYPE.ACTIVITY_DELTA, {
      ...activity,
      activityEventType,
      ...delta,
    });
  const stream = streaming
    ? createVisibleStream(
        (visibleText) => emitDelta({ text: visibleText }),
        () => emitDelta({ text: "", reset: true }),
      )
    : null;
  return {
    callbacks: stream?.callbacks,
    async complete(finalText = "") {
      const normalizedText = text(finalText);
      if (!normalizedText) {
        await stream?.clearDraft();
        return null;
      }
      return emitMessageEvent({ eventListener, runtime }, activityEventType, {
        ...activity,
        text: normalizedText,
      });
    },
  };
}
