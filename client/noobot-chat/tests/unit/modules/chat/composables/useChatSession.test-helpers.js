/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { effectScope, ref } from "vue";
import { onTestFinished, vi } from "vitest";
import { ROOT_PARENT_SESSION_ID } from "@noobot/agent-transport-protocol";
import { useChatSession } from "../../../../../src/modules/chat/composables/useChatSession.js";
import { rejectUnexpectedRequest } from "../../../helpers/jsonResponse.js";

export const wsClientMock = {
  connect: vi.fn(),
  dispose: vi.fn(),
  sendJson: vi.fn(),
  requestJson: vi.fn(),
  stream: vi.fn(),
  requestStop: vi.fn(),
  cancelStreamForTurn: vi.fn(),
  clearLastReceivedSeqMap: vi.fn(),
  reconnect: vi.fn(async () => {}),
};

export const sessionLogClientMock = {
  log: vi.fn(() => true),
  debug: vi.fn((_debugType, factory) => factory()),
  isEnabled: vi.fn(() => true),
  dispose: vi.fn(),
};

export function createSessionFixture(overrides = {}) {
  return {
    id: "s-action-state",
    sessionId: "s-action-state",
    parentSessionId: ROOT_PARENT_SESSION_ID,
    title: "session",
    isLocal: false,
    loaded: true,
    aggregateVersion: 0,
    knownGeneration: null,
    messages: [],
    rawMessages: [],
    sessionDocs: [],
    connectorPanelState: { selectedConnectorIds: [], connectors: [] },
    currentTaskStatus: "idle",
    messageCount: 0,
    lastMessage: null,
    createdAt: "",
    updatedAt: "",
    ...overrides,
  };
}

function sessionTaskStream(signal) {
  signal.throwIfAborted();
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"tasks":[]}\n'));
        signal.addEventListener("abort", () => controller.close(), { once: true });
      },
    }),
    { headers: { "Content-Type": "application/x-ndjson" } },
  );
}

export function createChatSession(options = {}) {
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  const params = {
    userId: ref("u-1"),
    apiKey: ref(""),
    allowUserInteraction: ref(true),
    safeConfirm: ref(true),
    safeConfirmLevel: ref("low"),
    sanitizeOutput: ref(true),
    streamOutput: ref(true),
    botScenario: ref(""),
    selectedModel: ref(""),
    memoryModel: ref(""),
    pluginModelConfig: ref({}),
    frontendThresholdsEnabled: ref(false),
    summaryPolicy: ref({}),
    selectedPlugins: ref([]),
    connected: ref(true),
    ensureConnected: vi.fn(() => true),
    requestTurnNavigation: vi.fn(),
    requestSessionNavigation: vi.fn(),
    isImageMime: () => false,
    notify: vi.fn(),
    clearUploadSelection: vi.fn(),
    ...options,
    authFetch(url, init, owner) {
      if (
        init?.method === "GET" &&
        owner === params.userId.value &&
        /^\/api\/internal\/session\/[^/]+\/[^/]+\/background-tasks\/stream$/.test(url) &&
        url.startsWith(`/api/internal/session/${encodeURIComponent(owner)}/`)
      ) {
        return Promise.resolve(sessionTaskStream(init.signal));
      }
      return (options.authFetch ?? rejectUnexpectedRequest)(url, init, owner);
    },
  };
  return scope.run(() => useChatSession(params));
}

vi.mock("../../../../../src/shared/i18n/useLocale", () => ({
  useLocale: () => ({ translate: (key) => key, locale: { value: "zh-CN" } }),
}));
vi.mock("../../../../../src/infrastructure/websocket/chatWebSocketClient", () => ({
  createChatWebSocketClient: () => wsClientMock,
}));
vi.mock("../../../../../src/infrastructure/websocket/sessionLogWebSocketClient", () => ({
  createSessionLogWebSocketClient: () => sessionLogClientMock,
}));
