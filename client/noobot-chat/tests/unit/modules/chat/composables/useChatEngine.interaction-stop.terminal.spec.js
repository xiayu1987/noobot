/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { turnRecordFixture } from "../helpers/turnRecordFixture.js";
import { terminalStatusFixture } from "../helpers/terminalStatusFixture.js";
import { describe, expect, it, vi } from "vitest";
import { AGENT_COMMAND } from "@noobot/agent-transport-protocol";
import {
  createHarness,
  assistantMessage,
  emitChannelState,
} from "../helpers/useChatEngineHarness.js";
import { RoleEnum } from "../../../../../src/modules/chat/model/chatConstants.js";
import { FrontendRunState } from "../../../../../src/modules/chat/runtime/sessionRunStateMachine.js";
import { createSessionListActions } from "../../../../../src/modules/session/model/list/sessionListActions.js";
import {
  createTurnLifecycleEnvelope,
  TURN_EVENT,
  TURN_PHASE,
  TURN_STATE,
} from "@noobot/session-protocol";
import {
  applyTurnLifecycleSnapshot,
  applyTurnRuntimeEvent,
  projectTurnRuntimeView,
  selectSessionTurnRuntime,
  selectTurnMessageRuntime,
  selectTurnRuntimeByScope,
} from "../../../../../src/modules/chat/runtime/run-state-machine/turnRuntimeRegistry.js";
import { SESSION_RUN_EVENT } from "../../../../../src/modules/chat/runtime/run-state-machine/constants.js";
import { jsonResponse } from "../../../helpers/jsonResponse.js";
import {
  availableSummaryEntry,
  sessionsSummaryResponse,
} from "../../../helpers/sessionDetailFixture.js";

const SEND_REQUEST = Object.freeze({ commandType: AGENT_COMMAND.SEND });

describe("useChatEngine.interaction-stop: terminal", () => {
  it("commits a child terminal notification from the authoritative terminal turn", async () => {
    const sessionId = "workflow-child-session";
    const parentSessionId = "workflow-root-session";
    const turnScopeId = "workflow-node:calculation";
    const thinkingStartedAt = "2026-08-19T10:00:00.000Z";
    const thinkingFinishedAt = "2026-08-19T10:00:17.500Z";
    let releaseTerminalResolution;
    const terminalResolutionFetcher = vi.fn(
      () =>
        new Promise((resolve) => {
          releaseTerminalResolution = (payload) => resolve(jsonResponse({ ok: true, ...payload }));
        }),
    );
    const { engine, turnRuntimeRegistry } = createHarness({
      sessionId: parentSessionId,
      deps: { authFetch: terminalResolutionFetcher },
    });
    const identity = {
      sessionId,
      parentSessionId,
      turnScopeId,
      dialogProcessId: "workflow-child-dialog",
      presentationMessageId: "workflow-child-assistant",
      userId: "u-1",
      action: "send",
    };
    const events = [
      [TURN_EVENT.ACTION_ACCEPTED, TURN_PHASE.ACTION, TURN_STATE.ACTION_REQUESTING],
      [TURN_EVENT.PROCESSING_STARTED, TURN_PHASE.PROCESSING, TURN_STATE.PROCESSING],
      [TURN_EVENT.PROCESSING_COMPLETED, TURN_PHASE.COMPLETION, TURN_STATE.COMPLETION_REQUESTING],
      [TURN_EVENT.COMPLETED, TURN_PHASE.COMPLETION, TURN_STATE.COMPLETED],
    ];

    const applyEvent = ([eventType, phase, state], sequence) =>
      engine.applyTurnLifecycleEnvelope(
        createTurnLifecycleEnvelope({
          updatedAt: "2026-01-01T00:00:00.000Z",
          ...identity,
          eventId: `workflow-child-${sequence + 1}`,
          commandId: `workflow-child-command-${sequence + 1}`,
          eventType,
          phase,
          state,
          executionState: eventType === TURN_EVENT.COMPLETED ? "completed" : "sending",
          startedAt: thinkingStartedAt,
          finishedAt: eventType === TURN_EVENT.COMPLETED ? thinkingFinishedAt : "",
          occurredAt: eventType === TURN_EVENT.COMPLETED ? thinkingFinishedAt : thinkingStartedAt,
          revision: sequence + 1,
          sequence: sequence + 1,
          ...(eventType === TURN_EVENT.COMPLETED
            ? {
                completionCommitId: "workflow-child-completion",
                summaryVersion: 1,
                terminalStatus: { turnScopeId, status: "completed", reason: "run_completed" },
              }
            : {}),
        }),
      );
    for (const [sequence, event] of events.slice(0, -1).entries()) {
      expect((await applyEvent(event, sequence)).applied).toBe(true);
    }

    const terminalResult = applyEvent(events.at(-1), events.length - 1);
    await vi.waitFor(() => expect(releaseTerminalResolution).toBeTypeOf("function"));
    expect(
      selectTurnMessageRuntime(turnRuntimeRegistry.value, { sessionId, turnScopeId }),
    ).toMatchObject({
      terminal: "completed",
      running: false,
      startedAt: thinkingStartedAt,
      finishedAt: thinkingFinishedAt,
    });
    releaseTerminalResolution({
      protocolVersion: 2,
      eventType: "turn.terminal_resolved",
      generatedAt: "2026-11-01T00:00:00.000Z",
      commandId: "resolve-workflow-child",
      sessionId,
      turnScopeId,
      resolved: false,
      retryable: false,
      reason: "session_not_found",
    });
    await expect(terminalResult).resolves.toMatchObject({ applied: true });
    expect(terminalResolutionFetcher).toHaveBeenCalledOnce();
  });

  it("applies the real refresh terminal payload atomically when discovery races snapshot hydration", async () => {
    const sessionId = "3801ff60-0a8d-4dd8-903f-139febe37254";
    const turnScopeId = "client-turn:mryihoqc:3qrncu3i";
    const terminalTurn = turnRecordFixture({
      executionId: `agent:${turnScopeId}`,
      executionKind: "agent",
      sessionId,
      turnScopeId,
      presentationMessageId: `msg-${turnScopeId}`,
      dialogProcessId: "a31a2316-61b9-452b-af1d-4be302fc375d",
      commandId: `${turnScopeId}:completed`,
      action: "send",
      state: "completed",
      phase: "completion",
      executionState: "sending",
      revision: 4,
      sequence: 4,
      summaryVersion: 0,
      completionCommitId: `${turnScopeId}:completed`,
      terminalStatus: terminalStatusFixture("completed", {
        turnScopeId,
        dialogProcessId: "a31a2316-61b9-452b-af1d-4be302fc375d",
      }),
      failure: null,
      finalizeIntent: null,
      capabilities: { actionLocked: false, canStop: false },
    });
    let releaseResponse;
    const terminalResolutionFetcher = vi.fn(
      () =>
        new Promise((resolve) => {
          releaseResponse = (payload) => resolve(jsonResponse({ ok: true, ...payload }));
        }),
    );
    const onTerminalResolutionCommitted = vi.fn(() => {
      expect(sessions.value[0].aggregateVersion).toBe(7);
      expect(deps.requestTurnNavigation).toHaveBeenCalledWith({ sessionId, turnScopeId });
    });
    const { engine, turnRuntimeRegistry, sessions, deps } = createHarness({
      sessionId,
      deps: { authFetch: terminalResolutionFetcher, onTerminalResolutionCommitted },
    });

    const first = engine.resolveTurnTerminalState(sessionId, turnScopeId, terminalTurn);
    await vi.waitFor(() => expect(releaseResponse).toBeTypeOf("function"));
    expect(
      applyTurnLifecycleSnapshot(turnRuntimeRegistry.value, {
        protocolVersion: 1,
        eventType: "turn.snapshot",
        recovery: "none",
        commandId: "snapshot-refresh",
        userId: "u-1",
        sessionId,
        sequence: 4,
        activeTurnScopeId: "",
        activeTurn: null,
        recentTerminalTurns: [terminalTurn],
        replacedTurns: [],
        unchanged: false,
      }).applied,
    ).toBe(true);
    turnRuntimeRegistry.value = { ...turnRuntimeRegistry.value };
    releaseResponse({
      ok: true,
      protocolVersion: 2,
      eventType: "turn.terminal_resolved",
      commandId: "terminal-resolution:real:1",
      generatedAt: "2026-11-01T00:00:00.000Z",
      sessionId,
      turnScopeId,
      resolved: true,
      retryable: false,
      reason: "",
      retryAfterMs: 0,
      aggregateVersion: 7,
      turn: terminalTurn,
    });
    await expect(first).resolves.toMatchObject({ applied: true });

    const second = await engine.resolveTurnTerminalState(sessionId, turnScopeId, terminalTurn);
    expect(second).toMatchObject({ applied: true });
    expect(terminalResolutionFetcher).toHaveBeenCalledTimes(1);
    expect(onTerminalResolutionCommitted).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sessionId, turnScopeId, turn: terminalTurn }),
    );
    expect(sessions.value[0]).toMatchObject({ sessionId });
    expect(
      projectTurnRuntimeView(
        sessionId,
        selectTurnRuntimeByScope(turnRuntimeRegistry.value, sessionId, turnScopeId),
      ),
    ).toMatchObject({
      terminal: "completed",
      sending: false,
      canStop: false,
    });
  });

  it("commits backend terminal identity without promoting the optimistic Session", async () => {
    const localSessionId = "local-refresh-session";
    const sessionId = "3801ff60-0a8d-4dd8-903f-139febe37254";
    const turnScopeId = "client-turn:mryihoqc:3qrncu3i";
    const terminalResolutionFetcher = vi.fn(async () =>
      jsonResponse({
        ok: true,
        protocolVersion: 2,
        eventType: "turn.terminal_resolved",
        generatedAt: "2026-11-01T00:00:00.000Z",
        commandId: "terminal-resolution:identity-promotion",
        sessionId,
        turnScopeId,
        resolved: true,
        retryable: false,
        reason: "",
        retryAfterMs: 0,
        aggregateVersion: 1,
        turn: turnRecordFixture({
          sessionId,
          turnScopeId,
          state: "completed",
          revision: 4,
          sequence: 4,
          completionCommitId: `${turnScopeId}:completed`,
          terminalStatus: terminalStatusFixture("completed", {
            turnScopeId,
            dialogProcessId: "dp1",
          }),
          capabilities: { actionLocked: false, canStop: false },
        }),
      }),
    );
    const { engine, activeSessionId, sessions, turnRuntimeRegistry } = createHarness({
      sessionId: localSessionId,
      deps: { authFetch: terminalResolutionFetcher },
    });
    sessions.value[0].isLocal = true;
    sessions.value[0].messages = [{ turnScopeId }];

    const result = await engine.resolveTurnTerminalState(sessionId, turnScopeId, {
      revision: 4,
      sequence: 4,
    });

    expect(result).toMatchObject({ applied: true });
    expect(activeSessionId.value).toBe(localSessionId);
    expect(sessions.value[0]).toMatchObject({
      sessionId: localSessionId,
      isLocal: true,
    });
    expect(
      projectTurnRuntimeView(
        sessionId,
        selectTurnRuntimeByScope(turnRuntimeRegistry.value, sessionId, turnScopeId),
      ),
    ).toMatchObject({
      terminal: "completed",
      sending: false,
      canStop: false,
    });
  });

  it("commits one authoritative terminal response under the preallocated Session identity", async () => {
    const sessionId = "backend-refresh-e2e";
    const localSessionId = sessionId;
    const turnScopeId = "client-turn:refresh-e2e";
    const terminalResolutionFetcher = vi.fn(async () =>
      jsonResponse({
        ok: true,
        protocolVersion: 2,
        eventType: "turn.terminal_resolved",
        generatedAt: "2026-11-01T00:00:00.000Z",
        commandId: "terminal-resolution:refresh-e2e",
        sessionId,
        turnScopeId,
        resolved: true,
        retryable: false,
        reason: "",
        retryAfterMs: 0,
        aggregateVersion: 1,
        turn: turnRecordFixture({
          sessionId,
          turnScopeId,
          state: "completed",
          revision: 2,
          sequence: 2,
          dialogProcessId: "dp-refresh-e2e",
          completionCommitId: `${turnScopeId}:completed`,
          terminalStatus: terminalStatusFixture("completed", {
            turnScopeId,
            dialogProcessId: "dp-refresh-e2e",
          }),
          capabilities: { actionLocked: false, canStop: false },
        }),
      }),
    );
    const harness = createHarness({
      sessionId: localSessionId,
      deps: { authFetch: terminalResolutionFetcher },
    });
    harness.sessions.value[0].isLocal = true;
    harness.sessions.value[0].availability = "available";
    harness.sessions.value[0].aggregateVersion = 0;
    harness.sessions.value[0].messages = [
      { role: RoleEnum.ASSISTANT, turnScopeId, pending: true, attachments: [] },
    ];
    applyTurnRuntimeEvent(harness.turnRuntimeRegistry.value, {
      timestamp: 1767225600000,
      type: SESSION_RUN_EVENT.LOCAL_SEND_STARTED,
      sessionId: localSessionId,
      turnScopeId,
      dialogProcessId: "dp-refresh-e2e",
      source: "test",
    });
    harness.turnRuntimeRegistry.value = { ...harness.turnRuntimeRegistry.value };

    const fetchSessionDetail = vi.fn();
    const listActions = createSessionListActions({
      sessions: harness.sessions,
      activeSessionId: harness.activeSessionId,
      loadingSessions: { value: false },
      loadingSessionDetail: { value: false },
      turnRuntimeRegistry: harness.turnRuntimeRegistry,
      userId: { value: "u-1" },
      authFetch: vi.fn(),
      ensureConnected: vi.fn(() => true),
      getSessionsApi: vi.fn(async () =>
        sessionsSummaryResponse({
          userId: "u-1",
          updatedAt: "2026-07-24T05:42:15.485Z",
          sessions: [
            availableSummaryEntry({
              sessionId,
              title: sessionId,
              aggregateVersion: 1,
              messageCount: 1,
              updatedAt: "2026-07-24T05:42:15.485Z",
            }),
          ],
        }),
      ),
      deleteSessionApi: vi.fn(),
      renameSessionApi: vi.fn(),
      createConnectorPanelState: vi.fn(() => ({})),
      fetchSessionDetail,
      fetchRoutedSessionDetail: vi.fn(),
      applySessionDetail: vi.fn(),
      ownsReadableSnapshot: vi.fn(() => true),
      createLocalSession: vi.fn(),
      refreshSessionConnectorsAsync: vi.fn(),
      requestTurnNavigation: vi.fn(),
      onSessionDetailApplied: vi.fn(),
      translate: (key) => key,
      notify: vi.fn(),
    });

    await expect(listActions.fetchSessions(localSessionId, { silent: true })).resolves.toBe(true);
    expect(harness.activeSessionId.value).toBe(sessionId);
    expect(fetchSessionDetail).not.toHaveBeenCalled();

    const resolution = await harness.engine.resolveTurnTerminalState(sessionId, turnScopeId, {
      revision: 2,
      sequence: 2,
    });

    expect(resolution).toMatchObject({ applied: true });
    expect(terminalResolutionFetcher).toHaveBeenCalledTimes(1);
    expect(
      harness.turnRuntimeRegistry.value.sessions[sessionId]?.turns?.[turnScopeId],
    ).toMatchObject({
      terminalResolved: true,
    });
    expect(
      projectTurnRuntimeView(
        sessionId,
        selectTurnRuntimeByScope(harness.turnRuntimeRegistry.value, sessionId, turnScopeId),
      ),
    ).toMatchObject({
      terminal: "completed",
      sending: false,
      canStop: false,
    });
  });

  it("channel_state stopping/reconnecting/user_stopped remains a notification until terminal resolution", async () => {
    const stream = vi.fn(async (_payload, onEvent) => {
      emitChannelState(onEvent, "local-flight", "dp-flight", "stopping");
      emitChannelState(onEvent, "local-flight", "dp-flight", "reconnecting");
      emitChannelState(onEvent, "local-flight", "dp-flight", "user_stopped");
    });
    const { engine, activeSession, turnRuntimeRegistry } = createHarness({
      sessionId: "local-flight",
      stream,
    });

    await engine.send(SEND_REQUEST);

    const assistant = assistantMessage(activeSession);
    expect(assistant).not.toHaveProperty("terminalOutcome");
    expect(assistant).not.toHaveProperty("pending");
    expect(selectSessionTurnRuntime(turnRuntimeRegistry.value, "local-flight").sending).toBe(true);
  });

  it("channel_state stopping remains a message-level fact and does not replace the global action lock", async () => {
    const stream = vi.fn(async (_payload, onEvent) => {
      emitChannelState(onEvent, "local-stopping", "dp-stopping", "stopping");
    });
    const { engine, turnRuntimeRegistry } = createHarness({
      sessionId: "local-stopping",
      stream,
    });

    await engine.send(SEND_REQUEST);

    expect(selectSessionTurnRuntime(turnRuntimeRegistry.value, "local-stopping")).toMatchObject({
      sending: true,
      canStop: false,
    });
  });

  it("channel_state completed/error/no_conversation cannot overwrite terminal presentation", async () => {
    const stream = vi.fn(async (_payload, onEvent) => {
      emitChannelState(onEvent, "local-terminal", "dp-terminal", "completed");
      emitChannelState(onEvent, "local-terminal", "dp-terminal", "error");
      emitChannelState(onEvent, "local-terminal", "dp-terminal", "no_conversation");
    });
    const { engine, activeSession, sending, canStop, interactionSubmitting, deps } = createHarness({
      sessionId: "local-terminal",
      stream,
      pendingInteraction: {
        requestId: "req-terminal",
        sessionId: "local-terminal",
        dialogProcessId: "dp-terminal",
      },
      interactionSubmittingValue: true,
      deps: {
        clearPendingInteractionIfObsolete: vi.fn(() => true),
      },
    });

    await engine.send(SEND_REQUEST);

    const assistant = assistantMessage(activeSession);
    expect(assistant?.terminalOutcome).not.toBe("generated");
    expect(assistant).not.toHaveProperty("pending");
    expect(sending.value).toBe(true);
    expect(canStop.value).toBe(false);
    expect(interactionSubmitting.value).toBe(false);
    expect(deps.clearPendingInteraction).toHaveBeenCalled();
  });

  it("does not project a backend terminal onto an unreconciled local Session", async () => {
    const stream = vi.fn(async (_payload, onEvent) => {
      emitChannelState(onEvent, "backend-x", "dp-x", "completed", { seq: 2 });
    });
    const { engine, activeSession, sending, deps } = createHarness({
      sessionId: "local-x",
      stream,
    });

    await engine.send(SEND_REQUEST);

    expect(deps.authFetch).toHaveBeenCalledTimes(0);
    expect(sending.value).toBe(true);
    const assistant = assistantMessage(activeSession);
    expect(assistant).not.toHaveProperty("pending");
    expect(assistant?.channelState?.state).not.toBe(FrontendRunState.FRONTEND_COMPLETED);
    expect(assistant.terminalOutcome).not.toBe("generated");
  });

  it("terminal channel_state without an Authority event does not converge the Turn", async () => {
    const applySessionDetail = vi.fn(async () => {
      const assistant = assistantMessage(activeSession);
      assistant.content = "detail answer";
    });
    const stream = vi.fn(async (_payload, onEvent) => {
      emitChannelState(onEvent, "local-state-only", "dp-state-only", "completed", {
        seq: 2,
      });
    });
    const { engine, activeSession, sending } = createHarness({
      sessionId: "local-state-only",
      stream,
      deps: { applySessionDetail },
    });

    await expect(engine.send(SEND_REQUEST)).resolves.toBe(true);

    const assistant = assistantMessage(activeSession);
    expect(sending.value).toBe(true);
    expect(assistant?.content).not.toBe("detail answer");
    expect(applySessionDetail).not.toHaveBeenCalled();
  });

  it("projects a stream rejection as assistant error without resolving the Turn", async () => {
    const errorData = {
      error: "invalid tool input",
      sessionId: "s-error",
      dialogProcessId: "dp-error",
    };
    const stream = vi.fn(async () => {
      const error = new Error(errorData.error);
      error.data = errorData;
      throw error;
    });
    const applySessionDetail = vi.fn();
    const { engine, activeSession, sending, deps, turnRuntimeRegistry } = createHarness({
      sessionId: "s-error",
      stream,
      deps: { applySessionDetail },
    });

    await expect(engine.send(SEND_REQUEST)).resolves.toBe(false);

    const botMessage = assistantMessage(activeSession);
    expect(botMessage.dialogProcessId).not.toBe("dp-error");
    expect(botMessage).not.toHaveProperty("pending");
    expect(botMessage.error).toBe("invalid tool input");
    expect(applySessionDetail).not.toHaveBeenCalled();
    expect(deps.clearPendingInteraction).toHaveBeenCalled();
    expect(sending.value).toBe(false);
    const turns = Object.values(turnRuntimeRegistry.value.sessions["s-error"].turns);
    expect(turns).toHaveLength(1);
    expect(turns[0].commandPending).toBe(false);
    expect(turns[0].state).toBeFalsy();
    expect(turns[0].terminal).toBeFalsy();
    expect(turns[0].lifecycleObserved).not.toBe(true);
  });
});
