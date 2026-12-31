/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { getMessageRole } from "../../model/messageIdentity.js";
import { messageOwnsTurn } from "../engine/turnIdentity.js";
import {
  AGENT_CHANNEL_STATE,
  FrontendRunState,
  MESSAGE_IN_FLIGHT_CHANNEL_STATES,
  MESSAGE_TERMINAL_OUTCOME,
  SESSION_RUN_MESSAGE_RUNTIME_ACTION,
  SESSION_RUN_MESSAGE_RUNTIME_MARK,
  SESSION_RUN_MESSAGE_RUNTIME_REASON,
} from "./constants.js";
import { createInitialSessionRunState, isInFlightSessionRunState } from "./core.js";
import { normalizeState, trim } from "./normalize.js";
import { isTerminalRunState, resolveStateTerminalOutcome } from "./terminalOutcome.js";
import { isPlainObject } from "@noobot/shared/value";

const MESSAGE_RUNNING_CHANNEL_STATES = Object.freeze([
  FrontendRunState.PROCESSING,
  AGENT_CHANNEL_STATE.SENDING,
  AGENT_CHANNEL_STATE.RECONNECTING,
  AGENT_CHANNEL_STATE.INTERACTION_PENDING,
  FrontendRunState.RESEND_REPLACING_TURN,
  FrontendRunState.RESEND_STREAMING,
  FrontendRunState.FRONTEND_COMPLETION_REQUESTING,
  FrontendRunState.USER_STOPPING,
]);

export function isFinalizedAssistantMessage(messageItem) {
  if (getMessageRole(messageItem) !== "assistant") return false;
  return (
    messageItem.pending !== true &&
    isTerminalRunState(getMessageRuntimeChannelState(messageItem).state)
  );
}

function snapshotOwnsAssistant(stateSnapshot, messageItem, activeSession) {
  return (
    Boolean(stateSnapshot.sessionId) &&
    activeSession.sessionId === stateSnapshot.sessionId &&
    getMessageRole(messageItem) === "assistant" &&
    messageOwnsTurn(messageItem, stateSnapshot)
  );
}

export function resolveSessionRunStateForMessage({
  stateSnapshot = createInitialSessionRunState(),
  messageItem = {},
  activeSession,
} = {}) {
  const normalizedState = normalizeState(stateSnapshot?.state);
  if (!isInFlightSessionRunState(normalizedState)) return null;
  return snapshotOwnsAssistant(stateSnapshot, messageItem, activeSession) ? stateSnapshot : null;
}

function buildSessionRunMessageRuntimeKey(stateItem = {}) {
  return [
    stateItem?.state,
    stateItem?.sessionId,
    stateItem?.dialogProcessId,
    stateItem?.turnScopeId,
    stateItem?.createdAtMs,
  ]
    .map((item) => trim(item).replaceAll("|", "/"))
    .join("|");
}

export function getMessageRuntimeChannelState(messageItem = {}) {
  const channelState = messageItem?.channelState;
  if (!isPlainObject(channelState)) return {};
  return { ...channelState, state: normalizeState(channelState.state) };
}

const EMPTY_TURN_RUNTIME = Object.freeze({
  state: "",
  backendState: "",
  displayState: "",
  startedAt: "",
  finishedAt: "",
  thinkingFinishedAt: "",
  modelLoopRound: null,
});

export function resolveTurnRuntimeView({ messageItem = {}, runtime } = {}) {
  const channelState = getMessageRuntimeChannelState(messageItem);
  const state = normalizeState(runtime === undefined ? channelState.state : runtime.state);
  const timing = runtime === undefined ? EMPTY_TURN_RUNTIME : runtime;
  const pending = messageItem?.pending === true;
  const terminal = isTerminalRunState(state);
  const running =
    !terminal &&
    ((runtime === undefined && pending) || MESSAGE_RUNNING_CHANNEL_STATES.includes(state));
  const inFlightAssistant =
    getMessageRole(messageItem) === "assistant" &&
    (running || (!terminal && MESSAGE_IN_FLIGHT_CHANNEL_STATES.includes(state)));
  return {
    state,
    displayState: timing.displayState,
    channelState,
    pending,
    running,
    terminal,
    inFlightAssistant,
    startedAt: timing.startedAt,
    finishedAt: timing.finishedAt,
    thinkingFinishedAt: timing.thinkingFinishedAt,
    modelLoopRound: timing.modelLoopRound,
  };
}

export function resolveSessionRunMessageRuntimeView(messageItem = {}) {
  return resolveTurnRuntimeView({ messageItem });
}

export function isMessageRunning(messageItem = {}) {
  return resolveSessionRunMessageRuntimeView(messageItem).running;
}

export function isMessageInFlightAssistant(messageItem = {}) {
  return resolveSessionRunMessageRuntimeView(messageItem).inFlightAssistant;
}

function buildInFlightMessageRuntimePatch(stateItem = {}) {
  const channelState = {
    state: normalizeState(stateItem?.backendState) || normalizeState(stateItem?.state),
    sourceEvent: trim(stateItem?.sourceEvent),
  };
  return {
    [SESSION_RUN_MESSAGE_RUNTIME_MARK]: buildSessionRunMessageRuntimeKey(stateItem),
    pending: true,
    channelState,
  };
}

function terminalMessageEffect(state, sourceEvent, terminalOutcome) {
  return {
    action: SESSION_RUN_MESSAGE_RUNTIME_ACTION.PATCH_MESSAGE,
    reason: SESSION_RUN_MESSAGE_RUNTIME_REASON.RUNTIME_STATE_NO_LONGER_MATCHES,
    patch: {
      clearRuntimeMark: true,
      pending: false,
      channelState: { state, sourceEvent },
      terminalOutcome,
    },
  };
}

export function resolveSessionRunMessageRuntimePatch({
  stateSnapshot = createInitialSessionRunState(),
  messageItem = {},
  activeSession,
} = {}) {
  if (!snapshotOwnsAssistant(stateSnapshot, messageItem, activeSession)) {
    return { action: SESSION_RUN_MESSAGE_RUNTIME_ACTION.NONE };
  }
  const state = normalizeState(stateSnapshot.state);
  const outcome = resolveStateTerminalOutcome(state);
  if (
    outcome === MESSAGE_TERMINAL_OUTCOME.STOPPED ||
    normalizeState(stateSnapshot.backendState) === AGENT_CHANNEL_STATE.USER_STOPPED
  ) {
    return terminalMessageEffect(
      AGENT_CHANNEL_STATE.USER_STOPPED,
      stateSnapshot.sourceEvent,
      MESSAGE_TERMINAL_OUTCOME.STOPPED,
    );
  }
  if (isInFlightSessionRunState(state)) {
    if (isFinalizedAssistantMessage(messageItem)) {
      return { action: SESSION_RUN_MESSAGE_RUNTIME_ACTION.NONE };
    }
    return {
      action: SESSION_RUN_MESSAGE_RUNTIME_ACTION.PATCH_MESSAGE,
      reason: SESSION_RUN_MESSAGE_RUNTIME_REASON.IN_FLIGHT_MATCH,
      stateItem: stateSnapshot,
      patch: buildInFlightMessageRuntimePatch(stateSnapshot),
    };
  }
  if (
    outcome === MESSAGE_TERMINAL_OUTCOME.FAILED ||
    (state === FrontendRunState.FRONTEND_COMPLETED && stateSnapshot.lifecycleObserved === true)
  ) {
    return terminalMessageEffect(state, stateSnapshot.sourceEvent, outcome);
  }
  return { action: SESSION_RUN_MESSAGE_RUNTIME_ACTION.NONE };
}
