/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { turnRecordFixture } from "../helpers/turnRecordFixture.js";
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { createSessionDisplayApplicator } from "../../../../../src/modules/session/model/list/sessionDisplayApply.js";
import { createSessionDetailRequests } from "../../../../../src/modules/session/model/list/sessionDetailRequests.js";
import { createSessionListActions } from "../../../../../src/modules/session/model/list/sessionListActions.js";
import { renderActiveSessionBeforeReplay } from "../../../../../src/modules/chat/runtime/reconnect/hydrationReplay.js";
import { RoleEnum } from "../../../../../src/modules/chat/model/chatConstants.js";
import { buildViewMessage } from "../../../../../src/modules/chat/model/messageModel.js";
import {
  applyTurnRuntimeEvent,
  applyTurnTerminalResolution,
  createTurnRuntimeRegistryState,
  applyTurnTimingSnapshot,
  selectTurnMessageRuntime,
} from "../../../../../src/modules/chat/runtime/run-state-machine/turnRuntimeRegistry.js";
import { createTurnRuntimeStoreActions } from "../../../../../src/modules/chat/stores/chatStoreTurnRuntime.js";
import {
  AGENT_CHANNEL_STATE,
  SESSION_RUN_EVENT,
} from "../../../../../src/modules/chat/runtime/run-state-machine/constants.js";
import { createTurnTerminalResolution } from "@noobot/session-protocol";
import { requireSessionDetailStartResponse } from "@noobot/session-protocol/session-detail";
import { jsonResponse } from "../../../helpers/jsonResponse.js";
import { terminalStatusFixture } from "../helpers/terminalStatusFixture.js";
import {
  availableDisplayWindow,
  availableDetailEntry,
  displayStartFixture,
  displayStartResponse,
} from "../../../helpers/sessionDetailFixture.js";

const FIXTURE_USER_ID = "u-1";

function viewMessage(message, sessionId) {
  return buildViewMessage(message, { sessionId, userId: FIXTURE_USER_ID });
}

function createTurnRuntimeStore() {
  const turnRuntimeRegistry = ref(createTurnRuntimeRegistryState());
  const chatStore = createTurnRuntimeStoreActions(turnRuntimeRegistry, {
    onTurnCommitted: vi.fn(() => null),
    onTurnEvaluated: vi.fn(),
  });
  return { turnRuntimeRegistry, chatStore };
}

function createApplicator({ chatStore }) {
  return createSessionDisplayApplicator({
    chatStore,
    makeViewMessage: (message, { sessionId }) => viewMessage(message, sessionId),
  });
}

function createApplySessionDetailHarness({ sessionId, messages }) {
  const activeSession = {
    sessionId,
    title: "current",
    aggregateVersion: 0,
    knownGeneration: null,
    messages: messages.map((message) => viewMessage(message, sessionId)),
  };
  const sessions = ref([activeSession]);
  const { turnRuntimeRegistry, chatStore } = createTurnRuntimeStore();
  const { applySessionDetail } = createApplicator({ chatStore });
  return { activeSession: sessions.value[0], sessions, applySessionDetail, turnRuntimeRegistry };
}

describe("useChatEngine.session-detail", () => {
  it("keeps a recorded thinking finish when a later detail carries no timing", () => {
    const turnScopeId = "client-turn:timing-race";
    const assistant = {
      presentationMessageId: "msg-timing-race",
      ts: "2026-01-01T00:00:00.000Z",
      role: RoleEnum.ASSISTANT,
      content: "",
      turnScopeId,
      dialogProcessId: "dp-timing-race",
    };
    const { activeSession, applySessionDetail, turnRuntimeRegistry } =
      createApplySessionDetailHarness({
        sessionId: "s-timing-race",
        messages: [{ ...assistant }],
      });
    applyTurnTimingSnapshot(turnRuntimeRegistry.value, {
      sessionId: "s-timing-race",
      turnTimings: [
        {
          turnScopeId,
          dialogProcessId: "dp-timing-race",
          thinkingFinishedAt: "2026-07-15T10:00:05.000Z",
        },
      ],
    });

    applySessionDetail(
      activeSession,
      availableDisplayWindow({
        sessionId: "s-timing-race",
        title: "fixture title",
        aggregateVersion: 1,
        messages: [{ ...assistant }],
        turnTimings: [],
      }),
    );

    expect(turnRuntimeRegistry.value.sessions["s-timing-race"].turns[turnScopeId]).toMatchObject({
      timing: { thinkingFinishedAt: "2026-07-15T10:00:05.000Z" },
    });
  });

  it("keys a persisted timing by its canonical turnScopeId", () => {
    const turnScopeId = "client-turn:hydrated-timing";
    const { activeSession, applySessionDetail, turnRuntimeRegistry } =
      createApplySessionDetailHarness({
        sessionId: "s-hydrated-timing",
        messages: [],
      });

    applySessionDetail(
      activeSession,
      availableDisplayWindow({
        sessionId: "s-hydrated-timing",
        title: "fixture title",
        aggregateVersion: 1,
        messages: [
          {
            presentationMessageId: "msg-hydrated-timing",
            ts: "2026-01-01T00:00:00.000Z",
            role: RoleEnum.ASSISTANT,
            content: "",
            turnScopeId,
            dialogProcessId: "dp-hydrated-timing",
          },
        ],
        turnTimings: [
          {
            turnScopeId,
            dialogProcessId: "dp-hydrated-timing",
            thinkingFinishedAt: "2026-07-15T10:00:05.000Z",
          },
        ],
      }),
    );

    expect(
      turnRuntimeRegistry.value.sessions["s-hydrated-timing"].turns[turnScopeId],
    ).toMatchObject({
      timing: {
        turnScopeId,
        dialogProcessId: "dp-hydrated-timing",
        thinkingFinishedAt: "2026-07-15T10:00:05.000Z",
      },
    });
  });

  it("applySessionDetail takes the session title from the server entry", () => {
    const { activeSession, applySessionDetail } = createApplySessionDetailHarness({
      sessionId: "s-renamed",
      messages: [],
    });

    applySessionDetail(
      activeSession,
      availableDisplayWindow({
        sessionId: "s-renamed",
        title: "Renamed from server",
        aggregateVersion: 1,
        messages: [
          {
            messageUid: "sm-user-renamed",
            userMessageId: "um-user-renamed",
            ts: "2026-01-01T00:00:00.000Z",
            role: RoleEnum.USER,
            content: "old message title",
          },
        ],
        turnTimings: [],
      }),
    );

    expect(activeSession.title).toBe("Renamed from server");
  });

  it("applySessionDetail does not roll back a newer local session version", () => {
    const { activeSession, applySessionDetail } = createApplySessionDetailHarness({
      sessionId: "s-apply-version",
      messages: [
        {
          messageUid: "sm-user-version",
          ts: "2026-01-01T00:00:00.000Z",
          role: RoleEnum.USER,
          content: "current",
          turnScopeId: "client-turn:version",
        },
      ],
    });
    activeSession.aggregateVersion = 9;
    const detailAt = (aggregateVersion, content) =>
      availableDisplayWindow({
        sessionId: "s-apply-version",
        title: "fixture title",
        aggregateVersion,
        messages: [
          {
            messageUid: "sm-user-version",
            ts: "2026-01-01T00:00:00.000Z",
            role: RoleEnum.USER,
            content,
            turnScopeId: "client-turn:version",
          },
        ],
        turnTimings: [],
      });

    applySessionDetail(activeSession, detailAt(7, "stale"));
    expect(activeSession.aggregateVersion).toBe(9);

    applySessionDetail(activeSession, detailAt(10, "fresh"));
    expect(activeSession.aggregateVersion).toBe(10);
  });

  it("applySessionDetail lets an authoritative stopped turn replace matching in-flight content", () => {
    const freshTurnScopeId = "client-turn:fresh-same-scope";
    const sessionId = "s-apply-same-scope-stopped";
    const activeSession = {
      sessionId,
      title: "current",
      aggregateVersion: 0,
      knownGeneration: null,
      messages: [
        {
          messageUid: "msg-user-same-scope-stopped",
          userMessageId: "msg-user-same-scope-stopped",
          ts: "2026-01-01T00:00:00.000Z",
          role: RoleEnum.USER,
          content: "edited question",
          turnScopeId: freshTurnScopeId,
        },
        {
          presentationMessageId: "msg-assistant-same-scope-stopped",
          ts: "2026-01-01T00:00:00.000Z",
          role: RoleEnum.ASSISTANT,
          content: "",
          turnScopeId: freshTurnScopeId,
          dialogProcessId: "dp-local-pending",
          pending: true,
          terminalOutcome: "",
          channelState: { state: "sending", turnScopeId: freshTurnScopeId },
        },
      ].map((message) => viewMessage(message, sessionId)),
    };
    const sessions = ref([activeSession]);
    const registry = createTurnRuntimeRegistryState();
    applyTurnRuntimeEvent(registry, {
      timestamp: 1767225600000,
      type: SESSION_RUN_EVENT.LOCAL_SEND_REQUEST_STARTED,
      sessionId,
      turnScopeId: freshTurnScopeId,
      seq: 1,
    });
    applyTurnRuntimeEvent(registry, {
      updatedAtMs: 1767225600000,
      type: SESSION_RUN_EVENT.BACKEND_CHANNEL_STATE,
      sessionId,
      turnScopeId: freshTurnScopeId,
      state: AGENT_CHANNEL_STATE.SENDING,
      seq: 2,
    });
    applyTurnRuntimeEvent(registry, {
      timestamp: 1767225600000,
      type: SESSION_RUN_EVENT.LOCAL_USER_STOP_REQUESTED,
      sessionId,
      turnScopeId: freshTurnScopeId,
      seq: 3,
    });
    applyTurnRuntimeEvent(registry, {
      updatedAtMs: 1767225600000,
      type: SESSION_RUN_EVENT.BACKEND_CHANNEL_STATE,
      sessionId,
      turnScopeId: freshTurnScopeId,
      state: AGENT_CHANNEL_STATE.USER_STOPPED,
      seq: 4,
    });
    const terminalResult = applyTurnTerminalResolution(
      registry,
      createTurnTerminalResolution({
        generatedAt: "2026-11-01T00:00:00.000Z",
        commandId: "terminal-resolution-stopped-detail",
        sessionId,
        turnScopeId: freshTurnScopeId,
        resolved: true,
        aggregateVersion: 1,
        turn: turnRecordFixture({
          continuedByTurnScopeId: "",
          sessionId,
          turnScopeId: freshTurnScopeId,
          dialogProcessId: "dp-stale-stopped",
          state: "stop_completed",
          phase: "stop",
          revision: 5,
          sequence: 5,
          completionCommitId: "commit-stopped-detail",
          summaryVersion: 5,
          terminalStatus: terminalStatusFixture("stop_completed", {
            turnScopeId: freshTurnScopeId,
            dialogProcessId: "dp-stale-stopped",
          }),
        }),
      }),
    );
    expect(terminalResult.applied).toBe(true);
    const turnRuntimeRegistry = ref(registry);
    expect(
      selectTurnMessageRuntime(registry, { sessionId, turnScopeId: freshTurnScopeId }),
    ).toMatchObject({ running: false, terminal: "user_stopped" });
    const chatStore = createTurnRuntimeStoreActions(turnRuntimeRegistry, {
      onTurnCommitted: vi.fn(() => null),
      onTurnEvaluated: vi.fn(),
    });
    const { applySessionDetail } = createApplicator({ chatStore });

    applySessionDetail(
      sessions.value[0],
      availableDisplayWindow({
        sessionId,
        title: "fixture title",
        aggregateVersion: 1,
        messages: [
          {
            messageUid: "msg-user-same-scope-stopped",
            userMessageId: "msg-user-same-scope-stopped",
            ts: "2026-01-01T00:00:00.000Z",
            role: RoleEnum.USER,
            content: "edited question",
            turnScopeId: freshTurnScopeId,
          },
          {
            presentationMessageId: "msg-assistant-same-scope-stopped",
            ts: "2026-01-01T00:00:00.000Z",
            role: RoleEnum.ASSISTANT,
            content: "已停止",
            turnScopeId: freshTurnScopeId,
            dialogProcessId: "dp-stale-stopped",
            pending: false,
            terminalOutcome: "stopped",
          },
        ],
        turnTimings: [],
      }),
    );

    const assistant = activeSession.messages.find(
      (message) =>
        message.role === RoleEnum.ASSISTANT && message.dialogProcessId === "dp-stale-stopped",
    );
    expect(assistant).toEqual(
      expect.objectContaining({
        turnScopeId: freshTurnScopeId,
        dialogProcessId: "dp-stale-stopped",
        pending: false,
        terminalOutcome: "stopped",
      }),
    );
    expect(assistant.content).toContain("已停止");
    expect(assistant.channelState).toBeUndefined();
  });

  it("applySessionDetail replaces an in-flight assistant with the completed authoritative turn", () => {
    const freshTurnScopeId = "client-turn:fresh-completed-scope";
    const { activeSession, applySessionDetail } = createApplySessionDetailHarness({
      sessionId: "s-apply-same-scope-completed",
      messages: [
        {
          messageUid: "msg-user-same-scope-completed",
          userMessageId: "msg-user-same-scope-completed",
          ts: "2026-01-01T00:00:00.000Z",
          role: RoleEnum.USER,
          content: "edited question",
          turnScopeId: freshTurnScopeId,
        },
        {
          presentationMessageId: "msg-assistant-same-scope-completed",
          ts: "2026-01-01T00:00:00.000Z",
          role: RoleEnum.ASSISTANT,
          content: "",
          turnScopeId: freshTurnScopeId,
          dialogProcessId: "dp-local-pending",
          pending: true,
          terminalOutcome: "",
          channelState: { state: "sending", turnScopeId: freshTurnScopeId },
        },
      ],
    });

    applySessionDetail(
      activeSession,
      availableDisplayWindow({
        sessionId: "s-apply-same-scope-completed",
        title: "fixture title",
        aggregateVersion: 1,
        messages: [
          {
            messageUid: "msg-user-same-scope-completed",
            userMessageId: "msg-user-same-scope-completed",
            ts: "2026-01-01T00:00:00.000Z",
            role: RoleEnum.USER,
            content: "edited question",
            turnScopeId: freshTurnScopeId,
          },
          {
            presentationMessageId: "msg-assistant-same-scope-completed",
            ts: "2026-01-01T00:00:00.000Z",
            role: RoleEnum.ASSISTANT,
            content: "answer done",
            turnScopeId: freshTurnScopeId,
            dialogProcessId: "dp-completed",
            pending: false,
            channelState: { state: "completed", turnScopeId: freshTurnScopeId },
          },
        ],
        turnTimings: [],
      }),
    );

    const assistant = activeSession.messages.find((message) => message.role === RoleEnum.ASSISTANT);
    expect(assistant).toEqual(
      expect.objectContaining({
        content: "answer done",
        turnScopeId: freshTurnScopeId,
        dialogProcessId: "dp-completed",
        pending: false,
      }),
    );
  });

  it("applySessionDetail applies authoritative empty snapshot over missing in-flight assistant", () => {
    const turnScopeId = "client-turn:empty-snapshot";
    const { activeSession, applySessionDetail } = createApplySessionDetailHarness({
      sessionId: "s-apply-empty-snapshot",
      messages: [
        { ts: "2026-01-01T00:00:00.000Z", role: RoleEnum.USER, content: "question", turnScopeId },
        {
          ts: "2026-01-01T00:00:00.000Z",
          role: RoleEnum.ASSISTANT,
          content: "",
          turnScopeId,
          dialogProcessId: "dp-empty-snapshot",
          pending: true,
          channelState: { state: "stopping", turnScopeId },
        },
      ],
    });

    applySessionDetail(
      activeSession,
      availableDisplayWindow({
        sessionId: "s-apply-empty-snapshot",
        title: "fixture title",
        aggregateVersion: 1,
        messages: [],
        turnTimings: [],
      }),
    );

    expect(activeSession.messages).toEqual([]);
    expect(activeSession.messageCount).toBe(0);
    expect(activeSession.lastMessage).toBe(null);
  });

  it("finalize-run replaces second-resend presentation state with the authoritative snapshot", () => {
    const sessionId = "s-second-resend-finalize";
    const turnScopeId = "client-turn:second-resend";
    const presentationMessageId = "msg_second_resend";
    const { activeSession, applySessionDetail } = createApplySessionDetailHarness({
      sessionId,
      messages: [
        {
          messageUid: "user_second_resend",
          userMessageId: "user_second_resend",
          ts: "2026-01-01T00:00:00.000Z",
          role: RoleEnum.USER,
          content: "question",
          turnScopeId,
        },
        {
          presentationMessageId: "msg_previous_resend",
          ts: "2026-01-01T00:00:00.000Z",
          role: RoleEnum.ASSISTANT,
          content: "stale answer",
          turnScopeId: "client-turn:previous-resend",
          pending: false,
        },
        {
          presentationMessageId,
          ts: "2026-01-01T00:00:00.000Z",
          role: RoleEnum.ASSISTANT,
          content: "",
          turnScopeId,
          dialogProcessId: "dp-second-resend",
          pending: true,
        },
      ],
    });

    applySessionDetail(
      activeSession,
      availableDisplayWindow({
        sessionId,
        title: "fixture title",
        aggregateVersion: 1,
        messages: [
          {
            messageUid: "user_second_resend",
            userMessageId: "user_second_resend",
            ts: "2026-01-01T00:00:00.000Z",
            role: RoleEnum.USER,
            content: "question",
            turnScopeId,
          },
          {
            presentationMessageId,
            ts: "2026-01-01T00:00:00.000Z",
            role: RoleEnum.ASSISTANT,
            content: "authoritative answer",
            turnScopeId,
            dialogProcessId: "dp-second-resend",
            pending: false,
          },
        ],
        turnTimings: [],
      }),
    );

    expect(activeSession.messages).toHaveLength(2);
    expect(activeSession).not.toHaveProperty("detailMessages");
    expect(activeSession.messages.filter((message) => message.role === RoleEnum.ASSISTANT)).toEqual(
      [
        expect.objectContaining({
          presentationMessageId,
          content: "authoritative answer",
          pending: false,
        }),
      ],
    );
    expect(
      activeSession.messages.some(
        (message) => message.presentationMessageId === "msg_previous_resend",
      ),
    ).toBe(false);
  });

  it("replaces stale pre-resend detail history with an authoritative empty response", () => {
    const deletedTurnScopeId = "client-turn:deleted-resend";
    const { activeSession, applySessionDetail } = createApplySessionDetailHarness({
      sessionId: "s-delete-after-second-stop",
      messages: [
        {
          ts: "2026-01-01T00:00:00.000Z",
          role: RoleEnum.USER,
          content: "same question",
          turnScopeId: deletedTurnScopeId,
        },
        {
          ts: "2026-01-01T00:00:00.000Z",
          role: RoleEnum.ASSISTANT,
          content: "stopped",
          turnScopeId: deletedTurnScopeId,
        },
      ],
    });

    applySessionDetail(
      activeSession,
      availableDisplayWindow({
        sessionId: "s-delete-after-second-stop",
        title: "fixture title",
        aggregateVersion: 1,
        messages: [],
        turnTimings: [],
      }),
    );

    expect(activeSession.messages).toEqual([]);
    expect(activeSession).not.toHaveProperty("detailMessages");
    expect(activeSession).not.toHaveProperty("turnTimings");
  });

  it("rejects an available session entry without turnTimings through the detail protocol", () => {
    const { turnTimings: _omittedTurnTimings, ...entry } = displayStartFixture(
      availableDetailEntry({
        sessionId: "s-no-timings",
        title: "fixture title",
        aggregateVersion: 1,
        messages: [],
        turnTimings: [],
      }),
    );

    expect(() =>
      requireSessionDetailStartResponse(entry, {
        sessionId: "s-no-timings",
        reconcileTurnScopeIds: [],
      }),
    ).toThrow();
  });

  it.each([{}, { force: true }])(
    "retries a failed display request without changing list availability (%j)",
    async (retryOptions) => {
      const sessionId = "s-unavailable";
      const unavailableReason = {
        code: "ATTACHMENT_METADATA_MISSING",
        message: "missing metadata",
      };
      const { activeSession, sessions, applySessionDetail, turnRuntimeRegistry } =
        createApplySessionDetailHarness({ sessionId, messages: [] });
      Object.assign(activeSession, { availability: "available", isUnavailable: false });
      const activeSessionId = ref(sessionId);
      const detail = availableDisplayWindow({
        sessionId,
        title: "current",
        aggregateVersion: 1,
        messages: [
          {
            role: RoleEnum.USER,
            content: "previous detail",
            userMessageId: "msg-1",
            messageUid: "msg-1",
            ts: "2026-01-01T00:00:00.000Z",
            turnScopeId: "client-turn:retry",
          },
        ],
        turnTimings: [],
      });
      const authFetch = vi
        .fn()
        .mockResolvedValueOnce(
          jsonResponse(
            { ok: false, error: unavailableReason.message, errorCode: unavailableReason.code },
            { status: 503 },
          ),
        )
        .mockResolvedValueOnce(displayStartResponse(detail.start));
      const { fetchSessionDetail } = createSessionDetailRequests({
        sessions,
        activeSessionId,
        userId: ref(FIXTURE_USER_ID),
        authFetch,
        applySessionDetail,
        onSessionDetailApplied: vi.fn(),
        onSessionDetailEffectFailure: vi.fn(),
        onRetirementFailure: vi.fn(),
        resolveReconcileTurnScopeIds: () => [],
      });
      const { selectSession } = createSessionListActions({
        sessions,
        activeSessionId,
        turnRuntimeRegistry,
        fetchSessionDetail,
        fetchRoutedSessionDetail: vi.fn(),
        ownsReadableSnapshot: vi.fn(() => false),
        ensureConnected: vi.fn(),
        getSessionsApi: vi.fn(),
        deleteSessionApi: vi.fn(),
        renameSessionApi: vi.fn(),
        createConnectorPanelState: vi.fn(),
        createLocalSession: vi.fn(),
        refreshSessionConnectorsAsync: vi.fn(),
        translate: vi.fn(),
        notify: vi.fn(),
      });
      expect(applySessionDetail(activeSession, detail)).toBe(true);
      expect(activeSession.messages).toHaveLength(1);
      await selectSession(sessionId, { force: true });
      expect(authFetch).toHaveBeenCalledTimes(1);
      expect(activeSession).toMatchObject({
        loaded: true,
        availability: "available",
        isUnavailable: false,
      });
      expect(activeSession.messages).toHaveLength(1);

      await selectSession(sessionId, { ...retryOptions, requireFresh: true });
      expect(authFetch).toHaveBeenCalledTimes(2);
      expect(activeSession).toMatchObject({
        loaded: true,
        availability: "available",
        isUnavailable: false,
      });
      expect(activeSession.messages).toHaveLength(1);
    },
  );

  it("does not report replay hydration success for a retired display request", async () => {
    const sessionId = "s-replay-unavailable";
    const { activeSession } = createApplySessionDetailHarness({
      sessionId,
      messages: [],
    });
    await expect(
      renderActiveSessionBeforeReplay({
        activeSession: ref(activeSession),
        chatList: { fetchSessionDetail: vi.fn().mockResolvedValue(null) },
        getReplayHydrationPromise: () => null,
        setReplayHydrationPromise: vi.fn(),
      }),
    ).resolves.toBe(false);
    expect(activeSession.loaded).not.toBe(true);
  });
});
