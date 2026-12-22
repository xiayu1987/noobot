/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, storeToRefs } from "pinia";
import { defineComponent, h, nextTick, onBeforeUnmount, provide, ref } from "vue";
import { SESSION_DISPLAY_CONTROLLER } from "../../../../../../src/modules/session/model/list/sessionDisplayController.js";
import ChatMessageListPanel from "../../../../../../src/modules/chat/components/navigation/ChatMessageListPanel.vue";
import { useChatStore } from "../../../../../../src/modules/chat/stores/useChatStore.js";
import { useChatList } from "../../../../../../src/modules/chat/composables/useChatList.js";
import { buildViewMessage } from "../../../../../../src/modules/chat/model/messageModel.js";
import { useMarkdownRenderer } from "../../../../../../src/modules/chat/composables/message/useMarkdownRenderer.js";
import { configureAuthenticatedFetcher } from "../../../../../../src/infrastructure/http/authenticatedHttpService.js";
import { createElementPlusMountOptions } from "../../../../fixtures/elementPlusStubs.js";
import { clearSessionTurnUiStates } from "../../../../../../src/modules/chat/runtime/engine/turnUiStore.js";
import { createSessionDisplayStats } from "@noobot/session-protocol/session-reader";
import { createMessageContentPage } from "@noobot/session-protocol/message-read-budget";
import {
  availableDetailEntry,
  displayStartFixture,
} from "../../../../helpers/sessionDetailFixture.js";

describe("generated images across session changes", () => {
  let wrapper;
  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    clearSessionTurnUiStates("image-session");
    vi.unstubAllGlobals();
  });

  it.each([false, true])(
    "creates and revisits sessions through the real list (authorization pending: %s)",
    async (pending) => {
      vi.stubGlobal("matchMedia", () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }));
      const ticketResponse = (token) => ({
        ok: true,
        json: async () => ({ ok: true, token, expiresAt: Date.now() + 60000 }),
      });
      const outstanding = [];
      const ticketFetcher = vi.fn(() =>
        pending
          ? new Promise((resolve) => outstanding.push(resolve))
          : Promise.resolve(ticketResponse("image-ticket")),
      );
      const resourceCalls = [];
      const publishedMessages = [];
      let emitTask;
      const fetcher = vi.fn((url, options) => {
        if (url.endsWith("/background-tasks/stream")) {
          const body = new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"tasks":[]}\n'));
              emitTask = (task) =>
                controller.enqueue(new TextEncoder().encode(`${JSON.stringify({ task })}\n`));
              options.signal.addEventListener("abort", () => controller.close(), { once: true });
            },
          });
          return Promise.resolve({ ok: true, body });
        }
        const response = (page) =>
          Promise.resolve({
            ok: true,
            json: async () => ({ ok: true, page, serverNow: new Date().toISOString() }),
          });
        if (url.endsWith("/detail-start"))
          return response(
            displayStartFixture(
              availableDetailEntry({
                sessionId: "image-session",
                title: "Images",
                aggregateVersion: 1,
                generation: 1,
                messages: publishedMessages,
                turnTimings: [],
              }),
            ),
          );
        if (url.endsWith("/message-content-page")) {
          const request = JSON.parse(options.body);
          const index = Number(request.expectedContentReference.split("-").at(-1));
          const data = Uint8Array.from(
            new TextEncoder().encode(JSON.stringify(publishedMessages[index].content)),
          );
          return response(
            createMessageContentPage({
              generation: 1,
              selection: request,
              contentReference: request.expectedContentReference,
              totalBytes: data.length,
              bytes: data.slice(request.byteOffset, request.byteOffset + request.maxBytes),
            }),
          );
        }
        if (url.endsWith("/display-page") && options.method === "DELETE")
          return response({ released: true });
        if (url.endsWith("/display-page"))
          return response({
            sessionId: "image-session",
            parentSessionId: "",
            generation: 1,
            aggregateVersion: 1,
            snapshotCursor: { token: "image-snapshot", scope: "display-snapshot" },
            nextCursor: null,
            messages: [
              {
                role: "assistant",
                presentationMessageId: "reused-image",
                turnScopeId: "reuse-turn",
                turnPlaceholder: true,
                content: "",
              },
            ],
            stats: createSessionDisplayStats({
              messageCount: 2,
              displayMessageCount: 1,
              injectedMessageCount: 0,
              thinkingMessageCount: 0,
              toolLogCount: 0,
              displayToolLogCount: 0,
              unassignedToolArtifactCount: 0,
              conflictedToolArtifactCount: 0,
              attachmentCount: 1,
            }),
          });
        if (url.endsWith("/display-resources")) {
          const request = JSON.parse(options.body);
          resourceCalls.push(request);
          return response({
            generation: 1,
            position: "0002",
            nextCursor: null,
            ...(request.resource.kind === "turn"
              ? {
                  summary: {
                    status: "empty",
                    ownerPresentationMessageId: null,
                    toolArtifactCount: 0,
                    assignedAttachmentCount: 0,
                  },
                }
              : { boundMessageUid: "image-source" }),
            records:
              request.resource.kind === "key"
                ? [
                    {
                      messageUid: "image-source",
                      sessionId: "image-session",
                      turnScopeId: "image-turn",
                      position: "0001",
                      sessionOrdinal: 1,
                      toolName: null,
                      attachments: publishedMessages[0].attachments,
                      mutationRefs: [],
                      resourceRefs: [],
                      transferEnvelopes: [],
                    },
                  ]
                : [],
          });
        }
        if (!url.endsWith("/api/internal/resource-access") || options.method !== "POST")
          throw new Error(`Unexpected request: ${options.method} ${url}`);
        return ticketFetcher(url, options);
      });
      configureAuthenticatedFetcher(fetcher);
      const errors = [];
      let store;
      const messages = [
        {
          presentationMessageId: "generated-image",
          sessionId: "image-session",
          turnScopeId: "image-turn",
          role: "assistant",
          content: "Generating",
          attachments: [],
        },
      ];
      const { renderMarkdown } = useMarkdownRenderer();
      const SessionHost = defineComponent({
        setup() {
          store = useChatStore();
          store.sessions = [
            { sessionId: "image-session", isLocal: true, loaded: true, messages, sessionDocs: [] },
          ];
          store.activeSessionId = "image-session";
          const sessionActions = useChatList({
            ...storeToRefs(store),
            chatStore: store,
            userId: ref("image-user"),
            connected: ref(true),
            ensureConnected: () => true,
            authFetch: fetcher,
            createConnectorPanelState: () => ({ selectedConnectorIds: [], connectors: [] }),
            generateSessionId: () => "new-empty-session",
            refreshSessionConnectorsAsync: vi.fn(),
            notify: vi.fn(),
            makeViewMessage: (message, context) =>
              buildViewMessage(message, { ...context, userId: "image-user" }),
            onSessionDetailApplied: vi.fn(),
            getSessionsApi: vi.fn(() => {
              throw new Error("unexpected session list request");
            }),
            deleteSessionApi: vi.fn(() => {
              throw new Error("unexpected session deletion");
            }),
            renameSessionApi: vi.fn(() => {
              throw new Error("unexpected session rename");
            }),
          });
          provide(SESSION_DISPLAY_CONTROLLER, sessionActions.sessionDisplay);
          onBeforeUnmount(() => sessionActions.disposeSessionDisplay());
          return () =>
            h("div", [
              h(
                "button",
                { class: "new-session", onClick: sessionActions.newSession },
                "New session",
              ),
              h(
                "button",
                {
                  class: "old-session",
                  onClick: () => sessionActions.selectSession("image-session"),
                },
                "Old session",
              ),
              h(ChatMessageListPanel, {
                activeSession: store.activeSession,
                shouldRenderMessageInChat: () => true,
                userId: "image-user",
                renderMarkdown,
                stopExecution: async () => true,
                fetchExecutionReport: async () => null,
                formatTime: String,
                formatFileSize: String,
                isImageMime: (mimeType) => mimeType.startsWith("image/"),
              }),
            ]);
        },
      });
      wrapper = mount(SessionHost, {
        global: {
          plugins: [createPinia()],
          config: { errorHandler: (error) => errors.push(error) },
          ...createElementPlusMountOptions({
            ThinkingPanel: true,
            BaseFilePreviewDrawer: true,
            "el-scrollbar": defineComponent({
              mounted() {
                Object.defineProperty(this.$el, "clientHeight", { value: 2000 });
                Object.defineProperty(this.$el, "clientWidth", { value: 2000 });
              },
              setup(_props, { slots, expose }) {
                const wrapRef = ref(null);
                expose({ wrapRef });
                return () => h("div", { ref: wrapRef }, slots.default?.());
              },
            }),
          }),
        },
      });
      const imageRef = "attachment:v1:image-session/model/generated-image";
      const panel = wrapper.getComponent(ChatMessageListPanel).element;
      const liveMessages = store.activeSession.messages;
      liveMessages[0].attachments = [
        {
          attachmentId: "generated-image",
          sessionId: "image-session",
          attachmentSource: "model",
          name: "bird.png",
          mimeType: "image/png",
        },
      ];
      liveMessages[0].content = `![bird](${imageRef})`;
      publishedMessages.push({ ...liveMessages[0], ts: "2026-07-15T10:00:00.000Z" });
      await flushPromises();
      expect(errors).toEqual([]);
      expect(wrapper.get(".base-markdown-content img").attributes("src")).toEqual(
        pending ? undefined : expect.stringContaining("image-ticket"),
      );
      expect(ticketFetcher).toHaveBeenCalledTimes(1);
      expect(liveMessages[0].attachments[0]).not.toHaveProperty("url");

      store.activeSession.isLocal = false;
      store.activeSession.aggregateVersion = 1;
      store.activeSession.knownGeneration = 1;
      liveMessages[0].ts = publishedMessages[0].ts;
      liveMessages.push({
        presentationMessageId: "reused-image",
        sessionId: "image-session",
        turnScopeId: "reuse-turn",
        role: "assistant",
        content: `![again](${imageRef})`,
        attachments: [],
        ts: "2026-07-15T10:01:00.000Z",
      });
      publishedMessages.push({ ...liveMessages[1], ts: "2026-07-15T10:01:00.000Z" });
      await flushPromises();
      expect(errors).toEqual([]);
      await wrapper.get('.assistant-copy-actions[aria-expanded="false"]').trigger("click");
      await flushPromises();
      expect(wrapper.findAll(".base-markdown-content img"), wrapper.text()).toHaveLength(2);
      expect(resourceCalls.some((request) => request.resource.kind === "key")).toBe(true);
      emitTask({
        taskId: "new-task",
        toolName: "execute_script",
        turnScopeId: "reuse-turn",
        revision: 1,
        status: "running",
        settledAt: null,
      });
      await vi.waitFor(() => {
        for (const entry of [".message-artifact-tabs", ".session-artifact-panel details[open]"]) {
          const buttons = wrapper.findAll(`${entry} .task-open`);
          expect(buttons).toHaveLength(1);
          expect(buttons[0].text()).toContain("new-task");
        }
      });
      const oldSignals = ticketFetcher.mock.calls.map(([, options]) => options.signal);
      await wrapper.get(".new-session").trigger("click");
      await flushPromises();
      expect(store.activeSessionId).toBe("new-empty-session");
      expect(wrapper.getComponent(ChatMessageListPanel).element).toBe(panel);
      expect(wrapper.find(".empty-state").exists()).toBe(true);
      expect(wrapper.findAll(".base-markdown-content img")).toHaveLength(0);
      expect(oldSignals.every((signal) => signal.aborted)).toBe(true);
      await wrapper.get(".old-session").trigger("click");
      await flushPromises();
      expect(store.activeSessionId).toBe("image-session");
      expect(wrapper.getComponent(ChatMessageListPanel).element).toBe(panel);
      expect(errors).toEqual([]);
      await vi.waitFor(() =>
        expect(wrapper.findAll(".base-markdown-content img"), wrapper.text()).toHaveLength(2),
      );
      if (pending) {
        for (const resolve of outstanding.splice(0, oldSignals.length))
          resolve(ticketResponse("stale-ticket"));
        await flushPromises();
        for (const image of wrapper.findAll(".base-markdown-content img"))
          expect(image.attributes("src")).toBeUndefined();
        for (const resolve of outstanding) resolve(ticketResponse("current-ticket"));
        await flushPromises();
        for (const image of wrapper.findAll(".base-markdown-content img"))
          expect(image.attributes("src")).toContain("current-ticket");
      }
      expect(liveMessages[0].attachments[0]).not.toHaveProperty("url");
      wrapper.unmount();
      wrapper = null;
      await nextTick();
      expect(errors).toEqual([]);
    },
  );
});
