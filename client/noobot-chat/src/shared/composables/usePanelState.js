/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { onBeforeUnmount, onMounted, ref } from "vue";
import { MOBILE_MEDIA_QUERY } from "@noobot/client-shared/styles/responsive-breakpoints";

export function usePanelState() {
  const mobileViewport = window.matchMedia(MOBILE_MEDIA_QUERY);
  const isMobile = ref(mobileViewport.matches);
  const sidebarCollapsed = ref(false);
  const mobileSidebarOpen = ref(false);
  const workspaceVisible = ref(false);
  const connectorVisible = ref(false);
  const userSettingsVisible = ref(false);
  const configParamsVisible = ref(false);
  const quarantinedSessionsVisible = ref(false);

  function updateViewportState({ matches }) {
    isMobile.value = matches;
    if (!matches) {
      mobileSidebarOpen.value = false;
    }
  }

  function toggleSidebar() {
    if (isMobile.value) {
      mobileSidebarOpen.value = !mobileSidebarOpen.value;
      return;
    }
    sidebarCollapsed.value = !sidebarCollapsed.value;
  }

  function closeMobileSidebar() {
    if (isMobile.value) mobileSidebarOpen.value = false;
  }

  function openMobileSidebar() {
    if (isMobile.value) mobileSidebarOpen.value = true;
  }

  function closeAllDrawers() {
    workspaceVisible.value = false;
    userSettingsVisible.value = false;
    configParamsVisible.value = false;
    quarantinedSessionsVisible.value = false;
    if (isMobile.value) connectorVisible.value = false;
  }

  function closeAllPanels() {
    closeAllDrawers();
    connectorVisible.value = false;
  }

  function openWorkspace() {
    closeAllDrawers();
    workspaceVisible.value = true;
  }

  function openConnectors() {
    closeAllDrawers();
    connectorVisible.value = true;
  }

  function openUserSettings() {
    closeAllDrawers();
    userSettingsVisible.value = true;
  }

  function openConfigParams() {
    closeAllDrawers();
    configParamsVisible.value = true;
  }

  function openQuarantinedSessions() {
    closeAllPanels();
    closeMobileSidebar();
    quarantinedSessionsVisible.value = true;
  }

  onMounted(() => {
    mobileViewport.addEventListener("change", updateViewportState);
  });

  onBeforeUnmount(() => {
    mobileViewport.removeEventListener("change", updateViewportState);
  });

  return {
    isMobile,
    sidebarCollapsed,
    mobileSidebarOpen,
    workspaceVisible,
    connectorVisible,
    userSettingsVisible,
    configParamsVisible,
    quarantinedSessionsVisible,
    toggleSidebar,
    closeMobileSidebar,
    openMobileSidebar,
    closeAllDrawers,
    closeAllPanels,
    openWorkspace,
    openConnectors,
    openUserSettings,
    openConfigParams,
    openQuarantinedSessions,
  };
}
