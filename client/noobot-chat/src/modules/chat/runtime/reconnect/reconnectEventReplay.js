/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { StreamEventEnum } from "../../model/chatConstants.js";
import { EVENT_FAMILY, getEventFamily } from "@noobot/event-protocol";
import { AGENT_COMMAND } from "@noobot/agent-transport-protocol";
import { normalizeReplayCacheKey } from "./replayCache.js";
import { normalizeTurnTransportEnvelope } from "../engine/turnTransportEnvelope.js";
import { logStateMachineDebug } from "../../../debug/loggers/stateMachineLogger.js";
import { logThinkingReplayDebug } from "../../../debug/loggers/thinkingReplayDebugLogger.js";

function projectChannelState(data, applyConversationState) {
  if (data?.sourceEvent === AGENT_COMMAND.INTERACTION_RESPONSE) {
    applyConversationState(data);
    return { applied: true, reason: "interaction_response_projected" };
  }
  return { applied: false, reason: "transport_channel_state_ignored" };
}

export async function applyReconnectEventReplay({
  event: incomingEvent,
  data: incomingData,
  channelSessionId,
  replayCache,
  isCurrentActiveSession,
  consumeReplayCacheForSession,
  applyReconnectMessagesToActiveSession,
  applyTurnLifecycleEnvelope,
  applyExecutionSnapshot,
  applyExecutionChildren,
  applyExecutionTree,
  applyWorkflowRuntimeEvent,
  applyRuntimeStreamEvent,
  applyPendingInteraction,
  applyConversationState,
  applySubSessionReplayMessages,
  onAttachmentLifecycle,
  isDeletedTurn,
}) {
  const {
    event: replayEvent,
    data,
    protocolEnvelope,
    family,
    rejected,
  } = normalizeTurnTransportEnvelope({ event: incomingEvent, data: incomingData });
  if (replayEvent === StreamEventEnum.CHANNEL_STATE) {
    return projectChannelState(data, applyConversationState);
  }
  if (!protocolEnvelope) {
    const errors = rejected ? rejected.errors : ["non_protocol_replay_event"];
    logThinkingReplayDebug("frontend.thinkingReplay.replayEventRejected", () => ({
      protocolEvent: replayEvent,
      reason: "unsupported_replay_event",
      errors,
    }));
    return { applied: false, reason: "unsupported_replay_event", errors };
  }
  const replaySessionId = protocolEnvelope.identity.sessionId;
  const replayTurnScopeId = protocolEnvelope.identity.turnScopeId;
  logStateMachineDebug("stateMachine.reconnect.event.received", () => ({
    sessionId: replaySessionId,
    turnScopeId: replayTurnScopeId,
    protocolEvent: replayEvent,
    commandId: protocolEnvelope.causality.commandId,
    sequence: protocolEnvelope.ordering.sequence,
  }));
  if (isDeletedTurn({ sessionId: replaySessionId, turnScopeId: replayTurnScopeId })) {
    logThinkingReplayDebug("frontend.thinkingReplay.replayEventRejected", () => ({
      sessionId: replaySessionId,
      turnScopeId: replayTurnScopeId,
      protocolEvent: replayEvent,
      reason: "deleted_turn_tombstoned",
    }));
    return { applied: false, reason: "deleted_turn_tombstoned" };
  }
  if (family === EVENT_FAMILY.MESSAGE_TIMELINE) {
    const envelope = protocolEnvelope;
    if (envelope.payload.workflowRunId && envelope.payload.nodeExecutionId) {
      return applySubSessionReplayMessages([envelope], {
        rootSessionId: envelope.payload.parentSessionId,
        dialogProcessId: envelope.payload.dialogProcessId,
        turnScopeId: replayTurnScopeId,
      });
    }
    const { sessionId, turnScopeId } = envelope.identity;
    if (isCurrentActiveSession(sessionId)) {
      await consumeReplayCacheForSession(sessionId);
      await applyReconnectMessagesToActiveSession([envelope], {
        turnScopeId,
      });
      return { applied: true, reason: "message_event_replayed" };
    }
    const replayKey = normalizeReplayCacheKey(sessionId, turnScopeId);
    if (!replayCache[sessionId]) replayCache[sessionId] = {};
    if (!replayCache[sessionId][replayKey]) replayCache[sessionId][replayKey] = [];
    replayCache[sessionId][replayKey].push(envelope);
    return { applied: false, reason: "message_event_cached" };
  }
  if (family === EVENT_FAMILY.WORKFLOW_RUNTIME) {
    return applyWorkflowRuntimeEvent(protocolEnvelope, { source: "reconnect" });
  }
  if (getEventFamily(family).sessionArtifact === true) {
    return applyRuntimeStreamEvent(protocolEnvelope, { source: "reconnect" });
  }
  if (family === EVENT_FAMILY.INTERACTION_REQUEST) {
    await applyPendingInteraction(data, { channelSessionId });
    return { applied: true, reason: "interaction_request_projected" };
  }
  if (family === EVENT_FAMILY.ATTACHMENT_LIFECYCLE) {
    onAttachmentLifecycle(data);
    return { applied: true, reason: "attachment_lifecycle_projected" };
  }
  if (replayEvent === StreamEventEnum.EXECUTION_SNAPSHOT)
    return applyExecutionSnapshot(protocolEnvelope.payload);
  if (replayEvent === StreamEventEnum.EXECUTION_CHILDREN)
    return applyExecutionChildren(protocolEnvelope.payload);
  if (replayEvent === StreamEventEnum.EXECUTION_TREE)
    return applyExecutionTree(protocolEnvelope.payload);
  if (replayEvent === StreamEventEnum.TURN_LIFECYCLE) {
    return applyTurnLifecycleEnvelope(data);
  }
  return { applied: false, reason: "replay_reducer_unavailable" };
}
