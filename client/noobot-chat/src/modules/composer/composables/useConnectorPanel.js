/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { onWatcherCleanup, watch } from "vue";
import {
  createConnectorService,
  subscribeConnectorStatus,
} from "../../../infrastructure/api/connectors/connectorService.js";

export function useConnectorPanel({
  connected,
  ensureConnected,
  listUserConnectorsApi,
  getSessionConnectorsApi,
  putSessionConnectorSelectionApi,
  userId,
  authFetch,
  sessions,
  activeSession,
}) {
  const connectorService = createConnectorService({
    ensureConnected,
    listUserConnectorsApi,
    getSessionConnectorsApi,
    putSessionConnectorSelectionApi,
    userId,
    authFetch,
  });

  async function refreshSessionConnectors(sessionId = "") {
    return connectorService.refreshSessionConnectors({
      sessionId,
      sessions: sessions.value,
    });
  }

  function refreshSessionConnectorsAsync(sessionId = "") {
    return connectorService.refreshSessionConnectorsAsync({
      sessionId,
      sessions: sessions.value,
    });
  }

  async function updateSessionSelectedConnectors(selectedConnectorIds) {
    return connectorService.updateSessionSelectedConnectors({
      activeSession: activeSession.value,
      selectedConnectorIds,
    });
  }

  function waitForSessionConnectorState(sessionId = "") {
    return connectorService.waitForSessionConnectorState(sessionId);
  }

  watch(
    [
      () => connected.value,
      () => userId.value,
      () => activeSession.value,
      () => activeSession.value?.connectorPanelState,
    ],
    ([online, owner, session, panel]) => {
      if (!online || !owner || !session || !panel) return;
      const current = () =>
        panel === session.connectorPanelState && !waitForSessionConnectorState(session.sessionId);
      onWatcherCleanup(
        subscribeConnectorStatus({
          fetcher: authFetch,
          userId: owner,
          list: listUserConnectorsApi,
          receive(connectors) {
            if (!current()) return;
            delete panel.catalogError;
            panel.connectors = connectors;
          },
          failed(error) {
            if (!current()) return;
            panel.catalogError = error.message;
            panel.connectors = [];
          },
        }),
      );
    },
    { immediate: true },
  );

  return {
    refreshSessionConnectors,
    refreshSessionConnectorsAsync,
    updateSessionSelectedConnectors,
    waitForSessionConnectorState,
  };
}
