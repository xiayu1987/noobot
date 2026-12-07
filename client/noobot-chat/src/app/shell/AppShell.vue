<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { ref, computed, onMounted, onBeforeUnmount, provide } from "vue";
import {
  COMPOSER_QUICK_SETTINGS,
  useComposerQuickSettings,
} from "../../modules/composer/model/pluginQuickSettings.js";
import {
  loadPluginPreferences,
  persistPluginQuickSettings,
} from "../storage/uiPreferencesStorage.js";
import { SESSION_DISPLAY_CONTROLLER } from "../../modules/session/model/list/sessionDisplayController.js";
import noobotLogo from "../../shared/assets/noobot.svg";
import AppShellDrawers from "./AppShellDrawers.vue";
import AppShellLayout from "./AppShellLayout.vue";
import { buildAppShellDrawerPanels } from "../state/drawerPanelsState.js";
import ThinkingPanel from "../../modules/chat/components/thinking/ThinkingPanel.vue";
import {
  ConfigParamsPanel,
  QuarantinedSessionsPanel,
  UserSettingsPanel,
  WorkspacePanel,
} from "../entrypoints.js";
import { useApiConnection } from "../../modules/chat/composables/connectivity/useApiConnection.js";
import { useChatSession } from "../../modules/chat/composables/useChatSession.js";
import { useUiFeedback } from "../../shared/composables/useUiFeedback.js";
import { useLocale } from "../../shared/i18n/useLocale.js";
import { useMarkdownRenderer } from "../../modules/chat/composables/message/useMarkdownRenderer.js";
import { useReconnect } from "../../modules/chat/composables/connectivity/useReconnect.js";
import { usePanelState } from "../../shared/composables/usePanelState.js";
import { frontendConfig } from "../../infrastructure/config/frontendConfig.js";
import { PSEUDO_PANEL, useAppShellPseudoRoute } from "../composables/useAppShellPseudoRoute.js";
import { useAppShellPreferences } from "../composables/useAppShellPreferences.js";
import { useThinkingDetailsPanel } from "../composables/useThinkingDetailsPanel.js";
import { useOpenVSCodeAction } from "../composables/useOpenVSCodeAction.js";
import { useChatMessageNavigatorPanel } from "../composables/useChatMessageNavigatorPanel.js";
import { useAppShellPanelActions } from "../composables/useAppShellPanelActions.js";
import { useAppShellSessionActions } from "../composables/useAppShellSessionActions.js";
import { useAppShellInteractionActions } from "../composables/useAppShellInteractionActions.js";
import {
  getMessageDialogProcessId,
  getMessageSessionId,
  getMessageTurnScopeId,
} from "../../modules/chat/model/messageIdentity.js";
import { selectTurnMessageRuntime } from "../../modules/chat/runtime/run-state-machine/turnRuntimeRegistry.js";
import { executionReportService } from "../../infrastructure/api/thinking/executionReportService.js";
import { configureAuthenticatedFetcher } from "../../infrastructure/http/authenticatedHttpService.js";
import {
  formatFileSize,
  formatTime,
  hasActiveSessionForReconnect as hasActiveSessionForReconnectState,
  isImageMime,
} from "../state/sessionMessageState.js";

const E2E_APP_SHELL_BRIDGE_KEY = "__NOOBOT_E2E_APP_SHELL__";

const { renderMarkdown } = useMarkdownRenderer();

const { notify: notifyUi, confirmDeleteSession } = useUiFeedback();
const { translate } = useLocale();

const {
  isMobile,
  sidebarCollapsed,
  mobileSidebarOpen,
  workspaceVisible,
  connectorVisible,
  userSettingsVisible,
  configParamsVisible,
  quarantinedSessionsVisible,
  drawerSize,
  toggleSidebar,
  closeMobileSidebar,
  openMobileSidebar,
  closeAllDrawers,
  closeAllPanels,
  openWorkspace: openWorkspaceRaw,
  openConnectors: openConnectorsRaw,
  openUserSettings: openUserSettingsRaw,
  openConfigParams: openConfigParamsRaw,
  openQuarantinedSessions: openQuarantinedSessionsRaw,
} = usePanelState();

const layoutRef = ref(null);
const composerRef = computed(() => (layoutRef.value === null ? null : layoutRef.value.composerRef));
const messageListPanelRef = computed(() =>
  layoutRef.value === null ? null : layoutRef.value.messageListPanelRef,
);
const composerMorePanelVisible = ref(false);
let chatMessageNavigatorPanel = null;

function closeComposerMorePanel() {
  composerMorePanelVisible.value = false;
}

const {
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
  frontendThresholdsEnabled,
  summaryPolicy,
  selectedPlugins,
  availableBotScenarios,
  availableModelOptions,
  availablePlugins,
  bindScenarioConfig,
  onAllowUserInteractionUpdate,
  onSafeConfirmUpdate,
  onSafeConfirmLevelUpdate,
  onSanitizeOutputUpdate,
  onStreamOutputUpdate,
  onBotScenarioUpdate,
  onSelectedModelUpdate,
  onMemoryModelUpdate,
  onPluginModelConfigUpdate,
  onFrontendThresholdsEnabledUpdate,
  onSummaryPolicyUpdate,
  onSelectedPluginsUpdate,
  onUserIdUpdate,
} = useAppShellPreferences();

const {
  connectCode,
  apiKey,
  apiRole,
  scenarioConfig,
  isSuperAdmin,
  canUseIDE,
  connecting,
  connected,
  ensureConnected,
  authFetch,
  refreshAuthentication,
  connectBackend,
  tryAutoConnect,
} = useApiConnection({
  userId,
  notify: notifyUi,
  onConnected: async () => {
    const route = parsePseudoRouteFromLocation();
    applyRoutedTurn({ sessionId: route.sessionId, turnScopeId: route.turn });
    await fetchSessions(route.sessionId || "", {
      forceCurrentSessionRerender: true,
    });
    await applyInitialPseudoRoute(route);
    chatWebSocketClient.connect();
    await reconnectActiveSession({ force: true });
  },
});
const fetchExecutionReport = executionReportService.getReport;
configureAuthenticatedFetcher(authFetch);
bindScenarioConfig(scenarioConfig);
const composerQuickSettings = useComposerQuickSettings({
  catalog: computed(() => scenarioConfig.value.pluginQuickSettingsCatalog),
  scenario: botScenario,
  selectedPlugins,
  load: () => loadPluginPreferences().quickSettings ?? {},
  persist: persistPluginQuickSettings,
});
const pluginQuickSettings = composerQuickSettings.selection;
provide(COMPOSER_QUICK_SETTINGS, composerQuickSettings);

function requireChatMessageNavigatorPanel() {
  if (!chatMessageNavigatorPanel) {
    throw new Error("message navigation requested before chat message navigator was bound");
  }
  return chatMessageNavigatorPanel;
}

function requestTurnNavigation(target) {
  requireChatMessageNavigatorPanel().requestTurnNavigation(target);
}

function requestSessionNavigation(sessionId) {
  requireChatMessageNavigatorPanel().requestSessionNavigation(sessionId);
}

function refreshSessionsFromSidebar() {
  return fetchSessions("", {
    forceCurrentSessionRerender: true,
  });
}

const {
  input,
  uploadFiles,
  sending,
  canStop,
  composerActionState,
  sessions,
  activeSessionId,
  activeSession,
  loadingSessions,
  loadingSessionDetail,
  newSession,
  fetchSessions,
  fetchThinkingDetail,
  releaseThinkingDetail,
  selectSession,
  deleteSession,
  renameSession,
  send,
  stopSending,
  stopExecution,
  deleteMonotonicMessage,
  resendMonotonicMessage,
  refreshSessionConnectorsAsync,
  updateSessionSelectedConnectors,
  pendingInteractionRequest,
  interactionSubmitting,
  submitInteractionResponse,
  appendUploads,
  clearUploads,
  removeUpload,
  shouldRenderMessageInChat,
  closeMobileSidebarOnSelect,
  releaseAllPreviewUrls,
  sessionDisplay,
  disposeSessionDisplay,
  initSessionsAfterMount,
  chatWebSocketClient,
  sessionLogWebSocketClient,
  handleReconnect,
  conversationStateSnapshot,
  conversationStateTimeline,
  turnRuntimeRegistry,
  workflowNodeStateRegistry,
} = useChatSession({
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
  refreshAuthentication,
  isImageMime,
  requestTurnNavigation,
  requestSessionNavigation,
  resolveNavigationTurnScopeId: (sessionId) =>
    requireChatMessageNavigatorPanel().resolveNavigationTurnScopeId(sessionId),
  notify: notifyUi,
  clearUploadSelection: () => composerRef.value.clearUploadSelection(),
});
provide(SESSION_DISPLAY_CONTROLLER, sessionDisplay);

const showConversationStateDebugPanel = computed(
  () => frontendConfig.debug.showConversationStatePanel,
);

chatMessageNavigatorPanel = useChatMessageNavigatorPanel({
  activeSession,
  activeSessionId,
  workflowNodeStateRegistry,
  turnRuntimeRegistry,
  shouldRenderMessageInChat,
  messageListPanelRef,
  isMobile,
  translate,
  chatNavigatorPanel: PSEUDO_PANEL.CHAT_NAVIGATOR,
  pushPseudoRoute: (route) => pushPseudoRoute(route),
  replacePseudoRoute: (route) => replacePseudoRoute(route),
});

const {
  chatNavigatorVisible,
  mobileChatNavigatorVisible,
  currentMessageAnchorId,
  routedTurnScopeId,
  applyRoutedTurn,
  chatMessageNavItems,
  handleSelectChatMessageNavItem,
  openChatMessageNavigator,
  handleMobileChatNavigatorClosed,
  unbindChatMessageScrollSync,
} = chatMessageNavigatorPanel;

function hasActiveSessionForReconnect() {
  return hasActiveSessionForReconnectState({
    activeSession: activeSession.value,
  });
}

const { reconnectActiveSession, reconnecting, reconnectFailed } = useReconnect({
  connected,
  activeSession,
  hasActiveSession: hasActiveSessionForReconnect,
  handleReconnect,
});

const sessionReady = computed(
  () =>
    activeSession.value !== null &&
    activeSession.value.loaded === true &&
    !loadingSessionDetail.value &&
    !reconnecting.value &&
    !reconnectFailed.value,
);

const unsubscribeTransportClosed = chatWebSocketClient.subscribeTransportClosed(() => {
  reconnectActiveSession();
});

const { openOpenVSCode } = useOpenVSCodeAction({
  userId,
  isMobile,
  canUseIDE,
  isSuperAdmin,
  ensureConnected,
  authFetch,
  notify: notifyUi,
  translate,
});

const {
  thinkingDetailsVisible,
  thinkingDetailsFetcher,
  thinkingDetailsReleaser,
  thinkingDetailsMessageItem,
  thinkingDetailsAllMessages,
  closeThinkingDetailsPanel,
  getThinkingDetailsTitle,
  openThinkingDetailsPanel,
} = useThinkingDetailsPanel({
  activeSession,
  activeSessionId,
  fetchThinkingDetail,
  releaseThinkingDetail,
  notify: notifyUi,
  translate,
  closeAllDrawers,
  closeMobileSidebar,
  closeComposerMorePanel,
  pushPseudoRoute: (route) => pushPseudoRoute(route),
  thinkingDetailsPanel: PSEUDO_PANEL.THINKING_DETAILS,
});

const {
  parsePseudoRouteFromLocation,
  applyInitialPseudoRoute,
  pushPseudoRoute,
  replacePseudoRoute,
  addPseudoRoutePopStateListener,
  removePseudoRoutePopStateListener,
  handleSelectSession,
  pushPanelPseudoRoute,
  pushPanelVisibilityPseudoRoute,
  pushClosePseudoPanelRoute,
} = useAppShellPseudoRoute({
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
  closeAllPanels,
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
});

const appShellPanelActions = useAppShellPanelActions({
  userId,
  apiRole,
  isSuperAdmin,
  isMobile,
  mobileSidebarOpen,
  composerMorePanelVisible,
  closeComposerMorePanel,
  ensureConnected,
  notify: notifyUi,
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

const {
  openWorkspace,
  openConnectors: openConnectorsPanel,
  openUserSettings,
  openConfigParams,
  openQuarantinedSessions,
  handleToggleSidebar,
  handleCloseMobileSidebar,
  handleComposerMorePanelVisibleUpdate,
  handleDrawerModelUpdate,
} = appShellPanelActions;

const { handleInteractionConfirm, handleInteractionCancel } = useAppShellInteractionActions({
  submitInteractionResponse,
  notify: notifyUi,
  translate,
});

const { handleDeleteSession, handleRenameSession, handleWorkspaceReset, onConnectorSelected } =
  useAppShellSessionActions({
    activeSessionId,
    confirmDeleteSession,
    deleteSession,
    renameSession,
    fetchSessions,
    refreshSessionConnectorsAsync,
    updateSessionSelectedConnectors,
    notify: notifyUi,
    translate,
  });

async function onAppMounted() {
  window[E2E_APP_SHELL_BRIDGE_KEY] = Object.freeze({
    updateFrontendThresholdsEnabled(value = false) {
      onFrontendThresholdsEnabledUpdate(value === true);
    },
    updateSummaryPolicy(value = {}) {
      onSummaryPolicyUpdate(value);
    },
  });
  addPseudoRoutePopStateListener();
  const autoConnected = await tryAutoConnect();
  if (autoConnected || connected.value) return;
  await initSessionsAfterMount();
}

function onAppUnmounted() {
  if (window[E2E_APP_SHELL_BRIDGE_KEY]) {
    delete window[E2E_APP_SHELL_BRIDGE_KEY];
  }
  removePseudoRoutePopStateListener();
  unbindChatMessageScrollSync();
  releaseAllPreviewUrls();
  void disposeSessionDisplay().catch((error) =>
    notifyUi({ type: "error", message: error.message }),
  );
  unsubscribeTransportClosed();
  chatWebSocketClient.dispose();
  sessionLogWebSocketClient.dispose();
}

onMounted(onAppMounted);
onBeforeUnmount(onAppUnmounted);

const thinkingDetailsRuntime = computed(() => {
  const messageItem = thinkingDetailsMessageItem.value || {};
  return selectTurnMessageRuntime(turnRuntimeRegistry.value, {
    sessionId: getMessageSessionId(messageItem),
    turnScopeId: getMessageTurnScopeId(messageItem),
    dialogProcessId: getMessageDialogProcessId(messageItem),
  });
});

function onConnectCodeUpdate(value = "") {
  connectCode.value = String(value || "");
}

function openConnectors() {
  chatNavigatorVisible.value = false;
  openConnectorsPanel();
}

function toggleConnectorOverview() {
  if (connectorVisible.value) {
    handleDrawerModelUpdate({ model: connectorVisible }, false);
    return;
  }
  openConnectors();
}

function toggleChatNavigatorOverview() {
  const nextVisible = !chatNavigatorVisible.value;
  if (nextVisible && connectorVisible.value) {
    handleDrawerModelUpdate({ model: connectorVisible }, false);
  }
  chatNavigatorVisible.value = nextVisible;
}

const drawerPanels = computed(() =>
  buildAppShellDrawerPanels({
    translate,
    workspaceVisible,
    userSettingsVisible,
    thinkingDetailsVisible,
    configParamsVisible,
    quarantinedSessionsVisible,
    WorkspacePanel,
    UserSettingsPanel,
    ThinkingPanel,
    ConfigParamsPanel,
    QuarantinedSessionsPanel,
    userId: userId.value,
    fetcher: authFetch,
    connected: connected.value,
    isSuperAdmin: isSuperAdmin.value,
    thinkingDetailsMessageItem: thinkingDetailsMessageItem.value || {},
    thinkingDetailsAllMessages: thinkingDetailsAllMessages.value,
    thinkingDetailsRuntime: thinkingDetailsRuntime.value,
    thinkingDetailsFetcher: thinkingDetailsFetcher.value,
    thinkingDetailsReleaser: thinkingDetailsReleaser.value,
    getThinkingDetailsTitle,
    handleWorkspaceReset,
  }),
);
</script>

<template>
  <div class="app-shell-root">
    <AppShellLayout
      ref="layoutRef"
      :sidebar-collapsed="sidebarCollapsed"
      :mobile-sidebar-open="mobileSidebarOpen"
      :is-mobile="isMobile"
      :user-id="userId"
      :connect-code="connectCode"
      :connecting="connecting"
      :connected="connected"
      :sending="sending"
      :composer-action-state="composerActionState"
      :loading-sessions="loadingSessions"
      :sessions="sessions"
      :active-session-id="activeSessionId"
      :turn-runtime-registry="turnRuntimeRegistry"
      :active-session="activeSession"
      :title="activeSession === null ? translate('common.session') : activeSession.title"
      :is-super-admin="isSuperAdmin"
      :can-use-ide="canUseIDE"
      :loading-session-detail="loadingSessionDetail"
      :session-ready="sessionReady"
      :should-render-message-in-chat="shouldRenderMessageInChat"
      :render-markdown="renderMarkdown"
      :format-time="formatTime"
      :format-file-size="formatFileSize"
      :is-image-mime="isImageMime"
      :empty-logo-src="noobotLogo"
      :delete-monotonic-message="deleteMonotonicMessage"
      :resend-monotonic-message="resendMonotonicMessage"
      :stop-execution="stopExecution"
      :fetch-execution-report="fetchExecutionReport"
      :chat-message-nav-items="chatMessageNavItems"
      :chat-navigator-visible="chatNavigatorVisible"
      :connector-visible="connectorVisible"
      :current-message-anchor-id="currentMessageAnchorId"
      :input="input"
      :composer-more-panel-visible="composerMorePanelVisible"
      :upload-files="uploadFiles"
      :can-stop="canStop"
      :allow-user-interaction="allowUserInteraction"
      :safe-confirm="safeConfirm"
      :safe-confirm-level="safeConfirmLevel"
      :sanitize-output="sanitizeOutput"
      :stream-output="streamOutput"
      :bot-scenario="botScenario"
      :selected-model="selectedModel"
      :memory-model="memoryModel"
      :available-model-options="availableModelOptions"
      :plugin-model-config="pluginModelConfig"
      :frontend-thresholds-enabled="frontendThresholdsEnabled"
      :summary-policy="summaryPolicy"
      :available-bot-scenarios="availableBotScenarios"
      :available-plugins="availablePlugins"
      :selected-plugins="selectedPlugins"
      :pending-interaction-request="pendingInteractionRequest"
      :interaction-submitting="interactionSubmitting"
      :show-conversation-state-debug-panel="showConversationStateDebugPanel"
      :conversation-state-snapshot="conversationStateSnapshot"
      :conversation-state-timeline="conversationStateTimeline"
      :translate="translate"
      :auth-fetch="authFetch"
      @toggle-sidebar="handleToggleSidebar"
      @close-mobile-sidebar="handleCloseMobileSidebar"
      @update:user-id="onUserIdUpdate"
      @update:connect-code="onConnectCodeUpdate"
      @connect="connectBackend"
      @new-session="newSession"
      @delete-session="handleDeleteSession"
      @rename-session="handleRenameSession"
      @refresh-sessions="refreshSessionsFromSidebar"
      @select-session="handleSelectSession"
      @open-openvscode="openOpenVSCode"
      @open-workspace="openWorkspace"
      @open-connectors="openConnectors"
      @toggle-connectors-visible="toggleConnectorOverview"
      @open-user-settings="openUserSettings"
      @open-config-params="openConfigParams"
      @open-quarantined-sessions="openQuarantinedSessions"
      @open-thinking-details="openThinkingDetailsPanel"
      @toggle-chat-navigator-visible="toggleChatNavigatorOverview"
      @select-chat-message-nav-item="handleSelectChatMessageNavItem"
      @mobile-chat-navigator-trigger-click="openChatMessageNavigator"
      @interaction-confirm="handleInteractionConfirm"
      @interaction-cancel="handleInteractionCancel"
      @update:input="input = $event"
      @append-uploads="appendUploads"
      @remove-upload="removeUpload"
      @update:allow-user-interaction="onAllowUserInteractionUpdate"
      @update:safe-confirm="onSafeConfirmUpdate"
      @update:safe-confirm-level="onSafeConfirmLevelUpdate"
      @update:sanitize-output="onSanitizeOutputUpdate"
      @update:stream-output="onStreamOutputUpdate"
      @update:bot-scenario="onBotScenarioUpdate"
      @update:selected-model="onSelectedModelUpdate"
      @update:memory-model="onMemoryModelUpdate"
      @update:plugin-model-config="onPluginModelConfigUpdate"
      @update:frontend-thresholds-enabled="onFrontendThresholdsEnabledUpdate"
      @update:summary-policy="onSummaryPolicyUpdate"
      @update:selected-plugins="onSelectedPluginsUpdate"
      @update:more-panel-visible="handleComposerMorePanelVisibleUpdate"
      @clear-uploads="clearUploads"
      @connector-selected="onConnectorSelected"
      @connector-registry-changed="refreshSessionConnectorsAsync(activeSessionId)"
      @send="send"
      @stop="stopSending"
    />
    <AppShellDrawers
      :drawer-panels="drawerPanels"
      :drawer-size="drawerSize"
      :is-mobile="isMobile"
      :mobile-chat-navigator-visible="mobileChatNavigatorVisible"
      :chat-message-nav-items="chatMessageNavItems"
      :current-message-anchor-id="currentMessageAnchorId"
      :translate="translate"
      @drawer-model-update="handleDrawerModelUpdate"
      @update:mobile-chat-navigator-visible="mobileChatNavigatorVisible = $event"
      @mobile-chat-navigator-closed="handleMobileChatNavigatorClosed"
      @select-chat-message-nav-item="handleSelectChatMessageNavItem"
    />
  </div>
</template>

<style scoped>
.app-shell-root {
  height: 100dvh;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  overscroll-behavior: none;
}

:deep(.workspace-drawer .el-tree) {
  --el-tree-node-hover-bg-color: var(--noobot-surface-item-hover);
  --el-tree-text-color: var(--noobot-text-main);
  --el-tree-expand-icon-color: var(--noobot-text-secondary);
  background: transparent;
}

@media (max-width: 768px) {
  .app-shell-root {
    min-height: 100svh;
  }
}
</style>
