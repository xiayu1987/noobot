/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import vue from "@vitejs/plugin-vue";
import { createTestViteServer } from "./helpers/vite-server.js";

const fixture = `<!doctype html><meta charset="utf-8">
<div id="app"></div><script type="module">
  import { computed, createApp, h, ref } from 'vue';
  import { createPinia, storeToRefs } from 'pinia';
  import ElementPlus from 'element-plus';
  import 'element-plus/dist/index.css';
  import '/src/shared/styles/style.css';
  import { createTurnLifecycleSnapshot, TURN_STATE } from '@noobot/session-protocol';
  import { createReplayBatch, createTurnSnapshotEnvelope } from '@noobot/event-protocol';
  import { createReconnectControl, createReconnectData } from '@noobot/agent-transport-protocol';
  import { turnRecordFixture } from '/tests/unit/modules/chat/helpers/turnRecordFixture.js';
  import { activateRuntimeParams, createDefaultRuntimeParamsDocument } from 'fixture-runtime-params';
  import { useChatStore } from '/src/modules/chat/stores/useChatStore.js';
  import { useLocale } from '/src/shared/i18n/useLocale.js';
  import { installSessionLifecycleHydration } from '/src/modules/chat/runtime/session/sessionLifecycleHydration.js';
  import { applyReconnectDataReplay } from '/src/modules/chat/runtime/reconnect/reconnectDataReplay.js';
  import { selectSharedTurnPresentations } from '/src/modules/chat/runtime/engine/sharedTurnPresentations.js';
  import { createSessionMessageView } from '/src/modules/chat/runtime/session/messageView.js';
  import { createSessionDisplayController } from '/src/modules/session/model/list/sessionDisplayController.js';
  import { useChatMessageNavigatorPanel } from '/src/app/composables/useChatMessageNavigatorPanel.js';
  import SharedChatMessageItem from '/src/modules/chat/components/message/SharedChatMessageItem.vue';

  activateRuntimeParams(createDefaultRuntimeParamsDocument());
  useLocale().setLocale('zh-CN');
  const makeSnapshot = (sequence, reason, activeTurn = null) => createTurnLifecycleSnapshot({
    commandId: 'snapshot-' + sequence, sessionId: 's1', sequence,
    activeTurnScopeId: activeTurn?.turnScopeId ?? '',
    activeTurn, replacedTurns: [], unchanged: false, recovery: 'none',
    generatedAt: '2026-01-01T00:00:04.000Z',
    recentTerminalTurns: [turnRecordFixture({
      state: TURN_STATE.PROCESSING_FAILED, sequence, revision: sequence,
      failure: { code: 'fixture_failure', message: reason, retryable: false },
    })],
  });
  const start = { sessionId: 's1', generation: 1, replayPresentations: [] };
  const row = { sessionId: 's1', turnScopeId: 't1', dialogProcessId: 'dp1',
    presentationMessageId: 'msg-t1', role: 'assistant', type: 'message',
    contentReference: 'retained-body', contentPreview: '', ts: '2026-01-01T00:00:00.000Z' };
  const params = new URLSearchParams(location.search);
  const terminalOnly = params.has('terminalOnly');
  const liveHistory = params.has('liveHistory');
  const { contentReference: _reference, ...liveRow } = row;
  const oldReply = liveHistory ? { ...liveRow, content: '已保存的部分回答' }
    : { ...row, content: null, contentState: 'unloaded' };
  const sessions = ref([{ sessionId: 's1', displaySnapshot: start,
    turnLifecycleSnapshot: makeSnapshot(1, '初始中断原因'),
    messages: terminalOnly ? [] : [oldReply],
  }]);
  const activeSessionId = ref('s1');
  let bodyRequest;
  const retained = { start, messages: [row], access: { accountId: 'fixture-user' } };
  const artifactReads = [];
  window.artifactReads = artifactReads;
  const displayController = createSessionDisplayController({
    sessions, activeSessionId,
    displayWindow: {
      getCurrent: () => retained,
      readMessageContent: () => (bodyRequest = Promise.withResolvers()).promise,
      readResources: (_owner, read) => read(start),
    },
    withLiveResourceSnapshot: async (_session, _account, read) => read({ ...start, generation: 2 }),
    readResourcePage: async (selection) => {
      artifactReads.push({ message: selection.message, kind: selection.resource.kind });
      const records = liveHistory ? ['write_file', 'patch_file'].map((toolName, index) => ({
        toolName, messageUid: toolName, position: 'p', sessionOrdinal: index + 1, resourceRefs: [],
        attachments: index === 0 ? [{ attachmentId: 'a1', attachmentSource: 'tool', sessionId: 's1',
          name: 'old-attachment.txt', mimeType: 'text/plain' }] : [],
        mutationRefs: [{ mutationId: toolName, fileName: toolName + '.txt',
          locator: { view: 'workspace', path: toolName + '.txt' }, snapshot: 'available',
          operation: index === 0 ? 'create' : 'update', additions: 1, deletions: 0 }],
      })) : [];
      return { generation: liveHistory ? 2 : 1, position: 'p', records, nextCursor: null,
        summary: { status: liveHistory ? 'assigned' : 'empty', toolArtifactCount: records.length },
      };
    },
  });
  window.failBody = () => bodyRequest.reject(new Error('正文读取失败'));
  window.finishBody = () => bodyRequest.resolve('已保存的部分回答');
  window.contentState = () => sessions.value[0].messages[0].contentState;

  const pinia = createPinia();
  const chatStore = useChatStore(pinia);
  window.startNextTurn = () => {
    chatStore.applyTurnLifecycleSnapshot(makeSnapshot(2, '初始中断原因',
      turnRecordFixture({ turnScopeId: 't2', dialogProcessId: 'dp2', sequence: 2, revision: 1 })));
    return chatStore.turnRuntimeRegistry.sessions.s1.activeTurnScopeId;
  };
  window.replayTerminal = async () => {
    const sequence = 2;
    const control = createReconnectControl({ requestId: 'reconnect-1',
      identity: { sessionId: 's1', parentSessionId: '' }, knownLifecycleSequenceMap: {}, });
    const replayBatch = createReplayBatch({ sessionId: 's1', snapshotSequence: sequence,
      snapshot: createTurnSnapshotEnvelope(makeSnapshot(sequence, '重连返回的中断原因'), {
        eventId: 'reconnect-snapshot',
      }), events: [], pendingInteractions: [],
    });
    await applyReconnectDataReplay({
      reconnectData: createReconnectData(control, [{ sessionId: 's1', replayBatch }]),
      ensureReconnectSessionActive: () => {}, isCurrentActiveSession: () => true,
      applyTurnLifecycleSnapshot: chatStore.applyTurnLifecycleSnapshot,
    });
  };
  createApp({ setup() {
    installSessionLifecycleHydration({ sessions, activeSessionId, chatStore });
    const activeSession = computed(() => sessions.value[0]);
    const userId = ref('fixture-user');
    const { shouldRenderMessageInChat } = createSessionMessageView({
      activeSession, activeSessionId, sessions, userId,
    });
    const { turnRuntimeRegistry, workflowNodeStateRegistry } = storeToRefs(chatStore);
    const { chatMessageNavItems } = useChatMessageNavigatorPanel({
      activeSession, activeSessionId, turnRuntimeRegistry, workflowNodeStateRegistry,
      shouldRenderMessageInChat, messageListPanelRef: ref(null),
      translate: useLocale().translate, isMobile: ref(false),
      pushPseudoRoute: () => {}, replacePseudoRoute: () => {},
    });
    return () => {
      const allMessages = selectSharedTurnPresentations({ activeSession: sessions.value[0],
        turnRuntimeRegistry: chatStore.turnRuntimeRegistry, workflowRegistry: chatStore.workflowNodeStateRegistry,
      });
      return [h(SharedChatMessageItem, { messageItem: allMessages[0], allMessages, displayController,
        currentTurn: !liveHistory, userId: 'fixture-user', renderMarkdown: (content) => content,
        formatTime: () => '', formatFileSize: () => '', isImageMime: () => false,
        stopExecution: async () => true, fetchExecutionReport: async () => null,
      }), h('nav', chatMessageNavItems.value.map(item => h('span', {
        'data-message-key': item.messageKey,
      }, item.title)))];
    };
  } }).use(pinia).use(ElementPlus).mount('#app');
</script>`;

test("interrupted turns keep their notices and persisted artifacts visible", async (context) => {
  const server = await createTestViteServer(context, {
    configFile: false,
    appType: "custom",
    root: fileURLToPath(new URL("../..", import.meta.url)),
    plugins: [vue()],
    resolve: {
      alias: {
        "fixture-runtime-params": fileURLToPath(
          new URL("../../../../shared/runtime-params.js", import.meta.url),
        ),
      },
    },
    server: { host: "127.0.0.1", port: 0 },
  });
  server.middlewares.use("/__turn-terminal", async (_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(await server.transformIndexHtml("/__turn-terminal", fixture));
  });
  await server.listen();
  const browser = await chromium.launch();
  context.after(() => browser.close());
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
    context.diagnostic(error.message);
  });
  context.after(() => assert.deepEqual(pageErrors, []));
  await page.goto(new URL("__turn-terminal", server.resolvedUrls.local[0]).href);
  const notice = page.locator(".message-turn-terminal-notice");
  const spinner = page.locator(".base-message-shell.assistant .noobot-loading-state");
  await expect(notice).toHaveText("本轮异常停止 — 异常：初始中断原因");
  await page.reload();
  await expect(notice).toHaveText("本轮异常停止 — 异常：初始中断原因");
  await expect(spinner).toBeVisible();
  await page.evaluate(() => window.replayTerminal());
  await expect(notice).toHaveText("本轮异常停止 — 异常：重连返回的中断原因");
  await page.evaluate(() => window.failBody());
  await expect(page.locator(".base-message-error-alert").getByText("正文读取失败")).toBeVisible();
  await expect(notice).toBeVisible();
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(spinner).toBeVisible();
  await page.evaluate(() => window.finishBody());
  await expect(spinner).toHaveCount(0);
  await expect(page.locator(".base-markdown-content")).toHaveText("已保存的部分回答");
  await expect(notice).toHaveText("本轮异常停止 — 异常：重连返回的中断原因");
  assert.equal(await page.evaluate(() => window.contentState()), "loaded");

  await page.goto(new URL("__turn-terminal?terminalOnly", server.resolvedUrls.local[0]).href);
  const terminalNavItem = page.locator('nav [data-message-key="turn-status-placeholder:t1"]');
  await expect(terminalNavItem).toHaveText("1. AI");
  await expect(notice).toHaveText("本轮异常停止 — 异常：初始中断原因");
  await expect(spinner).toHaveCount(0);
  await page.evaluate(() => window.replayTerminal());
  await expect(notice).toHaveText("本轮异常停止 — 异常：重连返回的中断原因");
  await expect(terminalNavItem).toHaveCount(1);

  await page.goto(new URL("__turn-terminal?liveHistory", server.resolvedUrls.local[0]).href);
  assert.equal(await page.evaluate(() => window.startNextTurn()), "t2");
  await page.getByRole("button", { name: "展开", exact: true }).click();
  await expect(page.locator(".base-markdown-content")).toHaveText("已保存的部分回答");
  for (const [name, file] of [
    ["attachments", "old-attachment.txt"],
    ["write-files", "write_file.txt"],
    ["patch-files", "patch_file.txt"],
  ]) {
    await page.locator(`[data-tab-name="${name}"]`).click();
    await expect(page.getByRole("tabpanel").getByText(file, { exact: true })).toBeVisible();
  }
  assert.deepEqual(await page.evaluate(() => window.artifactReads), [
    { message: { role: "assistant", id: "msg-t1", turnScopeId: "t1" }, kind: "turn" },
  ]);
});
