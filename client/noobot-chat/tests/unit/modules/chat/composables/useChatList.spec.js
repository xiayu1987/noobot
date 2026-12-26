/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { defineComponent, ref } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SESSION_ERROR_CODE } from "@noobot/session-protocol/errors";
import { useChatList } from "../../../../../src/modules/chat/composables/useChatList.js";
import { RoleEnum } from "../../../../../src/modules/chat/model/chatConstants.js";
import { createTurnRuntimeRegistryState } from "../../../../../src/modules/chat/runtime/run-state-machine/turnRuntimeRegistry.js";
import { createTurnRuntimeStoreActions } from "../../../../../src/modules/chat/stores/chatStoreTurnRuntime.js";
import { createLocalSessionItem } from "../../../../../src/modules/session/model/list/sessionRecords.js";
import { jsonResponse, rejectUnexpectedRequest } from "../../../helpers/jsonResponse.js";
import {
  availableDetailEntry,
  availableSummaryEntry,
  displayStartFixture,
  displayStartResponse,
  sessionsSummaryResponse,
} from "../../../helpers/sessionDetailFixture.js";

vi.mock("../../../../../src/shared/i18n/useLocale", () => ({
  useLocale: () => ({
    translate: (key) => key,
  }),
}));

function listResponse(entries) {
  return sessionsSummaryResponse({
    userId: "u-1",
    updatedAt: "2026-08-05T00:00:00.000Z",
    sessions: entries.map(({ sessionId, updatedAt }) =>
      availableSummaryEntry({
        sessionId,
        title: sessionId,
        aggregateVersion: 1,
        messageCount: 0,
        updatedAt,
      }),
    ),
  });
}

const wrappers = [];
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount();
});

function createUseChatListFixture(overrides = {}) {
  const userId = ref("u-1");
  const connected = ref(true);
  const ensureConnected = vi.fn(() => true);
  const sessions = ref([]);
  const activeSessionId = ref("");
  const loadingSessions = ref(false);
  const loadingSessionDetail = ref(false);
  const sending = ref(false);
  const notify = vi.fn();
  const refreshSessionConnectorsAsync = vi.fn();
  const detailStart =
    overrides.detailStart ||
    vi.fn(async (sessionId) =>
      displayStartResponse(
        availableDetailEntry({
          sessionId,
          title: sessionId,
          aggregateVersion: 1,
          messages: [],
          turnTimings: [],
        }),
      ),
    );
  const authFetch = vi.fn((url, options) => {
    if (url.endsWith("/display-page") && options.method === "DELETE")
      return jsonResponse({
        ok: true,
        page: { released: true },
        serverNow: new Date().toISOString(),
      });
    if (url.endsWith("/detail-start") && options.method === "POST")
      return detailStart(decodeURIComponent(url.split("/").at(-2)), JSON.parse(options.body));
    return rejectUnexpectedRequest(url);
  });

  const getSessionsApi = overrides.getSessionsApi || vi.fn();

  const turnRuntimeRegistry = ref(createTurnRuntimeRegistryState());
  const chatStore = createTurnRuntimeStoreActions(turnRuntimeRegistry, {
    onTurnCommitted: vi.fn(() => null),
    onTurnEvaluated: vi.fn(),
  });
  let api;
  const wrapper = mount(
    defineComponent({
      setup() {
        api = useChatList({
          subscribeSessionEvents: () => vi.fn(),
          turnRuntimeRegistry,
          chatStore,
          userId,
          connected,
          ensureConnected,
          authFetch,
          sessions,
          activeSessionId,
          loadingSessions,
          loadingSessionDetail,
          sending,
          createConnectorPanelState: () => ({ selectedConnectorIds: [], connectors: [] }),
          generateSessionId: () => "local-generated",
          applyCompletedToolLogsToMessages: vi.fn(),
          getSessionsApi,
          deleteSessionApi: vi.fn(),
          renameSessionApi: vi.fn(),
          onSessionDetailApplied: vi.fn(),
          makeViewMessage: (message) => ({ ...message }),
          refreshSessionConnectorsAsync,
          clearUploads: vi.fn(),
          notify,
        });
        return () => null;
      },
    }),
  );
  wrappers.push(wrapper);

  return {
    api,
    refs: {
      connected,
      userId,
      sessions,
      activeSessionId,
      loadingSessions,
      loadingSessionDetail,
      sending,
    },
    mocks: {
      authFetch,
      getSessionsApi,
      detailStart,
      notify,
      refreshSessionConnectorsAsync,
    },
  };
}

describe("useChatList", () => {
  it("initializes a local session without requesting connectors before login", async () => {
    const { api, refs, mocks } = createUseChatListFixture();
    refs.connected.value = false;
    await api.initSessionsAfterMount();
    expect(refs.activeSessionId.value).toBe("local-generated");
    expect(mocks.refreshSessionConnectorsAsync).not.toHaveBeenCalled();
  });

  it.each(["same account", "different account", "returned account", "different session"])(
    "validates live resources after the snapshot release: %s",
    async (destination) => {
      const { api, refs, mocks } = createUseChatListFixture();
      const sessionId = "live-session";
      const { generation, aggregateVersion, parentSessionId, stats, snapshotCursor } =
        displayStartFixture(
          availableDetailEntry({
            sessionId,
            title: sessionId,
            aggregateVersion: 1,
            messages: [],
            turnTimings: [],
          }),
        );
      const page = {
        sessionId,
        generation,
        aggregateVersion,
        parentSessionId,
        stats,
        snapshotCursor,
        messages: [],
        nextCursor: null,
      };
      refs.sessions.value = [
        {
          sessionId,
          messages: [
            {
              sessionId,
              role: "user",
              messageUid: "message-one",
              turnScopeId: "turn-one",
              content: "[report](report.txt)",
            },
          ],
        },
      ];
      refs.activeSessionId.value = sessionId;
      const release = Promise.withResolvers();
      mocks.authFetch
        .mockResolvedValueOnce(
          jsonResponse({ ok: true, page, serverNow: new Date().toISOString() }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            ok: true,
            page: {
              generation,
              position: "p1",
              records: [],
              nextCursor: null,
              boundMessageUid: null,
            },
            serverNow: new Date().toISOString(),
          }),
        )
        .mockReturnValueOnce(release.promise);
      const message = refs.sessions.value[0].messages[0];
      const reading = api.sessionDisplay.readResources(message, "u-1");
      const settled = reading.then(
        (result) => result,
        (error) => error,
      );
      await vi.waitFor(() => expect(mocks.authFetch).toHaveBeenCalledTimes(3));
      expect(mocks.authFetch.mock.calls[0][0]).toContain("/display-page");
      expect(mocks.authFetch).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("/display-resources"),
        expect.objectContaining({ method: "POST" }),
        "u-1",
      );
      if (destination === "different account" || destination === "returned account") {
        refs.userId.value = "u-2";
        if (destination === "returned account") refs.userId.value = "u-1";
      }
      if (destination === "different session") refs.activeSessionId.value = "another-session";
      release.resolve(
        jsonResponse({ ok: true, page: { released: true }, serverNow: new Date().toISOString() }),
      );
      expect(mocks.authFetch).toHaveBeenLastCalledWith(
        expect.stringContaining("/display-page"),
        expect.objectContaining({ method: "DELETE" }),
        "u-1",
      );
      if (destination === "same account") {
        expect(await settled).toMatchObject({ linkSnapshots: [], messageIndex: 0 });
        return;
      }
      expect(await settled).toMatchObject({
        message: expect.stringMatching(/Resource .* retired/),
      });
    },
  );

  it("keeps a new Session local across navigation until the backend identity is provisioned", async () => {
    const { api, refs, mocks } = createUseChatListFixture();
    const persisted = {
      sessionId: "persisted-1",
      title: "Persisted",
      aggregateVersion: 1,
      knownGeneration: 10,
      isLocal: false,
      loaded: true,
      messages: [],
      sessionDocs: [
        availableDetailEntry({
          sessionId: "persisted-1",
          title: "Persisted",
          aggregateVersion: 1,
          messages: [],
          turnTimings: [],
        }),
      ],
      connectorPanelState: { selectedConnectorIds: [], connectors: [] },
    };
    refs.sessions.value = [persisted];
    refs.activeSessionId.value = persisted.sessionId;

    api.newSession();
    const local = refs.sessions.value[0];
    expect(local).toMatchObject({
      sessionId: "local-generated",
      isLocal: true,
      loaded: true,
    });
    expect(mocks.refreshSessionConnectorsAsync).toHaveBeenCalledWith("local-generated");

    await api.selectSession("persisted-1");
    await api.selectSession("local-generated");

    expect(refs.activeSessionId.value).toBe("local-generated");
    expect(mocks.detailStart).toHaveBeenCalledTimes(1);
    expect(mocks.detailStart).toHaveBeenCalledWith("persisted-1", expect.any(Object));
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("fetchSessions preserves active optimistic detail under its preallocated identity", async () => {
    const fixture = createUseChatListFixture();
    const { api, refs, mocks } = fixture;
    const existingMessages = [{ role: RoleEnum.USER, content: "local" }];
    const existingSession = {
      ...createLocalSessionItem({
        id: "backend-1",
        title: "old",
        createConnectorPanelState: () => ({ selectedConnectorIds: [], connectors: [] }),
      }),
      messages: existingMessages,
    };

    refs.sessions.value.push(existingSession);
    refs.activeSessionId.value = "backend-1";
    const sessionsArrayRef = refs.sessions.value;
    const existingSessionRef = refs.sessions.value[0];
    const existingMessagesRef = refs.sessions.value[0].messages;

    mocks.getSessionsApi.mockResolvedValue(
      listResponse([{ sessionId: "backend-1", updatedAt: "2026-05-14T00:01:00.000Z" }]),
    );
    mocks.detailStart.mockResolvedValue(
      displayStartResponse(
        availableDetailEntry({
          sessionId: "backend-1",
          title: "backend-1",
          aggregateVersion: 1,
          messages: [],
          turnTimings: [],
        }),
      ),
    );

    await api.fetchSessions("backend-1", {
      silent: true,
    });

    expect(refs.sessions.value).toBe(sessionsArrayRef);
    expect(refs.sessions.value[0]).toBe(existingSessionRef);
    expect(refs.sessions.value[0].messages).toBe(existingMessagesRef);
    expect(refs.sessions.value[0].messages).toEqual(existingMessages);
    expect(refs.activeSessionId.value).toBe("backend-1");
    expect(mocks.detailStart).not.toHaveBeenCalled();
  });

  it("fetchSessions with silent=true does not enable loadingSessions flag", async () => {
    const getSessionsApi = vi.fn(async () =>
      listResponse([{ sessionId: "backend-2", updatedAt: "2026-05-14T00:01:00.000Z" }]),
    );
    const fixture = createUseChatListFixture({
      getSessionsApi,
      detailStart: vi.fn(async () =>
        displayStartResponse(
          availableDetailEntry({
            sessionId: "backend-2",
            title: "backend-2",
            aggregateVersion: 1,
            messages: [],
            turnTimings: [],
          }),
        ),
      ),
    });

    expect(fixture.refs.loadingSessions.value).toBe(false);
    await fixture.api.fetchSessions("", { silent: true });
    expect(getSessionsApi).toHaveBeenCalledTimes(1);
    expect(fixture.refs.loadingSessions.value).toBe(false);
  });

  it("loads an explicitly requested Session from detail when the list projection is behind", async () => {
    const fixture = createUseChatListFixture({
      getSessionsApi: vi.fn(async () => listResponse([])),
      detailStart: vi.fn(async () =>
        displayStartResponse(
          availableDetailEntry({
            sessionId: "session-from-route",
            title: "Route session",
            aggregateVersion: 1,
            turnTimings: [],
            messages: [
              {
                messageUid: "route-message",
                userMessageId: "route-message",
                role: RoleEnum.USER,
                content: "authority",
                turnScopeId: "route-turn",
                dialogProcessId: "route-dialog",
              },
            ],
          }),
        ),
      ),
    });

    await expect(
      fixture.api.fetchSessions("session-from-route", {
        forceCurrentSessionRerender: true,
      }),
    ).resolves.toBe(true);

    expect(fixture.mocks.detailStart).toHaveBeenCalledTimes(1);
    expect(fixture.refs.activeSessionId.value).toBe("session-from-route");
    expect(fixture.refs.sessions.value[0]).toMatchObject({
      sessionId: "session-from-route",
      isLocal: false,
      loaded: true,
    });
    expect(fixture.refs.sessions.value[0].messages).toEqual([
      expect.objectContaining({ role: RoleEnum.USER, contentReference: "fixture-content-0" }),
    ]);
  });

  it("keeps the authoritative list when an explicit Session route does not exist", async () => {
    const detailStart = vi.fn(async (sessionId) =>
      sessionId === "missing-session"
        ? jsonResponse(
            {
              ok: false,
              error: "Session not found",
              errorCode: SESSION_ERROR_CODE.SESSION_NOT_FOUND,
            },
            { status: 404 },
          )
        : displayStartResponse(
            availableDetailEntry({
              sessionId,
              title: sessionId,
              aggregateVersion: 1,
              messages: [],
              turnTimings: [],
            }),
          ),
    );
    const fixture = createUseChatListFixture({
      getSessionsApi: vi.fn(async () =>
        listResponse([{ sessionId: "persisted-session", updatedAt: "2026-08-05T00:00:00.000Z" }]),
      ),
      detailStart,
    });

    await expect(
      fixture.api.fetchSessions("missing-session", {
        forceCurrentSessionRerender: true,
      }),
    ).resolves.toBe(true);

    expect(fixture.refs.sessions.value.map((session) => session.sessionId)).toEqual([
      "persisted-session",
    ]);
    expect(fixture.refs.activeSessionId.value).toBe("persisted-session");
    expect(fixture.mocks.notify).not.toHaveBeenCalled();
    expect(detailStart).toHaveBeenCalledWith("missing-session", expect.any(Object));
  });

  it("fetchSessions can force the unchanged active session to reload and rerender messages", async () => {
    const existingMessages = [{ role: RoleEnum.USER, content: "stale local", attachments: [] }];
    const fixture = createUseChatListFixture({
      getSessionsApi: vi.fn(async () =>
        listResponse([{ sessionId: "backend-refresh", updatedAt: "2026-05-14T00:03:00.000Z" }]),
      ),
      detailStart: vi.fn(async () =>
        displayStartResponse(
          availableDetailEntry({
            sessionId: "backend-refresh",
            title: "backend-refresh",
            aggregateVersion: 1,
            turnTimings: [],
            messages: [
              {
                messageUid: "refresh-user",
                userMessageId: "refresh-user",
                role: RoleEnum.USER,
                content: "fresh server",
              },
              {
                presentationMessageId: "refresh-assistant",
                role: RoleEnum.ASSISTANT,
                content: "fresh answer",
              },
            ],
          }),
        ),
      ),
    });
    const { api, refs, mocks } = fixture;
    refs.sessions.value = [
      {
        sessionId: "backend-refresh",
        title: "loaded",
        availability: "available",
        aggregateVersion: 0,
        knownGeneration: 10,
        isLocal: false,
        loaded: true,
        messages: existingMessages,
        sessionDocs: [
          availableDetailEntry({
            sessionId: "backend-refresh",
            title: "loaded",
            aggregateVersion: 0,
            messages: existingMessages,
            turnTimings: [],
          }),
        ],
        connectorPanelState: { selectedConnectorIds: [], connectors: [] },
      },
    ];
    refs.activeSessionId.value = "backend-refresh";

    await api.fetchSessions("", {
      forceCurrentSessionRerender: true,
    });

    expect(mocks.detailStart).toHaveBeenCalledTimes(1);
    expect(refs.activeSessionId.value).toBe("backend-refresh");
    expect(refs.sessions.value[0].messages).not.toBe(existingMessages);
    expect(refs.sessions.value[0].messages.map((message) => message.contentReference)).toEqual([
      "fixture-content-0",
      "fixture-content-1",
    ]);
  });

  it("refreshes the authoritative window for initialization replay", async () => {
    const detailStart = vi.fn(async () =>
      displayStartResponse(
        availableDetailEntry({
          sessionId: "backend-cache",
          title: "backend-cache",
          aggregateVersion: 1,
          messages: [],
          turnTimings: [],
        }),
      ),
    );
    const { api, refs } = createUseChatListFixture({ detailStart });
    refs.sessions.value = [
      { sessionId: "backend-cache", aggregateVersion: 0, knownGeneration: null, messages: [] },
    ];
    refs.activeSessionId.value = "backend-cache";

    const first = await api.fetchSessionDetail("backend-cache");
    const second = await api.fetchSessionDetail("backend-cache");

    expect(first).not.toBe(second);
    expect(detailStart).toHaveBeenCalledTimes(2);
  });

  it("session detail arbiter waits for an in-flight request for the same session", async () => {
    let resolveResponse;
    const detailStart = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveResponse = () =>
            resolve(
              displayStartResponse(
                availableDetailEntry({
                  sessionId: "backend-pending",
                  title: "backend-pending",
                  aggregateVersion: 1,
                  messages: [],
                  turnTimings: [],
                }),
              ),
            );
        }),
    );
    const { api, refs } = createUseChatListFixture({ detailStart });
    refs.sessions.value = [
      { sessionId: "backend-pending", aggregateVersion: 0, knownGeneration: null, messages: [] },
    ];
    refs.activeSessionId.value = "backend-pending";

    const firstPromise = api.fetchSessionDetail("backend-pending");
    const secondPromise = api.fetchSessionDetail("backend-pending");
    await vi.waitFor(() => expect(detailStart).toHaveBeenCalledTimes(1));
    resolveResponse();
    const [first, second] = await Promise.all([firstPromise, secondPromise]);

    expect(first).toBe(second);
    expect(detailStart).toHaveBeenCalledTimes(1);
  });

  it("hydration reads a fresh window rather than retaining a full detail document", async () => {
    const { api, refs, mocks } = createUseChatListFixture();
    refs.sessions.value = [
      {
        id: "s-loaded",
        sessionId: "s-loaded",
        title: "loaded",
        aggregateVersion: 1,
        knownGeneration: 10,
        isLocal: false,
        loaded: true,
        messages: [{ role: RoleEnum.USER, content: "hi", attachments: [] }],
        connectorPanelState: { selectedConnectorIds: [], connectors: [] },
      },
    ];
    refs.activeSessionId.value = "s-loaded";

    const detail = await api.fetchSessionDetail("s-loaded");

    expect(detail.start.sessionId).toBe("s-loaded");
    expect(detail).not.toHaveProperty("sessions");
    expect(mocks.detailStart).toHaveBeenCalledTimes(1);
  });

  it("fetchSessionDetail commits the session display on reload", async () => {
    const { api, refs, mocks } = createUseChatListFixture();
    const session = {
      sessionId: "reload-backend",
      title: "old title",
      aggregateVersion: 0,
      knownGeneration: null,
      isLocal: true,
      loaded: false,
      messages: [],
      connectorPanelState: { selectedConnectorIds: [], connectors: [] },
      createdAt: "2026-05-14T00:00:00.000Z",
      updatedAt: "2026-05-14T00:00:00.000Z",
      messageCount: 0,
      lastMessage: null,
    };
    refs.sessions.value.push(session);
    refs.activeSessionId.value = "reload-backend";

    mocks.detailStart.mockResolvedValue(
      displayStartResponse(
        availableDetailEntry({
          sessionId: "reload-backend",
          title: "Authority title",
          aggregateVersion: 1,
          turnTimings: [],
          messages: [
            {
              messageUid: "restored-user",
              userMessageId: "restored-user",
              role: RoleEnum.USER,
              content: "restored question",
            },
            {
              presentationMessageId: "restored-assistant",
              role: RoleEnum.ASSISTANT,
              content: "restored answer",
            },
          ],
        }),
      ),
    );

    const window = await api.fetchSessionDetail("reload-backend");
    expect(window.start.sessionId).toBe("reload-backend");
    expect(refs.activeSessionId.value).toBe("reload-backend");
    expect(session.loaded).toBe(true);
    expect(session.messages).toHaveLength(2);
    expect(session.title).toBe("Authority title");
  });

  it("selectSession allows switching while another session is sending", async () => {
    const { api, refs, mocks } = createUseChatListFixture();
    refs.sessions.value = [
      {
        id: "s-1",
        sessionId: "s-1",
        title: "A",
        isLocal: true,
        loaded: true,
        messages: [],
        sessionDocs: [],
        connectorPanelState: { selectedConnectorIds: [], connectors: [] },
      },
      {
        id: "s-2",
        sessionId: "s-2",
        title: "B",
        isLocal: true,
        loaded: true,
        messages: [],
        sessionDocs: [],
        connectorPanelState: { selectedConnectorIds: [], connectors: [] },
      },
    ];
    refs.activeSessionId.value = "s-1";
    await api.selectSession("s-2", { silent: false });
    expect(refs.activeSessionId.value).toBe("s-2");
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});
