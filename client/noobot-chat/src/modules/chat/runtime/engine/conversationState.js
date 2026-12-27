/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  AGENT_CHANNEL_STATE,
  AGENT_CHANNEL_STATE_SCOPE,
  AGENT_COMMAND,
  isInFlightAgentChannelState,
  isTerminalAgentChannelState,
} from "@noobot/agent-transport-protocol";
import { RoleEnum } from "../../model/chatConstants.js";
import { isFinalizedAssistantMessage } from "../sessionRunStateMachine.js";
import { getMessageRole, getMessageTurnScopeId } from "../../model/messageIdentity.js";
import { logResendDebug, summarizeDebugMessage } from "../../../debug/loggers/resendDebugLogger.js";
import { text, isObjectLike, requireFunctionDependencies } from "@noobot/shared/value";

const MISSING_INTERACTION_PAYLOAD_WAIT_MS = 1200;

export function createChatEngineConversationState({
  activeSession,
  interactionSubmitting,
  pendingInteractionRequests,
  clearPendingInteraction,
  clearPendingInteractionIfObsolete,
  onConversationState,
  notify,
  translate,
}) {
  requireFunctionDependencies("createChatEngineConversationState", {
    clearPendingInteraction,
    clearPendingInteractionIfObsolete,
    onConversationState,
    notify,
    translate,
  });
  const missingInteractionPayloadTimers = new Map();

  function clearMissingInteractionPayloadTimer({ sessionId, turnScopeId }) {
    const timers = missingInteractionPayloadTimers.get(sessionId);
    if (!timers?.has(turnScopeId)) return;
    clearTimeout(timers.get(turnScopeId));
    timers.delete(turnScopeId);
    if (!timers.size) missingInteractionPayloadTimers.delete(sessionId);
  }

  function clearSessionTimers(sessionId) {
    const timers = missingInteractionPayloadTimers.get(sessionId);
    if (!timers) return;
    for (const timer of timers.values()) clearTimeout(timer);
    missingInteractionPayloadTimers.delete(sessionId);
  }

  function scheduleMissingInteractionPayloadFailure({ sessionId, turnScopeId }) {
    const hasPayload = () =>
      pendingInteractionRequests.value.some(
        (item) => item.sessionId === sessionId && item.turnScopeId === turnScopeId,
      );
    const timers = missingInteractionPayloadTimers.get(sessionId) ?? new Map();
    if (timers.has(turnScopeId) || hasPayload()) return;
    const timer = setTimeout(() => {
      clearMissingInteractionPayloadTimer({ sessionId, turnScopeId });
      if (hasPayload()) return;
      notify({ type: "error", message: translate("chat.interactionPayloadMissing") });
    }, MISSING_INTERACTION_PAYLOAD_WAIT_MS);
    timers.set(turnScopeId, timer);
    missingInteractionPayloadTimers.set(sessionId, timers);
  }

  function findTurnAssistantMessage(turnScopeId = "") {
    const messageList = activeSession.value.messages;
    for (let messageIndex = messageList.length - 1; messageIndex >= 0; messageIndex -= 1) {
      const messageItem = messageList[messageIndex];
      if (getMessageRole(messageItem) !== RoleEnum.ASSISTANT) continue;
      if (getMessageTurnScopeId(messageItem) === turnScopeId) return messageItem;
    }
    return null;
  }

  function applySessionChannelState({ state, sessionId }) {
    if (!isTerminalAgentChannelState(state)) return;
    clearSessionTimers(sessionId);
    clearPendingInteraction({ channelSessionId: sessionId });
    logResendDebug("conversationState.session.terminal", () => ({ state, sessionId }));
  }

  function applyTurnInFlightState(channelState, targetAssistantMessage) {
    const { state, sessionId, turnScopeId } = channelState;
    if (targetAssistantMessage && isFinalizedAssistantMessage(targetAssistantMessage)) {
      logResendDebug("conversationState.inFlight.skipFinalized", () => ({
        state,
        sessionId,
        turnScopeId,
        sourceEvent: channelState.sourceEvent,
        targetAssistantMessage: summarizeDebugMessage(targetAssistantMessage),
      }));
      return;
    }
    if (state === AGENT_CHANNEL_STATE.INTERACTION_PENDING) {
      interactionSubmitting.value = false;
      scheduleMissingInteractionPayloadFailure({ sessionId, turnScopeId });
    }
  }

  function applyTurnChannelState(channelState) {
    const { state, sessionId, turnScopeId } = channelState;
    const targetAssistantMessage = findTurnAssistantMessage(turnScopeId);
    logResendDebug("conversationState.target", () => ({
      state,
      sessionId,
      turnScopeId,
      targetAssistantMessage: summarizeDebugMessage(targetAssistantMessage),
    }));
    applyTurnInFlightState(channelState, targetAssistantMessage);
  }

  function applyConversationState(channelState) {
    const currentSession = activeSession.value;
    const applied =
      isObjectLike(currentSession) && channelState.sessionId === text(currentSession.sessionId);
    onConversationState({ source: "stream", ...channelState, applied });
    if (channelState.scope === AGENT_CHANNEL_STATE_SCOPE.SESSION) {
      applySessionChannelState(channelState);
      return;
    }
    if (isTerminalAgentChannelState(channelState.state)) {
      clearMissingInteractionPayloadTimer(channelState);
      return;
    }
    if (!isInFlightAgentChannelState(channelState.state)) return;
    if (channelState.sourceEvent === AGENT_COMMAND.INTERACTION_RESPONSE) {
      clearPendingInteractionIfObsolete({ requestId: channelState.requestId });
      if (channelState.state === AGENT_CHANNEL_STATE.SENDING)
        clearMissingInteractionPayloadTimer(channelState);
    }
    if (!applied) return;
    applyTurnChannelState(channelState);
  }

  function disposeConversationState() {
    for (const sessionId of missingInteractionPayloadTimers.keys()) clearSessionTimers(sessionId);
  }

  return {
    applyConversationState,
    clearMissingInteractionPayloadTimer,
    disposeConversationState,
  };
}
