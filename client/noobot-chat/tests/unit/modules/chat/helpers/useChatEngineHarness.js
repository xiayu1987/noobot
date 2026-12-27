/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed, ref } from "vue";
import { vi } from "vitest";
import {
  createTurnLifecycleEnvelope,
  createTurnReplacementCommit,
  SESSION_COMMAND,
  TURN_EVENT,
} from "@noobot/session-protocol";
import {
  AGENT_CHANNEL_STATE,
  AGENT_CHANNEL_STATE_SCOPE,
  createAgentChannelState,
  ROOT_PARENT_SESSION_ID,
} from "@noobot/agent-transport-protocol";
import { createTurnLifecycleEventEnvelope } from "@noobot/event-protocol";
import { useChatEngine } from "../../../../../src/modules/chat/composables/useChatEngine.js";
import { RoleEnum, StreamEventEnum } from "../../../../../src/modules/chat/model/chatConstants.js";
import { SESSION_RUN_EVENT } from "../../../../../src/modules/chat/runtime/sessionRunStateMachine.js";
import {
  applyTurnLifecycleEnvelope,
  applyTurnRuntimeEvent,
  applyTurnTerminalResolution,
  createTurnRuntimeRegistryState,
  selectCurrentTurnRuntime,
  selectSessionTurnRuntime,
} from "../../../../../src/modules/chat/runtime/run-state-machine/turnRuntimeRegistry.js";
import { projectTurnRuntimeToMessages } from "../../../../../src/modules/chat/runtime/engine/turnProjectionStore.js";
import { text } from "@noobot/shared/value";
import { createSessionMessageView } from "../../../../../src/modules/chat/runtime/session/messageView.js";
import { terminalStatusFixture } from "./terminalStatusFixture.js";
import { turnRecordFixture } from "./turnRecordFixture.js";
import { jsonResponse, rejectUnexpectedRequest } from "../../../helpers/jsonResponse.js";
import { createTurnReplaceResponse } from "@noobot/session-protocol/session-mutation-response";
import { mutationSuccessResponse } from "../../../helpers/sessionDetailFixture.js";

const terminalResolutionFromUrl = (
  url,
  state = "completed",
  { revision = 2, sequence = revision, turnTiming = {} } = {},
) => {
  const match = String(url).match(/\/session\/[^/]+\/([^/]+)\/turns\/([^/]+)\/terminal/);
  const sessionId = decodeURIComponent(match?.[1] || "");
  const turnScopeId = decodeURIComponent(match?.[2] || "");
  const completionCommitId = `commit:${sessionId}:${turnScopeId}:${revision}`;
  const failure = state.endsWith("_failed")
    ? { code: "terminal_failure", retryable: false, message: "terminal failure" }
    : null;
  return {
    protocolVersion: 2,
    eventType: "turn.terminal_resolved",
    generatedAt: "2026-11-01T00:00:00.000Z",
    commandId: `resolve:${sessionId}:${turnScopeId}`,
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
      dialogProcessId: `dp-${turnScopeId}`,
      state,
      revision,
      sequence,
      completionCommitId,
      summaryVersion: 1,
      failure,
      ...turnTiming,
      terminalStatus: terminalStatusFixture(state, {
        turnScopeId,
        dialogProcessId: `dp-${turnScopeId}`,
      }),
    }),
  };
};

vi.mock("../../../../../src/shared/i18n/useLocale", () => ({
  useLocale: () => ({
    locale: ref("zh-CN"),
    translate: (key) => key,
  }),
}));

export const makeSession = (id, overrides = {}) => ({
  sessionId: id,
  parentSessionId: ROOT_PARENT_SESSION_ID,
  aggregateVersion: 0,
  title: "chat.newSession",
  loaded: false,
  messages: [],
  rawMessages: [],
  sessionDocs: [],
  connectorPanelState: { selectedConnectorIds: [], connectors: [] },
  messageCount: 0,
  lastMessage: null,
  updatedAt: "",
  ...overrides,
});

export function makeTurnReplacementBody({
  commandId,
  sessionId,
  aggregateVersion,
  replacedTurnScopeIds,
  replacementUser,
  replacementDialogProcessId,
}) {
  const message = {
    ...replacementUser,
    sessionId,
    parentSessionId: "",
    dialogProcessId: replacementDialogProcessId,
  };
  const turnReplacement = createTurnReplacementCommit({
    commandId,
    sessionId,
    committedAggregateVersion: aggregateVersion,
    replacedTurnScopeIds,
    replacementDialogProcessId,
    replacementTurnScopeId: replacementUser.turnScopeId,
    replacementUserMessageUid: replacementUser.messageUid,
    requestHash: `test-request:${commandId}`,
    committedAt: "2026-07-31T00:00:00.000Z",
  });
  return {
    commandId,
    committedAggregateVersion: aggregateVersion,
    deduplicated: false,
    sessionId,
    generation: 10,
    displayMessages: [{ ...message, sessionOrdinal: 1 }],
    turnReplacement,
    projection: {
      kind: "commit",
      generation: 10,
      receipt: {
        commandId,
        type: SESSION_COMMAND.TURN_REPLACE,
        requestHash: turnReplacement.requestHash,
        aggregateVersion,
        committedAt: turnReplacement.committedAt,
        result: { turnReplacement },
      },
      baseAggregateVersion: aggregateVersion - 1,
      messageSuffix: { firstOrdinal: 1, previousMessageCount: 1 },
      metadata: { sessionId, parentSessionId: "", aggregateVersion },
      lifecycleHead: { sequence: 0, activeTurnScopeId: "" },
      messages: [{ ordinal: 1, turnOrdinal: 1, message }],
      turns: replacedTurnScopeIds.map((key) => ({ key, value: null })),
      replacements: [],
      timings: [],
    },
  };
}

export function makeTurnReplacementResponse(input) {
  const { deduplicated, sessionId, generation, projection, displayMessages } =
    makeTurnReplacementBody(input);
  return mutationSuccessResponse(
    createTurnReplaceResponse({ deduplicated, sessionId, generation, projection, displayMessages }),
  );
}

export function applyMainEntryMessages(readActiveSession) {
  return vi.fn((response) => {
    const session = readActiveSession().value;
    if (!session || session.sessionId !== response.sessionId) return false;
    const deletedScopes = new Set(
      response.projection.turns.filter(({ value }) => value === null).map(({ key }) => key),
    );
    session.messages = [
      ...session.messages.filter((message) => !deletedScopes.has(message.turnScopeId)),
      ...response.displayMessages,
    ];
    session.aggregateVersion = response.committedAggregateVersion;
    return true;
  });
}

export const makeMessage = (role, content = "", attachments = []) => ({
  role,
  content,
  attachments,
  pending: false,
  terminalOutcome: "",
  realtimeLogs: [],
  executionLogTotal: 0,
  tool_calls: [],
});

let currentStreamTurnScopeId = "";

export const createHarness = ({
  sessionId,
  stream,
  pendingInteraction = null,
  interactionSubmittingValue = false,
  terminalResolutionState = "completed",
  terminalResolutionRevision = 2,
  terminalResolutionSequence = terminalResolutionRevision,
  terminalResolutionTurnTiming = {},
  deps = {},
} = {}) => {
  const activeSessionId = ref(sessionId);
  const sessions = ref([makeSession(sessionId)]);
  const activeSession = computed({
    get: () =>
      sessions.value.find((item) =>
        [item?.id, item?.sessionId, item?.sessionId].includes(activeSessionId.value),
      ) || null,
    set: (value) => {
      const index = sessions.value.findIndex((item) =>
        [item?.id, item?.sessionId, item?.sessionId].includes(activeSessionId.value),
      );
      if (index < 0) sessions.value.push(value);
      else sessions.value[index] = value;
    },
  });
  const turnRuntimeRegistry = ref(createTurnRuntimeRegistryState());
  const runtimeView = computed(() =>
    selectSessionTurnRuntime(turnRuntimeRegistry.value, activeSessionId.value),
  );
  const sending = computed(() => runtimeView.value.sending);
  const canStop = computed(() => runtimeView.value.canStop);
  const activeTurnRuntime = computed(() => {
    return selectCurrentTurnRuntime(turnRuntimeRegistry.value, activeSessionId.value);
  });
  const input = ref("hello");
  const uploadFiles = ref([]);
  const pendingInteractionRequest = ref(pendingInteraction);
  const interactionSubmitting = ref(interactionSubmittingValue);
  const commitTurnRuntimeEvent = (event) => {
    const registry = turnRuntimeRegistry.value;
    const result = applyTurnRuntimeEvent(registry, event);
    if (result?.applied !== false) {
      turnRuntimeRegistry.value = { ...registry };
      projectTurnRuntimeToMessages({
        sessions,
        turnRuntimeRegistry,
        turn: result?.turn || event,
      });
    }
    return result;
  };
  const commitTurnLifecycleEnvelope = (envelope) => {
    const registry = turnRuntimeRegistry.value;
    const result = applyTurnLifecycleEnvelope(registry, envelope);
    if (result?.applied !== false) {
      turnRuntimeRegistry.value = { ...registry };
    }
    return result;
  };
  const commitTurnTerminalResolution = (response) => {
    const registry = turnRuntimeRegistry.value;
    const result = applyTurnTerminalResolution(registry, response);
    if (result?.applied !== false) {
      turnRuntimeRegistry.value = { ...registry };
      projectTurnRuntimeToMessages({
        sessions,
        turnRuntimeRegistry,
        turn: result?.turn || response?.turn || response,
      });
    }
    return result;
  };

  const messageView = createSessionMessageView({
    sessions,
    activeSession,
    activeSessionId,
    userId: ref("u-1"),
    isImageMime: () => false,
  });
  const appendMessage = vi.fn(messageView.appendMessage);
  const findMessageByViewKey = vi.fn(messageView.findMessageByViewKey);
  const upsertCanonicalAssistantMessage = vi.fn(messageView.upsertCanonicalAssistantMessage);

  const defaultDeps = {
    userId: ref("u-1"),
    allowUserInteraction: ref(true),
    safeConfirm: ref(true),
    safeConfirmLevel: ref("low"),
    sanitizeOutput: ref(true),
    streamOutput: ref(false),
    botScenario: ref(""),
    selectedModel: ref(""),
    memoryModel: ref(""),
    pluginModelConfig: ref({}),
    frontendThresholdsEnabled: ref(false),
    summaryPolicy: ref({}),
    selectedPlugins: ref([]),
    isImageMime: () => false,
    requestTurnNavigation: vi.fn(),
    activeSession,
    activeSessionId,
    turnRuntimeRegistry,
    applyTurnRuntimeEvent: commitTurnRuntimeEvent,
    applyTurnLifecycleEnvelope: commitTurnLifecycleEnvelope,
    commitTurnTerminalResolution,
    onTerminalResolutionCommitted: vi.fn(),
    input,
    uploadFiles,
    clearUploads: vi.fn(),
    serializeAttachments: vi.fn(async () => []),
    appendMessage,
    findMessageByViewKey,
    findSession: messageView.findSession,
    findMessagesByPresentationId: messageView.findMessagesByPresentationId,
    findUserMessageForCommit: messageView.findUserMessageForCommit,
    materializeTurnPresentation: messageView.materializeTurnPresentation,
    upsertCanonicalAssistantMessage,
    makeViewMessage: messageView.makeViewMessage,
    applySessionDetail: vi.fn(),
    applySessionMutation: vi.fn(),
    refreshSessionConnectorsAsync: vi.fn(),
    connectorTypeSet: new Set(),
    upsertConnectedConnectorInPanelState: vi.fn(),
    pendingInteractionRequest,
    pendingInteractionRequests: computed(() => [pendingInteractionRequest.value].filter(Boolean)),
    interactionSubmitting,
    clearPendingInteraction: vi.fn(() => {
      pendingInteractionRequest.value = null;
      interactionSubmitting.value = false;
    }),
    clearPendingInteractionIfObsolete: vi.fn(),
    setPendingInteractionRequest: vi.fn(),
    onConversationState: vi.fn(),
    chatWebSocketClient: {
      stream: stream
        ? vi.fn(async (payload, onEvent) => {
            currentStreamTurnScopeId = text(payload?.identity?.turnScopeId);
            try {
              return await stream(payload, onEvent);
            } finally {
              currentStreamTurnScopeId = "";
            }
          })
        : vi.fn(),
      requestStop: vi.fn(),
      cancelStreamForTurn: vi.fn(),
      clearLastReceivedSeqMap: vi.fn(),
      dispose: vi.fn(),
    },
    sessionLogWebSocketClient: { log: vi.fn() },
    deleteSessionMessagesFromApi: vi.fn(rejectUnexpectedRequest),
    replaceSessionTurnApi: vi.fn(rejectUnexpectedRequest),
    monotonicActionStopTimeoutMs: 20,
    monotonicActionStopPollIntervalMs: 5,
    removeWorkflowOwnersForReplacedTurns: vi.fn(() => ({
      removedWorkflowRunIds: [],
      removedSessionIds: [],
    })),
    ensureConnected: vi.fn(() => true),
    notify: vi.fn(),
    authFetch: vi.fn(async (url) =>
      jsonResponse({
        ok: true,
        ...terminalResolutionFromUrl(url, terminalResolutionState, {
          revision: terminalResolutionRevision,
          sequence: terminalResolutionSequence,
          turnTiming: terminalResolutionTurnTiming,
        }),
      }),
    ),
  };

  const resolvedDeps = { ...defaultDeps, ...deps };
  const engine = useChatEngine(resolvedDeps);

  return {
    engine,
    deps: resolvedDeps,
    activeSession,
    activeSessionId,
    sessions,
    sending,
    canStop,
    activeTurnRuntime,
    turnRuntimeRegistry,
    input,
    uploadFiles,
    pendingInteractionRequest,
    interactionSubmitting,
    appendMessage,
  };
};

export const activateRuntimeTurn = ({
  turnRuntimeRegistry,
  sessionId,
  turnScopeId,
  dialogProcessId,
  parentSessionId = "",
  userId = "u-1",
  commandId = `send:${turnScopeId}`,
  presentationMessageId = `message:${turnScopeId}`,
  revision = 1,
  sequence = 1,
}) => {
  const registry = turnRuntimeRegistry.value;
  applyTurnRuntimeEvent(registry, {
    timestamp: 1767225600000,
    type: SESSION_RUN_EVENT.LOCAL_SEND_REQUEST_STARTED,
    sessionId,
    turnScopeId,
  });
  applyTurnLifecycleEnvelope(
    registry,
    createTurnLifecycleEnvelope({
      occurredAt: "2026-01-01T00:00:00.000Z",
      startedAt: "2026-01-01T00:00:00.000Z",
      finishedAt: "",
      updatedAt: "2026-01-01T00:00:00.000Z",
      eventType: "turn.action_accepted",
      eventId: `accepted:${sessionId}:${turnScopeId}:${revision}`,
      commandId,
      userId,
      sessionId,
      parentSessionId,
      turnScopeId,
      presentationMessageId,
      dialogProcessId,
      revision,
      sequence,
      phase: "action",
      state: "action_requesting",
      action: "send",
      executionState: "accepted",
      capabilities: { actionLocked: true, canStop: false },
    }),
  );
  applyTurnLifecycleEnvelope(
    registry,
    createTurnLifecycleEnvelope({
      occurredAt: "2026-01-01T00:00:00.000Z",
      startedAt: "2026-01-01T00:00:00.000Z",
      finishedAt: "",
      updatedAt: "2026-01-01T00:00:00.000Z",
      eventType: "turn.processing_started",
      eventId: `processing:${sessionId}:${turnScopeId}:${revision + 1}`,
      commandId,
      userId,
      sessionId,
      parentSessionId,
      turnScopeId,
      presentationMessageId,
      dialogProcessId,
      revision: revision + 1,
      sequence: sequence + 1,
      phase: "processing",
      state: "processing",
      action: "send",
      executionState: "sending",
      capabilities: { actionLocked: true, canStop: true },
    }),
  );
  turnRuntimeRegistry.value = { ...registry };
};

export const assistantMessage = (activeSession) =>
  activeSession.value.messages.find((message) => message.role === RoleEnum.ASSISTANT);

export const emitChannelState = (onEvent, sessionId, dialogProcessId, state, data = {}) => {
  const timestampMs = Date.now();
  const sessionScoped = state === AGENT_CHANNEL_STATE.NO_CONVERSATION;
  const channelState = createAgentChannelState({
    scope: sessionScoped ? AGENT_CHANNEL_STATE_SCOPE.SESSION : AGENT_CHANNEL_STATE_SCOPE.TURN,
    sessionId,
    state,
    sourceEvent: data.sourceEvent ?? (sessionScoped ? "init" : TURN_EVENT.PROCESSING_STARTED),
    seq: data.seq ?? 1,
    createdAtMs: timestampMs,
    updatedAtMs: timestampMs,
    ...(sessionScoped
      ? {}
      : {
          turnScopeId: data.turnScopeId ?? currentStreamTurnScopeId,
          dialogProcessId,
          requestId: data.requestId,
        }),
  });
  onEvent({ event: StreamEventEnum.CHANNEL_STATE, data: channelState });
};

export const serverTurnSource = (payload, dialogProcessId) => ({
  sessionId: payload.identity.sessionId,
  turnScopeId: payload.identity.turnScopeId,
  presentationMessageId: payload.presentation.presentationMessageId,
  dialogProcessId,
});

export const AUTHORITY_TURN_STARTED_AT = "2026-01-01T00:00:00.000Z";
export const AUTHORITY_TURN_FINISHED_AT = "2026-01-01T00:00:07.000Z";

const lifecycleEvent = (fields) =>
  createTurnLifecycleEventEnvelope(createTurnLifecycleEnvelope(fields), {
    producer: { type: "test", id: "use-chat-engine-harness" },
  });

export const emitAuthorityProcessing = (onEvent, source) => {
  const {
    sessionId,
    turnScopeId,
    dialogProcessId,
    userId = "u-1",
    commandId = `send:${turnScopeId}`,
    presentationMessageId = `message:${turnScopeId}`,
  } = source;
  const emit = (data) => onEvent({ event: StreamEventEnum.TURN_LIFECYCLE, data });
  emit(
    lifecycleEvent({
      eventType: "turn.action_accepted",
      updatedAt: "2026-01-01T00:00:00.000Z",
      startedAt: AUTHORITY_TURN_STARTED_AT,
      finishedAt: "",
      occurredAt: "2026-01-01T00:00:00.000Z",
      eventId: `accepted:${sessionId}:${turnScopeId}`,
      commandId,
      userId,
      sessionId,
      parentSessionId: "",
      turnScopeId,
      presentationMessageId,
      dialogProcessId,
      revision: 1,
      sequence: 1,
      phase: "action",
      state: "action_requesting",
      action: "send",
      executionState: "accepted",
      capabilities: { actionLocked: true, canStop: false },
    }),
  );
  emit(
    lifecycleEvent({
      eventType: "turn.processing_started",
      updatedAt: "2026-01-01T00:00:00.000Z",
      startedAt: AUTHORITY_TURN_STARTED_AT,
      finishedAt: "",
      occurredAt: "2026-01-01T00:00:00.000Z",
      eventId: `processing:${sessionId}:${turnScopeId}`,
      commandId,
      userId,
      sessionId,
      parentSessionId: "",
      turnScopeId,
      presentationMessageId,
      dialogProcessId,
      revision: 2,
      sequence: 2,
      phase: "processing",
      state: "processing",
      action: "send",
      executionState: "sending",
      capabilities: { actionLocked: true, canStop: true },
    }),
  );
};

export const emitAuthorityCompletionRequested = (onEvent, source) => {
  const {
    sessionId,
    turnScopeId,
    dialogProcessId,
    userId = "u-1",
    commandId = `send:${turnScopeId}`,
    presentationMessageId = `message:${turnScopeId}`,
  } = source;
  onEvent({
    event: StreamEventEnum.TURN_LIFECYCLE,
    data: lifecycleEvent({
      eventType: "turn.processing_completed",
      updatedAt: "2026-01-01T00:00:00.000Z",
      startedAt: AUTHORITY_TURN_STARTED_AT,
      finishedAt: "",
      occurredAt: "2026-01-01T00:00:00.000Z",
      eventId: `completion-requested:${sessionId}:${turnScopeId}`,
      commandId,
      userId,
      sessionId,
      parentSessionId: "",
      turnScopeId,
      presentationMessageId,
      dialogProcessId,
      revision: 3,
      sequence: 3,
      phase: "completion",
      state: "completion_requesting",
      action: "send",
      executionState: "completing",
      capabilities: { actionLocked: true, canStop: false },
    }),
  });
};

export const emitAuthorityTerminal = (onEvent, source) => {
  const {
    sessionId,
    turnScopeId,
    dialogProcessId,
    userId = "u-1",
    commandId = `send:${turnScopeId}`,
    presentationMessageId = `message:${turnScopeId}`,
    state = "completed",
    sequence = 3,
    revision = 3,
    failure = null,
  } = source;
  onEvent({
    event: StreamEventEnum.TURN_LIFECYCLE,
    data: lifecycleEvent({
      updatedAt: "2026-01-01T00:00:00.000Z",
      startedAt: AUTHORITY_TURN_STARTED_AT,
      finishedAt: AUTHORITY_TURN_FINISHED_AT,
      occurredAt: AUTHORITY_TURN_FINISHED_AT,
      eventType:
        state === "stop_completed"
          ? "turn.stop_completed"
          : failure
            ? "turn.failed"
            : "turn.completed",
      eventId: `terminal:${sessionId}:${turnScopeId}:${sequence}`,
      commandId,
      userId,
      sessionId,
      parentSessionId: "",
      turnScopeId,
      presentationMessageId,
      dialogProcessId,
      revision,
      sequence,
      phase: state === "stop_completed" ? "stop" : "completion",
      state,
      action: state === "stop_completed" ? "stop" : "send",
      executionState: "completed",
      completionCommitId: `commit:${sessionId}:${turnScopeId}:${revision}`,
      summaryVersion: revision,
      failure,
      capabilities: { actionLocked: false, canStop: false },
    }),
  });
};
