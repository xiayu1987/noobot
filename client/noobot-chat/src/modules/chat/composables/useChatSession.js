/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { ref, watch } from "vue";
import { storeToRefs } from "pinia";
import { TURN_STATE } from "@noobot/session-protocol";
import { toIsoTime } from "../model/timeFields.js";
import { AGENT_CHANNEL_STATE, AGENT_CHANNEL_STATE_SCOPE } from "@noobot/agent-transport-protocol";
import {
  buildChatWebSocketUrl,
  buildLogWebSocketUrl,
  deleteSessionApi,
  deleteSessionMessagesFromApi,
  getSessionConnectorsApi,
  getSessionsApi,
  putSessionConnectorSelectionApi,
  replaceSessionTurnApi,
  renameSessionApi,
} from "../../../infrastructure/api/chat/chatApi.js";
import { encryptPayloadBySessionId } from "../../../shared/utils/sessionCrypto.js";
import { listUserConnectors } from "../../../infrastructure/api/connectors/connectorApi.js";
import { createConnectorPanelState, generateSessionId } from "../../session/model/sessionModel.js";
import { createChatWebSocketClient } from "../../../infrastructure/websocket/chatWebSocketClient.js";
import { createSessionLogWebSocketClient } from "../../../infrastructure/websocket/sessionLogWebSocketClient.js";
import { useChatInput } from "./useChatInput.js";
import { useAgentInteraction } from "./useAgentInteraction.js";
import { useConnectorPanel } from "../../composer/composables/useConnectorPanel.js";
import { useChatList } from "./useChatList.js";
import { useChatEngine } from "./useChatEngine.js";
import { useReconnectReplay } from "./useReconnectReplay.js";
import { useChatStore } from "../stores/useChatStore.js";
import { hydrateSessionDetailExtensions } from "../../../extensions/session-detail-hydrator.js";
import { useLocale } from "../../../shared/i18n/useLocale.js";

import { SESSION_RUN_EVENT } from "../runtime/sessionRunStateMachine.js";
import {
  logStateMachineDebug,
  setStateMachineDebugLogSink,
  summarizeStateMachineTurn,
} from "../../debug/loggers/stateMachineLogger.js";
import { setResendDebugLogSink } from "../../debug/loggers/resendDebugLogger.js";
import { setStopDebugLogSink } from "../../debug/loggers/stopDebugLogger.js";
import { setReconnectTimingDebugLogSink } from "../../debug/loggers/reconnectTimingDebugLogger.js";
import { setWorkflowDiagnosticsLogSink } from "../../debug/loggers/workflowDiagnosticsLogger.js";
import {
  logThinkingReplayDebug,
  setThinkingReplayDebugLogSink,
} from "../../debug/loggers/thinkingReplayDebugLogger.js";
import { setToolLogWindowDebugLogSink } from "../../debug/loggers/toolLogWindowDebugLogger.js";
import { setTerminalResolutionDebugLogSink } from "../../debug/loggers/terminalResolutionDebugLogger.js";
import { setTransportDiagnosticsLogSink } from "../../debug/loggers/transportDiagnosticsLogger.js";
import { setStreamDeltaDebugLogSink } from "../../debug/loggers/streamDeltaDebugLogger.js";
import { setPluginRuntimeDiagnosticsLogSink } from "../../debug/loggers/pluginRuntimeDiagnosticsLogger.js";
import { setTurnRuntimeDiagnosticsLogSink } from "../../debug/loggers/turnRuntimeDiagnosticsLogger.js";
import { setMessageMutationDiagnosticsLogSink } from "../../debug/loggers/messageMutationDiagnosticsLogger.js";
import { setEventProcessingTimingLogSink } from "../../debug/loggers/eventProcessingTimingLogger.js";
import {
  selectCurrentTurnRuntime,
  isTurnRuntimeDeleted,
} from "../runtime/run-state-machine/turnRuntimeRegistry.js";
import {
  closeMobileSidebarOnSelect,
  createSessionMessageView,
} from "../runtime/session/messageView.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { createComposerRuntimeState } from "../runtime/session/composerRuntimeState.js";
import { createComposerActions } from "../runtime/session/composerActions.js";
import { createReconnectCoordinator } from "../runtime/session/reconnectCoordinator.js";
import { installSessionLifecycleHydration } from "../runtime/session/sessionLifecycleHydration.js";
import { createRuntimeEventProjector } from "../runtime/session/runtimeEventProjector.js";
import { requireFunctionDependencies, text } from "@noobot/shared/value";
import { createSystemSessionLogObservation } from "@noobot/runtime-events/session-log-protocol";

export function useChatSession({
  userId,
  apiKey,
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
  connected,
  ensureConnected,
  authFetch,
  refreshAuthentication = null,
  isImageMime,
  requestTurnNavigation,
  requestSessionNavigation,
  resolveNavigationTurnScopeId,
  notify = () => {},
  clearUploadSelection,
}) {
  requireFunctionDependencies("useChatSession", {
    isImageMime,
    clearUploadSelection,
    requestTurnNavigation,
    requestSessionNavigation,
  });
  const { translate } = useLocale();
  const chatStore = useChatStore();
  const {
    turnRuntimeRegistry,
    workflowNodeStateRegistry,
    subSessionMessageRegistry,
    subSessionMessageRegistryVersion,
    sessions,
    activeSessionId,
    activeSession,
    loadingSessions,
  } = storeToRefs(chatStore);
  const conversationStateSnapshot = ref({});
  const conversationStateTimeline = ref([]);
  const pendingStoppedSummaryReconciliations = new Map();
  const pendingTerminalResolutionDiscoveries = new Map();
  let resolveDiscoveredTerminalTurn = null;
  function resolveActiveSessionIdentity() {
    return activeSessionId.value;
  }

  function resolveActiveTurn() {
    return selectCurrentTurnRuntime(turnRuntimeRegistry.value, resolveActiveSessionIdentity());
  }

  function scheduleTerminalResolution(sessionId, turnScopeId, metadata = {}) {
    const normalizedSessionId = text(sessionId);
    const normalizedTurnScopeId = text(turnScopeId);
    if (!normalizedSessionId || !normalizedTurnScopeId) return;
    const key = `${normalizedSessionId}::${normalizedTurnScopeId}`;
    const resolutionMetadata = { ...metadata };
    logThinkingReplayDebug("frontend.lifecycle.terminalDiscoveryScheduled", () => ({
      sessionId: normalizedSessionId,
      turnScopeId: normalizedTurnScopeId,
      source: resolutionMetadata.source,
      revision: resolutionMetadata.revision,
      sequence: resolutionMetadata.sequence,
      state: resolutionMetadata.state,
      executionState: resolutionMetadata.executionState,
      startedAt: resolutionMetadata.startedAt,
      finishedAt: resolutionMetadata.finishedAt,
      resolverReady: Boolean(resolveDiscoveredTerminalTurn),
    }));
    if (resolveDiscoveredTerminalTurn) {
      void resolveDiscoveredTerminalTurn(
        normalizedSessionId,
        normalizedTurnScopeId,
        resolutionMetadata,
      );
      return;
    }
    pendingTerminalResolutionDiscoveries.set(key, {
      sessionId: normalizedSessionId,
      turnScopeId: normalizedTurnScopeId,
      metadata: resolutionMetadata,
    });
  }

  installSessionLifecycleHydration({
    sessions,
    activeSessionId,
    chatStore,
    scheduleTerminalResolution,
  });

  const { composerActionState, activeSessionSending, activeSessionCanStop } =
    createComposerRuntimeState({
      resolveActiveSessionIdentity,
      resolveActiveTurn,
    });

  const submitTurnRuntimeEvent = createRuntimeEventProjector({
    turnRuntimeRegistry,
    chatStore,
    resolveActiveSessionIdentity,
  });

  function trackConversationState(channelState = {}) {
    const { scope, state, sessionId, sourceEvent, seq, createdAtMs, updatedAtMs } = channelState;
    const turnScopeId = text(channelState.turnScopeId);
    const dialogProcessId = text(channelState.dialogProcessId);
    const stateKey = `${sessionId}::${scope === AGENT_CHANNEL_STATE_SCOPE.TURN ? turnScopeId : scope}`;
    const createdAt = toIsoTime(createdAtMs);
    const updatedAt = toIsoTime(updatedAtMs);
    const normalizedEntry = {
      source: text(channelState.source),
      scope,
      sourceEvent,
      state,
      sessionId,
      turnScopeId,
      dialogProcessId,
      seq,
      applied: channelState.applied,
      createdAtMs,
      updatedAtMs,
      createdAt,
      updatedAt,
    };
    conversationStateSnapshot.value = {
      ...conversationStateSnapshot.value,
      [stateKey]: normalizedEntry,
    };
    conversationStateTimeline.value = [
      ...conversationStateTimeline.value,
      { ...normalizedEntry, ts: updatedAt },
    ].slice(-80);
    sessionLogWebSocketClient.log(
      createSystemSessionLogObservation({
        category: "state",
        event: "conversation.state",
        sessionId,
        dialogProcessId,
        turnScopeId,
        data: normalizedEntry,
      }),
    );
    if (scope === AGENT_CHANNEL_STATE_SCOPE.TURN)
      submitTurnRuntimeEvent({
        type: SESSION_RUN_EVENT.BACKEND_CONVERSATION_STATE,
        state,
        sessionId,
        dialogProcessId,
        turnScopeId,
        source: normalizedEntry.source,
        sourceEvent,
        seq,
        createdAtMs,
        updatedAtMs,
        createdAt,
        updatedAt,
      });

    if (state === AGENT_CHANNEL_STATE.USER_STOPPED && turnScopeId) {
      const currentSessionId = resolveActiveSessionIdentity();
      const currentTurn = resolveActiveTurn();
      const reconciliationKey = `${sessionId}::${turnScopeId}`;
      if (
        sessionId === currentSessionId &&
        currentTurn?.turnScopeId === turnScopeId &&
        !currentTurn.terminal &&
        !pendingStoppedSummaryReconciliations.has(reconciliationKey)
      ) {
        pendingStoppedSummaryReconciliations.set(
          reconciliationKey,
          Promise.resolve({
            applied: false,
            reason: "terminal_resolution_delegated",
          }),
        );
      }
    }
  }

  function hydrateStoppedRunStateFromSessionDetail({ sessionItem, snapshot }) {
    const sessionId = text(sessionItem?.sessionId);
    const isCurrentSession = Boolean(sessionId && sessionId === resolveActiveSessionIdentity());
    if (!isCurrentSession) return;
    hydrateSessionDetailExtensions(
      {
        sessionItem,
        snapshot,
      },
      {
        applyWorkflowRuntimeEvent: chatStore.applyWorkflowRuntimeEvent,
        turnRuntimeRegistry: turnRuntimeRegistry.value,
        isTurnRuntimeDeleted,
      },
    );
  }

  const { input, uploadFiles, appendUploads, clearUploads, removeUpload, serializeAttachments } =
    useChatInput({
      isImageMime,
      clearUploadSelection,
    });

  const sessionLogWebSocketClient = createSessionLogWebSocketClient({
    resolveWebSocketUrl: () => buildLogWebSocketUrl({ apiKey: apiKey.value || "" }),
    resolveApiKey: () => text(apiKey.value),
    resolveTransportOwner: () => text(userId.value),
    source: "frontend",
    refreshAuthentication,
  });
  const chatWebSocketClient = createChatWebSocketClient({
    resolveWebSocketUrl: () => buildChatWebSocketUrl({ apiKey: apiKey.value || "" }),
    resolveApiKey: () => text(apiKey.value),
    resolveTransportOwner: () => text(userId.value),
    translateText: translate,
    refreshAuthentication,
    sessionLogSink: sessionLogWebSocketClient,
  });

  watch(apiKey, (nextApiKey, previousApiKey) => {
    if (nextApiKey && nextApiKey !== previousApiKey) sessionLogWebSocketClient.resume();
  });
  setStateMachineDebugLogSink(sessionLogWebSocketClient);
  setResendDebugLogSink(sessionLogWebSocketClient);
  setStopDebugLogSink(sessionLogWebSocketClient);
  setReconnectTimingDebugLogSink(sessionLogWebSocketClient);
  setWorkflowDiagnosticsLogSink(sessionLogWebSocketClient);
  setThinkingReplayDebugLogSink(sessionLogWebSocketClient);
  setToolLogWindowDebugLogSink(sessionLogWebSocketClient);
  setTerminalResolutionDebugLogSink(sessionLogWebSocketClient);
  setTransportDiagnosticsLogSink(sessionLogWebSocketClient);
  setStreamDeltaDebugLogSink(sessionLogWebSocketClient);
  setPluginRuntimeDiagnosticsLogSink(sessionLogWebSocketClient);
  setTurnRuntimeDiagnosticsLogSink(sessionLogWebSocketClient);
  setMessageMutationDiagnosticsLogSink(sessionLogWebSocketClient);
  setEventProcessingTimingLogSink(sessionLogWebSocketClient);

  let lastComposerRenderSignature = "";
  watch(
    () => {
      const state = composerActionState.value || {};
      return [
        resolveActiveSessionIdentity(),
        text(resolveActiveTurn()?.turnScopeId),
        state.displayState || "",
        activeSessionSending.value === true,
        state.canStop === true,
        state.primaryAction || "",
      ].join("|");
    },
    (signature) => {
      if (!signature || signature === lastComposerRenderSignature) return;
      lastComposerRenderSignature = signature;
      const state = composerActionState.value || {};
      const selectedSessionId = resolveActiveSessionIdentity();
      const selectedTurn = resolveActiveTurn();
      const selectedTurnScopeId = text(selectedTurn?.turnScopeId);
      logStateMachineDebug("stateMachine.composer.consumed", () => ({
        sessionId: selectedSessionId,
        turnScopeId: selectedTurnScopeId,
        runtime: summarizeStateMachineTurn(selectedTurn, state),
        displayState: state.displayState || "",
        sending: activeSessionSending.value === true,
        canStop: state.canStop === true,
        stopButtonVisible: state.canStop === true,
        stopRequesting: state.stopRequesting === true,
        primaryAction: state.primaryAction || "",
      }));
      sessionLogWebSocketClient.log(
        createSystemSessionLogObservation({
          category: "debug",
          level: "debug",
          debugType: "workflow-diagnostics",
          event: "frontend.render.composerRuntimeConsumed",
          sessionId: selectedSessionId,
          turnScopeId: selectedTurnScopeId,
          data: {
            event: "frontend.render.composerRuntimeConsumed",
            selectedSessionId: resolveActiveSessionIdentity(),
            selectedTurnScopeId,
            displayState: state.displayState || "",
            sending: activeSessionSending.value === true,
            canStop: state.canStop === true,
            stopButtonVisible: state.canStop === true,
            stopRequesting: state.stopRequesting === true,
            primaryAction: state.primaryAction || "",
          },
        }),
      );
    },
    { immediate: true },
  );

  function logSessionSystemEvent(event, payload = {}) {
    sessionLogWebSocketClient.log(
      createSystemSessionLogObservation({
        category: "system",
        event,
        sessionId: payload?.sessionId || activeSessionId.value,
        dialogProcessId: payload?.dialogProcessId || "",
        turnScopeId: payload?.turnScopeId || "",
        data: {
          event,
          at: new Date().toISOString(),
          ...payload,
        },
      }),
    );
  }

  const {
    pendingInteractionRequest,
    pendingInteractionRequests,
    interactionSubmitting,
    clearPendingInteraction,
    setPendingInteractionRequest,
    submitInteractionResponse,
  } = useAgentInteraction({
    encryptPayloadBySessionId,
    requestJson: chatWebSocketClient.requestJson,
  });

  const connectorPanel = useConnectorPanel({
    connected,
    ensureConnected,
    listUserConnectorsApi: listUserConnectors,
    getSessionConnectorsApi,
    putSessionConnectorSelectionApi,
    userId,
    authFetch,
    sessions,
    activeSession,
  });

  const {
    appendMessage,
    findMessageByViewKey,
    findMessagesByPresentationId,
    findSession,
    findUserMessageForCommit,
    materializeTurnPresentation,
    upsertCanonicalAssistantMessage,
    makeViewMessage,
    makeViewAttachments,
    shouldRenderMessageInChat,
  } = createSessionMessageView({ sessions, activeSession, activeSessionId, userId });

  const chatList = useChatList({
    subscribeSessionEvents: chatWebSocketClient.subscribeSessionEvents,
    resolveNavigationTurnScopeId,
    userId,
    connected,
    ensureConnected,
    authFetch,
    sessions,
    activeSessionId,
    loadingSessions,
    turnRuntimeRegistry,
    chatStore,
    createConnectorPanelState,
    generateSessionId,
    getSessionsApi,
    deleteSessionApi,
    renameSessionApi,
    deleteSessionMessagesFromApi,
    makeViewMessage,
    refreshSessionConnectorsAsync: connectorPanel.refreshSessionConnectorsAsync,
    clearUploads,
    notify,
    onSessionDetailApplied: hydrateStoppedRunStateFromSessionDetail,
  });

  function reconcileCompletedReply({ sessionId, turnScopeId, turn }) {
    const session = activeSession.value;
    if (session?.sessionId !== sessionId || turn.state !== TURN_STATE.COMPLETED) return;
    const lifecycle = session.displaySnapshot?.turnLifecycleSnapshot;
    if (
      lifecycle?.recentTerminalTurns.some(
        (record) =>
          record.turnScopeId === turnScopeId &&
          record.completionCommitId === turn.completionCommitId,
      ) ||
      session.messages.some(
        (message) =>
          message.turnScopeId === turnScopeId &&
          message.messageEventState?.finalContentSequence > 0,
      )
    )
      return;
    void chatList.fetchSessionDetail(sessionId, turn.completionCommitId).catch((error) => {
      if (activeSession.value === session) notify({ type: "error", message: error.message });
    });
  }

  const chatEngine = useChatEngine({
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
    input,
    uploadFiles,
    clearUploads,
    serializeAttachments,
    appendMessage,
    findMessagesByPresentationId,
    findSession,
    findUserMessageForCommit,
    materializeTurnPresentation,
    upsertCanonicalAssistantMessage,
    makeViewMessage,
    makeViewAttachments,
    applySessionMutation: chatList.applySessionMutation,
    deleteSessionMessagesFromApi,
    replaceSessionTurnApi,
    authFetch,
    pendingInteractionRequest,
    pendingInteractionRequests,
    interactionSubmitting,
    clearPendingInteraction,
    setPendingInteractionRequest,
    onConversationState: trackConversationState,
    chatWebSocketClient,
    sessionLogWebSocketClient,
    applyTurnRuntimeEvent: submitTurnRuntimeEvent,
    applyTurnLifecycleEnvelope: chatStore.applyTurnLifecycleEnvelope,
    commitTurnTerminalResolution: chatStore.applyTurnTerminalResolution,
    onTerminalResolutionCommitted: reconcileCompletedReply,
    applyWorkflowRuntimeEvent: chatStore.applyWorkflowRuntimeEvent,
    reduceSubSessionMessageEvent: chatStore.reduceSubSessionMessageEvent,
    removeWorkflowOwnersForReplacedTurns: chatStore.removeWorkflowOwnersForReplacedTurns,
    ensureConnected,
    notify,
    monotonicActionStopTimeoutMs: TIME_THRESHOLDS.client.monotonicActionStopTimeoutMs,
    monotonicActionStopPollIntervalMs: TIME_THRESHOLDS.client.monotonicActionStopPollIntervalMs,
  });
  resolveDiscoveredTerminalTurn = chatEngine.resolveTurnTerminalState;
  for (const discovery of pendingTerminalResolutionDiscoveries.values()) {
    void resolveDiscoveredTerminalTurn(
      discovery.sessionId,
      discovery.turnScopeId,
      discovery.metadata,
    );
  }
  pendingTerminalResolutionDiscoveries.clear();

  const reconnectReplay = useReconnectReplay({
    replacePendingInteractions: chatStore.replacePendingInteractions,
    applyConversationState: chatEngine.applyConversationState,
    sessions,
    activeSession,
    turnRuntimeRegistry,
    chatList,
    findMessageByViewKey,
    findMessagesByPresentationId,
    materializeTurnPresentation,
    makeViewAttachments,
    clearPendingInteraction,
    setPendingInteractionRequest,
    sessionLogWebSocketClient,
    applyTurnLifecycleEnvelope: chatEngine.applyTurnLifecycleEnvelope,
    applyExecutionSnapshot: (payload) => chatStore.applyExecutionSnapshot(payload),
    applyExecutionChildren: (payload) => chatStore.applyExecutionChildren(payload),
    applyExecutionTree: (payload) => chatStore.applyExecutionTree(payload),
    applyWorkflowRuntimeEvent: chatStore.applyWorkflowRuntimeEvent,
    reduceSubSessionMessageEvent: chatStore.reduceSubSessionMessageEvent,
    applyTurnLifecycleSnapshot: (snapshot) => chatStore.applyTurnLifecycleSnapshot(snapshot),
  });

  const { sendWithComposerActionState, stopSendingWithComposerActionState } = createComposerActions(
    {
      composerActionState,
      input,
      activeSession,
      turnRuntimeRegistry,
      resolveActiveSessionIdentity,
      resolveActiveTurn,
      waitForSessionConnectorState: connectorPanel.waitForSessionConnectorState,
      send: chatEngine.send,
      requestJson: chatWebSocketClient.requestJson,
      stopSending: chatEngine.stopSending,
      notify,
      translate,
    },
  );

  const { handleReconnect } = createReconnectCoordinator({
    activeSession,
    requestSessionNavigation,
    turnRuntimeRegistry,
    chatWebSocketClient,
    reconnectReplay,
    resolveActiveTurn,
    logSessionSystemEvent,
    notify,
    translate,
  });

  return {
    input,
    uploadFiles,
    sending: activeSessionSending,
    canStop: activeSessionCanStop,
    composerActionState,
    sessions,
    activeSessionId,
    activeSession,
    loadingSessions,
    loadingSessionDetail: chatList.loadingSessionDetail,
    newSession: chatList.newSession,
    deleteSession: chatList.deleteSession,
    renameSession: chatList.renameSession,
    fetchSessions: chatList.fetchSessions,
    fetchThinkingDetail: chatList.fetchThinkingDetail,
    releaseThinkingDetail: chatList.releaseThinkingDetail,
    selectSession: chatList.selectSession,
    send: sendWithComposerActionState,
    stopSending: stopSendingWithComposerActionState,
    stopExecution: chatEngine.stopExecution,
    prepareMonotonicMessageAction: chatEngine.prepareMonotonicMessageAction,
    deleteMonotonicMessage: chatEngine.deleteMonotonicMessage,
    resendMonotonicMessage: chatEngine.resendMonotonicMessage,
    refreshSessionConnectors: connectorPanel.refreshSessionConnectors,
    refreshSessionConnectorsAsync: connectorPanel.refreshSessionConnectorsAsync,
    updateSessionSelectedConnectors: connectorPanel.updateSessionSelectedConnectors,
    pendingInteractionRequest,
    interactionSubmitting,
    submitInteractionResponse,
    appendUploads,
    clearUploads,
    removeUpload,
    shouldRenderMessageInChat,
    closeMobileSidebarOnSelect,
    releaseAllPreviewUrls: chatList.releaseAllPreviewUrls,
    sessionDisplay: chatList.sessionDisplay,
    disposeSessionDisplay: chatList.disposeSessionDisplay,
    initSessionsAfterMount: chatList.initSessionsAfterMount,
    chatWebSocketClient,
    sessionLogWebSocketClient,
    handleReconnect,
    conversationStateSnapshot,
    conversationStateTimeline,
    turnRuntimeRegistry,
    workflowNodeStateRegistry,
    subSessionMessageRegistry,
    subSessionMessageRegistryVersion,
  };
}
