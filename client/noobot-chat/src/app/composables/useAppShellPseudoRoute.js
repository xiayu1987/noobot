/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { nextTick, watch } from "vue";
import { PSEUDO_PANEL, usePseudoRoute } from "../../shared/composables/usePseudoRoute.js";
import {
  buildClosePseudoPanelRoute,
  buildSessionPseudoRoute,
} from "../routing/appShellRoutePayload.js";
import { requireFunctionDependencies, text } from "@noobot/shared/value";
import { matchesSessionDetailNavigation } from "@noobot/session-protocol/session-detail";

export { PSEUDO_PANEL };

export function useAppShellPseudoRoute({
  activeSessionId,
  activeSession,
  routedTurnScopeId,
  applyRoutedTurn,
  requestSessionNavigation,
  workspaceVisible,
  connectorVisible,
  userSettingsVisible,
  configParamsVisible,
  quarantinedSessionsVisible,
  mobileSidebarOpen,
  isMobile,
  composerMorePanelVisible,
  thinkingDetailsVisible,
  mobileChatNavigatorVisible,
  chatNavigatorVisible,
  isSuperAdmin,
  closeAllDrawers,
  closeMobileSidebar,
  openMobileSidebar,
  openWorkspaceRaw,
  openConnectorsRaw,
  openUserSettingsRaw,
  openConfigParamsRaw,
  openQuarantinedSessionsRaw,
  closeComposerMorePanel,
  closeThinkingDetailsPanel,
  openThinkingDetailsPanel,
  closeMobileSidebarOnSelect,
  selectSession,
}) {
  requireFunctionDependencies("useAppShellPseudoRoute", {
    closeAllDrawers,
    closeMobileSidebar,
    openMobileSidebar,
    openWorkspaceRaw,
    openConnectorsRaw,
    openUserSettingsRaw,
    openConfigParamsRaw,
    openQuarantinedSessionsRaw,
    closeComposerMorePanel,
    closeThinkingDetailsPanel,
    openThinkingDetailsPanel,
    closeMobileSidebarOnSelect,
    selectSession,
    applyRoutedTurn,
    requestSessionNavigation,
  });

  function closeAllPseudoPanels() {
    closeAllDrawers();
    closeMobileSidebar();
    closeComposerMorePanel();
    closeThinkingDetailsPanel();
    mobileChatNavigatorVisible.value = false;
  }

  const panelRegistry = [
    {
      panel: PSEUDO_PANEL.WORKSPACE,
      isOpen: () => workspaceVisible.value,
      open: () => openWorkspaceRaw(),
    },
    {
      panel: PSEUDO_PANEL.CONNECTORS,
      isOpen: () => isMobile.value && connectorVisible.value,
      open: () => {
        chatNavigatorVisible.value = false;
        openConnectorsRaw();
      },
    },
    {
      panel: PSEUDO_PANEL.USER_SETTINGS,
      isOpen: () => userSettingsVisible.value,
      open: () => {
        if (isSuperAdmin.value) openUserSettingsRaw();
      },
    },
    {
      panel: PSEUDO_PANEL.CONFIG_PARAMS,
      isOpen: () => configParamsVisible.value,
      open: () => openConfigParamsRaw(),
    },
    {
      panel: PSEUDO_PANEL.QUARANTINED_SESSIONS,
      isOpen: () => quarantinedSessionsVisible.value,
      open: () => openQuarantinedSessionsRaw(),
    },
    {
      panel: PSEUDO_PANEL.SIDEBAR,
      isOpen: () => mobileSidebarOpen.value && isMobile.value,
      open: () => openMobileSidebar(),
    },
    {
      panel: PSEUDO_PANEL.COMPOSER,
      isOpen: () => composerMorePanelVisible.value,
      open: () => {
        composerMorePanelVisible.value = true;
      },
    },
    {
      panel: PSEUDO_PANEL.THINKING_DETAILS,
      isOpen: () => thinkingDetailsVisible.value,
      open: () => openThinkingDetailsPanel({ pushRoute: false }),
    },
    {
      panel: PSEUDO_PANEL.CHAT_NAVIGATOR,
      isOpen: () => mobileChatNavigatorVisible.value && isMobile.value,
      open: () => {
        if (isMobile.value) mobileChatNavigatorVisible.value = true;
      },
    },
  ];

  function resolveActivePseudoPanel() {
    const openEntry = panelRegistry.find((entry) => entry.isOpen());
    return openEntry === undefined ? "" : openEntry.panel;
  }

  function isLoadedActiveSessionRouteTarget(sessionId, turnScopeId) {
    const targetSessionId = text(sessionId);
    const currentSession = activeSession.value;
    if (!targetSessionId || currentSession === null || !currentSession.loaded) return false;
    if (!matchesSessionDetailNavigation(currentSession.displaySnapshot, turnScopeId || undefined))
      return false;
    return (
      text(activeSessionId.value) === targetSessionId &&
      text(currentSession.sessionId) === targetSessionId
    );
  }

  function resolveRoutableSessionId() {
    const currentSession = activeSession.value;
    if (currentSession !== null && currentSession.isLocal === true) return "";
    return text(activeSessionId.value);
  }

  let routeRevision = 0;
  async function applyPseudoRouteToUi(route) {
    const revision = ++routeRevision;
    const targetSessionId = text(route.sessionId);
    const targetPanel = text(route.panel);

    const turnScopeId = text(route.turn);
    const navigationChanged =
      (targetSessionId && activeSessionId.value !== targetSessionId) ||
      routedTurnScopeId.value !== turnScopeId;
    applyRoutedTurn({ sessionId: targetSessionId, turnScopeId });
    const sessionId = targetSessionId || activeSessionId.value;
    if (sessionId && !isLoadedActiveSessionRouteTarget(sessionId, turnScopeId)) {
      await handleSelectSession(sessionId, {
        fromHistory: true,
        force: true,
        requireFresh: true,
        silent: true,
      });
    }
    if (revision !== routeRevision) return;
    if (
      navigationChanged &&
      activeSessionId.value &&
      (!targetSessionId || activeSessionId.value === targetSessionId)
    ) {
      requestSessionNavigation(activeSessionId.value);
    }
    if (resolveActivePseudoPanel() === targetPanel) return;
    closeAllPseudoPanels();
    if (targetPanel !== "") {
      const targetEntry = panelRegistry.find((entry) => entry.panel === targetPanel);
      if (targetEntry === undefined) {
        throw new Error(`pseudo route targets unregistered panel: ${targetPanel}`);
      }
      targetEntry.open();
    }
  }

  const {
    initialPseudoRouteApplied,
    parsePseudoRouteFromLocation,
    applyPseudoRoute,
    pushPseudoRoute: pushSessionPseudoRoute,
    openPseudoRoutePanel,
    replacePseudoRoute,
    closePseudoRoutePanel,
    addPseudoRoutePopStateListener,
    removePseudoRoutePopStateListener,
  } = usePseudoRoute({
    resolveCurrentSessionId: resolveRoutableSessionId,
    resolveCurrentPanel: resolveActivePseudoPanel,
    resolveCurrentTurn: () => routedTurnScopeId.value,
    applyRoute: applyPseudoRouteToUi,
  });

  async function applyInitialPseudoRoute(route = parsePseudoRouteFromLocation()) {
    if (initialPseudoRouteApplied.value) return false;
    initialPseudoRouteApplied.value = true;
    await applyPseudoRoute(route);
    if (!route.turn || isLoadedActiveSessionRouteTarget(route.sessionId, route.turn))
      replacePseudoRoute();
    return true;
  }

  let selectingSessionCount = 0;
  async function handleSelectSession(sessionId, options = {}) {
    const { fromHistory = false, ...selectOptions } = options;
    const revision = fromHistory ? routeRevision : ++routeRevision;
    const previousSessionId = text(activeSessionId.value);
    selectingSessionCount += 1;
    try {
      closeMobileSidebarOnSelect(isMobile, mobileSidebarOpen);
      await selectSession(sessionId, selectOptions);
      if (revision !== routeRevision || fromHistory) return;
      const nextSessionId = resolveRoutableSessionId();
      if (!selectOptions.silent && nextSessionId && nextSessionId !== previousSessionId) {
        pushPseudoRoute(buildSessionPseudoRoute(nextSessionId));
      } else {
        replacePseudoRoute();
      }
    } finally {
      await nextTick();
      selectingSessionCount -= 1;
    }
  }

  function pushPseudoRoute(route = {}) {
    routeRevision += 1;
    pushSessionPseudoRoute(route);
  }

  function pushPanelPseudoRoute(panel = "") {
    routeRevision += 1;
    openPseudoRoutePanel({ panel });
  }

  function pushPanelVisibilityPseudoRoute({ visible, panel }) {
    routeRevision += 1;
    if (visible) openPseudoRoutePanel({ panel });
    else closePseudoRoutePanel({ panel: "" });
  }

  function pushClosePseudoPanelRoute() {
    routeRevision += 1;
    closePseudoRoutePanel(buildClosePseudoPanelRoute());
  }

  watch([resolveRoutableSessionId, resolveActivePseudoPanel], () => {
    if (!initialPseudoRouteApplied.value || selectingSessionCount > 0) return;
    replacePseudoRoute();
  });

  return {
    initialPseudoRouteApplied,
    parsePseudoRouteFromLocation,
    applyPseudoRoute,
    applyInitialPseudoRoute,
    pushPseudoRoute,
    replacePseudoRoute,
    addPseudoRoutePopStateListener,
    removePseudoRoutePopStateListener,
    closeAllPseudoPanels,
    resolveActivePseudoPanel,
    applyPseudoRouteToUi,
    handleSelectSession,
    pushPanelPseudoRoute,
    pushPanelVisibilityPseudoRoute,
    pushClosePseudoPanelRoute,
  };
}
