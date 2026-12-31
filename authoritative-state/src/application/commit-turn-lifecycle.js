/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  assertTurnLifecycleRecordIntegrity,
  appendCommandReceipt,
  createTurnLifecycleEnvelope,
  createTurnTerminalStatus,
  deriveAuthoritativeTurnCapabilities,
  isSettlingTurnEvent,
  validateTurnLifecycleRequest,
} from "@noobot/session-protocol";
import { createTurnLifecycleEventEnvelope } from "@noobot/event-protocol";
import { transitionTurnLifecycle } from "../domain/turn-lifecycle-entity.js";
import { isCanonicalText, isFunction } from "@noobot/shared/value";

export function createCommittedTurnLifecycleEnvelope({ event, turn, eventId, parentSessionId }) {
  const payload = createTurnLifecycleEnvelope({
    eventType: event.eventType,
    eventId,
    commandId: turn.commandId,
    causationId: event.causationId,
    correlationId: turn.turnScopeId,
    userId: event.userId,
    sessionId: event.sessionId,
    parentSessionId,
    turnScopeId: turn.turnScopeId,
    presentationMessageId: turn.presentationMessageId,
    dialogProcessId: turn.dialogProcessId,
    revision: turn.revision,
    sequence: turn.sequence,
    phase: turn.phase,
    state: turn.state,
    action: turn.action,
    executionState: turn.executionState,
    summaryVersion: turn.summaryVersion,
    completionCommitId: turn.completionCommitId,
    startedAt: turn.startedAt,
    finishedAt: turn.finishedAt,
    updatedAt: turn.updatedAt,
    occurredAt: turn.updatedAt,
    capabilities: deriveAuthoritativeTurnCapabilities(turn),
    failure: turn.failure,
    payload: event.payload,
    executionId: turn.executionId,
    executionKind: turn.executionKind,
    parentExecutionId: turn.parentExecutionId,
    rootExecutionId: turn.rootExecutionId,
    origin: turn.origin,
    stage: turn.stage,
    continuationSource: turn.continuationSource,
    continuedByTurnScopeId: turn.continuedByTurnScopeId,
  });
  return createTurnLifecycleEventEnvelope(payload, {
    producer: { type: "domain-service", id: "authoritative-turn-lifecycle" },
  });
}

function prepareTerminalEvent(lifecycle, event, commitClock) {
  if (!isSettlingTurnEvent(event)) {
    if (event.terminalStatus) return { reason: "unexpected_turn_terminal_status" };
    return { event };
  }
  if (!event.terminalStatus) return { reason: "missing_turn_terminal_status" };
  const turn = lifecycle.turns[event.turnScopeId];
  if (!turn) return { reason: "turn_not_found" };
  const { command, ...payload } = event.terminalStatus;
  const terminalStatus = createTurnTerminalStatus(command, {
    ...payload,
    turnScopeId: event.turnScopeId,
    dialogProcessId: turn.dialogProcessId,
    updatedAt: commitClock(),
  });
  if (!terminalStatus) return { reason: "invalid_turn_terminal_status" };
  return { event: { ...event, summaryVersion: turn.summaryVersion + 1, terminalStatus } };
}

export function* prepareTurnLifecycleCommit(
  {
    lifecycle,
    event,
    parentSessionId,
    isCommittedEventId,
    readPreparedEvent,
    materializeTerminal,
    createEventId,
    now,
  },
  transitionLifecycle,
) {
  if (!isFunction(now)) throw new TypeError("commitTurnLifecycle requires an Authority clock");
  const requestFailure = validateTurnLifecycleRequest(event);
  if (requestFailure) return { applied: false, reason: requestFailure, lifecycle };

  let committedAt = "";
  const commitClock = () => {
    if (!committedAt) committedAt = now();
    return committedAt;
  };
  const terminal = prepareTerminalEvent(lifecycle, event, commitClock);
  if (terminal.reason) return { applied: false, reason: terminal.reason, lifecycle };
  const lifecycleEvent = terminal.event;
  let terminalMaterialization = null;

  const transition = transitionLifecycle(lifecycle, lifecycleEvent, commitClock);
  if (!transition.applied) {
    const { receipt, ...rejection } = transition;
    const prepared = transition.deduplicated
      ? yield () => readPreparedEvent(receipt.eventId)
      : null;
    return {
      ...rejection,
      ...(transition.deduplicated ? { envelope: prepared.envelope } : {}),
      committedEvent: null,
    };
  }

  if (lifecycleEvent.terminalStatus && !isFunction(materializeTerminal)) {
    return { applied: false, reason: "terminal_materializer_unavailable", lifecycle };
  }

  const { receiptDraft, ...applied } = transition;
  const turn = applied.turn;
  let eventId = event.eventId;
  if (!Object.hasOwn(event, "eventId")) {
    if (!isFunction(createEventId))
      return { applied: false, reason: "event_id_unavailable", lifecycle };
    eventId = yield () => createEventId();
    if (!isCanonicalText(eventId))
      return { applied: false, reason: "event_id_unavailable", lifecycle };
  }
  if (isFunction(isCommittedEventId) && (yield () => isCommittedEventId(eventId)) === true) {
    return { applied: false, reason: "event_id_conflict", lifecycle };
  }
  const envelope = createCommittedTurnLifecycleEnvelope({
    event: lifecycleEvent,
    turn,
    eventId,
    parentSessionId,
  });
  if (lifecycleEvent.terminalStatus) {
    const { terminalStatus, summaryVersion } = turn;
    terminalMaterialization = yield () =>
      materializeTerminal({
        event,
        terminalStatus,
        previousSummaryVersion: lifecycle.turns[event.turnScopeId].summaryVersion,
      });
    if (
      !terminalMaterialization?.materialized ||
      terminalMaterialization.terminalStatus !== terminalStatus ||
      !Array.isArray(terminalMaterialization.messages) ||
      terminalMaterialization.summaryVersion !== summaryVersion
    ) {
      return {
        applied: false,
        reason: terminalMaterialization?.reason || "terminal_materialization_failed",
        lifecycle,
      };
    }
  }
  applied.lifecycle.commandReceipts = appendCommandReceipt(applied.lifecycle.commandReceipts, {
    ...receiptDraft,
    eventId,
  });
  return {
    ...applied,
    envelope,
    committedEvent: { eventId, envelope, committedAt: turn.updatedAt },
    terminalMaterialization,
  };
}

export function commitTurnLifecycle(options) {
  assertTurnLifecycleRecordIntegrity(options.lifecycle);
  const flow = prepareTurnLifecycleCommit(options, transitionTurnLifecycle);
  let step = flow.next();
  while (!step.done) step = flow.next(step.value());
  return step.value;
}
