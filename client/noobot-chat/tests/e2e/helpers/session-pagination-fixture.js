/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { fileURLToPath } from "node:url";
import { createTestViteServer } from "./vite-server.js";

export async function createSessionPaginationFixture(t, baseUrl) {
  const server = await createTestViteServer(t, {
    root: fileURLToPath(new URL("../../..", import.meta.url)),
    appType: "custom",
    server: {
      host: "127.0.0.1",
      port: 0,
      proxy: { "/api": { target: baseUrl, rewrite: (path) => path.slice(4) } },
    },
  });
  server.middlewares.use("/__pagination", async (_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(await server.transformIndexHtml("/__pagination", fixture));
  });
  return server;
}

const fixture = `<!doctype html><div id="app"></div><script type="module">
import { createApp, h, ref, computed, inject, nextTick, provide } from 'vue';
import { createPinia } from 'pinia';
import { ElButton, ElScrollbar } from 'element-plus';
import 'element-plus/dist/index.css';
import '/src/shared/styles/style.css';
import ChatMessageListPanel from '/src/modules/chat/components/navigation/ChatMessageListPanel.vue';
import { activateRuntimeParams, createDefaultRuntimeParamsDocument } from '@noobot/shared/runtime-params';
import { useChatList } from '/src/modules/chat/composables/useChatList.js';
import { useChatMessageNavigatorPanel } from '/src/app/composables/useChatMessageNavigatorPanel.js';
import { createTurnRuntimeRegistryState } from '/src/modules/chat/runtime/run-state-machine/turnRuntimeRegistry.js';
import { createTurnRuntimeStoreActions } from '/src/modules/chat/stores/chatStoreTurnRuntime.js';
import { createWorkflowNodeStateRegistry } from '/src/modules/chat/stores/workflowEventOperations.js';
import { SESSION_DISPLAY_CONTROLLER } from '/src/modules/session/model/list/sessionDisplayController.js';
import { renderActiveSessionBeforeReplay } from '/src/modules/chat/runtime/reconnect/hydrationReplay.js';
import { applyReconnectEnvelopeToTargetMessage } from '/src/modules/chat/runtime/reconnect/batchReplay.js';
import { buildViewMessage } from '/src/modules/chat/model/messageModel.js';
import { getSessionsApi } from '/src/infrastructure/api/chat/chatApi.js';
import { resolveMessageViewKey } from '@noobot/event-protocol/message-event';
import { resolveLinkedResource } from '@noobot/path-resolver/resource-link';
activateRuntimeParams(createDefaultRuntimeParamsDocument());
const renderRows = new URLSearchParams(location.search).has('renderRows');
let controller, app;
const sessions = ref([]), activeSessionId = ref('');
const activeSession = computed(() => sessions.value.find(s => s.sessionId === activeSessionId.value) ?? null);
const messageListPanelRef = ref(null);
const errors = [];
const Child = { props: ['loadingSessionDetail'], setup(props) {
  controller = inject(SESSION_DISPLAY_CONTROLLER);
  const unused = () => {};
  return () => [
    h(ChatMessageListPanel, {
      ref: messageListPanelRef,
      activeSession: activeSession.value ?? null, shouldRenderMessageInChat: () => renderRows,
      style: { height: '100dvh' },
      loadingSessionDetail: props.loadingSessionDetail,
      userId: 'u1', renderMarkdown: text => text, formatTime: () => '', formatFileSize: unused, isImageMime: unused,
      stopExecution: unused, fetchExecutionReport: unused,
    }),
    renderRows ? null : h('ol', activeSession.value?.messages.map(m => h('li', { 'data-key': resolveMessageViewKey(m) }, m.contentState === 'loaded' ? JSON.stringify(m.content) : m.contentReference))),
  ];
}};
const Root = { setup() {
  const registry = ref(createTurnRuntimeRegistryState());
  const chatStore = createTurnRuntimeStoreActions(registry, { onTurnCommitted() {}, onTurnEvaluated() {} });
  const navigator = useChatMessageNavigatorPanel({
    activeSession, activeSessionId, messageListPanelRef,
    turnRuntimeRegistry: registry, workflowNodeStateRegistry: ref(createWorkflowNodeStateRegistry()),
    shouldRenderMessageInChat: () => renderRows, isMobile: ref(false),
    translate: key => key, chatNavigatorPanel: 'chatNavigator',
    pushPseudoRoute: () => { throw new Error('Unexpected push route'); },
    replacePseudoRoute: () => { throw new Error('Unexpected replace route'); },
  });
  navigator.applyRoutedTurn({ sessionId: 's1', turnScopeId: new URLSearchParams(location.search).get('turn') });
  const chatList = useChatList({
    subscribeSessionEvents: () => () => {},
    resolveNavigationTurnScopeId: navigator.resolveNavigationTurnScopeId,
    userId: ref('u1'), connected: ref(true), ensureConnected: () => true,
    authFetch: (url, options) => fetch(url, options), sessions, activeSessionId,
    loadingSessions: ref(false), turnRuntimeRegistry: registry, chatStore,
    createConnectorPanelState: () => ({ selectedConnectorIds: [], connectors: [] }),
    generateSessionId: () => 'local', getSessionsApi,
    deleteSessionApi: () => { throw new Error('Unexpected delete'); },
    renameSessionApi: () => { throw new Error('Unexpected rename'); },
    makeViewMessage: (m, { sessionId }) => buildViewMessage(m, { sessionId, userId: 'u1' }),
    refreshSessionConnectorsAsync() {}, clearUploads() {},
    notify: error => errors.push(error), onSessionDetailApplied() {},
  });
  provide(SESSION_DISPLAY_CONTROLLER, chatList.sessionDisplay);
  let hydration = null;
  window.actions = {
    async initial() { await chatList.fetchSessions('s1'); await nextTick(); },
    async openRoute(sessionId) { return chatList.fetchSessions(sessionId); },
    async refresh() { await chatList.fetchSessions('s1', { forceCurrentSessionRerender: true }); await nextTick(); },
    async reconnect() {
      await renderActiveSessionBeforeReplay({ activeSession, chatList,
        getReplayHydrationPromise: () => hydration,
        setReplayHydrationPromise: value => { hydration = value; },
      });
      await nextTick();
    },
    navigationAnchor: () => navigator.chatMessageNavItems.value.find(item => item.id === navigator.currentMessageAnchorId.value),
    applyFinal(envelope) {
      applyReconnectEnvelopeToTargetMessage({ envelope,
        findMessagesByPresentationId: (sessionId, id) => activeSession.value.messages.filter(m =>
          m.sessionId === sessionId && m.role === 'assistant' && m.presentationMessageId === id),
      });
      const view = activeSession.value.messages.find(m => m.role === 'assistant');
      return { content: view.content, state: view.contentState, placeholder: view.turnPlaceholder };
    },
    async applyLiveArtifacts({ transfer, write, nextWrite }) {
      const session = activeSession.value;
      session.messages = session.messages.map(message => message.role !== 'assistant' ? message : {
        ...message, transferEnvelopes: [transfer], toolTimeline: [write, nextWrite].map(ref => ({
          key: 'call:' + ref.mutationId, toolCallId: ref.mutationId, tool: 'write_file',
          success: true, status: 'completed', resultEvent: { mutationRefs: [ref] },
        })),
      });
      await nextTick();
    },
    async older() { await controller.loadOlder(); await nextTick(); },
    async content() { await Promise.all(activeSession.value.messages.map(m => controller.readMessageContent(m))); await nextTick(); },
    async body(id) {
      const message = activeSession.value.messages.find(m => m.messageUid === id);
      await controller.readMessageContent(message);
      return message.content;
    },
    async resources(id = 'm600') {
      const message = activeSession.value.messages.find(m => m.messageUid === id);
      await controller.readMessageContent(message);
      const resource = await controller.readResources(message, 'u1');
      if (resource === null) return null;
      return { attachments: [...resource.attachmentRefIndex.keys()],
        link: resolveLinkedResource('report.txt', resource.linkSnapshots, {
          messageIndex: resource.messageIndex, workspaceRootDirectory: null,
        }) };
    },
    async dispose() { app.unmount(); await chatList.disposeSessionDisplay(); await nextTick(); },
    state: () => ({ errors, count: activeSession.value.messages.length,
      total: activeSession.value.messageCount, older: activeSession.value.hasOlderMessages,
      generation: activeSession.value.displaySnapshot.generation,
      snapshotToken: activeSession.value.displaySnapshot.snapshotCursor.token,
      keys: activeSession.value.messages.map(resolveMessageViewKey),
      messageUids: activeSession.value.messages.map(m => m.messageUid),
    }),
  };
  return () => h(Child, { loadingSessionDetail: chatList.loadingSessionDetail.value });
}};
app = createApp(Root);
app.use(createPinia());
app.component('el-scrollbar', ElScrollbar);
app.component('el-button', ElButton);
app.mount('#app');
window.ready = true;
</script>`;
