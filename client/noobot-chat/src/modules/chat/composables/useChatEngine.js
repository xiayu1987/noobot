/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { getCurrentScope, onScopeDispose } from "vue";
import { createLocalSessionRunEvent } from "@noobot/session-protocol/runtime-event";
import { createSystemSessionLogObservation } from "@noobot/runtime-events/session-log-protocol";
import { useLocale } from "../../../shared/i18n/useLocale.js";
import { createAssistantMessageHelpers } from "../runtime/engine/assistantMessage.js";
import { createChatEngineConversationState } from "../runtime/engine/conversationState.js";
import { stopActiveTurn, stopExecution as requestStopExecution } from "../runtime/engine/stop.js";
import { createMonotonicMessageActions } from "../runtime/engine/monotonicMessageActions.js";
import { createChatEngineSender } from "../runtime/engine/sendFlow.js";
import { createPendingMessageOperationStore } from "../runtime/engine/messageOperationStore.js";
import {
  logStateMachineDebug,
  summarizeStateMachineEvent,
  summarizeStateMachineTurn,
} from "../../debug/loggers/stateMachineLogger.js";
import {
  projectTurnRuntimeView,
  selectSessionRuntimeBucket,
  selectTurnRuntimeByScope,
} from "../runtime/run-state-machine/turnRuntimeRegistry.js";
import { SESSION_RUN_EVENT } from "../runtime/run-state-machine/constants.js";
import { createTerminalResolutionCoordinator } from "../runtime/terminalResolutionCoordinator.js";
import { logTerminalResolutionDebug } from "../../debug/loggers/terminalResolutionDebugLogger.js";
import { applyLatestSessionAggregateVersion } from "../runtime/engine/sessionAggregateVersionManager.js";
import { confirmSessionIdentity } from "../model/sessionIdentity.js";
import { text, requireFunctionDependencies } from "@noobot/shared/value";

export function useChatEngine({
  userId,
  allowUserInteraction,
  safeConfirm,
  safeConfirmLevel,
  sanitizeOutput,
  streamOutput,
  botScenario,
  selectedModel,
  memoryModel,
  pluginModelConfig,
  pluginQuickSettings,
  frontendThresholdsEnabled,
  summaryPolicy,
  selectedPlugins,
  isImageMime,
  requestTurnNavigation,
  activeSession,
  activeSessionId,
  turnRuntimeRegistry,
  applyTurnRuntimeEvent,
  applyTurnLifecycleEnvelope: commitTurnLifecycleEnvelope,
  commitTurnTerminalResolution,
  onTerminalResolutionCommitted,
  input,
  uploadFiles,
  clearUploads,
  serializeAttachments,
  appendMessage,
  findSession,
  findUserMessageForCommit,
  findMessagesByPresentationId,
  materializeTurnPresentation,
  upsertCanonicalAssistantMessage,
  makeViewMessage,
  makeViewAttachments,
  applySessionMutation,
  deleteSessionMessagesFromApi,
  replaceSessionTurnApi,
  authFetch,
  pendingInteractionRequest,
  pendingInteractionRequests,
  interactionSubmitting,
  clearPendingInteraction,
  clearPendingInteractionIfObsolete,
  setPendingInteractionRequest,
  onConversationState,
  chatWebSocketClient,
  sessionLogWebSocketClient,
  applyWorkflowRuntimeEvent,
  reduceSubSessionMessageEvent,
  removeWorkflowOwnersForReplacedTurns,
  ensureConnected,
  notify,
  monotonicActionStopTimeoutMs,
  monotonicActionStopPollIntervalMs,
}) {
  requireFunctionDependencies("useChatEngine", {
    requestTurnNavigation,
    notify,
    clearPendingInteraction,
    onConversationState,
    applyTurnRuntimeEvent,
    onTerminalResolutionCommitted,
    logSession: sessionLogWebSocketClient.log,
  });
  const { translate, locale } = useLocale();
  const turnTerminalNavigatedKeys = new Set();

  const navigateToTurnOnTerminalOnce = (sessionId, turnScopeId) => {
    const key = `${sessionId}::${turnScopeId}`;
    if (turnTerminalNavigatedKeys.has(key)) return;
    turnTerminalNavigatedKeys.add(key);
    requestTurnNavigation({ sessionId, turnScopeId });
  };

  const onTurnTerminalCommit = (result) => {
    if (result.applied === false || !result.turn?.terminal) return;
    const { sessionId, turnScopeId } = result.turn;
    clearMissingInteractionPayloadTimer(result.turn);
    if (text(activeSession.value?.sessionId) !== sessionId) return;
    navigateToTurnOnTerminalOnce(sessionId, turnScopeId);
  };
  const applyAuthoritativeTerminalResolution = (response) => {
    const { sessionId, turnScopeId, turn } = response;
    const result = commitTurnTerminalResolution(response);
    if (result.applied !== true) {
      const current = selectTurnRuntimeByScope(turnRuntimeRegistry.value, sessionId, turnScopeId);
      logTerminalResolutionDebug("frontend.terminalResolution.reducerRejected", () => ({
        sessionId,
        turnScopeId,
        reason: result.reason,
        currentRevision: current?.revision ?? null,
        currentSequence: current?.lifecycleSeq ?? null,
        terminalResolved: current?.terminalResolved === true,
        responseRevision: turn.revision,
        responseSequence: turn.sequence,
      }));
      return result;
    }
    const targetSession = activeSession.value;
    if (text(targetSession?.sessionId) === sessionId) {
      applyLatestSessionAggregateVersion(targetSession, response);
    }
    onTurnTerminalCommit(result);
    onTerminalResolutionCommitted(response);
    const projected = projectTurnRuntimeView(
      sessionId,
      selectTurnRuntimeByScope(turnRuntimeRegistry.value, sessionId, turnScopeId),
    );
    logTerminalResolutionDebug("frontend.terminalResolution.applied", () => ({
      sessionId,
      turnScopeId,
      responseState: turn.state,
      responseExecutionState: turn.executionState,
      responseRevision: turn.revision,
      responseSequence: turn.sequence,
      startedAt: turn.startedAt,
      finishedAt: turn.finishedAt,
      projectedState: projected.displayState,
      projectedSending: projected?.sending === true,
      projectedTerminal: projected?.terminal || null,
      activeTurnScopeId:
        selectSessionRuntimeBucket(turnRuntimeRegistry.value, sessionId)?.activeTurnScopeId || "",
    }));
    return result;
  };
  const terminalResolutionCoordinator = createTerminalResolutionCoordinator({
    userId,
    fetcher: authFetch,
    applyTurnTerminalResolution: applyAuthoritativeTerminalResolution,
    onDiscovery: (details = {}) =>
      logTerminalResolutionDebug("frontend.terminalResolution.discovery", details),
    onUnresolved: (details = {}) =>
      logTerminalResolutionDebug("frontend.terminalResolution.unresolved", () => ({
        ...details,
        responseResolved: details?.response?.resolved === true,
        responseRetryable: details?.response?.retryable === true,
        responseReason: details?.response?.reason || "",
        responseRevision: Number(details?.response?.turn?.revision || 0),
        responseSequence: Number(details?.response?.turn?.sequence || 0),
      })),
    onTrace: (event, details = {}) => logStateMachineDebug(event, details),
  });
  const applyAuthoritativeTurnLifecycle = async (envelope) => {
    const lifecycleResult = commitTurnLifecycleEnvelope(envelope);
    if (lifecycleResult.applied === true) {
      const sessionItem = findSession(envelope.sessionId);
      if (sessionItem) confirmSessionIdentity({ sessionItem, sessionId: envelope.sessionId });
    }
    onTurnTerminalCommit(lifecycleResult);
    await terminalResolutionCoordinator.observe({
      ...envelope,
      type: SESSION_RUN_EVENT.BACKEND_TURN_LIFECYCLE,
    });
    return lifecycleResult;
  };
  const logSessionStateEvent = (event, name, data) => {
    const sessionId = text(event?.sessionId);
    if (!sessionId) return false;
    return sessionLogWebSocketClient.log(
      createSystemSessionLogObservation({
        category: "state",
        event: name,
        sessionId,
        dialogProcessId: text(event?.dialogProcessId),
        turnScopeId: text(event?.turnScopeId),
        data,
      }),
    );
  };
  const applyRunStateEvent = (input) => {
    const event = input.type.startsWith("local_")
      ? createLocalSessionRunEvent(input, Date.now())
      : input;
    const eventSummary = summarizeStateMachineEvent(event);
    const beforeTurn = eventSummary.turnScopeId
      ? selectTurnRuntimeByScope(
          turnRuntimeRegistry.value,
          eventSummary.sessionId,
          eventSummary.turnScopeId,
        )
      : null;
    const before = projectTurnRuntimeView(eventSummary.sessionId, beforeTurn);
    logStateMachineDebug("stateMachine.dispatch", () => ({
      ...eventSummary,
      before: summarizeStateMachineTurn(beforeTurn, before),
      activeSessionId: activeSessionId.value,
    }));
    const turnResult = applyTurnRuntimeEvent(event);
    onTurnTerminalCommit(turnResult);
    const runtime = projectTurnRuntimeView(turnResult?.canonicalSessionId, turnResult?.turn);
    logStateMachineDebug("stateMachine.reducer.decision", () => ({
      ...eventSummary,
      applied: turnResult?.applied === true,
      reason: turnResult?.reason || "",
      requestedSessionId: turnResult?.requestedSessionId || "",
      canonicalSessionId: turnResult?.canonicalSessionId || "",
      identityMatched: !String(turnResult?.reason || "").includes("identity_conflict"),
      stateChanged: before.displayState !== runtime.displayState,
      before: summarizeStateMachineTurn(beforeTurn, before),
      after: summarizeStateMachineTurn(turnResult?.turn, runtime),
    }));
    logSessionStateEvent(event, "stateMachine.event", {
      eventType: event?.type || "",
      source: event?.source || "",
      toState: runtime.displayState,
    });
    logStateMachineDebug("stateMachine.transition", () => ({
      eventType: event?.type || "",
      toState: runtime.displayState,
      sending: runtime.sending,
      canStop: runtime.canStop,
      messageCount: Array.isArray(activeSession.value?.messages)
        ? activeSession.value.messages.length
        : 0,
    }));
    logSessionStateEvent(event, "stateMachine.transition", {
      eventType: event?.type || "",
      toState: runtime.displayState,
      sending: runtime.sending,
      canStop: runtime.canStop,
      messageCount: Array.isArray(activeSession.value?.messages)
        ? activeSession.value.messages.length
        : 0,
    });
    return turnResult;
  };
  const { applyAssistantFailureState } = createAssistantMessageHelpers({
    translate,
  });

  const { applyConversationState, clearMissingInteractionPayloadTimer, disposeConversationState } =
    createChatEngineConversationState({
      activeSession,
      interactionSubmitting,
      pendingInteractionRequests,
      clearPendingInteraction,
      clearPendingInteractionIfObsolete,
      onConversationState,
      notify,
      translate,
    });

  function stopSending() {
    return stopActiveTurn({
      activeSession,
      turnRuntimeRegistry,
      chatWebSocketClient,
      applyRunStateEvent,
    });
  }

  function stopExecution(executionId) {
    return requestStopExecution({
      executionId,
      turnRuntimeRegistry,
      chatWebSocketClient,
      applyRunStateEvent,
    });
  }

  const messageOperationStore = createPendingMessageOperationStore();
  const senderSessionDeps = {
    activeSession,
    activeSessionId,
    userId,
    turnRuntimeRegistry,
    ensureConnected,
  };
  const senderConversationDeps = {
    applyConversationState,
    applyAssistantFailureState,
    appendMessage,
    findSession,
    findUserMessageForCommit,
    findMessagesByPresentationId,
    materializeTurnPresentation,
    upsertCanonicalAssistantMessage,
    makeViewMessage,
    makeViewAttachments,
  };
  const senderInteractionDeps = {
    pendingInteractionRequest,
    interactionSubmitting,
    clearPendingInteraction,
    clearMissingInteractionPayloadTimer,
    setPendingInteractionRequest,
  };
  const senderComposerDeps = {
    allowUserInteraction,
    safeConfirm,
    safeConfirmLevel,
    sanitizeOutput,
    streamOutput,
    input,
    uploadFiles,
    clearUploads,
    serializeAttachments,
    isImageMime,
  };
  const senderModelDeps = {
    botScenario,
    selectedModel,
    memoryModel,
    pluginModelConfig,
    pluginQuickSettings,
    frontendThresholdsEnabled,
    summaryPolicy,
    selectedPlugins,
    locale,
  };
  const senderTransportDeps = {
    chatWebSocketClient,
    sessionLogWebSocketClient,
    applyWorkflowRuntimeEvent,
    reduceSubSessionMessageEvent,
    applyRunStateEvent,
    applyTurnLifecycleEnvelope: applyAuthoritativeTurnLifecycle,
  };
  const senderUiDeps = {
    requestTurnNavigation,
    notify,
    translate,
  };
  const send = createChatEngineSender({
    ...senderSessionDeps,
    ...senderConversationDeps,
    ...senderInteractionDeps,
    ...senderComposerDeps,
    ...senderModelDeps,
    ...senderTransportDeps,
    ...senderUiDeps,
  });

  const monotonicMessageActions = createMonotonicMessageActions({
    activeSession,
    activeSessionId,
    authFetch,
    chatWebSocketClient,
    clearPendingInteraction,
    deleteSessionMessagesFromApi,
    replaceSessionTurnApi,
    input,
    notify,
    send,
    stopSending,
    translate,
    userId,
    applySessionMutation,
    applyRunStateEvent,
    turnRuntimeRegistry,
    messageOperationStore,
    monotonicActionStopTimeoutMs,
    monotonicActionStopPollIntervalMs,
    removeWorkflowOwnersForReplacedTurns,
    invalidateTerminalResolution: (sessionId, turnScopeId) =>
      terminalResolutionCoordinator.invalidate(sessionId, turnScopeId),
  });
  const {
    prepareMonotonicMessageAction,
    resolveMonotonicUserTarget,
    deleteMonotonicMessage,
    resendMonotonicMessage,
  } = monotonicMessageActions;

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposeConversationState();
      terminalResolutionCoordinator.dispose();
      messageOperationStore.clearSession(activeSessionId.value);
    });
  }

  return {
    send,
    stopSending,
    stopExecution,
    prepareMonotonicMessageAction,
    resolveMonotonicUserTarget,
    deleteMonotonicMessage,
    resendMonotonicMessage,
    dispatchAuthoritativeRunStateEvent: applyRunStateEvent,
    applyTurnLifecycleEnvelope: applyAuthoritativeTurnLifecycle,
    resolveTurnTerminalState: terminalResolutionCoordinator.resolve,
  };
}
