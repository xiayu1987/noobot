/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { PSEUDO_PANEL } from "./useAppShellPseudoRoute.js";
import { updateDrawerModelVisibility } from "../runtime/appShellEventHandlers.js";
import { requireFunctionDependencies, text } from "@noobot/shared/value";

export function useAppShellPanelActions({
  userId,
  apiRole,
  isSuperAdmin,
  isMobile,
  mobileSidebarOpen,
  composerMorePanelVisible,
  closeComposerMorePanel,
  ensureConnected,
  notify,
  translate,
  toggleSidebar,
  closeMobileSidebar,
  openWorkspaceRaw,
  openConnectorsRaw,
  openUserSettingsRaw,
  openConfigParamsRaw,
  openQuarantinedSessionsRaw,
  pushPanelPseudoRoute,
  pushPanelVisibilityPseudoRoute,
  pushClosePseudoPanelRoute,
}) {
  requireFunctionDependencies("useAppShellPanelActions", {
    closeComposerMorePanel,
    ensureConnected,
    notify,
    translate,
    toggleSidebar,
    closeMobileSidebar,
    openWorkspaceRaw,
    openConnectorsRaw,
    openUserSettingsRaw,
    openConfigParamsRaw,
    openQuarantinedSessionsRaw,
    pushPanelPseudoRoute,
    pushPanelVisibilityPseudoRoute,
    pushClosePseudoPanelRoute,
  });

  function openWorkspace() {
    if (!ensureConnected()) return;
    if (!userId.value.trim()) {
      notify({ type: "warning", message: translate("common.userIdRequired") });
      return;
    }
    closeComposerMorePanel();
    openWorkspaceRaw();
    pushPanelPseudoRoute(PSEUDO_PANEL.WORKSPACE);
  }

  function openConnectors() {
    if (!ensureConnected()) return;
    if (!userId.value.trim()) {
      notify({ type: "warning", message: translate("common.userIdRequired") });
      return;
    }
    closeComposerMorePanel();
    openConnectorsRaw();
    if (isMobile.value) pushPanelPseudoRoute(PSEUDO_PANEL.CONNECTORS);
  }

  async function openUserSettings() {
    if (!ensureConnected()) return;
    if (!isSuperAdmin.value) {
      const currentRole = text(apiRole.value) || "user";
      notify({
        type: "warning",
        message: `${translate("common.superAdminOnly")} (role=${currentRole})`,
      });
      return;
    }
    closeComposerMorePanel();
    openUserSettingsRaw();
    pushPanelPseudoRoute(PSEUDO_PANEL.USER_SETTINGS);
  }

  function openConfigParams() {
    if (!ensureConnected()) return;
    closeComposerMorePanel();
    openConfigParamsRaw();
    pushPanelPseudoRoute(PSEUDO_PANEL.CONFIG_PARAMS);
  }

  function openQuarantinedSessions() {
    if (!ensureConnected()) return;
    closeComposerMorePanel();
    openQuarantinedSessionsRaw();
    pushPanelPseudoRoute(PSEUDO_PANEL.QUARANTINED_SESSIONS);
  }

  function handleToggleSidebar() {
    toggleSidebar();
    if (isMobile.value) {
      if (mobileSidebarOpen.value) closeComposerMorePanel();
      pushPanelVisibilityPseudoRoute({
        visible: mobileSidebarOpen.value,
        panel: PSEUDO_PANEL.SIDEBAR,
      });
    }
  }

  function handleCloseMobileSidebar() {
    closeMobileSidebar();
    pushClosePseudoPanelRoute();
  }

  function handleComposerMorePanelVisibleUpdate(value) {
    const nextVisible = Boolean(value);
    if (composerMorePanelVisible.value === nextVisible) return;
    if (nextVisible) {
      closeMobileSidebar();
    }
    composerMorePanelVisible.value = nextVisible;
    pushPanelVisibilityPseudoRoute({
      visible: nextVisible,
      panel: PSEUDO_PANEL.COMPOSER,
    });
  }

  function handleDrawerModelUpdate(drawer, value) {
    const { closed } = updateDrawerModelVisibility({ drawer, value });
    if (closed) pushClosePseudoPanelRoute();
  }

  return {
    openWorkspace,
    openConnectors,
    openUserSettings,
    openConfigParams,
    openQuarantinedSessions,
    handleToggleSidebar,
    handleCloseMobileSidebar,
    handleComposerMorePanelVisibleUpdate,
    handleDrawerModelUpdate,
  };
}
