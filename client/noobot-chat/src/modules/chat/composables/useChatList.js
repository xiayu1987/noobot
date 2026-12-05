/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { useLocale } from "../../../shared/i18n/useLocale.js";
import { computed, toRaw } from "vue";
import { createSessionDisplayController } from "../../session/model/list/sessionDisplayController.js";
import { createSessionDisplayApplicator } from "../../session/model/list/sessionDisplayApply.js";
import { createSessionArtifactReader } from "../../session/model/list/sessionArtifactReader.js";
import { createSessionResourceAccess } from "../../session/model/list/sessionResourceSnapshot.js";
import {
  getSessionArtifactPageApi,
  releaseSessionArtifactPageApi,
} from "../../../infrastructure/api/chat/chatApi.js";
import { selectReconcileTurnScopeIds } from "../runtime/run-state-machine/turnRuntimeSelectors.js";
import { createSessionDetailRequests } from "../../session/model/list/sessionDetailRequests.js";
import { createSessionMutationApplicator } from "../../session/model/list/sessionMutationApply.js";
import { createSessionListActions } from "../../session/model/list/sessionListActions.js";
import {
  createLocalSessionItem,
  hasCurrentSessionDetail,
  revokeMessagePreviewUrls,
} from "../../session/model/list/sessionRecords.js";

function createArtifactReader({ sessionId, ownerId, authFetch, notify }) {
  const fetcher = (url, options) => authFetch(url, options, ownerId);
  return createSessionArtifactReader({
    sessionId,
    readPage: (request, previous) =>
      getSessionArtifactPageApi({ userId: ownerId, request, previous }, { fetcher }),
    release: async (request) => {
      try {
        return await releaseSessionArtifactPageApi({ userId: ownerId, request }, { fetcher });
      } catch (error) {
        notify({ type: "error", message: error.message });
        throw error;
      }
    },
  });
}

function releaseSessionPreviews(sessions) {
  for (const session of sessions) revokeMessagePreviewUrls(session.messages);
}

export function useChatList({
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
  makeViewMessage,
  refreshSessionConnectorsAsync,
  clearUploads,
  notify,
  onSessionDetailApplied,
}) {
  const { translate } = useLocale();

  function createLocalSession() {
    const id = generateSessionId();
    const newSessionItem = createLocalSessionItem({
      id,
      title: translate("chat.newSession"),
      createConnectorPanelState,
    });
    sessions.value.unshift(newSessionItem);
    activeSessionId.value = id;
    refreshSessionConnectorsAsync(id);
  }

  const applicator = createSessionDisplayApplicator({
    chatStore,
    makeViewMessage,
  });

  const {
    fetchSessionDetail,
    fetchRoutedSessionDetail,
    fetchThinkingDetail,
    releaseThinkingDetail,
    displayWindow,
    disposeSessionDisplay,
    isStarting,
    getStartFailure,
  } = createSessionDetailRequests({
    userId,
    authFetch,
    sessions,
    activeSessionId,
    applySessionDetail: applicator.applySessionDetail,
    onSessionDetailApplied,
    onSessionDetailEffectFailure: (error) => notify({ type: "error", message: error.message }),
    resolveReconcileTurnScopeIds: (sessionId) =>
      selectReconcileTurnScopeIds(turnRuntimeRegistry.value, sessionId),
    onRetirementFailure: (error) => notify({ type: "error", message: error.message }),
  });

  function ownsReadableSnapshot(session) {
    const window = displayWindow.getCurrent();
    return (
      window !== null &&
      window.start === toRaw(session.displaySnapshot) &&
      window.snapshotFailure === null &&
      hasCurrentSessionDetail(session)
    );
  }

  const displayController = createSessionDisplayController({
    displayWindow,
    sessions,
    activeSessionId,
    makeViewMessage,
    ...createSessionResourceAccess({ userId, activeSessionId, authFetch }),
  });
  const sessionDisplay = {
    ...displayController,
    getStartFailure,
    createArtifactReader(sessionId) {
      return createArtifactReader({ sessionId, ownerId: userId.value, authFetch, notify });
    },
    restart: async () => (await fetchSessionDetail(activeSessionId.value)) !== null,
  };

  const { fetchSessions, selectSession, deleteSession, renameSession } = createSessionListActions({
    sessions,
    activeSessionId,
    loadingSessions,
    turnRuntimeRegistry,
    userId,
    authFetch,
    ensureConnected,
    getSessionsApi,
    deleteSessionApi,
    renameSessionApi,
    createConnectorPanelState,
    fetchSessionDetail,
    fetchRoutedSessionDetail,
    ownsReadableSnapshot,
    createLocalSession,
    refreshSessionConnectorsAsync,
    translate,
    notify,
  });

  function releaseAllPreviewUrls() {
    clearUploads();
    releaseSessionPreviews(sessions.value);
  }

  function initSessionsAfterMount(options = {}) {
    if (connected.value) return fetchSessions("", options);
    createLocalSession();
    return Promise.resolve(true);
  }

  const applySessionMutation = createSessionMutationApplicator({
    sessions,
    fetchSessionDetail,
  });

  return {
    sessionDisplay,
    disposeSessionDisplay,
    loadingSessionDetail: computed(() => isStarting(activeSessionId.value)),
    createLocalSession,
    newSession: createLocalSession,
    deleteSession,
    renameSession,
    fetchSessions,
    selectSession,
    fetchSessionDetail,
    fetchThinkingDetail,
    releaseThinkingDetail,
    releaseAllPreviewUrls,
    applySessionMutation,
    initSessionsAfterMount,
  };
}
